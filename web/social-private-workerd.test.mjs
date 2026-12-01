import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {Miniflare} from 'miniflare';
import {build} from 'esbuild';
import {randomBytes} from 'node:crypto';
import {installTestCustomerCredential} from './customer-security-test-helper.mjs';
import {signSitesBridgeRequest,sitesDigest,SOCIAL_SERVICE_SUBJECT} from './sites-bridge-protocol.mjs';

const project = 'appgprj_6aeec13b50448191b88da670dac8aa98';
const origin = 'https://rig-motion-studio.shortcutcomputerguy.chatgpt.site';
const bridge = 'https://rig-api.shortcut-computerguy.workers.dev';
const key = 'e4'.repeat(32);
const owner = 'u-32345678-1234-4123-8123-123456789abc';
const reviewer = 'u-12345678-1234-4123-8123-123456789abc';
const provider = {provider:'google',issuer:'https://accounts.google.com',subject:'one-verified-subject'};
const producer = {RIG_SITES_PROJECT_ID:project,RIG_SITES_PRODUCER_ORIGIN:origin,RIG_SITES_BRIDGE_ORIGIN:bridge,RIG_SITES_BRIDGE_KEY:key};
const prefix = '/api/internal/social/';
const bindings = {
  RIG_PRIVATE_SERVICE_ONLY:'yes',RIG_PRODUCTION_PAYMENTS_ENABLED:'yes',RIG_PRODUCTION_VIDEO_ENABLED:'yes',
  MOLLIE_LIVE_API_KEY:'live_FIXTURE',RIG_PRODUCTION_MOLLIE_PROFILE:'pfl_NATIVE',RIG_PRODUCTION_ENVIRONMENT_ID:'native-fixture',
  RIG_PRODUCTION_SITE_ID:project,RIG_PRODUCTION_SITE_ORIGIN:origin,RIG_PRODUCTION_BRIDGE_ORIGIN:bridge,
  RIG_PRODUCTION_WEBHOOK_URL:bridge+'/api/payments/webhook',RIG_PRODUCTION_PACKAGES:'[]',RIG_PRODUCTION_SITES_BRIDGE_KEY:key,
  RIG_PRODUCTION_OWNER_USER_ID:owner,RIG_PLAY_REVIEW_USER_ID:reviewer,RIG_SOCIAL_LOGIN_ENABLED:'yes'
};
const script = (await build({stdin:{resolveDir:new URL('.',import.meta.url).pathname,contents:
  `import {createProductionCommerceWorker} from './production-commerce-worker.mjs';
   const worker=createProductionCommerceWorker();
   export default {fetch(request,env){return worker.fetch(request,env)}};`},
  bundle:true,write:false,format:'esm',platform:'browser'})).outputFiles[0].text;

async function fixture(t, overrides={}) {
  const mf = new Miniflare({cf:false,modules:true,script,compatibilityDate:'2026-01-01',
    d1Databases:{PRODUCTION_DB:'prod',DB:'test'},bindings:{...bindings,...overrides}});
  t.after(() => mf.dispose());
  const db = await mf.getD1Database('PRODUCTION_DB');
  for (const name of ['production-schema.sql','production-migrations/0016_customer_security.sql','production-migrations/0019_native_auth.sql','production-migrations/0030_social_signin.sql']) {
    const sql = (await readFile(new URL(name,import.meta.url),'utf8')).replace(/^\s*--.*$/gm,'');
    const [tables,...triggers] = sql.split('CREATE TRIGGER');
    for (const statement of tables.split(';').map(text=>text.trim()).filter(Boolean)) await db.prepare(statement).run();
    for (const trigger of triggers) await db.prepare('CREATE TRIGGER'+trigger).run();
  }
  await db.prepare("INSERT INTO rig_payment_environment VALUES(1,'live')").run();
  await db.prepare('INSERT INTO rig_production_tenant VALUES(1,?,?,?,?,?,?,?)')
    .bind('native-fixture','live',project,origin,bridge,'pfl_NATIVE',bindings.RIG_PRODUCTION_WEBHOOK_URL).run();
  const dispatch = async r => mf.dispatchFetch(r.url,{method:r.method,headers:r.headers,body:await r.arrayBuffer()});
  const sign = (route,data,subject=SOCIAL_SERVICE_SUBJECT) => signSitesBridgeRequest({env:producer,subject,
    path:prefix+route,method:'POST',headers:{'content-type':'application/json'},
    body:new TextEncoder().encode(JSON.stringify(data))});
  const signed = async (...args) => dispatch(await sign(...args));
  return {mf,db,signed,dispatch,sign};
}

test('production commerce accepts signed service logins and links a separately authenticated existing customer',async t => {
  const {db,signed} = await fixture(t);
  const login = await signed('session',provider);
  assert.equal(login.status,201); assert.equal(login.headers.get('cache-control'),'no-store');
  const first = await login.json();
  const exchangeState=randomBytes(32).toString('base64url');
  const consumed=await signed('consume-exchange',{state:exchangeState});
  assert.equal(consumed.status,201);assert.deepEqual(await consumed.json(),{consumed:true});
  const replay=await signed('consume-exchange',{state:exchangeState});
  assert.equal(replay.status,409);assert.equal((await replay.json()).error,'oauth_transaction_used');
  assert.equal((await signed('consume-exchange',{state:randomBytes(32).toString('base64url')},'signed-in-user')).status,403);
  const {token,...descriptor} = first;
  assert.deepEqual(await (await signed('resolve',{token})).json(),descriptor);
  assert.equal(await db.prepare('SELECT COUNT(*) FROM rig_sites_identities').first('COUNT(*)'),1);
  const target = 'signed-in-user';
  const proof = await sitesDigest(new TextEncoder().encode(project+'\0'+target));
  const realUser = 'u-'+crypto.randomUUID();
  await db.prepare('INSERT INTO rig_sites_identities VALUES(?,?,?,?)').bind(project,proof,realUser,Date.now()).run();
  const apple = {provider:'apple',issuer:'https://appleid.apple.com',subject:'another-verified-subject'};
  const state = randomBytes(32).toString('base64url');
  const request = {provider:apple.provider,state};
  assert.equal((await signed('link-options',request,target)).status,403);
  assert.equal((await signed('link-options',request)).status,403);
  await db.prepare("INSERT INTO rig_ledger(event_id,user_id,delta) VALUES('tester-grant',?,500)").bind(realUser).run();
  const authenticator = await installTestCustomerCredential(db,realUser);
  const pending = await signed('link-options',request,target);
  assert.equal(pending.status,200,await pending.clone().text());
  const {publicKey} = await pending.json();
  assert.equal(publicKey.userVerification,'required');
  assert.deepEqual(publicKey.allowCredentials.map(entry => entry.id),[authenticator.credentialId]);
  const verification=authenticator.assertion(publicKey);
  const completion={...apple,state,verification};
  const confirm = await signed('session',completion,target);
  assert.equal(confirm.status,200,await confirm.clone().text());
  const linked = await confirm.json();
  assert.deepEqual(linked,{linked:true,userId:realUser,subjectHash:proof});
  assert.equal(await db.prepare('SELECT COUNT(*) FROM rig_social_sessions').first('COUNT(*)'),1);
  const duplicate = await signed('session',completion,target);
  assert.equal(duplicate.status,403); assert.equal((await duplicate.json()).error,'invalid_device_proof');
  const entries = await db.prepare('SELECT user_id,delta FROM rig_ledger').all();
  assert.deepEqual(entries.results,[{user_id:realUser,delta:500}]);
  const returning = await (await signed('session',apple)).json();
  assert.equal(linked.userId,realUser); assert.equal(returning.userId,realUser); assert.equal(linked.subjectHash,proof);
  assert.equal((await signed('session',provider,target)).status,400);
  assert.equal((await signed('resolve',{token},target)).status,403);
  assert.equal((await signed('revoke',{token},target)).status,403);
  assert.equal((await signed('resolve',{token})).status,200);
  assert.deepEqual(await (await signed('revoke',{token})).json(),{revoked:true,userId:first.userId});
  assert.deepEqual(await (await signed('revoke',{token})).json(),{revoked:true});
  assert.equal((await signed('resolve',{token})).status,401);
  assert.equal((await signed('resolve',{token:returning.token})).status,200);
});

test('unsigned, replayed and foreign-purpose requests cannot acquire sessions or role access',async t => {
  const {db,mf,sign,signed,dispatch} = await fixture(t);
  const missing = await mf.dispatchFetch(bridge+prefix+'session',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(provider)});
  assert.equal(missing.status,401);
  assert.equal((await signed('session',{...provider,linkSubjectHash:'a'.repeat(64)})).status,400);
  const r = await sign('session',provider);
  assert.equal((await dispatch(r.clone())).status,201); assert.equal((await dispatch(r)).status,401);
  const s = await (await signed('session',provider)).json();
  const bearer = {authorization:'Bearer '+s.token};
  for (const route of ['/api/owner/finance','/api/native/session']) {
    assert.equal((await mf.dispatchFetch(bridge+route,{headers:bearer})).status,401,route);
  }
  for (const [subject,uid] of [['admin',owner],['review',reviewer]]) {
    const hash = await sitesDigest(new TextEncoder().encode(project+'\0'+subject));
    await db.prepare('INSERT INTO rig_sites_identities VALUES(?,?,?,?)').bind(project,hash,uid,Date.now()).run();
    await installTestCustomerCredential(db,uid);
    assert.equal((await signed('link-options',{provider:'google',state:randomBytes(32).toString('base64url')},subject)).status,403);
  }
  await assert.rejects(sign('session',{...provider,subject:'x'.repeat(18000)}),/Invalid Sites bridge request/);
  assert.equal((await signed('session',{provider:'other',issuer:provider.issuer,subject:'x'})).status,403);
});

test('device proof is limited to the original account, provider, state and two-minute challenge',async t => {
  const {db,signed} = await fixture(t);
  const enrolled = [];
  for (const subject of ['Alice','Bob']) {
    const user = 'u-'+crypto.randomUUID();
    const hash = await sitesDigest(new TextEncoder().encode(project+'\0'+subject));
    await db.prepare('INSERT INTO rig_sites_identities VALUES(?,?,?,?)').bind(project,hash,user,Date.now()).run();
    enrolled.push({subject,user,hash,device:await installTestCustomerCredential(db,user)});
  }
  const [alice,bob] = enrolled;
  const state = randomBytes(32).toString('base64url');
  const options = await signed('link-options',{provider:'google',state},alice.subject);
  assert.equal(options.status,200);
  const {publicKey} = await options.json();
  const completed = {...provider,state,verification:alice.device.assertion(publicKey)};
  for (const [input,target] of [[completed,bob.subject],[{...completed,state:randomBytes(32).toString('base64url')},alice.subject],
    [{...completed,provider:'apple',issuer:'https://appleid.apple.com'},alice.subject]]) {
    const denied = await signed('session',input,target);
    assert.equal(denied.status,403); assert.equal((await denied.json()).error,'invalid_device_proof');
  }
  await db.prepare('UPDATE rig_social_link_challenges SET expires_at=? WHERE site_id=? AND subject_hash=?')
    .bind(Date.now()-1,project,alice.hash).run();
  const stale = await signed('session',completed,alice.subject);
  assert.equal(stale.status,403); assert.equal((await stale.json()).error,'invalid_device_proof');
  const renewed = await signed('link-options',{provider:'google',state},alice.subject);
  assert.equal(renewed.status,200);
  const challenge = (await renewed.json()).publicKey;
  const corrupt = {...provider,state,verification:alice.device.assertion(challenge,{corruptSignature:true})};
  assert.equal((await signed('session',corrupt,alice.subject)).status,403);
  assert.equal((await signed('session',{...corrupt,verification:alice.device.assertion(challenge)},alice.subject)).status,403);
  assert.equal(await db.prepare('SELECT COUNT(*) FROM rig_social_identities').first('COUNT(*)'),0);
  assert.equal(await db.prepare('SELECT COUNT(*) FROM rig_social_sessions').first('COUNT(*)'),0);
});

test('feature gate, separate live tenant and pinned owner are required; operational failures return 503',async t => {
  const disabled = await fixture(t,{RIG_SOCIAL_LOGIN_ENABLED:'no'});
  assert.equal((await disabled.signed('session',provider)).status,404);
  assert.equal((await disabled.signed('revoke',{token:'rig_social_'+'x'.repeat(43)})).status,200);
  const missingOwner = await fixture(t,{RIG_PRODUCTION_OWNER_USER_ID:''});
  assert.equal((await missingOwner.signed('session',provider)).status,503);
  const live = await fixture(t);
  await live.db.prepare('DROP TABLE rig_social_sessions').run();
  assert.equal((await live.signed('resolve',{token:'rig_social_'+'x'.repeat(43)})).status,503);
  await live.db.prepare('DELETE FROM rig_production_tenant').run();
  assert.equal((await live.signed('session',provider)).status,503);
});


test('the signed pilot cannot provision customers, select another account, or mix public and pilot settings',async t=>{
  const pilotUserId='u-aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const restricted=await fixture(t,{RIG_SOCIAL_LOGIN_ENABLED:'pilot',RIG_SOCIAL_PILOT_USER_ID:pilotUserId});
  const {db,signed}=restricted;
  const scope={pilotUserId};
  for(const data of [provider,{...provider,pilotUserId:owner},{...provider,...scope},
    {...scope,provider:'apple',issuer:'https://appleid.apple.com',subject:'unknown-apple'}]){
    assert.equal((await signed('session',data)).status,403);
  }
  assert.equal((await signed('pilot-account',scope)).status,403);
  assert.equal((await signed('pilot-account',scope,'stranger')).status,403);
  assert.equal(await db.prepare('SELECT COUNT(*) FROM rig_sites_identities').first('COUNT(*)'),0);
  assert.equal(await db.prepare('SELECT COUNT(*) FROM rig_social_sessions').first('COUNT(*)'),0);
  const hash=await sitesDigest(new TextEncoder().encode(project+'\0'+'another-normal-customer'));
  const other='u-bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  await db.prepare('INSERT INTO rig_sites_identities VALUES(?,?,?,?)').bind(project,hash,other,Date.now()).run();
  await installTestCustomerCredential(db,other);
  const state=randomBytes(32).toString('base64url');
  assert.equal((await signed('link-options',{...scope,provider:'google',state},'another-normal-customer')).status,403);
  assert.equal(await db.prepare('SELECT COUNT(*) FROM rig_social_link_challenges').first('COUNT(*)'),0);
  const active=await fixture(t);
  assert.equal((await active.signed('session',{...scope,...provider})).status,403);
  for(const excluded of [owner,reviewer]){
    const denied=await fixture(t,{RIG_SOCIAL_LOGIN_ENABLED:'pilot',RIG_SOCIAL_PILOT_USER_ID:excluded});
    assert.equal((await denied.signed('session',{...provider,pilotUserId:excluded})).status,403);
    assert.equal((await denied.signed('pilot-account',{pilotUserId:excluded},'known-host')).status,403);
  }
});
