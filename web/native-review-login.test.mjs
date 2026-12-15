import test from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {handleNativeSiteLogin} from './native-sites-login.mjs';
import {nativePkceChallenge,NATIVE_CALLBACK} from './native-auth.mjs';
import {createRigSitesApp} from './rig-sites-app.mjs';

const SITE='https://rig-motion-studio.shortcutcomputerguy.chatgpt.site';
const ENDPOINT='https://rig-api.shortcut-computerguy.workers.dev/api/native/auth/play-review';
const state='s'.repeat(43),challenge=await nativePkceChallenge('v'.repeat(43));
const username='play-review',credential='private-review-credential_'.padEnd(64,'q'),code='c'.repeat(43);
const env={RIG_SITES_PRODUCER_ORIGIN:SITE,RIG_SITES_BRIDGE_KEY:'a'.repeat(64)};
const readBytes=async(stream,max)=>{const value=new Uint8Array(await new Response(stream).arrayBuffer());if(value.length>max)throw Error('size');return value;};
const flow=()=>new URLSearchParams({flow:'app-link-v1',challenge,state});
const fields=()=>{const value=flow();value.set('username',username);value.set('credential',credential);return value;};
const get=()=>new Request(SITE+'/native/signin?'+flow());
const post=(body=fields(),headers={},path='/native/review-authorize')=>new Request(SITE+path,{method:'POST',headers:{origin:SITE,'sec-fetch-site':'same-origin','content-type':'application/x-www-form-urlencoded',...headers},body:String(body)});
const anonymous=async()=>null;
const run=(request,fetchImpl,context=anonymous)=>handleNativeSiteLogin(request,env,{context,readBytes,fetchImpl});
const issued=()=>Response.json({code,expiresAt:Date.now()+300000},{status:201});

test('the review form is a secondary closed disclosure only after actual private readiness',async()=>{
 const calls=[],response=await run(get(),async request=>{calls.push(request);return Response.json({enabled:true});});
 const html=await response.text();
 assert.equal(response.status,200);assert.equal(response.headers.get('referrer-policy'),'same-origin');
 assert.equal(response.headers.get('cache-control'),'private, no-store');
 assert.match(response.headers.get('content-security-policy'),/form-action 'self'/);
 assert.ok(html.indexOf('>Aanmelden</a>')<html.indexOf('<summary>Google Play review</summary>'));
 assert.match(html,/<details class="review-signin" lang="en">/);assert.doesNotMatch(html,/<details[^>]*\bopen(?:[\s=>])/);
 assert.match(html,/<form method="post" action="\/native\/review-authorize">/);
 for(const [name,value]of flow())assert.ok(html.includes('name="'+name+'" value="'+value+'"'));
 assert.match(html,/<input type="password" name="credential"/);assert.doesNotMatch(html,/name="(?:redirect|userId|role)"/);
 assert.ok(!html.includes(credential)&&!html.includes(username));
 assert.equal(calls.length,1);assert.equal(calls[0].url,ENDPOINT);assert.equal(calls[0].method,'GET');
 assert.equal(calls[0].headers.get('origin'),null);assert.equal(calls[0].headers.get('authorization'),null);
 assert.equal(calls[0].credentials,'omit');assert.equal(calls[0].redirect,'error');assert.equal(calls[0].referrerPolicy,'no-referrer');
});

for(const [name,reply]of [
 ['disabled',()=>Response.json({enabled:false})],
 ['malformed',()=>Response.json({enabled:true,username})],
 ['non-json',()=>new Response('{"enabled":true}',{headers:{'content-type':'text/plain'}})],
 ['oversized',()=>new Response(' '.repeat(2049),{headers:{'content-type':'application/json'}})],
 ['unavailable',()=>Response.json({error:'private detail'},{status:503})],
 ['redirect',()=>new Response(null,{status:302,headers:{location:'https://attacker.invalid'}})],
 ['offline',()=>{throw Error('offline');}]
])test(`review ${name} leaves the existing real ChatGPT sign-in usable without an inert review control`,async()=>{
 const response=await run(get(),reply),html=await response.text();
 assert.equal(response.status,200);assert.match(html,/>Aanmelden<\/a>/);
 assert.doesNotMatch(html,/Google Play review|review-authorize|private detail/);
});

test('review access stays available alongside an existing ChatGPT session',async()=>{
 const response=await run(get(),async()=>Response.json({enabled:true}),async()=>({userId:'u-aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',session:{mode:'live'}})),html=await response.text();
 assert.equal(response.status,200);assert.match(html,/Google Play review/);assert.match(html,/Doorgaan op je telefoon/);
});

for(const review of [false,true])test(`an account-check outage preserves one explicit app retry without claiming sign-out (review ${review})`,async()=>{
 const original=get(),privateError='private backend failure <secret>',response=await run(original,async()=>Response.json({enabled:review}),async()=>{throw Error(privateError);});
 const html=await response.text(),dom=new JSDOM(html,{url:original.url});
 try{
  const {document}=dom.window,actions=[...document.querySelectorAll('a')];
  assert.equal(response.status,503);assert.equal(response.headers.get('cache-control'),'private, no-store');
  assert.equal(response.headers.get('referrer-policy'),review?'same-origin':'no-referrer');
  assert.match(html,/RIG kan je aanmelding tijdelijk niet controleren/);
  assert.equal(actions.length,1);assert.equal(actions[0].textContent,'Opnieuw controleren');assert.equal(actions[0].href,original.url);
  assert.equal(document.querySelector('.review-signin')!==null,review);
  if(review){assert.equal(document.querySelector('.review-signin').open,false);assert.equal(document.querySelector('form').getAttribute('action'),'/native/review-authorize');}
  assert.doesNotMatch(html,/>Aanmelden<\/a>|signin-with-chatgpt|Doorgaan op je telefoon|http-equiv|<script|native\/callback/i);
  assert.ok(!html.includes(privateError));assert.equal(document.querySelector('.account-reference'),null);
 }finally{dom.window.close();}
});

test('following the outage retry rechecks the same PKCE transaction and requires separate authorization before returning to RIG',async()=>{
 const original=get(),userId='u-aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',authorizations=[];let checks=0;
 const context=async()=>{
  if(++checks===1)throw Error('temporary private failure');
  return {userId,session:{mode:'live'},request:async(path,options)=>{authorizations.push({path,options});return issued();}};
 };
 const fetchImpl=async()=>Response.json({enabled:true});
 const failed=await run(original,fetchImpl,context),failedDom=new JSDOM(await failed.text(),{url:original.url});
 let retry;
 try{retry=new Request(failedDom.window.document.querySelector('a').href);}finally{failedDom.window.close();}
 assert.equal(checks,1);assert.equal(authorizations.length,0);assert.equal(retry.method,'GET');assert.equal(retry.url,original.url);
 const recovered=await run(retry,fetchImpl,context),recoveredDom=new JSDOM(await recovered.text(),{url:retry.url});
 try{
  assert.equal(recovered.status,200);assert.equal(checks,2);assert.equal(authorizations.length,0);
  const {document,FormData}=recoveredDom.window,form=document.querySelector('form[action="/native/authorize"]');
  assert.ok(form);assert.equal(document.querySelector('a'),null);assert.match(document.body.textContent,/Doorgaan op je telefoon/);
  const body=new URLSearchParams(new FormData(form));assert.deepEqual([...body].filter(([key])=>key!=='consent'),[...flow()]);
  assert.match(body.get('consent'),/^\d{13}\.[a-f0-9]{64}$/);
  assert.equal(document.querySelector('form[action="/native/review-authorize"] input[name="consent"]'),null);
  const authorized=await run(post(body,{},form.getAttribute('action')),fetchImpl,context),html=await authorized.text();
  assert.equal(authorized.status,200);assert.equal(checks,3);assert.equal(authorizations.length,1);
  assert.equal(authorizations[0].path,'/api/internal/native-auth/authorize');assert.deepEqual(JSON.parse(authorizations[0].options.body),{challenge});
  assert.ok(html.includes(NATIVE_CALLBACK+'?code='+code+'&amp;state='+state));assert.doesNotMatch(html,/accessToken|refreshToken|rig_native_/);
 }finally{recoveredDom.window.close();}
});

test('an expired ChatGPT session is treated as anonymous only after the explicit retry returns no account',async()=>{
 const original=get();let checks=0;
 const context=async()=>{if(++checks===1)throw Error('temporary private failure');return null;};
 const fetchImpl=async()=>Response.json({enabled:false});
 const failed=await run(original,fetchImpl,context),failedDom=new JSDOM(await failed.text(),{url:original.url});
 let retry;
 try{retry=new Request(failedDom.window.document.querySelector('a').href);}finally{failedDom.window.close();}
 const expired=await run(retry,fetchImpl,context),dom=new JSDOM(await expired.text(),{url:retry.url});
 try{
  assert.equal(checks,2);assert.equal(expired.status,200);
  const links=[...dom.window.document.querySelectorAll('a')];assert.equal(links.length,1);assert.equal(links[0].textContent,'Aanmelden');
  const signin=new URL(links[0].href);assert.equal(signin.origin,SITE);assert.equal(signin.pathname,'/signin-with-chatgpt');
  assert.equal(signin.searchParams.get('return_to'),new URL(original.url).pathname+new URL(original.url).search);
  assert.equal(dom.window.document.querySelector('form'),null);assert.doesNotMatch(dom.window.document.body.textContent,/Doorgaan op je telefoon|Accountreferentie/);
 }finally{dom.window.close();}
});

test('review sign-in keeps the original app transaction and sends credentials only in the fixed server POST body',async()=>{
 const calls=[],response=await run(post(fields(),{cookie:'owner-cookie=do-not-forward',authorization:'Bearer do-not-forward'}),async request=>{
  calls.push(request);assert.equal(request.url,ENDPOINT);assert.equal(request.method,'POST');
  assert.equal(request.headers.get('content-type'),'application/json');
  for(const name of ['origin','cookie','authorization','x-rig-sites-subject'])assert.equal(request.headers.get(name),null);
  assert.equal(request.credentials,'omit');assert.equal(request.redirect,'error');assert.equal(request.referrerPolicy,'no-referrer');
  assert.deepEqual(await request.json(),{username,credential,challenge});
  return issued();
 },async()=>assert.fail('RIG review must not require or impersonate a ChatGPT account'));
 const html=await response.text();
 assert.equal(calls.length,1);assert.equal(response.status,200);assert.equal(response.headers.get('referrer-policy'),'no-referrer');
 assert.ok(html.includes(NATIVE_CALLBACK+'?code='+code+'&amp;state='+state));
 assert.ok(!html.includes(username)&&!html.includes(credential)&&!html.includes(challenge));
 assert.doesNotMatch(html,/accessToken|rig_native_|refreshToken|<script/);
});

test('review writes reject cross-site, opaque or missing Origin before contacting the backend',async()=>{
 for(const headers of [{origin:'https://attacker.invalid'},{origin:'null'},{origin:''},{'sec-fetch-site':'cross-site'},{'sec-fetch-site':'same-site'},{'content-type':'application/json'}]){
  const response=await run(post(fields(),headers),async()=>assert.fail('Unsafe request reached backend'));
  assert.equal(response.status,400);assert.ok(!(await response.text()).includes(credential));
 }
});

test('review writes accept only one bounded copy of the exact credential and flow fields',async()=>{
 const bodies=[];
 for(const name of ['username','credential','challenge','state','flow']){const duplicate=fields();duplicate.append(name,duplicate.get(name));bodies.push(duplicate);}
 for(const name of ['userId','role','redirect']){const extra=fields();extra.set(name,'attacker');bodies.push(extra);}
 for(const [name,value]of [['username','<img>'],['username','a'.repeat(81)],['credential','short'],['credential','q'.repeat(129)],['credential','q'.repeat(43)+'\n'],['challenge','short'],['state','short']]){const invalid=fields();invalid.set(name,value);bodies.push(invalid);}
 for(const name of ['username','credential','state']){const missing=fields();missing.delete(name);bodies.push(missing);}
 bodies.push(String(fields())+'&padding='+'x'.repeat(1024));
 for(const body of bodies)assert.equal((await run(post(body),async()=>assert.fail('Malformed form reached backend'))).status,400);
 assert.equal((await run(post(fields(),{},'/native/review-authorize?redirect=bad'),async()=>assert.fail('Query reached backend'))).status,400);
 assert.equal((await run(new Request(SITE+'/native/review-authorize'),async()=>assert.fail('GET reached backend'))).status,400);
});

for(const status of [401,403,429,500,503])test(`review backend rejection ${status} cannot reflect credentials, private errors or a callback`,async()=>{
 const response=await run(post(),async()=>Response.json({error:credential,username,code},{status})),html=await response.text();
 assert.equal(response.status,[401,429].includes(status)?status:503);
 assert.ok(!html.includes(credential)&&!html.includes(username)&&!html.includes(code));
 assert.doesNotMatch(html,/native\/callback|review-authorize/);
 assert.equal(response.headers.get('referrer-policy'),'no-referrer');
});

for(const value of [
 {code:'short',expiresAt:Date.now()+300000},
 {code,expiresAt:0},
 {code,expiresAt:Date.now()+3600000},
 {code,expiresAt:Date.now()+300000,accessToken:'rig_native_not_for_html'}
])test('review callback rejects a malformed, expired or overprivileged backend response',async()=>{
 const response=await run(post(),async()=>Response.json(value,{status:201}));
 assert.equal(response.status,503);assert.doesNotMatch(await response.text(),/native\/callback|rig_native_not_for_html/);
});

test('network failures never return submitted reviewer credentials',async()=>{
 const response=await run(post(),async()=>{throw Error(credential);});
 assert.equal(response.status,503);assert.ok(!(await response.text()).includes(credential));
});

test('the actual Sites dispatcher connects reviewer readiness and authorization without a ChatGPT identity',async()=>{
 const calls=[];
 const app=createRigSitesApp({uiFiles:{},fetchImpl:async request=>{
  calls.push(request);assert.equal(request.url,ENDPOINT);
  if(request.method==='GET')return Response.json({enabled:true});
  assert.deepEqual(await request.json(),{username,credential,challenge});return issued();
 }});
 const signin=await app.fetch(get(),env);
 assert.equal(signin.status,200);assert.match(await signin.text(),/Google Play review/);
 const finish=await app.fetch(post(),env);
 assert.equal(finish.status,200);assert.ok((await finish.text()).includes(NATIVE_CALLBACK+'?code='+code+'&amp;state='+state));
 assert.deepEqual(calls.map(request=>request.method),['GET','POST']);
 for(const request of calls)for(const name of ['origin','authorization','cookie','x-rig-sites-signature'])assert.equal(request.headers.get(name),null);
 const before=calls.length;
 assert.equal((await app.fetch(post(fields(),{origin:'https://attacker.invalid'}),env)).status,400);
 assert.equal((await app.fetch(new Request('https://attacker.invalid/native/signin?'+flow()),env)).status,403);
 assert.equal(calls.length,before);
});


test('native sign-in shows only the stable account reference supplied by its authenticated live context',async()=>{
 const userId='u-aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',other='u-bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
 const response=await run(get(),async()=>Response.json({enabled:false}),async()=>({userId,session:{mode:'live'}})),html=await response.text();
 assert.equal(response.status,200);assert.match(html,/<code class="account-reference">RIG-AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA<\/code>/);assert.match(html,/user-select:all/);assert.doesNotMatch(html,/rig_native_|accessToken|refreshToken/);
 const injected=get();const url=new URL(injected.url);url.searchParams.set('userId',other);const rejected=await run(new Request(url),async()=>assert.fail('Malformed flow must not fetch readiness'),async()=>({userId:other,session:{mode:'live'}}));
 assert.equal(rejected.status,400);assert.ok(!(await rejected.text()).includes(other));
});

for(const context of [anonymous,async()=>({userId:'u-aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',session:{mode:'test'}}),async()=>({userId:'<script>private</script>',session:{mode:'live'}})])test('anonymous, non-production and malformed contexts cannot expose an account reference',async()=>{
 const response=await run(get(),async()=>Response.json({enabled:false}),context),html=await response.text();
 assert.equal(response.status,200);assert.doesNotMatch(html,/<code class="account-reference">|RIG-AAAAAAAA|<script>private/);
});

test('review authorization never inherits the currently signed-in personal account reference',async()=>{
 const personal='u-aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
 const response=await run(post(),async()=>issued(),async()=>({userId:personal,session:{mode:'live'}})),html=await response.text();
 assert.equal(response.status,200);assert.ok(html.includes(NATIVE_CALLBACK+'?code='+code+'&amp;state='+state));assert.doesNotMatch(html,/<code class="account-reference">|RIG-AAAAAAAA|u-aaaaaaaa/);
});
