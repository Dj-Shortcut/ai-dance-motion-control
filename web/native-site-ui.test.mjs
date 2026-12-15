import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {JSDOM} from 'jsdom';
import {createNativeSiteAuth} from './frontend/multiuser/native-site-auth.mjs';
import {renderStudioSocialLogin} from './social-login-ui.mjs';
import {startNativeSiteApp} from './frontend/multiuser/native-site-boot.mjs';
import {mountStartPhoto} from './frontend/multiuser/start-photo.mjs';
import {prepareGuardedBinding} from './frontend/multiuser/guarded-binding.mjs';
import {installCustomerVerificationStub} from './customer-security-ui-test-helper.mjs';
const html=readFileSync(new URL('./frontend/multiuser/index.html',import.meta.url),'utf8');
const generation=readFileSync(new URL('./frontend/multiuser/generation-ui.js',import.meta.url),'utf8');
const payments=readFileSync(new URL('./frontend/multiuser/payments.js',import.meta.url),'utf8');
const alice='u-aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',bob='u-bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const waitFor=async fn=>{for(let i=0;i<100;i++){if(fn())return;await new Promise(resolve=>setTimeout(resolve,5));}throw Error('UI did not settle');};
const deferred=()=>{let resolve;const promise=new Promise(r=>{resolve=r});return {promise,resolve};};
function page(url='https://rig.example.chatgpt.site/',source=html){
 const dom=new JSDOM(source,{url,runScripts:'outside-only'}),w=dom.window;
 installCustomerVerificationStub(w);
 for(const dialog of w.document.querySelectorAll('dialog')){dialog.showModal=function(){this.open=true;};dialog.close=function(){this.open=false;};}
 return {dom,w,d:w.document};
}
test('native Site session supplies identity and binds API calls without a provider token',async()=>{
 const {dom,w}=page(),calls=[];
 const auth=createNativeSiteAuth({browser:w,fetchImpl:async(url,init)=>{calls.push([url,init]);return new URL(url).pathname==='/api/session'?Response.json({userId:alice}):Response.json({ok:true});}});
 try{
  assert.equal(await auth.currentSession(),true);assert.equal(await auth.sessionSubject(),alice);
  const response=await auth.api('/api/generation-quotes',{method:'POST',headers:{authorization:'Bearer forged','x-rig-expected-user':bob},body:'{}'},alice);
  assert.equal(response.status,200);
  const [,init]=calls.find(([url])=>url.endsWith('/api/generation-quotes'));
  assert.equal(init.headers.get('x-rig-expected-user'),alice);assert.equal(init.headers.get('authorization'),null);assert.equal(init.credentials,'same-origin');assert.equal(init.redirect,'error');
  const count=calls.length;
  for(const path of ['https://evil.test/api/session','/api/../private','/api/session#secret','/api/payments/webhook'])await assert.rejects(auth.api(path),/Ongeldige/);
  assert.equal(calls.length,count);assert.equal(calls.some(([url])=>/supabase|google|auth-config/.test(url)),false);
 }finally{auth.dispose();dom.window.close();}
});
test('native Studio starts with four fresh session reads and watches the first verified account',async()=>{
 const {dom,w,d}=page(),reads=[];
 let watching=false,atOpen;
 w.setInterval=()=>{watching=true;return 1;};w.clearInterval=()=>{watching=false;};
 const auth=createNativeSiteAuth({browser:w,fetchImpl:async(url,init)=>{
  if(new URL(url).pathname!=='/api/session')return Response.json({enabled:false});
  reads.push([init.method,init.cache,watching]);
  return Response.json({userId:alice});
 }});
 const app=await startNativeSiteApp({window:w,auth,loadScript:async()=>{atOpen??=reads.slice();}});
 try{
  assert.deepEqual(atOpen,[false,true,true,true].map(watched=>['GET','no-store',watched]));
  assert.equal(app.binding.userId,alice);assert.equal(d.querySelector('#rigStudio').hidden,false);
  assert.equal(reads.length,6,'the subsequent video config read still verifies before and after');
 }finally{app.dispose();dom.window.close();}
});

for(const at of [1,2,3,4])for(const failure of [401,403,409,503,...(at===1?[]:['switch'])]){
 test(`native startup stops at session read ${at} on ${failure}`,async()=>{
  const {dom,w,d}=page();let attempts=0,loads=0,watching=false,other=0;
  w.setInterval=()=>{watching=true;return 1;};w.clearInterval=()=>{watching=false;};
  const auth=createNativeSiteAuth({browser:w,fetchImpl:async url=>{
   if(new URL(url).pathname!=='/api/session'){other++;return Response.json({enabled:false});}
   if(++attempts!==at)return Response.json({userId:alice});
   if(failure==='switch')return Response.json({userId:bob});
   return Response.json(failure===409?{code:'session_conflict'}:{},{status:failure});
  }});
  const app=await startNativeSiteApp({window:w,auth,loadScript:async()=>{loads++;}});
  try{
   assert.equal(attempts,at);assert.equal(watching,false);assert.equal(other,0);assert.equal(loads,0);
   assert.equal(app.binding,undefined);assert.equal(w.rigRequest,undefined);
   assert.equal(d.querySelector('#rigStudio').hidden,true);assert.equal(d.querySelector('#authGate').hidden,false);
   const label=d.querySelector('#authStatus').textContent,login=d.querySelector('#authLogin');
   if(failure===503){assert.match(label,/momenteel niet beschikbaar/);assert.equal(login.hidden,true);}
   else if(failure===409){assert.match(label,/twee RIG-accounts/);assert.equal(login.getAttribute('href'),'/auth/signout');}
   else {assert.equal(login.hidden,false);assert.match(label,at===1?/Meld je aan om RIG te gebruiken/:/aanmelding is gewijzigd/);}
  }finally{app.dispose();dom.window.close();}
 });
}

test('native account changes abort the bound UI and cannot authorize a write as another user',async()=>{
 const {dom,w,d}=page(),gate=deferred(),reached=deferred();let user=alice,writes=0,ended=0;
 const auth=createNativeSiteAuth({browser:w,fetchImpl:async(url)=>{if(new URL(url).pathname==='/api/session')return Response.json({userId:user});writes++;reached.resolve();return gate.promise;}});
 const {binding,stop}=await prepareGuardedBinding({auth,browser:w,onChanged:()=>{ended++;}});
 try{
  const pending=binding.request('/api/generation-quotes',{method:'POST',body:'{}'}),rejected=assert.rejects(pending,/aanmelding/);
  await reached.promise;user=bob;gate.resolve(Response.json({id:'old-private-quote'}));await rejected;
  assert.equal(binding.isActive(),false);assert.equal(ended,1);assert.equal(d.getElementById('rigStudio').hidden,true);
  await assert.rejects(auth.api('/api/generations',{method:'POST',body:'{}'},alice),/aanmelding/);assert.equal(writes,1);
 }finally{stop();binding.dispose();auth.dispose();dom.window.close();}
});

for(const failure of ['503','unknown409','network','timeout'])test(`a native session watcher ${failure} pauses requests without discarding the recoverable studio`,async()=>{
 const {dom,w,d}=page();let sessionState='ok',sessionReads=0,writes=0,disposed=0,tick;
 w.setInterval=fn=>{tick=fn;return 1;};w.clearInterval=()=>{};w.rigGenerationDispose=()=>{disposed++;};
 const media={image:{blob:new Blob(['local portrait'])},video:{blob:new Blob(['local selected clip'])}};w.rigPreparedMedia=()=>media;
 const auth=createNativeSiteAuth({browser:w,fetchImpl:async(url,init)=>{
  const path=new URL(url).pathname;
  if(path==='/api/session'){sessionReads++;if(sessionState==='network')throw TypeError('Offline');if(sessionState==='timeout')throw new DOMException('Timed out','TimeoutError');if(sessionState==='503')return Response.json({error:'Temporary failure'},{status:503});if(sessionState==='unknown409')return Response.json({code:'unrelated_conflict'},{status:409});return Response.json({userId:alice});}
  if(path==='/api/video-config?referencePair=1')return Response.json({enabled:false});
  if(init.method==='POST')writes++;return Response.json({id:'owned-response'});
 }});
 const app=await startNativeSiteApp({window:w,auth,loadScript:async()=>{}});
 try{
  app.binding.scopedStorage.setItem('rig-generation-pending',JSON.stringify({quoteId:'accepted-quote',idempotencyKey:'accepted-intent'}));const pending=app.binding.scopedStorage.getItem('rig-generation-pending');
  sessionState=failure;const before=sessionReads;if(failure==='timeout')tick();else w.dispatchEvent(new w.Event(failure==='503'?'focus':'pageshow'));await waitFor(()=>sessionReads>before);await new Promise(resolve=>setTimeout(resolve,0));
  assert.equal(app.binding.isActive(),true);assert.equal(d.getElementById('rigStudio').hidden,false);assert.equal(d.getElementById('authGate').hidden,true);assert.equal(disposed,0);assert.equal(w.rigPreparedMedia(),media);assert.equal(app.binding.scopedStorage.getItem('rig-generation-pending'),pending);
  await assert.rejects(app.binding.request('/api/generations',{method:'POST',body:'{}'}));assert.equal(writes,0,'an unverified session cannot dispatch a write');
  sessionState='ok';const response=await app.binding.request('/api/generation-quotes',{method:'POST',body:'{}'});assert.equal(response.status,200);assert.equal(writes,1);assert.equal(app.binding.isActive(),true);assert.equal(disposed,0,'same-account recovery does not require sign-in or discard local files');
 }finally{app.dispose();dom.window.close();}
});

for(const status of [401,403])test(`a definitive native session ${status} still ends the binding and clears private UI`,async()=>{
 const {dom,w,d}=page();let endedStatus=null,disposed=0;w.rigGenerationDispose=()=>{disposed++;};
 const auth=createNativeSiteAuth({browser:w,fetchImpl:async url=>new URL(url).pathname==='/api/session'?endedStatus?Response.json({error:'Signed out'},{status:endedStatus}):Response.json({userId:alice}):Response.json({enabled:false})});
 const app=await startNativeSiteApp({window:w,auth,loadScript:async()=>{}});
 try{endedStatus=status;w.dispatchEvent(new w.Event('focus'));await waitFor(()=>!app.binding.isActive());assert.equal(d.getElementById('rigStudio').hidden,true);assert.equal(d.getElementById('authGate').hidden,false);assert.equal(disposed,1);await assert.rejects(app.binding.request('/api/generations',{method:'POST',body:'{}'}),/aanmelding/);}finally{app.dispose();dom.window.close();}
});

for(const path of ['/api/assets','/api/generations'])test(`an unknown post-write session check discards the ${path} response but retains the same-account recovery state`,async()=>{
 const {dom,w,d}=page();let unavailable=false,canceled=false,writes=0,disposed=0;w.rigGenerationDispose=()=>{disposed++;};
 const auth=createNativeSiteAuth({browser:w,fetchImpl:async(url,init)=>{
  const target=new URL(url).pathname;if(target==='/api/session')return unavailable?Response.json({error:'Temporary failure'},{status:503}):Response.json({userId:alice});if(target==='/api/video-config')return Response.json({enabled:false});
  if(target===path){writes++;unavailable=true;return new Response(new ReadableStream({start(controller){controller.enqueue(new TextEncoder().encode('{"id":"server-accepted"}'));},cancel(){canceled=true;}}),{headers:{'content-type':'application/json'}});}
  if(target==='/api/generation-intents/accepted-intent/reconcile')return Response.json({id:'server-accepted',state:'queued'});throw Error('Unexpected offline fixture route');
 }});
 const app=await startNativeSiteApp({window:w,auth,loadScript:async()=>{}});
 try{
  const pending=JSON.stringify({quoteId:'accepted-quote',idempotencyKey:'accepted-intent'});app.binding.scopedStorage.setItem('rig-generation-pending',pending);
  await assert.rejects(app.binding.request(path,{method:'POST',body:'{}'}));await waitFor(()=>canceled);
  assert.equal(writes,1);assert.equal(app.binding.isActive(),true);assert.equal(d.getElementById('rigStudio').hidden,false);assert.equal(app.binding.scopedStorage.getItem('rig-generation-pending'),pending);assert.equal(disposed,0);
  await assert.rejects(app.binding.request(path,{method:'POST',body:'{}'}));assert.equal(writes,1,'unknown identity cannot retry an accepted write');
  unavailable=false;const recovered=await app.binding.request('/api/generation-intents/accepted-intent/reconcile',{method:'POST',body:JSON.stringify({quoteId:'accepted-quote'})});assert.equal((await recovered.json()).id,'server-accepted');assert.equal(writes,1,'recovery reads the original intent rather than submitting a second generation');
 }finally{app.dispose();dom.window.close();}
});
test('native boot reuses the studio, keeps native sign-in anchors and mounts the gift invitation',async()=>{
 const code='x'.repeat(43),{dom,w,d}=page('https://rig.example.chatgpt.site/#invite='+code),loaded=[],calls=[];
 let listener,disposed=false,generationDisposed=0;w.rigGenerationDispose=()=>{generationDisposed++;};
 const auth={currentSession:async()=>true,sessionSubject:async()=>alice,watchSession:fn=>{listener=fn;return ()=>{};},dispose:()=>{disposed=true;},api:async(path)=>{calls.push(path);if(path==='/api/session')return Response.json({userId:alice});if(path==='/api/video-config?referencePair=1')return Response.json({enabled:true,funding:'sponsored'});throw Error('unexpected request');}};
 const started=await startNativeSiteApp({window:w,auth,loadScript:async name=>{loaded.push(name);}});
 try{
  assert.deepEqual(loaded,['media.js','app.js','flow.js','owner-security.js','customer-security.js','generation-ui.js','payments.js','owner-administration.js','finance.js']);assert.equal(w.rigNativeSite,true);assert.equal(w.rigVideoFunding,'sponsored');assert.equal(d.getElementById('rigStudio').hidden,false);
  assert.equal(w.rigDraftStorage,started.binding.draftStorage);assert.equal(w.rigScopedStorage,started.binding.scopedStorage);assert.notEqual(w.rigDraftStorage,w.rigScopedStorage);
  assert.equal(d.getElementById('authLogin').tagName,'A');assert.match(d.getElementById('authLogin').href,/\/signin-with-chatgpt\?return_to=%2F$/);assert.equal(d.getElementById('authLogin').target,'_top');assert.match(d.getElementById('authLogout').href,/\/signout-with-chatgpt$/);
  const account=d.getElementById('accountButton'),dialog=d.getElementById('accountDialog');
  d.getElementById('creditsButton').textContent='RIG-tegoed € 5,00';
  account.click();
  assert.equal(dialog.open,true);
  assert.equal(d.getElementById('accountCredits').textContent,'RIG-tegoed € 5,00');
  assert.equal(d.getElementById('accountReference').textContent,'RIG-AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA');
  assert.equal(d.getElementById('accountReferenceRow').hidden,false);
  assert.equal(d.getElementById('accountReference').querySelector('a,button,input'),null);
  assert.equal(d.getElementById('accountPrivacyPage').hidden,true);
  assert.equal(d.getElementById('authLogout').parentElement.id,'accountSignout');
  d.getElementById('accountPrivacy').click();
  assert.equal(d.getElementById('accountOverview').hidden,true);
  assert.equal(dialog.getAttribute('aria-labelledby'),'accountPrivacyTitle');
  assert.ok(d.querySelector('#accountPrivacyPage a[href="/account/verwijderen"]'));
  d.getElementById('accountBack').click();
  assert.equal(d.getElementById('accountOverview').hidden,false);
  d.getElementById('accountClose').click();
  assert.equal(dialog.open,false);
  account.click();
  assert.equal(w.location.hash,'');assert.match(d.querySelector('.sponsor-invitation').textContent,/Activeer gratis €5/);assert.equal(calls.some(path=>path.includes('redeem')),false);
  listener(bob);assert.equal(d.getElementById('rigStudio').hidden,true);assert.equal(disposed,true);assert.equal(d.getElementById('authLogin').hidden,false);assert.equal(generationDisposed,1);started.dispose();assert.equal(generationDisposed,1);
  assert.equal(dialog.open,false);assert.equal(account.hidden,true);
  assert.equal(d.getElementById('accountReference').textContent,'');assert.equal(d.getElementById('accountReferenceRow').hidden,true);
 }finally{started.dispose();dom.window.close();}
});
for(const remainingAttempts of [2,0])test(`native boot retains the bounded invitation offer at ${remainingAttempts} remaining attempts`,async()=>{
 const {dom,w,d}=page(),loaded=[];
 const auth={currentSession:async()=>true,sessionSubject:async()=>alice,watchSession:()=>()=>{},dispose(){},api:async path=>{
  if(path==='/api/session')return Response.json({userId:alice});
  if(path==='/api/video-config?referencePair=1')return Response.json({enabled:true,funding:'credits',mode:'live',currency:'EUR',qualities:['standard','pro'],invitationLimits:{version:'first-tester-bounded-v1',maxDurationSeconds:10,remainingAttempts,referenceImages:1,orientation:'image'}});
  throw Error('Unexpected request');
 }};
 const app=await startNativeSiteApp({window:w,auth,loadScript:async name=>loaded.push(name)});try{
  assert.equal(w.rigVideoEnabled,false,'invitation testers keep their status but do not get the fixed products');assert.equal(loaded.filter(name=>name==='generation-ui.js').length,1);assert.equal(w.rigVideoInvitationLimits.remainingAttempts,remainingAttempts);
  assert.match(d.getElementById('videoAvailabilityNote').textContent,remainingAttempts?/€5 RIG-tegoed.*2 videopogingen.*10 seconden.*mislukte poging/:/2 videopogingen zijn gebruikt.*bestaande video’s blijven beschikbaar/);assert.doesNotMatch(d.getElementById('videoAvailabilityNote').textContent,/Fal|USD/);
 }finally{app.dispose();dom.window.close();}
});
test('native explicit logout clears only the current account persisted trial slot before ending its binding',async()=>{
 const {dom,w,d}=page();
 const auth={currentSession:async()=>true,sessionSubject:async()=>alice,watchSession:()=>()=>{},dispose(){},api:async path=>Response.json(path==='/api/session'?{userId:alice}:{enabled:false})};
 const started=await startNativeSiteApp({window:w,auth,loadScript:async()=>{}}),key=id=>`rig-user:${id}:rig-trial-continuation:v1`;
 try{
  w.localStorage.setItem(key(alice),'old-current-account-metadata');w.localStorage.setItem(key(bob),'other-account-metadata');
  w.sessionStorage.setItem(key(alice),'legacy-current-account-metadata');started.binding.scopedStorage.setItem('rig-generation-job','existing-owned-job');
  const logout=d.getElementById('authLogout');logout.addEventListener('click',event=>event.preventDefault());logout.dispatchEvent(new w.MouseEvent('click',{bubbles:true,cancelable:true}));
  assert.equal(w.localStorage.getItem(key(alice)),null);assert.equal(w.sessionStorage.getItem(key(alice)),null);assert.equal(w.localStorage.getItem(key(bob)),'other-account-metadata');assert.equal(w.sessionStorage.getItem(`rig-user:${alice}:rig-generation-job`),'existing-owned-job');assert.equal(started.binding.isActive(),false);assert.throws(()=>w.rigDraftStorage.getItem('rig-trial-continuation:v1'),/beëindigd/);
 }finally{started.dispose();dom.window.close();}
});
test('native visitor can sign in without loading the studio or requiring Google',async()=>{
 const {dom,w,d}=page();let loaded=0;
 const app=await startNativeSiteApp({window:w,auth:{sessionSubject:async()=>null,dispose(){}},loadScript:async()=>{loaded++;}});
 try{assert.equal(loaded,0);assert.equal(d.getElementById('authLogin').hidden,false);assert.equal(d.getElementById('rigStudio').hidden,true);assert.equal(d.getElementById('authLogin').textContent,'Aanmelden');}finally{app.dispose();dom.window.close();}
});
test('customers offered only editing can open it after selecting a photo, without a create button',async()=>{
 const {dom,w,d}=page(),calls=[];
 const el=id=>d.getElementById(id);
 let selected=false;
 const stop=mountStartPhoto({browser:w,document:d,
  binding:{isActive:()=>true,async request(path,options){
   calls.push(options.method??'GET');
   return Response.json({available:true,canCreate:false,canEdit:true});
  }},
  selection:{canEdit:()=>selected}
 });
 try{
  await waitFor(()=>el('startPhotoCreate').hidden);
  assert.equal(el('startPhotoActions').hidden,true);
  selected=true;d.dispatchEvent(new w.Event('rig-photo-selection'));
  assert.equal(el('startPhotoActions').hidden,false);
  assert.equal(el('startPhotoEdit').hidden,false);
  el('startPhotoCreate').click();
  assert.equal(el('startPhotoDialog').open,false);
  el('startPhotoDescription').value='Maak een typetje';
  el('startPhotoForm').dispatchEvent(new w.Event('submit',{cancelable:true}));
  assert.deepEqual(calls,['GET']);
  el('startPhotoEdit').click();assert.equal(el('startPhotoDialog').open,true);
  assert.match(el('startPhotoHint').textContent,/geselecteerde foto naar OpenAI/);
 }finally{stop();dom.window.close();}
});
test('the Site previews a sponsored edit before replacing the selected photo',async()=>{
 const {dom,w,d}=page(),calls=[],selected=[],revoked=[];
 const el=id=>d.getElementById(id);
 const decode=deferred();
 el('startPhotoPreview').decode=()=>decode.promise;
 w.URL.createObjectURL=()=>`blob:fixture-${calls.length}`;
 w.URL.revokeObjectURL=url=>revoked.push(url);
 const stop=mountStartPhoto({browser:w,document:d,
  binding:{isActive:()=>true,async request(path,options){
   calls.push([path,options]);
   return options.method==='POST'?new Response(new Blob(['fixture'],{type:'image/jpeg'})):Response.json({available:true});
  }},
  selection:{canEdit:()=>true,prepare:async()=>new w.Blob(['original'],{type:'image/jpeg'}),use:file=>selected.push(file)}
 });
 function submit(button){
  el(button).click();
  el('startPhotoDescription').value='Een discokoning';
  el('startPhotoForm').dispatchEvent(new w.Event('submit',{cancelable:true}));
 }
 try{
  await waitFor(()=>!el('startPhotoActions').hidden);
  submit('startPhotoEdit');
  await waitFor(()=>el('startPhotoPreview').hasAttribute('src'));
  assert.equal(calls[1][0],'/api/start-photo');
  assert.equal(calls[1][1].body.get('mode'),'edit');
  assert.equal(calls[1][1].body.get('image').type,'image/jpeg');
  assert.equal(el('startPhotoUse').hidden,true);
  decode.resolve();
  await waitFor(()=>!el('startPhotoPreview').hidden);
  el('startPhotoClose').click();
  assert.deepEqual(selected,[]);
  assert.deepEqual(revoked,['blob:fixture-2']);
  submit('startPhotoCreate');
  await waitFor(()=>!el('startPhotoPreview').hidden);
  assert.equal(calls[2][1].body.get('image'),null);
  el('startPhotoUse').click();
  assert.equal(selected[0].name,'rig-startfoto.jpg');
  assert.equal(el('startPhotoDialog').open,false);
 }finally{stop();dom.window.close();}
});
async function quoteFixture({native=true,approval=true,price=500,remaining=1250}={}){
 const state=page(),{w,d}=state,store=new Map(),calls=[];let uploads=0;
 w.Blob=Blob;w.rigNativeSite=native;w.rigVideoFunding='sponsored';w.rigSessionActive=()=>true;w.rigVideoQualities=['photo-standard','photo-pro','video-swap'];w.rigFixedProducts={'photo-standard':{priceCents:250,maxSeconds:9},'photo-pro':{priceCents:500,maxSeconds:10},'video-swap':{priceCents:500,maxSeconds:10}};
 w.rigScopedStorage={getItem:k=>store.get(k)??null,setItem:(k,v)=>store.set(k,v),removeItem:k=>store.delete(k)};
 const media={image:{blob:new Blob(['image'])},video:{blob:new Blob(['video'])},selectedSeconds:5,face:null,angles:[],quality:'photo-pro',keepSound:true,steady:false,prompt:'Maak een dansvideo met dezelfde beweging.'};w.rigPreparedMedia=()=>media;
 w.rigRequest=async(path,init={})=>{calls.push([path,init]);let data;if(path==='/api/generations/recent')data={job:null};else if(path==='/api/assets')data={id:'asset'+(++uploads),status:'ready'};else if(path==='/api/sponsor-invitations/status')data={state:'eligible',remainingCents:remaining};else if(path==='/api/generation-quotes')data={id:'q1',priceCents:price,currency:'EUR',durationSeconds:3,billedSeconds:3,...(approval?{approvalToken:'t'.repeat(43),idempotencyKey:'rigchatgpt_q1'}:{})};else if(path==='/api/generations')data={id:'job1',state:'failed',refundConfirmed:true};else throw Error('unexpected '+path);return {ok:true,json:async()=>data};};
 w.eval(generation);d.dispatchEvent(new w.Event('rig-prepared-ready'));await waitFor(()=>calls.some(([p])=>p==='/api/generation-quotes')&&!w.rigGenerationBusy());
 return {...state,store,calls};
}
test('native browser sends its hidden quote approval only after the user confirms',async()=>{
 const f=await quoteFixture(),{d,calls,store}=f;
 try{
  assert.equal(d.getElementById('confirmGeneration').hidden,false);assert.equal(calls.some(([p])=>p==='/api/generations'),false);assert.doesNotMatch(d.body.textContent,/tttttttt/);assert.equal([...store.values()].some(value=>value.includes('tttttttt')),false);
  d.getElementById('confirmGeneration').click();await waitFor(()=>calls.some(([p])=>p==='/api/generations'));
  const body=JSON.parse(calls.find(([p])=>p==='/api/generations')[1].body);assert.deepEqual(body,{quoteId:'q1',idempotencyKey:'rigchatgpt_q1',approvalToken:'t'.repeat(43)});
 }finally{f.dom.window.close();}
});
test('a native quote without approval or beyond the gift budget cannot be confirmed',async()=>{
 for(const options of [{approval:false},{price:1500}]){
  const f=await quoteFixture(options);
  try{assert.equal(f.d.getElementById('confirmGeneration').hidden,true);assert.match(f.d.getElementById('quoteMessage').textContent,options.price?/Deze video kost 6 video's\. Je hebt nog 5 video's\./:/bevestiging is momenteel niet beschikbaar/);f.d.getElementById('confirmGeneration').click();assert.equal(f.calls.some(([p])=>p==='/api/generations'),false);}finally{f.dom.window.close();}
 }
 const f=await quoteFixture({native:false,approval:false});
 try{assert.equal(f.d.getElementById('confirmGeneration').hidden,false);f.d.getElementById('confirmGeneration').click();await waitFor(()=>f.calls.some(([p])=>p==='/api/generations'));const body=JSON.parse(f.calls.find(([p])=>p==='/api/generations')[1].body);assert.equal(Object.hasOwn(body,'approvalToken'),false);assert.match(body.idempotencyKey,/^[a-f0-9-]{36}$/);}finally{f.dom.window.close();}
});
test('native credit dialog keeps provider information on the owner account',async()=>{
 for(const funding of ['sponsored','owner',undefined]){
 const {dom,w,d}=page('https://rig.example.chatgpt.site/?payment=return'),calls=[];
 try{
  w.rigNativeSite=true;w.rigVideoFunding=funding;w.rigScopedStorage={getItem:()=>null};w.rigRequest=async path=>{calls.push(path);return Response.json({balance:325,frozen:false});};
  w.eval(payments);await waitFor(()=>d.getElementById('creditsButton').textContent.includes('video'));d.getElementById('creditsButton').click();
  d.getElementById('refreshPayment').click();d.getElementById('resumePayment').click();await new Promise(resolve=>setTimeout(resolve,10));
  const label=funding==='sponsored'?"Gratis video's":funding==='owner'?"Testvideo's":"Koop video's";
  assert.equal(d.getElementById('creditsButton').textContent,'1 video');assert.equal(d.getElementById('creditsTitle').textContent,label);
  const explanation=d.getElementById('creditExplanation').textContent;
  if(funding==='sponsored'){assert.match(explanation,/betaalt niets/);assert.doesNotMatch(explanation,/je (echte )?fal-tegoed/i);}
  else if(funding==='owner')assert.match(explanation,/fictieve testvideo's.*Je echte fal-tegoed staat apart op fal\.ai/);
  else {assert.match(explanation,/1 of 2 video's/);assert.doesNotMatch(explanation,/\bfal\b/i);}
  assert.equal(d.getElementById('packageList').children.length,0);assert.equal(d.getElementById('refreshPayment').hidden,true);assert.equal(d.getElementById('resumePayment').hidden,true);assert.equal(calls.every(path=>path==='/api/payments/balance'),true);
 }finally{dom.window.close();}
 }
});

async function creditScreen({balance=0,details={mode:'live',currency:'EUR',purchasesEnabled:true},packages,orders=[],reconcile,create,storage}={}){
 const state=page(),{w,d}=state,calls=[],values=storage??new Map(),redirects=[];let active=true;
 w.rigNativeSite=true;w.rigVideoFunding='credits';w.rigVideoMode='live';w.rigSessionActive=()=>active;
 w.rigScopedStorage={getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,v),removeItem:k=>values.delete(k)};
 w.rigCheckout=async url=>{redirects.push(url);};
 w.rigRequest=async(path,init={})=>{
  calls.push([path,init]);
  if(path==='/api/payments/balance')return Response.json({balance:typeof balance==='function'?balance():balance,frozen:false,...details});
  if(path==='/api/payments/packages')return Response.json(packages??{...details,packages:[{id:'credits-5',credits:500,amountCents:500}]});
  if(path==='/api/payments/orders')return Response.json({orders});
  if(path.startsWith('/api/payments/orders/'))return reconcile?reconcile(path,init):Response.json({state:'paid'});
  if(path==='/api/payments/create')return create?create(path,init):Response.json({checkoutUrl:'https://www.mollie.com/checkout/live-fixture'});
  throw Error('Unexpected payment request '+path);
 };
 w.eval(payments);await waitFor(()=>calls.length&&(d.getElementById('creditsButton').textContent.includes('video')||/konden? niet worden gecontroleerd/.test(d.getElementById('creditsMessage').textContent)));
 return {...state,calls,values,redirects,stop:()=>{active=false;}};
}
test('native live credits show exact euro price and open Mollie only after a package is chosen',async()=>{
 const f=await creditScreen({balance:100}),{d,calls,values,redirects}=f;
 try{
  assert.equal(d.getElementById('creditsButton').textContent,"0 video's");d.getElementById('creditsButton').click();assert.doesNotMatch(d.getElementById('creditExplanation').textContent,/\bfal\b|usd|\$/i);
  await waitFor(()=>d.getElementById('packageList').firstElementChild?.disabled===false);
  assert.match(d.getElementById('packageList').textContent,/2 video's · €\s5,00/);assert.match(d.getElementById('creditsMessage').textContent,/veilig via Mollie/);assert.doesNotMatch(d.getElementById('creditsMessage').textContent,/testmodus/);
  assert.equal(calls.some(([path])=>path==='/api/payments/create'),false);d.getElementById('packageList').firstElementChild.click();await waitFor(()=>redirects.length===1);
  assert.deepEqual(redirects,['https://www.mollie.com/checkout/live-fixture']);
  const post=calls.find(([path])=>path==='/api/payments/create'),body=JSON.parse(post[1].body);
  assert.equal(body.packageId,'credits-5');assert.match(body.requestId,/^[a-f0-9-]{36}$/);assert.equal(values.get('rig-payment-request'),body.requestId);assert.equal(d.getElementById('packageList').firstElementChild.disabled,true);
 }finally{f.dom.window.close();}
});
test('native purchases require explicit matching euro mode and stay blocked when frozen',async()=>{
 for(const details of [{},{mode:'live',currency:'EUR',purchasesEnabled:false},{mode:'live',currency:'USD',purchasesEnabled:true},{mode:'live',currency:'EUR',purchasesEnabled:true,frozen:true}]){
  const f=await creditScreen({details});
  try{f.d.getElementById('creditsButton').click();await new Promise(r=>setTimeout(r,15));assert.equal(f.calls.some(([path])=>path==='/api/payments/packages'||path==='/api/payments/create'),false);assert.equal(f.d.getElementById('packageList').children.length,0);}finally{f.dom.window.close();}
 }
 const f=await creditScreen({packages:{mode:'test',currency:'EUR',purchasesEnabled:true,packages:[{id:'wrong',credits:500,amountCents:500}]}});
 try{f.d.getElementById('creditsButton').click();await waitFor(()=>f.d.getElementById('creditsMessage').textContent.includes('niet beschikbaar'));assert.equal(f.d.getElementById('packageList').children.length,0);assert.equal(f.redirects.length,0);}finally{f.dom.window.close();}
});
test('a late checkout response cannot navigate after the account binding ends',async()=>{
 const pending=deferred(),f=await creditScreen({create:()=>pending.promise});
 try{
  f.d.getElementById('creditsButton').click();await waitFor(()=>f.d.getElementById('packageList').firstElementChild?.disabled===false);f.d.getElementById('packageList').firstElementChild.click();
  await waitFor(()=>f.calls.some(([path])=>path==='/api/payments/create'));f.stop();pending.resolve(Response.json({checkoutUrl:'https://www.mollie.com/checkout/late'}));await new Promise(r=>setTimeout(r,15));
  assert.equal(f.redirects.length,0);assert.equal(f.calls.filter(([path])=>path==='/api/payments/create').length,1);
 }finally{f.dom.window.close();}
});
test('native order recovery finds an owned open payment without browser storage and cannot resume in another binding',async()=>{
 const f=await creditScreen({orders:[{state:'open',requestId:'owned_request_123456'}],reconcile:()=>Response.json({state:'open',checkoutUrl:'https://www.mollie.com/checkout/existing'})});
 try{
  f.d.getElementById('creditsButton').click();await waitFor(()=>f.d.getElementById('resumePayment').hidden===false);
  assert.equal(f.values.get('rig-payment-request'),'owned_request_123456');assert.equal(f.d.getElementById('packageList').firstElementChild.disabled,true);assert.equal(f.calls.some(([path])=>path==='/api/payments/create'),false);
  f.w.rigScopedStorage={getItem:()=>null};f.d.getElementById('resumePayment').click();await new Promise(r=>setTimeout(r,10));assert.equal(f.redirects.length,0);
 }finally{f.dom.window.close();}
});
test('native paid return trusts the refreshed server balance and never assumes the package was credited',async()=>{
 const values=new Map([['rig-payment-request','paid_request_123456']]);let currentBalance=0;
 const f=await creditScreen({storage:values,balance:()=>currentBalance,reconcile:()=>{currentBalance=750;return Response.json({state:'paid',credits:500});}});
 try{
  f.d.getElementById('creditsButton').click();await waitFor(()=>f.d.getElementById('creditsMessage').textContent.includes('Betaling ontvangen'));
  assert.equal(f.d.getElementById('creditsButton').textContent,"3 video's",'the server balance wins over the package size');assert.equal(values.has('rig-payment-request'),false);assert.equal(f.redirects.length,0);
 }finally{f.dom.window.close();}
});
test('native checkout URL and session are independently checked just before navigation',async()=>{
 const {dom,w}=page();let currentUser=alice;
 const auth={currentSession:async()=>true,sessionSubject:async()=>currentUser,watchSession:()=>()=>{},dispose(){},api:async path=>Response.json(path==='/api/session'?{userId:alice}:{enabled:false})};
 const app=await startNativeSiteApp({window:w,auth,loadScript:async()=>{}});
 try{
  for(const url of ['https://mollie.com.evil.test/checkout','https://user@mollie.com/checkout','https://www.mollie.com/checkout#secret','http://www.mollie.com/checkout'])await assert.rejects(w.rigCheckout(url),/Ongeldige betaalpagina/);
  currentUser=bob;await assert.rejects(w.rigCheckout('https://www.mollie.com/checkout/safe'),/aanmelding is gewijzigd/);assert.equal(app.binding.isActive(),false);
 }finally{app.dispose();dom.window.close();}
});

test('native final checkout navigation accepts only the verified PPRO route and rechecks the current account',async()=>{
 const {dom,w,d}=page(),redirects=[],checkout='https://redirect.ppro.com/v0/pages/?redirection_token=eyJhbGciOiJIUzI1NiJ9.eyJmaXh0dXJlIjp0cnVlfQ.c2lnbmF0dXJl';let currentUser=alice,checks=0;
 const browser={document:d,sessionStorage:w.sessionStorage,Event:w.Event,location:{href:'https://rig.example.chatgpt.site/',assign:url=>redirects.push(url)}};
 const auth={currentSession:async()=>true,sessionSubject:async()=>{checks++;return currentUser;},watchSession:()=>()=>{},dispose(){},api:async path=>Response.json(path==='/api/session'?{userId:alice}:{enabled:false})};
 const app=await startNativeSiteApp({window:browser,auth,loadScript:async()=>{}});
 try{
  checks=0;await browser.rigCheckout(checkout);assert.deepEqual(redirects,[checkout]);assert.equal(checks,1);
  for(const url of [checkout.replace('redirect.ppro.com','evil.ppro.com'),checkout.replace('/v0/pages/','/other/'),checkout+'&extra=1',checkout+'#secret',checkout.replace('https:','http:')])await assert.rejects(browser.rigCheckout(url),/Ongeldige betaalpagina/);
  assert.equal(redirects.length,1);assert.equal(checks,1,'untrusted destinations fail before a navigation or account read');
  currentUser=bob;await assert.rejects(browser.rigCheckout(checkout),/aanmelding is gewijzigd/);assert.equal(app.binding.isActive(),false);assert.equal(redirects.length,1);
 }finally{app.dispose();dom.window.close();}
});
test('paid quote confirms the cost in videos without a provider-cost requirement',async()=>{
 const {dom,w,d}=page(),store=new Map(),calls=[];let uploaded=0;
 w.Blob=Blob;w.rigNativeSite=true;w.rigVideoFunding='credits';w.rigVideoMode='live';w.rigSessionActive=()=>true;w.rigVideoQualities=['photo-standard','photo-pro','video-swap'];w.rigFixedProducts={'photo-standard':{priceCents:250,maxSeconds:9},'photo-pro':{priceCents:500,maxSeconds:10},'video-swap':{priceCents:500,maxSeconds:10}};
 w.rigScopedStorage={getItem:k=>store.get(k)??null,setItem:(k,v)=>store.set(k,v),removeItem:k=>store.delete(k)};
 const media={image:{blob:new Blob(['image'])},video:{blob:new Blob(['video'])},selectedSeconds:5,face:null,angles:[],quality:'photo-pro',keepSound:true,steady:false,prompt:'Maak dezelfde dans.'};w.rigPreparedMedia=()=>media;
 w.rigRequest=async(path,init={})=>{calls.push([path,init]);return Response.json(path==='/api/generations/recent'?{job:null}:path==='/api/assets'?{id:'asset'+(++uploaded),status:'ready'}:path==='/api/payments/balance'?{balance:1250,currency:'EUR',mode:'live',purchasesEnabled:true}:path==='/api/generation-quotes'?{id:'q1',priceCents:500,currency:'EUR',durationSeconds:3,billedSeconds:3,approvalToken:'t'.repeat(43),idempotencyKey:'rigchatgpt_q1'}:{error:'Unexpected request'});};
 try{
  w.eval(generation);d.dispatchEvent(new w.Event('rig-prepared-ready'));await waitFor(()=>d.getElementById('confirmGeneration').hidden===false);
  assert.equal(d.getElementById('quoteMessage').textContent,"Kost: 2 video's. Je hebt nog 5 video's. Mislukt de video door ons, dan krijg je je video terug.");assert.doesNotMatch(d.getElementById('quoteMessage').textContent,/€|EUR/);assert.doesNotMatch(d.getElementById('quoteMessage').textContent,/fictie|fal|USD|testtegoed/i);assert.equal(calls.some(([path])=>path==='/api/generations'),false);
 }finally{dom.window.close();}
});

test('back-forward cache hides the private document before suspension and reloads it on restore',async()=>{
 const {dom,w,d}=page();
 const auth={
  currentSession:async()=>true,
  sessionSubject:async()=>alice,
  watchSession:()=>()=>{},
  dispose(){},
  api:async path=>path==='/api/session'?Response.json({userId:alice}):Response.json({enabled:false})
 };
 const app=await startNativeSiteApp({window:w,auth,loadScript:async()=>{}});
 try{
  const root=d.documentElement;
  w.dispatchEvent(new w.PageTransitionEvent('pageshow',{persisted:false}));
  assert.equal(root.style.display,'');
  assert.equal(app.binding.isActive(),true);
  w.dispatchEvent(new w.PageTransitionEvent('pagehide',{persisted:true}));
  assert.equal(root.style.display,'none');
  assert.equal(root.style.getPropertyPriority('display'),'important');
  assert.equal(app.binding.isActive(),false);
  w.dispatchEvent(new w.PageTransitionEvent('pageshow',{persisted:true}));
  assert.equal(root.style.display,'none','cached private content must stay hidden even when reload cannot complete');
 }finally{app.dispose();dom.window.close();}
});


test('account references remain absent while signed out and ignore caller-supplied identity in the page URL',async()=>{
 const anonymous=page('https://rig.example.chatgpt.site/?userId='+bob);
 const signedOut=await startNativeSiteApp({window:anonymous.w,auth:{sessionSubject:async()=>null,dispose(){}},loadScript:async()=>{throw Error('No scripts for anonymous visitor');}});
 try{
  assert.equal(anonymous.d.getElementById('accountReference').textContent,'');assert.equal(anonymous.d.getElementById('accountReferenceRow').hidden,true);assert.equal(anonymous.d.getElementById('accountButton').hidden,true);
 }finally{signedOut.dispose();anonymous.dom.window.close();}
 const {dom,w,d}=page('https://rig.example.chatgpt.site/?userId='+bob);
 w.rigUserId=bob;const calls=[];
 const auth={currentSession:async()=>true,sessionSubject:async()=>alice,watchSession:()=>()=>{},dispose(){},api:async path=>{calls.push(path);return Response.json(path==='/api/session'?{userId:alice}:{enabled:false});}};
 const app=await startNativeSiteApp({window:w,auth,loadScript:async()=>{}});
 try{
  d.getElementById('accountButton').click();assert.equal(d.getElementById('accountReference').textContent,'RIG-AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA');assert.ok(!d.getElementById('accountReference').textContent.includes(bob));assert.equal(calls.some(path=>path.includes('owner/')||path.includes('tester-credits')),false);
  app.dispose();assert.equal(d.getElementById('accountReference').textContent,'');assert.equal(d.getElementById('accountReferenceRow').hidden,true);
 }finally{app.dispose();dom.window.close();}
});

test('a signed-out visitor can start each configured direct login from the first screen',async()=>{
 for(const [lang,chatgpt,google,apple,methods] of [
  ['nl','Aanmelden','Inloggen met Google','Inloggen met Apple','Aanmeldmethoden'],
  ['en','Sign in','Sign in with Google','Sign in with Apple','Sign-in methods'],
  ['fr','Se connecter','Se connecter avec Google','Se connecter avec Apple','Modes de connexion']
 ]){
  for(const providers of [['google'],['apple'],['google','apple']]){
   const android=lang==='fr',path=android?'/android/':'/';
   const initial=android?html.replace('<head>','<head><meta name="rig-app-channel" content="google-play">'):html;
   const {dom,w,d}=page('https://rig.example.chatgpt.site'+path,renderStudioSocialLogin(initial,{providers,language:lang,android}));
   const app=await startNativeSiteApp({window:w,auth:{sessionSubject:async()=>null,dispose(){}},loadScript:async()=>assert.fail('A signed-out page does not load Studio')});
   try{
    assert.equal(d.querySelector('#authGate').hidden,false);
    const hosted=d.querySelector('#authLogin');
    assert.equal(hosted.hidden,false);
    assert.equal(hosted.textContent,chatgpt);
    assert.equal(hosted.getAttribute('href'),'/signin-with-chatgpt?return_to='+encodeURIComponent(path));
    const group=d.querySelector('#rigDirectLogin');
    assert.equal(group.hidden,false);
    assert.ok(group.querySelector('p').textContent.includes('→ '+methods));
    assert.deepEqual([...group.querySelectorAll('form')].map(form=>[
     form.getAttribute('method'),form.getAttribute('action'),form.elements.return_to.value,
     form.querySelector('button').textContent,form.elements.link??null
    ]),providers.map(key=>['post','/auth/start/'+key,path,key==='google'?google:apple,null]));
    assert.equal(d.querySelector('#accountOverview a[href="/auth/methods"]').textContent,methods);
    assert.equal(d.querySelector('#authLogout').getAttribute('href'),android?'/auth/signout?return_to=%2Fandroid%2F':'/auth/signout');
   }finally{app.dispose();dom.window.close();}
  }
 }
 assert.equal(renderStudioSocialLogin(html,{providers:[],language:'en'}),html);
});

test('direct sign-out opens the confirmation without clearing the active Studio session on click',async()=>{
 const direct=renderStudioSocialLogin(html,{providers:['google'],language:'en'});
 const {dom,w,d}=page('https://rig.example.chatgpt.site/',direct);
 let disposed=false;
 const auth={currentSession:async()=>true,sessionSubject:async()=>alice,watchSession:()=>()=>{},dispose:()=>{disposed=true;},api:async path=>Response.json(path==='/api/session'?{userId:alice}:{enabled:false})};
 const app=await startNativeSiteApp({window:w,auth,loadScript:async()=>{}});
 try{
  assert.equal(d.querySelector('#rigDirectLogin').hidden,true);
  d.querySelector('#accountButton').click();
  const logout=d.querySelector('#accountDialog #authLogout');
  assert.equal(logout.textContent,'Sign out');
  assert.equal(logout.getAttribute('href'),'/auth/signout');
  logout.addEventListener('click',event=>event.preventDefault(),{once:true});
  logout.click();
  assert.equal(disposed,false);
  assert.equal(d.querySelector('#rigStudio').hidden,false);
  assert.equal(app.binding.isActive(),true);
 }finally{app.dispose();dom.window.close();}
});

for(const [lang,label,message,path] of [
 ['nl','Afmelden',/twee RIG-accounts/,'/'],
 ['en','Sign out',/Two RIG accounts/,'/'],
 ['fr','Se déconnecter',/Deux comptes RIG/,'/android/']
])test('a confirmed conflict on first load offers only localized sign-out, '+lang,async()=>{
 const android=path==='/android/';
 const initial=(android?html.replace('<head>','<head><meta name="rig-app-channel" content="google-play">'):html).replace('<!--rig-connect-signin-->','<a class="rig-connect-link" href="/connect/claude">Claude</a>');
 const {dom,w,d}=page('https://rig.example.chatgpt.site'+path,renderStudioSocialLogin(initial,{providers:['google'],language:lang,android}));
 const auth=createNativeSiteAuth({browser:w,fetchImpl:async url=>{
  assert.equal(new URL(url).pathname,'/api/session');
  return Response.json({code:'session_conflict'},{status:409});
 }});
 const app=await startNativeSiteApp({window:w,auth,loadScript:async()=>assert.fail('Conflicting accounts must not enter Studio')});
 try{
  assert.equal(d.querySelector('#rigStudio').hidden,true);
  assert.match(d.querySelector('#authStatus').textContent,message);
  const recovery=d.querySelector('#authLogin');
  assert.equal(recovery.hidden,false);assert.equal(recovery.textContent,label);
  assert.equal(recovery.getAttribute('href'),android?'/auth/signout?return_to=%2Fandroid%2F':'/auth/signout');
  assert.equal(d.querySelector('#rigDirectLogin').hidden,true);
  assert.equal(d.querySelector('#authGate .rig-connect-link').hidden,true);
 }finally{app.dispose();dom.window.close();}
});

test('a verified session conflict closes the current Studio and invalidates its private binding',async()=>{
 const {dom,w,d}=page('https://rig.example.chatgpt.site/',renderStudioSocialLogin(html,{providers:['apple'],language:'en'}));
 let conflict=false,disposals=0,writes=0;
 w.rigGenerationDispose=()=>{disposals++;};
 const auth=createNativeSiteAuth({browser:w,fetchImpl:async (url,init)=>{
  if(new URL(url).pathname==='/api/session')return conflict?Response.json({code:'session_conflict'},{status:409}):Response.json({userId:alice});
  if(init.method==='POST')writes++;
  return Response.json({enabled:false});
 }});
 const app=await startNativeSiteApp({window:w,auth,loadScript:async()=>{}});
 try{
  assert.equal(app.binding.isActive(),true);
  conflict=true;w.dispatchEvent(new w.Event('focus'));
  await waitFor(()=>!app.binding.isActive());
  assert.equal(disposals,1);assert.equal(d.querySelector('#rigStudio').hidden,true);
  assert.equal(d.querySelector('#authLogin').getAttribute('href'),'/auth/signout');
  assert.match(d.querySelector('#authStatus').textContent,/Two RIG accounts/);
  assert.equal(d.querySelector('#rigDirectLogin').hidden,true);
  await assert.rejects(app.binding.request('/api/generations',{method:'POST',body:'{}'}));
  assert.equal(writes,0);
 }finally{app.dispose();dom.window.close();}
});
test('a Claude video link survives sign-in in this tab only as a well-formed quote id',async()=>{
 const id='66666666-6666-4666-8666-666666666666';
 for(const [hash,kept] of [['#rig-claude-quote='+id,id],['#rig-claude-quote=../owner',null],['#other',null]]){
  const {dom,w}=page('https://rig.example.chatgpt.site/'+hash);
  const auth={currentSession:async()=>false,sessionSubject:async()=>null,watchSession:()=>()=>{},dispose(){},api:async()=>{throw Error('unexpected request');}};
  const started=await startNativeSiteApp({window:w,auth,loadScript:async()=>{}});
  try{const value=JSON.parse(w.sessionStorage.getItem('rig-claude-quote')||'null');assert.equal(value?.id??null,kept,hash);if(kept)assert.ok(Date.now()-value.at<5000);}
  finally{started?.dispose?.();dom.window.close();}
 }
});
