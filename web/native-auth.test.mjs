import test from 'node:test';
import {JSDOM} from 'jsdom';
import assert from 'node:assert/strict';
import {handleNativeSiteLogin} from './native-sites-login.mjs';
import {nativeApiPath,nativePath} from './native-api.mjs';
import {sitesPath} from './sites-bridge-protocol.mjs';
import {nativePkceChallenge,NATIVE_CALLBACK} from './native-auth.mjs';
import {passkeyOrigin,nativeTransportEnvironment,configuredAndroidOrigin} from './native-passkey.mjs';
const SITE='https://rig-motion-studio.shortcutcomputerguy.chatgpt.site',state='s'.repeat(43),challenge=await nativePkceChallenge('v'.repeat(43)),query='?flow=app-link-v1&challenge='+challenge+'&state='+state;
const readBytes=async(stream,max)=>{const value=new Uint8Array(await new Response(stream).arrayBuffer());if(value.length>max)throw Error('size');return value;};
const env={RIG_SITES_PRODUCER_ORIGIN:SITE,RIG_SITES_BRIDGE_KEY:'a'.repeat(64)};
const first='u-11111111-1111-4111-8111-111111111111',second='u-22222222-2222-4222-8222-222222222222';
function consentFields(html) {
 const dom=new JSDOM(html);
 try {
  const form=dom.window.document.querySelector('form[action="/native/authorize"]');
  assert.ok(form);
  const fields=new URLSearchParams(new dom.window.FormData(form));
  assert.deepEqual([...fields.keys()],['flow','challenge','state','consent']);
  return fields;
 } finally { dom.window.close(); }
}
const req=(path,body,headers={})=>new Request(SITE+path,{method:body===undefined?'GET':'POST',headers:body===undefined?headers:{origin:SITE,'content-type':'application/x-www-form-urlencoded',...headers},...(body===undefined?{}:{body})});

test('native browser login preserves PKCE/state through platform login and requires explicit same-origin consent',async()=>{
 assert.equal(NATIVE_CALLBACK,SITE+'/native/callback');
 const anonymous=await handleNativeSiteLogin(req('/native/signin'+query),env,{context:async()=>null,readBytes}),html=await anonymous.text();assert.match(html,/>Aanmelden<\/a>/);assert.doesNotMatch(html,/met ChatGPT/);assert.ok(html.includes(encodeURIComponent('/native/signin'+query)));assert.equal(anonymous.headers.get('cache-control'),'private, no-store');assert.match(anonymous.headers.get('content-security-policy'),/frame-ancestors 'none'/);
 const calls=[],context=async()=>({userId:first,session:{mode:'live'},request:async(path,options)=>{calls.push({path,options});return Response.json({code:'c'.repeat(43),expiresAt:Date.now()+300000},{status:201});}});
 const consent=await handleNativeSiteLogin(req('/native/signin'+query),env,{context,readBytes});const htmlForm=await consent.text();assert.match(htmlForm,/Doorgaan op je telefoon/);assert.equal(calls.length,0);assert.equal(consent.headers.get('referrer-policy'),'same-origin');assert.match(consent.headers.get('content-security-policy'),/form-action 'self'/);
 const finish=await handleNativeSiteLogin(req('/native/authorize',consentFields(htmlForm)),env,{context,readBytes}),body=await finish.text();assert.equal(finish.headers.get('referrer-policy'),'no-referrer');assert.match(body,/Open RIG/);assert.ok(body.includes(NATIVE_CALLBACK+'?code='+'c'.repeat(43)+'&amp;state='+state));assert.doesNotMatch(body,/accessToken|refreshToken|rig_native_/);assert.equal(calls[0].path,'/api/internal/native-auth/authorize');assert.deepEqual(JSON.parse(calls[0].options.body),{challenge});
 assert.equal((await handleNativeSiteLogin(req('/native/authorize',consentFields(htmlForm),{origin:'https://attacker.invalid'}),env,{context,readBytes})).status,400);assert.equal(calls.length,1);
 assert.equal((await handleNativeSiteLogin(req('/native/authorize',consentFields(htmlForm),{origin:'null'}),env,{context,readBytes})).status,400);assert.equal(calls.length,1);
});

test('switching accounts after viewing consent requires a new explicit approval for the newly displayed account',async()=>{
 let active=first;
 const issued=[];
 const context=async()=>{
  const userId=active;
  return userId && {userId,session:{mode:'live'},request:async(path,options)=>{
   issued.push([userId,path,JSON.parse(options.body)]);
   return Response.json({code:'c'.repeat(43)},{status:201});
  }};
 };
 const run=request=>handleNativeSiteLogin(request,env,{context,readBytes});
 const page=await (await run(req('/native/signin'+query))).text();
 assert.ok(page.includes('RIG-'+first.slice(2)));
 const fields=consentFields(page);
 assert.ok(!String(fields).includes(first));
 for(const [lang,message] of [['nl','Controleer het account'],['en','Check your account'],['fr','Vérifiez le compte']]){
  active=second;
  const blocked=await run(req('/native/authorize',fields,{'accept-language':lang}));
  assert.equal(blocked.status,409);
  assert.equal(blocked.headers.get('cache-control'),'private, no-store');
  const html=await blocked.text();
  assert.ok(html.includes(message));
  assert.doesNotMatch(html,/native\/callback|<form|rig_native_|RIG-22222222|RIG-11111111/);
  assert.ok(!html.includes(fields.get('consent')));
  const retry=JSDOM.fragment(html).querySelector('a');
  assert.equal(retry.getAttribute('href'),'/native/signin'+query);
 }
 active=null;
 assert.equal((await run(req('/native/authorize',fields))).status,409);
 active=second;
 const newPage=await (await run(req('/native/signin'+query))).text();
 assert.ok(newPage.includes('RIG-'+second.slice(2)));
 const newFields=consentFields(newPage);
 assert.notEqual(newFields.get('consent'),fields.get('consent'));
 assert.deepEqual(issued,[]);
 const result=await run(req('/native/authorize',newFields));
 assert.equal(result.status,200);
 const html=await result.text();
 assert.ok(html.includes(NATIVE_CALLBACK+'?code='+'c'.repeat(43)+'&amp;state='+state));
 assert.ok(!html.includes(newFields.get('consent')));
 assert.deepEqual(issued,[[second,'/api/internal/native-auth/authorize',{challenge}]]);
});

test('approval binds the challenge, state and active signer and expires even within the same account',async t=>{
 let now=Date.now();
 t.mock.method(Date,'now',()=>now);
 let issued=0;
 const context=async()=>({userId:first,session:{mode:'live'},request:async()=>{issued++;return Response.json({code:'c'.repeat(43)})}});
 const run=(request,settings=env)=>handleNativeSiteLogin(request,settings,{context,readBytes});
 const fields=consentFields(await (await run(req('/native/signin'+query))).text());
 for(const [key,value] of [['challenge','x'.repeat(43)],['state','x'.repeat(43)],['consent',now+'.'+'0'.repeat(64)],['consent','wrong']]){
  const changed=new URLSearchParams(fields);
  changed.set(key,value);
  assert.equal((await run(req('/native/authorize',changed))).status,409);
 }
 const duplicate=new URLSearchParams(fields);
 duplicate.append('consent',fields.get('consent'));
 assert.equal((await run(req('/native/authorize',duplicate))).status,400);
 assert.equal((await run(req('/native/authorize',query.slice(1)))).status,409);
 assert.equal((await run(req('/native/authorize',fields),{...env,RIG_SITES_BRIDGE_KEY:'b'.repeat(64)})).status,409);
 assert.equal((await run(req('/native/authorize',fields),{...env,RIG_PRODUCTION_PAYMENTS_ENABLED:'yes'})).status,503);
 now+=15*60*1000;
 assert.equal((await run(req('/native/authorize',fields))).status,409);
 assert.equal(issued,0);
});

test('native login rejects redirect substitution, duplicate parameters, cross-site writes and malformed bodies',async()=>{
 let calls=0;const context=async()=>{calls++;return {session:{mode:'live'}};};
 for(const path of ['/native/signin'+query+'&redirect=https://attacker.invalid','/native/signin'+query+'&state=other','/native/signin?flow=app-link-v1&challenge=no&state='+state,'/native/signin?flow=app-link-v1&challenge='+challenge+'&state=short'])assert.equal((await handleNativeSiteLogin(req(path),env,{context,readBytes})).status,400);
 assert.equal((await handleNativeSiteLogin(req('/native/authorize','flow=app-link-v1&challenge='+challenge+'&state='+state,{'sec-fetch-site':'cross-site'}),env,{context,readBytes})).status,400);
 assert.equal((await handleNativeSiteLogin(req('/native/authorize','flow=app-link-v1&challenge='+challenge+'&state='+state+'&userId=victim'),env,{context,readBytes})).status,400);assert.equal(calls,0);
});

test('native path mapping has no financial administration, Mollie, callback or arbitrary query surface',()=>{
 assert.equal(nativePath('/api/native/auth/exchange','POST'),true);assert.equal(nativePath('/api/native/auth/logout','POST'),true);assert.equal(nativePath('/api/native/auth/exchange?redirect=bad','POST'),false);
 for(const path of ['/api/native/payments/create','/api/native/owner/finance','/api/native/owner/users','/api/native/internal/account-activity','/api/native/chatgpt/quote-approvals','/api/native/session?userId=other','/api/native/owner/security/registration/options','/api/native/../../owner/finance'])assert.equal(nativeApiPath(path,'POST'),null,path);
 assert.equal(nativeApiPath('/api/native/session','GET'),'/api/session');assert.equal(nativeApiPath('/api/native/owner/security','GET'),'/api/owner/security');assert.equal(nativeApiPath('/api/native/owner/security/verification/options','POST'),'/api/owner/security/verification/options');
 const pairPath='/api/video-config?referencePair=1';
 const nativePair='/api/native/video-config?referencePair=1';
 assert.equal(sitesPath(pairPath,'GET'),true);
 assert.equal(nativeApiPath(nativePair,'GET'),pairPath);
 for(const [suffix,method] of [['','POST'],['&unexpected=1','GET'],['&referencePair=1','GET']]){
  assert.equal(sitesPath(pairPath+suffix,method),false);
  assert.equal(nativeApiPath(nativePair+suffix,method),null);
 }
 const intent='/api/native/generation-intents/rigchatgpt_12345678-1234-4123-8123-123456789abc/reconcile';assert.equal(nativeApiPath(intent,'POST'),intent.replace('/api/native/','/api/'));assert.equal(nativeApiPath(intent+'?userId=other','POST'),null);assert.equal(nativeApiPath(intent,'GET'),null);
});

test('only an internal native capability enables exactly the configured signing certificate',()=>{
 const fingerprint=Array(32).fill('BA').join(':'),config={RIG_NATIVE_ANDROID_SIGNING_SHA256:fingerprint};
 assert.equal(passkeyOrigin(config,SITE),SITE);assert.equal(passkeyOrigin({...config,nativeTransport:true,expectedOrigin:'https://attacker.invalid'},SITE),SITE);
 assert.equal(passkeyOrigin(nativeTransportEnvironment({}),SITE),null);const origin=configuredAndroidOrigin(config);assert.equal(origin,'android:apk-key-hash:'+Buffer.alloc(32,0xba).toString('base64url'));assert.equal(passkeyOrigin(nativeTransportEnvironment(config),SITE),origin);assert.equal(configuredAndroidOrigin({RIG_NATIVE_ANDROID_SIGNING_SHA256:'attacker'}),null);
});

test('legacy Android login shows update instructions before acquiring any account context',async()=>{
 const context=async()=>assert.fail('Legacy requests must not reach account context');
 const legacy='challenge='+challenge+'&state='+state;
 for(const request of [req('/native/signin?'+legacy),req('/native/authorize',legacy)]){
  const response=await handleNativeSiteLogin(request,env,{context,readBytes});
  assert.equal(response.status,409);
  assert.match(await response.text(),/Update de RIG-app/);
 }
});

test('browser callback explains recovery without reflecting callback parameters',async()=>{
 const code='c'.repeat(43);
 const response=await handleNativeSiteLogin(req('/native/callback?code='+code+'&state='+state),env);
 assert.equal(response.status,200);
 assert.equal(response.headers.get('cache-control'),'private, no-store');
 assert.equal(response.headers.get('referrer-policy'),'no-referrer');
 const html=await response.text();
 assert.match(html,/Ondersteunde links openen/);
 assert.ok(!html.includes(code)&&!html.includes(state));
});
