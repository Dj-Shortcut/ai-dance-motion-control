import test from 'node:test';
import {generateKeyPair,exportPKCS8} from 'jose';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {readFile} from 'node:fs/promises';
import {build} from 'esbuild';
import {Miniflare} from 'miniflare';
import {nativePkceChallenge} from './native-auth.mjs';
import ingress from './production-ingress.mjs';
import {createRigSitesApp} from './rig-sites-app.mjs';

const origin='https://rig-motion-studio.shortcutcomputerguy.chatgpt.site';
const bridge='https://rig-api.shortcut-computerguy.workers.dev';
const project='appgprj_6aeec13b50448191b88da670dac8aa98';
const env={RIG_CONNECTOR_ENABLED:'yes',RIG_SOCIAL_LOGIN_ENABLED:'yes',RIG_PRODUCTION_PAYMENTS_ENABLED:'yes',RIG_SITES_PROJECT_ID:project,
 RIG_SITES_PRODUCER_ORIGIN:origin,RIG_PRODUCTION_SITE_ORIGIN:origin,RIG_PRODUCTION_BRIDGE_ORIGIN:bridge,
 RIG_PRODUCTION_SITES_BRIDGE_KEY:'ac'.repeat(32),RIG_SOCIAL_COOKIE_KEY:'be'.repeat(32),
 RIG_GOOGLE_CLIENT_ID:'test.apps.googleusercontent.com',RIG_GOOGLE_CLIENT_SECRET:'fixture',
 RIG_APPLE_CLIENT_ID:'dev.rig.example',RIG_APPLE_TEAM_ID:'ABCDEFGHIJ',RIG_APPLE_KEY_ID:'ABCDEFGHIJ',
 RIG_APPLE_PRIVATE_KEY:await exportPKCS8((await generateKeyPair('ES256',{extractable:true})).privateKey)};
const bundled=await build({stdin:{resolveDir:new URL('.',import.meta.url).pathname,
 contents:"export {privateWorker as default} from './production-commerce-workerd-fixture.mjs'"},
 bundle:true,write:false,platform:'browser',format:'esm'});

test('anonymous Studio customer can use either provider, return to the same wallet, and revoke the session',async t=>{
 const mf=new Miniflare({cf:false,modules:true,script:bundled.outputFiles[0].text,compatibilityDate:'2026-01-01',
  bindings:{RIG_CONNECTOR_ENABLED:'yes',RIG_SOCIAL_LOGIN_ENABLED:'yes',RIG_PRODUCTION_OWNER_USER_ID:'u-99999999-9999-4999-8999-999999999999'},
  d1Databases:{DB:'test',PRODUCTION_DB:'live-fixture'}});
 t.after(()=>mf.dispose());
 const db=await mf.getD1Database('PRODUCTION_DB');
 for(const name of ['production-schema.sql','production-migrations/0019_native_auth.sql','production-migrations/0029_connector_oauth.sql','production-migrations/0030_social_signin.sql']){
  const sql=await readFile(new URL(name,import.meta.url),'utf8');
  for(const statement of sql.replace(/^\s*--.*$/gm,'').split(';').map(s=>s.trim()).filter(Boolean))await db.prepare(statement).run();
 }
 await db.prepare("INSERT INTO rig_payment_environment VALUES(1,'live')").run();
 await db.prepare('INSERT INTO rig_production_tenant VALUES(1,?,?,?,?,?,?,?)').bind('commerce-fixture-v1','live',project,origin,bridge,'pfl_FIXTUREPROFILE',bridge+'/api/payments/webhook').run();
 const relayEnv={RIG_CONNECTOR_ENABLED:'yes',RIG_SOCIAL_LOGIN_ENABLED:'yes',RIG_PRODUCTION_RELAY_ENABLED:'yes',RIG_PRODUCTION_BRIDGE_ORIGIN:bridge,
  RIG_PUBLIC_LIMITER:{limit:()=>({success:true})},CLOSED_VIDEO_SERVICE:{async fetch(req){
   const r=await mf.dispatchFetch(req.url,{headers:req.headers,method:req.method,...(req.body?{body:await req.arrayBuffer()}:{})});
   return new Response(await r.arrayBuffer(),{status:r.status,headers:r.headers});}}};
 const redeemed=new Set(),calls=[];
 const app=createRigSitesApp({fetchImpl:async r=>{
  assert.equal(new URL(r.url).origin,bridge);
  r.headers.set('cf-connecting-ip','192.0.2.20');
  const reply=await ingress.fetch(r,relayEnv);
  calls.push([new URL(r.url).pathname,reply.status,reply.ok?null:await reply.clone().text()]);return reply;
 },socialProviderTransport:{exchange:async(provider,_env,{code})=>{
  assert.ok(!redeemed.has(code));redeemed.add(code);
  return {issuer:provider==='google'?'https://accounts.google.com':'https://appleid.apple.com',subject:'local-provider-id'};
 }}});
 const request=(path,{method='GET',headers={},body}={})=>app.fetch(new Request(origin+path,{method,headers,body}),env);
 const formHeaders={origin,'content-type':'application/x-www-form-urlencoded'};
 const cookies=(res,match)=>res.headers.getSetCookie().map(s=>s.split(';')[0]).find(s=>s.startsWith('__Host-rig-social-'+match+'='));
 async function login(provider,code,returnTo='/'){
  const start=await request('/auth/start/'+provider,{method:'POST',headers:formHeaders,body:new URLSearchParams({return_to:returnTo})});
  assert.equal(start.status,303);
  const state=new URL(start.headers.get('location')).searchParams.get('state');
  const params=new URLSearchParams({state,code});
  const headers={cookie:cookies(start,'authorize')};
  const callback=provider==='apple'?await request('/auth/callback/apple',{method:'POST',headers:{...formHeaders,...headers,origin:'https://appleid.apple.com'},body:params}):
   await request('/auth/callback/google?'+params,{headers});
  assert.equal(callback.status,303);
  const finish=await request('/auth/complete',{headers:{cookie:cookies(callback,'complete')}});
  assert.equal(finish.status,303,JSON.stringify(calls));assert.equal(finish.headers.get('location'),returnTo);
  return cookies(finish,'session');
 }
 const account=async cookie=>{const r=await request('/api/session',{headers:{cookie}});assert.equal(r.status,200);return r.json();};
 const google=await login('google','one');
 const customer=await account(google);
 assert.equal(customer.balanceCents,0);
 await db.prepare("INSERT INTO rig_ledger(event_id,user_id,delta) VALUES('local-test-credit',?,500)").bind(customer.userId).run();
 assert.equal((await account(google)).balanceCents,500);
 const apple=await login('apple','two');
 assert.notEqual((await account(apple)).userId,customer.userId);assert.equal((await account(apple)).balanceCents,0);
 const returning=await account(await login('google','three'));
 assert.equal(returning.userId,customer.userId);assert.equal(returning.balanceCents,500);
 assert.equal((await request('/api/internal/social/resolve',{method:'POST',headers:formHeaders,body:'{}'})).status,404);
 const mismatch=await request('/api/session',{headers:{cookie:google,'oai-authenticated-user-id':'different-hosted-customer'}});
 assert.ok(!mismatch.ok);assert.ok(!(await mismatch.text()).includes(customer.userId));
 const rpc=await request('/mcp?profile=chatgpt-directory',{method:'POST',headers:{cookie:google,'content-type':'application/json'},
  body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'rig_get_account',arguments:{}}})});
 const message=(await rpc.json()).result;
 assert.equal(message.isError,true);assert.equal(message.structuredContent,undefined);
 assert.match(message.content[0].text,/Meld je aan/);
 // A direct identity must also survive the original browser consent and handoff.
 const state='s'.repeat(43),verifier='v'.repeat(43),challenge=await nativePkceChallenge(verifier);
 const native=new URLSearchParams({flow:'app-link-v1',state,challenge});
 const consent=await request('/native/signin?'+native,{headers:{cookie:google}});
 assert.equal(consent.status,200);assert.match(await consent.text(),/action="\/native\/authorize"/);
 const approved=await request('/native/authorize',{method:'POST',headers:{...formHeaders,cookie:google},body:native});
 assert.equal(approved.status,200);
 const code=/[?&]code=([A-Za-z0-9_-]{43})/.exec(await approved.text())?.[1];
 assert.ok(code);
 const relay=(path,init)=>ingress.fetch(new Request(bridge+path,{...init,headers:{'cf-connecting-ip':'192.0.2.12',...init.headers}}),relayEnv);
 const exchanged=await relay('/api/native/auth/exchange',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({code,codeVerifier:verifier})});
 assert.ok(exchanged.ok,await exchanged.clone().text());
 assert.equal((await exchanged.json()).userId,customer.userId);
 const delegated=new URLSearchParams({client_id:'rig-connector-hosted',redirect_uri:'https://claude.ai/api/mcp/auth_callback',code_challenge:challenge,state});
 const ask=new URLSearchParams(delegated);ask.set('response_type','code');ask.set('code_challenge_method','S256');ask.set('scope','rig.read');ask.set('resource',bridge+'/mcp');
 const claudePath='/connect/authorize?'+ask;
 const entry=await request(claudePath);
 assert.equal(entry.status,200);
 const chooser=JSDOM.fragment(await entry.text());
 const googleForm=chooser.querySelector('form[action="/auth/start/google"]');
 assert.ok(googleForm);assert.equal(chooser.querySelector('form[action="/connect/approve"]'),null);
 const fromClaude=await login('google','four',googleForm.elements.namedItem('return_to').value);
 const claude=await request(claudePath,{headers:{cookie:fromClaude}});
 assert.equal(claude.status,200);
 const approval=JSDOM.fragment(await claude.text());
 const consentForm=approval.querySelector('form[action="/connect/approve"]');
 assert.ok(consentForm);
 const cancel=new URL(approval.querySelector('a.secondary').href);
 assert.equal(cancel.searchParams.get('error'),'access_denied');assert.equal(cancel.searchParams.get('state'),state);
 assert.equal(await db.prepare('SELECT COUNT(*) AS total FROM rig_connector_codes').first('total'),0);
 const fields=new URLSearchParams([...consentForm.querySelectorAll('input')].map(el=>[el.name,el.value]));
 assert.deepEqual(Object.fromEntries(fields),Object.fromEntries(delegated));
 const allow=await request('/connect/approve',{method:'POST',headers:{...formHeaders,cookie:fromClaude},body:fields});
 assert.ok(allow.ok);
 const callback=new URL(JSDOM.fragment(await allow.text()).querySelector('a.primary').href);
 assert.equal(callback.origin+callback.pathname,delegated.get('redirect_uri'));assert.equal(callback.searchParams.get('state'),state);
 const token=await relay('/oauth/token',{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},
  body:new URLSearchParams({grant_type:'authorization_code',code:callback.searchParams.get('code'),code_verifier:verifier,client_id:delegated.get('client_id'),redirect_uri:delegated.get('redirect_uri')})});
 assert.equal(token.status,200);const credentials=await token.json();assert.equal(credentials.scope,'rig.read');
 const balance=await relay('/mcp',{method:'POST',headers:{authorization:'Bearer '+credentials.access_token,'content-type':'application/json'},
  body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'rig_get_account',arguments:{}}})});
 assert.equal(balance.status,200);assert.equal((await balance.json()).result.structuredContent.balanceCents,500);
 const logout=await request('/auth/signout',{method:'POST',headers:{...formHeaders,cookie:google},body:'return_to=%2F&cleanup=trial'});
 assert.equal(logout.status,200);assert.ok((await logout.text()).includes('data-user-id="'+customer.userId+'"'));assert.equal((await request('/api/session',{headers:{cookie:google}})).status,401);
 assert.equal((await account(apple)).balanceCents,0);
});
