import test from 'node:test';
import assert from 'node:assert/strict';
import {handleNativeSiteLogin} from './native-sites-login.mjs';
import {nativePkceChallenge,NATIVE_CALLBACK} from './native-auth.mjs';
import {createRigSitesApp} from './rig-sites-app.mjs';

const SITE='https://rig-motion-studio.shortcutcomputerguy.chatgpt.site';
const ENDPOINT='https://rig-api.shortcut-computerguy.workers.dev/api/native/auth/play-review';
const state='s'.repeat(43),challenge=await nativePkceChallenge('v'.repeat(43));
const username='play-review',credential='private-review-credential_'.padEnd(64,'q'),code='c'.repeat(43);
const env={RIG_SITES_PRODUCER_ORIGIN:SITE};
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
 assert.ok(html.indexOf('Inloggen met ChatGPT')<html.indexOf('<summary>Google Play review</summary>'));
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
 assert.equal(response.status,200);assert.match(html,/Inloggen met ChatGPT/);
 assert.doesNotMatch(html,/Google Play review|review-authorize|private detail/);
});

test('review access stays available independently of a ChatGPT context outage or an existing ChatGPT session',async()=>{
 for(const context of [async()=>{throw Error('platform unavailable');},async()=>({session:{mode:'live'}})]){
  const response=await run(get(),async()=>Response.json({enabled:true}),context),html=await response.text();
  assert.equal(response.status,200);assert.match(html,/Google Play review/);
 }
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
