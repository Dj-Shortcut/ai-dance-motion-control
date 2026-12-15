// Local process boundary: the compiled Swift client performs PKCE, consumes
// the consent link and parses all replies. No HTTP listener, network or files
// for tokens. The browser, identity, balances and last job are synthetic.
import {spawn} from 'node:child_process';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {createInterface} from 'node:readline';
import {once} from 'node:events';
import {randomBytes} from 'node:crypto';

globalThis.fetch = async () => { throw Error('External requests disabled'); };
const {handleNativeSiteLogin} = await import('../../web/native-sites-login.mjs');
const {NATIVE_CALLBACK, issueNativeAuthorization} = await import('../../web/native-auth.mjs');
const {handleNativeApi} = await import('../../web/native-api.mjs');
const {quoteProbe} = await import('./quote-probe.mjs');
function check(condition, message) { if (!condition) throw Error(message); }

const site = new URL(NATIVE_CALLBACK).origin;
const api = 'https://rig-api.shortcut-computerguy.workers.dev';
const identity = {
  siteId: 'appgprj_6aeec13b50448191b88da670dac8aa98',
  userId: 'u-aaaaaaaa-1111-4222-8333-bbbbbbbbbbbb',
  subjectHash: 'a'.repeat(64),
};
const env = {
  RIG_PRODUCTION_SITE_ID: identity.siteId, RIG_PRODUCTION_SITE_ORIGIN: site,
  RIG_PRODUCTION_BRIDGE_ORIGIN: api, RIG_PRODUCTION_PAYMENTS_ENABLED: 'yes',
  RIG_PRODUCTION_SITES_BRIDGE_KEY: randomBytes(32).toString('hex'),
  RIG_NATIVE_ANDROID_SIGNING_SHA256: Array(32).fill('BA').join(':'),
};
const sql = new DatabaseSync(':memory:');
for (const file of ['production-schema.sql','production-migrations/0019_native_auth.sql']) {
  sql.exec(readFileSync(new URL('../../web/' + file, import.meta.url), 'utf8'));
}
sql.exec("INSERT INTO rig_payment_environment VALUES(1,'live')");
sql.prepare('INSERT INTO rig_sites_identities(site_id,subject_hash,user_id,created_at) VALUES(?,?,?,?)')
  .run(identity.siteId, identity.subjectHash, identity.userId, Date.now());

// Minimal D1 adapter for the native auth module. Batch must be atomic.
const db = {
  prepare(statement) {
    const query = sql.prepare(statement);
    return {bind(...args) {
      return {first: () => query.get(...args), run: () => ({meta:query.run(...args)})};
    }};
  },
  batch(statements) {
    sql.exec('BEGIN');
    try {
      const results = statements.map(s => s.run());
      sql.exec('COMMIT');
      return results;
    } catch (error) { sql.exec('ROLLBACK'); throw error; }
  },
};
let issued = 0, exchanged = 0, loggedOut = 0;
async function consent(start) {
  check(start.origin === site && start.pathname === '/native/signin', 'Unknown sign-in endpoint');
  const handlers = {
    readBytes: async (stream, max) => {
      const bytes = new Uint8Array(await new Response(stream).arrayBuffer());
      check(bytes.length <= max, 'Oversize body');
      return bytes;
    },
    fetchImpl: async () => Response.json({enabled:false}),
    context: async () => ({
      userId: identity.userId, session: {mode:'live',userId:identity.userId},
      request: async (path,options) => {
        check(path === '/api/internal/native-auth/authorize' && options.method === 'POST', 'Unknown consent request');
        const {challenge} = JSON.parse(options.body);
        const result = await issueNativeAuthorization(db,{...identity,challenge});
        check(result,'Code was not issued');
        issued++;
        return Response.json(result,{status:201});
      },
    }),
  };
  const page = await handleNativeSiteLogin(new Request(start),env,handlers);
  const html = await page.text();
  const form = html.match(/<form method="post" action="\/native\/authorize">([\s\S]*?)<\/form>/);
  check(page.ok && form && html.includes('RIG-'+identity.userId.slice(2).toUpperCase()), 'Wrong consent page');
  const fields = new URLSearchParams([...form[1].matchAll(/<input type="hidden" name="([^"]+)" value="([^"]+)"/g)]
    .map(([,name,value]) => [name,value]));
  const post = new Request(site+'/native/authorize',{
    method:'POST', headers:{origin:site,'sec-fetch-site':'same-origin'}, body:fields,
  });
  const reply = await handleNativeSiteLogin(post,env,handlers);
  const link = (await reply.text()).match(/<a href="([^"]+)"/)?.[1].replaceAll('&amp;','&');
  check(reply.ok && link?.startsWith(NATIVE_CALLBACK+'?'), 'Consent did not yield the fixed HTTPS link');
  return new Response(link);
}

const probe = quoteProbe({db,env,identity});
async function dispatch(signed) {
  const request = await probe.verify(signed);
  if (request.method === 'POST') return probe.write(request);
  check(request.method === 'GET', 'Unexpected method');
  const path = new URL(request.url).pathname;
  if (path === '/api/session') return Response.json({
    userId:identity.userId, balanceCents:500, frozen:false, currency:'EUR', mode:'live',
  });
  if (path === '/api/video-config') return Response.json(probe.config);
  if (path === '/api/generations/recent') return Response.json({
    job:{id:'bbbbbbbb-1111-4222-8333-bbbbbbbbbbbb',state:'completed'},
  });
  throw Error('Unexpected request');
}
async function respond({url,method,body,headers}) {
  const target = new URL(url);
  if (method === 'CONSENT') return consent(target);
  const route = target.pathname;
  const post = method === 'POST' && !target.search && ['/api/native/auth/exchange','/api/native/auth/logout',
    '/api/native/assets','/api/native/generation-quotes'].includes(route);
  const get = method === 'GET' && ['/api/native/session','/api/native/video-config','/api/native/generations/recent'].includes(route);
  check(target.origin === api && (post || get), 'Unexpected native request');
  const req = new Request(url,{method,headers,body:body && Buffer.from(body,'base64')});
  if (route === '/api/native/assets') {
    check(req.headers.get('content-length') === String(Buffer.from(body,'base64').length),
      'Incorrect prepared upload size');
  }
  const run = message => handleNativeApi(message,env,{db,dispatch});
  const response = await run(req.clone());
  check(response.ok, 'API rejected '+route);
  if (route === '/api/native/auth/exchange') {
    check((await run(req)).status === 401, 'A used code was accepted');
    exchanged++;
  }
  if (route === '/api/native/auth/logout') {
    const revoked = new Request(api+'/api/native/session',{headers:{authorization:req.headers.get('authorization')}});
    check((await run(revoked)).status === 401, 'Revoked session accepted');
    loggedOut++;
  }
  return response;
}

const swift = spawn(process.argv[2],[],{stdio:['pipe','pipe','inherit'],env:{PATH:process.env.PATH}});
const exited = once(swift,'exit');
const timer = setTimeout(()=>swift.kill(),45000);
try {
  for await (const line of createInterface({input:swift.stdout})) {
    const response = await respond(JSON.parse(line));
    const body = Buffer.from(await response.arrayBuffer()).toString('base64');
    swift.stdin.write(JSON.stringify({status:response.status,body})+'\n');
  }
  check((await exited)[0] === 0 && issued === 3 && exchanged === 3 && loggedOut === 3,'Incomplete test');
  probe.finish();
  console.log('PASS: automatic callback handler + manual link, real PKCE, one-time exchange, fixture account, balance, last job and token revocation.');
  console.log('PASS: signed uploads (7 synthetic bodies), all three fixed quotes, no generation, provider calls or purchases.');
} finally {
  clearTimeout(timer);
  swift.kill();
  sql.close();
}
