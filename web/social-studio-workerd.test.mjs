import test from 'node:test';
import {generateKeyPair,exportPKCS8} from 'jose';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {runInNewContext} from 'node:vm';
import {readFile} from 'node:fs/promises';
import {build} from 'esbuild';
import {Miniflare} from 'miniflare';
import {sitesDigest} from './sites-bridge-protocol.mjs';
import {beginSocialSession} from './social-store.mjs';
import {createTestAuthenticator} from './owner-security-test-helper.mjs';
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

// Run the shipped click handler against the test server and replace only the hardware prompt.
async function enrollUsingDevicePage(request,host,pilot){
 const page=await request('/auth/device',{headers:{...host,'accept-language':'en'}});
 const document=new JSDOM(await page.text(),{url:origin+'/auth/device'}).window.document;
 assert.match(document.querySelector('meta[name="viewport"]').content,/width=device-width/);
 const js=await build({entryPoints:[new URL('frontend/multiuser/social-link-proof.mjs',import.meta.url).pathname],
  bundle:true,write:false,platform:'browser',format:'iife',plugins:[{name:'software-authenticator',setup(b){
   b.onResolve({filter:/^@simplewebauthn\/browser$/},()=>({path:'auth',namespace:'test'}));
   b.onLoad({filter:/.*/,namespace:'test'},()=>({contents:'export const startRegistration=globalThis.registerPasskey, startAuthentication=()=>{throw Error("Unexpected authentication")};'}));
  }}]});
 let device;
 const sent=[];
 const done=Promise.withResolvers();
 runInNewContext(js.outputFiles[0].text,{document,location:{hostname:new URL(origin).hostname,replace:done.resolve},
  async fetch(path,init){
   assert.equal(init.credentials,'same-origin');assert.equal(init.method,'POST');assert.equal(init.headers['x-rig-expected-user'],pilot);
   sent.push(path);return request(path,{...init,headers:{...host,origin,...init.headers}});
  },
  registerPasskey:({optionsJSON})=>{
   assert.equal(optionsJSON.rp.id,new URL(origin).hostname);assert.equal(optionsJSON.authenticatorSelection.userVerification,'required');
   device=createTestAuthenticator({userHandle:optionsJSON.user.id});return device.registration(optionsJSON);
  }});
 const button=document.querySelector('#rigFirstDevice');button.click();button.click();
 const timeout=setTimeout(()=>done.reject(Error(document.querySelector('[role="status"]').textContent||'Device page did not finish')),8000);
 try{assert.equal(await done.promise,'/auth/methods');}
 finally{clearTimeout(timeout);}
 assert.deepEqual(sent,['/api/security/registration/options','/api/security/registration/verify']);
 return device;
}

async function studioFixture(t,{settings={},uiFiles,googleSubject}={}){
 const mf=new Miniflare({cf:false,modules:true,script:bundled.outputFiles[0].text,compatibilityDate:'2026-01-01',
  bindings:{RIG_CONNECTOR_ENABLED:'yes',RIG_SOCIAL_LOGIN_ENABLED:'yes',RIG_PRODUCTION_OWNER_USER_ID:'u-99999999-9999-4999-8999-999999999999',...settings},
  d1Databases:{DB:'test',PRODUCTION_DB:'live-fixture'}});
 t.after(()=>mf.dispose());
 const db=await mf.getD1Database('PRODUCTION_DB');
 for(const name of ['production-schema.sql','production-migrations/0016_customer_security.sql','production-migrations/0019_native_auth.sql','production-migrations/0029_connector_oauth.sql','production-migrations/0030_social_signin.sql']){
  const sql=await readFile(new URL(name,import.meta.url),'utf8');
  const [tables,...triggers]=sql.replace(/^\s*--.*$/gm,'').split('CREATE TRIGGER');
  for(const statement of tables.split(';').map(s=>s.trim()).filter(Boolean))await db.prepare(statement).run();
  for(const trigger of triggers)await db.prepare('CREATE TRIGGER'+trigger).run();
 }
 await db.prepare("INSERT INTO rig_payment_environment VALUES(1,'live')").run();
 await db.prepare('INSERT INTO rig_production_tenant VALUES(1,?,?,?,?,?,?,?)').bind('commerce-fixture-v1','live',project,origin,bridge,'pfl_FIXTUREPROFILE',bridge+'/api/payments/webhook').run();
 const relayEnv={RIG_CONNECTOR_ENABLED:'yes',RIG_SOCIAL_LOGIN_ENABLED:'yes',...settings,RIG_PRODUCTION_RELAY_ENABLED:'yes',RIG_PRODUCTION_BRIDGE_ORIGIN:bridge,
  RIG_PUBLIC_LIMITER:{limit:()=>({success:true})},CLOSED_VIDEO_SERVICE:{async fetch(req){
   const r=await mf.dispatchFetch(req.url,{headers:req.headers,method:req.method,...(req.body?{body:await req.arrayBuffer()}:{})});
   return new Response(await r.arrayBuffer(),{status:r.status,headers:r.headers});}}};
 const redeemed=new Set(),calls=[];
 const app=createRigSitesApp({uiFiles,fetchImpl:async r=>{
  assert.equal(new URL(r.url).origin,bridge);
  r.headers.set('cf-connecting-ip','192.0.2.20');
  const reply=await ingress.fetch(r,relayEnv);
  calls.push([new URL(r.url).pathname,reply.status,reply.ok?null:await reply.clone().text()]);return reply;
 },socialProviderTransport:{exchange:async(provider,_env,{code})=>{
  assert.ok(!redeemed.has(code));redeemed.add(code);
  return {issuer:provider==='google'?'https://accounts.google.com':'https://appleid.apple.com',subject:googleSubject?googleSubject(code):'local-provider-id'};
 }}});
 const siteEnv={...env,...settings};
 const request=(path,{method='GET',headers={},body}={})=>app.fetch(new Request(origin+path,{method,headers,body}),siteEnv);
 const formHeaders={origin,'content-type':'application/x-www-form-urlencoded'};
 const cookies=(res,match)=>res.headers.getSetCookie().map(s=>s.split(';')[0]).find(s=>s.startsWith('__Host-rig-social-'+match+'='));
 const relay=(path,init)=>ingress.fetch(new Request(bridge+path,{...init,headers:{'cf-connecting-ip':'192.0.2.12',...init.headers}}),relayEnv);
 return {request,relay,calls,db,cookies,formHeaders};
}

async function verifyClaudeConsent({request,relay,db,formHeaders},back,cookie,verifier) {
 const params=new URL(back,origin).searchParams,state=params.get('state');
 const claude=await request(back,{headers:{cookie}});
 assert.equal(claude.status,200);
 const approval=JSDOM.fragment(await claude.text());
 const consentForm=approval.querySelector('form[action="/connect/approve"]');
 assert.ok(consentForm);
 const cancel=new URL(approval.querySelector('a.secondary').href);
 assert.equal(cancel.searchParams.get('error'),'access_denied');assert.equal(cancel.searchParams.get('state'),state);
 assert.equal(await db.prepare('SELECT COUNT(*) AS total FROM rig_connector_codes').first('total'),0);
 assert.equal(await db.prepare('SELECT COUNT(*) AS total FROM rig_connector_grants').first('total'),0);
 const fields=new URLSearchParams([...consentForm.querySelectorAll('input')].map(el=>[el.name,el.value]));
 assert.deepEqual(Object.fromEntries(fields),Object.fromEntries(['client_id','redirect_uri','code_challenge','state'].map(key=>[key,params.get(key)])));
 const allow=await request('/connect/approve',{method:'POST',headers:{...formHeaders,cookie},body:fields});
 assert.ok(allow.ok);
 const callback=new URL(JSDOM.fragment(await allow.text()).querySelector('a.primary').href);
 assert.equal(callback.origin+callback.pathname,params.get('redirect_uri'));assert.equal(callback.searchParams.get('state'),state);
 const token=await relay('/oauth/token',{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},
  body:new URLSearchParams({grant_type:'authorization_code',code:callback.searchParams.get('code'),code_verifier:verifier,client_id:params.get('client_id'),redirect_uri:params.get('redirect_uri')})});
 assert.equal(token.status,200);const credentials=await token.json();assert.equal(credentials.scope,'rig.read');
 const balance=await relay('/mcp',{method:'POST',headers:{authorization:'Bearer '+credentials.access_token,'content-type':'application/json'},
  body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'rig_get_account',arguments:{}}})});
 assert.equal(balance.status,200);assert.equal((await balance.json()).result.structuredContent.balanceCents,500);
}

test('anonymous Studio customer can use either provider, return to the same wallet, and revoke the session',async t=>{
 const {request,relay,calls,db,cookies,formHeaders}=await studioFixture(t);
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
 assert.equal(consent.status,200);
 const page=new JSDOM(await consent.text());
 const form=page.window.document.querySelector('form[action="/native/authorize"]');
 assert.ok(form);
 const approval=new URLSearchParams(new page.window.FormData(form));
 page.window.close();
 assert.ok(approval.has('consent'));
 // A session change in another tab cannot approve a different account.
 const switched=await request('/native/authorize',{method:'POST',headers:{...formHeaders,cookie:apple},body:approval});
 assert.equal(switched.status,409);
 assert.doesNotMatch(await switched.text(),/native\/callback/);
 const approved=await request('/native/authorize',{method:'POST',headers:{...formHeaders,cookie:google},body:approval});
 assert.equal(approved.status,200);
 const code=/[?&]code=([A-Za-z0-9_-]{43})/.exec(await approved.text())?.[1];
 assert.ok(code);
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
 await verifyClaudeConsent({request,relay,db,formHeaders},claudePath,fromClaude,verifier);
 const logout=await request('/auth/signout',{method:'POST',headers:{...formHeaders,cookie:google},body:'return_to=%2F&cleanup=trial'});
 assert.equal(logout.status,200);assert.ok((await logout.text()).includes('data-user-id="'+customer.userId+'"'));assert.equal((await request('/api/session',{headers:{cookie:google}})).status,401);
 assert.equal((await account(apple)).balanceCents,0);
});


test('one pilot links with a passkey, signs out, signs in with Google from Claude, then separately consents to reading the same wallet',async t=>{
 const pilot='u-aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',hosted='hosted-test-customer';
 const settings={RIG_CONNECTOR_ENABLED:'pilot',RIG_SOCIAL_LOGIN_ENABLED:'pilot',RIG_SOCIAL_PILOT_USER_ID:pilot};
 const page='<html><!--rig-direct-signin--><!--rig-signin-methods--><!--rig-connect-home--><!--rig-connect-signin--></html>';
 const {request,relay,db,cookies,formHeaders}=await studioFixture(t,{settings,uiFiles:{'/multiuser/index.html':page,'/android/index.html':page},
  googleSubject:code=>code==='wrong-google-account'?'unlinked-google-account':'known-google-account'});
 const hash=await sitesDigest(new TextEncoder().encode(project+'\0'+hosted));
 await db.prepare('INSERT INTO rig_sites_identities VALUES(?,?,?,?)').bind(project,hash,pilot,Date.now()).run();
 await db.prepare("INSERT INTO rig_ledger(event_id,user_id,delta) VALUES('pilot-balance',?,500)").bind(pilot).run();
 const host={'oai-authenticated-user-id':hosted};
 const count=async table=>(await db.prepare('SELECT COUNT(*) AS n FROM '+table).first()).n;
 for(const path of ['/','/android/']){
  const r=await request(path);assert.equal(r.status,200);
  assert.doesNotMatch(await r.text(),/rig-connect-link|href="\/connect\/claude"|id="rigDirectLogin"|action="\/auth\/start|href="\/auth\/methods/);
 }
 const verifier='v'.repeat(43),challenge=await nativePkceChallenge(verifier),state='s'.repeat(43);
 const claudeParams=new URLSearchParams({client_id:'rig-connector-hosted',redirect_uri:'https://claude.ai/api/mcp/auth_callback',
  code_challenge:challenge,state,response_type:'code',code_challenge_method:'S256',scope:'rig.read',resource:bridge+'/mcp'});
 const claudePath='/connect/authorize?'+claudeParams;
 const nativeParams=new URLSearchParams({flow:'app-link-v1',state,challenge});
 for(const path of [claudePath,'/connect/claude'])assert.equal((await request(path)).status,404);
 for(const who of ['unknown-visitor',hosted]){
  const session={'oai-authenticated-user-id':who};
  assert.equal((await request(claudePath,{headers:session})).status,404);
  const fields=new URLSearchParams([...claudeParams].filter(([key])=>['client_id','redirect_uri','code_challenge','state'].includes(key)));
  assert.ok(!(await request('/connect/approve',{method:'POST',headers:{...formHeaders,...session},body:fields})).ok);
 }
 for(const path of ['/native/signin?'+nativeParams]){
  const entry=await request(path);
  assert.equal(entry.status,200);
  const chooser=JSDOM.fragment(await entry.text());
  assert.ok(chooser.querySelector('a[href^="/signin-with-chatgpt?return_to="]'));
  assert.equal(chooser.querySelector('form[action^="/auth/start/"]'),null);
 }
 assert.equal((await request('/auth/signin')).status,404);
 assert.equal((await request('/auth/methods',{headers:{'oai-authenticated-user-id':'unknown-visitor'}})).status,403);
 assert.equal(await count('rig_sites_identities'),1);
 const admission=await request('/auth/methods',{headers:host});assert.equal(admission.status,200);
 assert.match(await admission.text(),/\/auth\/link\/google/);
 const post=(path,fields,headers={})=>request(path,{method:'POST',headers:{...formHeaders,...headers},body:new URLSearchParams(fields)});
 assert.equal((await post('/auth/start/google',{return_to:'/'})).status,403);
 assert.equal((await post('/auth/link/apple',{return_to:'/auth/methods'},host)).status,404);
 const authorize=async (action,code,headers,back=action==='link'?'/auth/methods':'/')=>{
  const r=await post('/auth/'+action+'/google',{return_to:back},headers);
  assert.equal(r.status,303);
  const state=new URL(r.headers.get('location')).searchParams.get('state');
  const prior=headers.cookie?headers.cookie+'; ':'';
  const callback=await request('/auth/callback/google?'+new URLSearchParams({state,code}),{headers:{...headers,cookie:prior+cookies(r,'authorize')}});
  assert.equal(callback.status,303);
  return {...headers,cookie:prior+cookies(callback,'complete')};
 };
 const linking=await authorize('link','link-verified',host);
 const confirmation=await request('/auth/complete',{headers:linking});assert.equal(confirmation.status,200);
 assert.match(await confirmation.text(),/href="\/auth\/device"/);
 assert.equal((await request('/auth/link-options',{method:'POST',headers:{...linking,origin}})).status,403);
 assert.equal(await count('rig_social_identities'),0);
 // Establish the first real credential through the same endpoints the pilot page uses.
 const deviceEntry=await request('/auth/device');
 assert.equal(deviceEntry.status,303);assert.equal(deviceEntry.headers.get('location'),'/signin-with-chatgpt?return_to=%2Fauth%2Fdevice');
 for(const url of ['/auth/device?account='+pilot,'/auth/device?return_to=https://other.example'])assert.equal((await request(url,{headers:host})).status,404);
 const unknown=await request('/auth/device',{headers:{'oai-authenticated-user-id':'unknown-visitor'}});
 assert.equal(unknown.status,403);assert.equal(await count('rig_sites_identities'),1);
 for(const [lang,title] of [['nl','Passkey instellen'],['en','Set up a passkey'],['fr','Créer une clé d’accès']]){
  const view=await request('/auth/device',{headers:{...host,'accept-language':lang}});
  assert.equal(view.status,200);
  const document=JSDOM.fragment(await view.text());
  const button=document.querySelector('#rigFirstDevice');
  assert.equal(button.textContent,title);assert.equal(button.dataset.user,pilot);
  assert.ok(document.querySelector('script[src="/auth/link-proof.js"]'));
 }
 const register=(step,body,headers={})=>request('/api/security/registration/'+step,{method:'POST',
  headers:{...host,origin,'content-type':'application/json','x-rig-expected-user':pilot,...headers},body:JSON.stringify(body)});
 assert.equal((await register('options',{label:'Pilot'},{'x-rig-expected-user':'u-bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'})).status,403);
 assert.equal((await register('options',{label:'Pilot'},{origin:'https://other.example'})).status,403);
 const device=await enrollUsingDevicePage(request,host,pilot);
 const repeat=await register('options',{label:'Replacement'});assert.ok(!repeat.ok);assert.equal((await repeat.json()).code,'credential_management_locked');
 const ready=await request('/auth/device',{headers:host});assert.equal(ready.status,303);assert.equal(ready.headers.get('location'),'/auth/methods');
 assert.equal(await count('rig_customer_credentials'),1);assert.equal(await count('rig_generation_jobs'),0);
 const options=await request('/auth/link-options',{method:'POST',headers:{...linking,origin}});
 assert.equal(options.status,200);
 const proof=device.assertion((await options.json()).publicKey);
 const linked=await post('/auth/complete',{verification:JSON.stringify(proof)},linking);
 assert.equal(linked.status,303);
 const ticket=cookies(linked,'pilot');assert.ok(ticket);assert.ok(!cookies(linked,'session'));
 assert.equal(await count('rig_social_sessions'),0);
 const guide=await request('/auth/methods',{headers:{...host,cookie:ticket,'accept-language':'en'}});
 assert.match(await guide.text(),/Google is linked/);
 const logout=await post('/auth/signout',{return_to:'/auth/methods',cleanup:'trial'},{...host,cookie:ticket});
 assert.equal(logout.status,303);assert.match(logout.headers.get('location'),/^\/signout-with-chatgpt/);
 const afterLogout=await request('/auth/signed-out',{headers:{cookie:ticket+'; '+cookies(logout,'signed-out')}});
 assert.match(await afterLogout.text(),/href="\/auth\/methods"/);
 const googleButton=await request('/auth/methods',{headers:{cookie:ticket}});
 assert.match(await googleButton.text(),/\/auth\/start\/google/);
 const ticketEntry=await request('/auth/device',{headers:{cookie:ticket}});
 assert.equal(ticketEntry.status,303);assert.equal(ticketEntry.headers.get('location'),'/auth/methods');
 const other=await authorize('start','wrong-google-account',{cookie:ticket});
 assert.equal((await request('/auth/complete',{headers:other})).status,403);
 assert.equal(await count('rig_social_identities'),1);assert.equal(await count('rig_sites_identities'),1);assert.equal(await count('rig_social_sessions'),0);
 const entry=await request(claudePath,{headers:{cookie:ticket}});
 assert.equal(entry.status,200);
 const chooser=JSDOM.fragment(await entry.text());
 assert.equal(chooser.querySelector('a[href^="/signin-with-chatgpt?return_to="]'),null);
 const start=chooser.querySelector('form[action="/auth/start/google"]');
 assert.ok(start);assert.equal(chooser.querySelector('form[action="/auth/start/apple"],form[action="/connect/approve"]'),null);
 const returnTo=start.elements.namedItem('return_to').value;assert.equal(returnTo,claudePath);
 const malformed=claudePath+'&client_id=rig-connector-hosted';
 assert.equal((await request(malformed,{headers:{cookie:ticket}})).status,400);
 for(const invalid of [malformed,'/native/signin?'+nativeParams,'/connect/approve','/connect/authorize?client_id=wrong']){
  assert.ok(!(await post('/auth/start/google',{return_to:invalid},{cookie:ticket})).ok);
 }
 assert.equal((await post('/auth/start/google',{return_to:returnTo})).status,403);
 const unproved=await request(claudePath,{headers:{cookie:ticket+'; '+ticket}});
 assert.doesNotMatch(await unproved.text(),/action="\/auth\/start/);
 const approved=await authorize('start','true-returning-account',{cookie:ticket},returnTo);
 const missingTicket={cookie:approved.cookie.split('; ').find(c=>c.startsWith('__Host-rig-social-complete='))};
 assert.equal((await request('/auth/complete',{headers:missingTicket})).status,400);
 assert.equal(await count('rig_social_sessions'),0);
 const finish=await request('/auth/complete',{headers:approved});assert.equal(finish.status,303);
 assert.equal(finish.headers.get('location'),claudePath);
 assert.ok(finish.headers.getSetCookie().some(c=>c.startsWith('__Host-rig-social-pilot=;')&&c.includes('Max-Age=0')));
 const token=cookies(finish,'session');assert.ok(token);
 const conflict=await request('/auth/device',{headers:{cookie:token,'oai-authenticated-user-id':'another-person'}});
 assert.equal(conflict.status,503);assert.doesNotMatch(await conflict.text(),/rigFirstDevice|data-user=/);
 const directEntry=await request('/auth/device',{headers:{cookie:token}});
 assert.equal(directEntry.status,303);assert.equal(directEntry.headers.get('location'),'/auth/methods');
 const directMethods=await request('/auth/methods',{headers:{cookie:token}});
 assert.equal(directMethods.status,303);assert.equal(directMethods.headers.get('location'),'/');
 const session=await request('/api/session',{headers:{cookie:token}});assert.equal(session.status,200);
 const data=await session.json();assert.equal(data.userId,pilot);assert.equal(data.balanceCents,500);
 await verifyClaudeConsent({request,relay,db,formHeaders},finish.headers.get('location'),token,verifier);
 assert.equal(await count('rig_sites_identities'),1);assert.equal(await count('rig_ledger'),1);
 const html=await (await request('/',{headers:{cookie:token}})).text();
 assert.match(html,/rigPilotSignout/);assert.doesNotMatch(html,/id="rigDirectLogin"|action="\/auth\/start/);
 const signedOut=await post('/auth/signout',{return_to:'/',cleanup:'trial'},{cookie:token});
 assert.equal(signedOut.status,200);assert.equal((await request('/api/session',{headers:{cookie:token}})).status,401);
 const oldSessionEntry=await request('/auth/device',{headers:{cookie:token}});
 assert.equal(oldSessionEntry.status,303);assert.equal(oldSessionEntry.headers.get('location'),'/auth/methods');
 const next=await request('/auth/methods',{headers:{cookie:token}});
 assert.equal(next.status,303);assert.equal(next.headers.get('location'),'/signin-with-chatgpt?return_to=%2Fauth%2Fmethods');
});

test('a selected hosted tester with a pre-existing Google link can enroll a first passkey on the same account',async t=>{
 const pilot='u-bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',hosted='returning-customer';
 const settings={RIG_CONNECTOR_ENABLED:'pilot',RIG_SOCIAL_LOGIN_ENABLED:'pilot',RIG_SOCIAL_PILOT_USER_ID:pilot};
 const {db,request}=await studioFixture(t,{settings});
 const subjectHash=await sitesDigest(new TextEncoder().encode(project+'\0'+hosted));
 await db.prepare('INSERT INTO rig_sites_identities VALUES(?,?,?,?)').bind(project,subjectHash,pilot,Date.now()).run();
 const identity={siteId:project,provider:'google',issuer:'https://accounts.google.com',subject:'returning-google',
  protectedUserIds:['u-99999999-9999-4999-8999-999999999999'],pilotUserId:pilot};
 assert.equal((await beginSocialSession(db,{...identity,linkSubjectHash:subjectHash})).linked,true);
 const grant=await beginSocialSession(db,identity);
 const headers={'oai-authenticated-user-id':hosted};
 const cookie='__Host-rig-social-session='+grant.token;
 const before=await request('/api/session',{headers:{cookie}});
 assert.equal(before.status,200);assert.equal((await before.json()).userId,pilot);
 await enrollUsingDevicePage(request,headers,pilot);
 const ready=await request('/auth/device',{headers});
 assert.equal(ready.status,303);assert.equal(ready.headers.get('location'),'/auth/methods');
 const session=await request('/api/session',{headers:{cookie}});
 assert.equal(session.status,200);assert.equal((await session.json()).userId,pilot);
 assert.equal(await db.prepare('SELECT COUNT(*) FROM rig_social_identities').first('COUNT(*)'),1);
});
