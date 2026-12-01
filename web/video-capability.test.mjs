import test from 'node:test';import assert from 'node:assert/strict';import {JSDOM} from 'jsdom';import {enableVideoIfAvailable} from './frontend/multiuser/video-capability.mjs';
function fixture(result){const dom=new JSDOM('<p id="videoAvailabilityNote">nog niet beschikbaar</p>');let active=true,loaded=0,events=0,requested=[];dom.window.document.addEventListener('rig-video-availability',()=>events++);const binding={isActive:()=>active,request:async(path)=>{requested.push(path);return result instanceof Response?result.clone():result}};return {dom,binding,loadScript:async name=>{assert.equal(name,'generation-ui.js');loaded++},stop:()=>{active=false},loaded:()=>loaded,events:()=>events,requested};}
test('video UI remains disabled for missing, malformed, rejected or inactive capability',async()=>{for(const result of [new Response(null,{status:404}),Response.json({enabled:false}),Response.json({enabled:'true'}),new Response('not json')]){const f=fixture(result);assert.equal(await enableVideoIfAvailable({binding:f.binding,window:f.dom.window,document:f.dom.window.document,loadScript:f.loadScript}),false);assert.equal(f.loaded(),0);assert.notEqual(f.dom.window.rigVideoEnabled,true);assert.equal(f.events(),0);f.dom.window.close()}});
test('an explicitly identified private test owner sees the real provider cost',async()=>{const f=fixture(Response.json({enabled:true,funding:'owner'}));assert.equal(await enableVideoIfAvailable({binding:f.binding,window:f.dom.window,document:f.dom.window.document,loadScript:f.loadScript}),true);assert.deepEqual(f.requested,['/api/video-config?referencePair=1']);assert.equal(f.loaded(),1);assert.equal(f.events(),1);assert.equal(f.dom.window.rigVideoEnabled,true);assert.match(f.dom.window.document.getElementById('videoAvailabilityNote').textContent,/echt fal-tegoed/);f.dom.window.close()});
test('session loss while capability or script loads never enables video',async()=>{let finish;const f=fixture(null);f.binding.request=()=>new Promise(resolve=>{finish=resolve});const p=enableVideoIfAvailable({binding:f.binding,window:f.dom.window,document:f.dom.window.document,loadScript:f.loadScript});f.stop();finish(Response.json({enabled:true}));assert.equal(await p,false);assert.equal(f.loaded(),0);assert.notEqual(f.dom.window.rigVideoEnabled,true);f.dom.window.close();const g=fixture(Response.json({enabled:true}));assert.equal(await enableVideoIfAvailable({binding:g.binding,window:g.dom.window,document:g.dom.window.document,loadScript:async()=>g.stop()}),false);assert.notEqual(g.dom.window.rigVideoEnabled,true);g.dom.window.close()});
test('network or script failures leave generation disabled',async()=>{const f=fixture(null);f.binding.request=async()=>{throw Error('network')};assert.equal(await enableVideoIfAvailable({binding:f.binding,window:f.dom.window,document:f.dom.window.document,loadScript:f.loadScript}),false);assert.equal(f.loaded(),0);f.dom.window.close();const g=fixture(Response.json({enabled:true}));assert.equal(await enableVideoIfAvailable({binding:g.binding,window:g.dom.window,document:g.dom.window.document,loadScript:async()=>{throw Error('script')}}),false);assert.notEqual(g.dom.window.rigVideoEnabled,true);g.dom.window.close()});

test('sponsored capability states free credit and does not reload generation listeners',async()=>{const f=fixture(Response.json({enabled:true,funding:'sponsored'}));const call=()=>enableVideoIfAvailable({binding:f.binding,window:f.dom.window,document:f.dom.window.document,loadScript:f.loadScript});assert.equal(await call(),true);assert.equal(f.dom.window.rigVideoFunding,'sponsored');assert.match(f.dom.window.document.getElementById('videoAvailabilityNote').textContent,/gratis testtegoed/);assert.equal(await call(),true);assert.equal(f.loaded(),1);f.dom.window.close()});

test('an exhausted owner trial retains status/recovery UI without enabling another generation',async()=>{const f=fixture(Response.json({enabled:false,unavailableReason:'owner_test_limit'}));const enable=()=>enableVideoIfAvailable({binding:f.binding,window:f.dom.window,document:f.dom.window.document,loadScript:f.loadScript});try{assert.equal(await enable(),false);assert.equal(await enable(),false);assert.equal(f.loaded(),1);assert.equal(f.dom.window.rigVideoEnabled,false);assert.equal(f.dom.window.rigVideoUnavailableReason,'owner_test_limit');assert.match(f.dom.window.document.getElementById('videoAvailabilityNote').textContent,/eenmalige eigenaarstest.*bestaande video-opdracht blijft bereikbaar/);}finally{f.dom.window.close();}});

test('paid capability keeps credit funding and customer language only with verified euro live mode',async()=>{
 for(const config of [{enabled:true,funding:'credits'},{enabled:true,funding:'credits',mode:'test',currency:'EUR'},{enabled:true,funding:'credits',mode:'live',currency:'USD'}]){
  const f=fixture(Response.json(config));try{assert.equal(await enableVideoIfAvailable({binding:f.binding,window:f.dom.window,document:f.dom.window.document,loadScript:f.loadScript}),false);assert.equal(f.loaded(),0);}finally{f.dom.window.close();}
 }
 const f=fixture(Response.json({enabled:true,funding:'credits',mode:'live',currency:'EUR'}));
 try{assert.equal(await enableVideoIfAvailable({binding:f.binding,window:f.dom.window,document:f.dom.window.document,loadScript:f.loadScript}),true);assert.equal(f.dom.window.rigVideoFunding,'credits');assert.equal(f.dom.window.rigVideoMode,'live');assert.match(f.dom.window.document.getElementById('videoAvailabilityNote').textContent,/RIG-tegoed/);assert.doesNotMatch(f.dom.window.document.getElementById('videoAvailabilityNote').textContent,/fal|testmodus/);}finally{f.dom.window.close();}
});

test('direct owner capability requires live USD and keeps the provider account distinct from RIG credits',async()=>{
 for(const config of [{enabled:true,funding:'owner-provider'},{enabled:true,funding:'owner-provider',mode:'test',providerCurrency:'USD'},{enabled:true,funding:'owner-provider',mode:'live',providerCurrency:'EUR'}]){
  const f=fixture(Response.json(config));try{assert.equal(await enableVideoIfAvailable({binding:f.binding,window:f.dom.window,document:f.dom.window.document,loadScript:f.loadScript}),false);assert.equal(f.loaded(),0);}finally{f.dom.window.close();}
 }
 const f=fixture(Response.json({enabled:true,funding:'owner-provider',mode:'live',providerCurrency:'USD',qualities:['pro']}));
 try{assert.equal(await enableVideoIfAvailable({binding:f.binding,window:f.dom.window,document:f.dom.window.document,loadScript:f.loadScript}),true);assert.equal(f.dom.window.rigVideoFunding,'owner-provider');assert.equal(f.dom.window.rigVideoMode,'live');assert.match(f.dom.window.document.getElementById('videoAvailabilityNote').textContent,/eigen fal-account.*Fal-raming/);assert.doesNotMatch(f.dom.window.document.getElementById('videoAvailabilityNote').textContent,/Mollie|RIG-tegoed|testmodus/);}finally{f.dom.window.close();}
});


test('human recast capability is recognised only for a live direct-provider owner and revocation clears it',async()=>{
 for(const funding of [undefined,'credits','sponsored']){const f=fixture(Response.json({enabled:true,funding,mode:'live',currency:'EUR',qualities:['standard','pro','human-recast']}));try{assert.equal(await enableVideoIfAvailable({binding:f.binding,window:f.dom.window,document:f.dom.window.document,loadScript:f.loadScript}),false);assert.equal(f.loaded(),0);}finally{f.dom.window.close();}}
 const f=fixture(Response.json({enabled:true,funding:'owner-provider',mode:'live',providerCurrency:'USD',qualities:['standard','pro','human-recast']}));try{assert.equal(await enableVideoIfAvailable({binding:f.binding,window:f.dom.window,document:f.dom.window.document,loadScript:f.loadScript}),true);assert.deepEqual(f.dom.window.rigVideoQualities,['standard','pro','human-recast']);f.binding.request=async()=>Response.json({enabled:false});assert.equal(await enableVideoIfAvailable({binding:f.binding,window:f.dom.window,document:f.dom.window.document,loadScript:f.loadScript}),false);assert.deepEqual(f.dom.window.rigVideoQualities,[]);assert.equal(f.events(),2);}finally{f.dom.window.close();}
});

test('cleanup UI is enabled only by the exact owner Recast capability and is cleared on revocation',async()=>{
 const cleanup={enabled:true,version:'owner-cleanup-v1',quality:'human-recast',maxDurationSeconds:15};
 const base={enabled:true,funding:'owner-provider',mode:'live',providerCurrency:'USD',qualities:['pro','human-recast'],cleanup};
 for(const config of [{...base,cleanup:undefined},{...base,cleanup:{...cleanup,version:'future'}},{...base,cleanup:{...cleanup,enabled:'true'}},{...base,cleanup:{...cleanup,maxDurationSeconds:30}},{...base,qualities:['pro']},{...base,funding:'credits',currency:'EUR',qualities:['pro']}]){
  const f=fixture(Response.json(config));try{await enableVideoIfAvailable({binding:f.binding,window:f.dom.window,document:f.dom.window.document,loadScript:f.loadScript});assert.equal(f.dom.window.rigVideoCleanup,null);}finally{f.dom.window.close()}
 }
 const f=fixture(Response.json(base));try{assert.equal(await enableVideoIfAvailable({binding:f.binding,window:f.dom.window,document:f.dom.window.document,loadScript:f.loadScript}),true);assert.deepEqual(f.dom.window.rigVideoCleanup,cleanup);assert.ok(Object.isFrozen(f.dom.window.rigVideoCleanup));f.binding.request=async()=>Response.json({enabled:false});await enableVideoIfAvailable({binding:f.binding,window:f.dom.window,document:f.dom.window.document,loadScript:f.loadScript});assert.equal(f.dom.window.rigVideoCleanup,null);}finally{f.dom.window.close()}
});

const boundedInvitation={version:'first-tester-bounded-v1',maxDurationSeconds:10,remainingAttempts:2,referenceImages:1,orientation:'image'};
const boundedConfig=limits=>({enabled:true,funding:'credits',mode:'live',currency:'EUR',qualities:['standard','pro'],invitationLimits:limits});
test('bounded invitation capability shows real remaining attempts and keeps history UI loaded after exhaustion',async()=>{
 const f=fixture(Response.json(boundedConfig(boundedInvitation))),w=f.dom.window,document=w.document;
 try{
  assert.equal(await enableVideoIfAvailable({binding:f.binding,window:w,document,loadScript:f.loadScript}),true);assert.deepEqual(w.rigVideoInvitationLimits,boundedInvitation);assert.ok(Object.isFrozen(w.rigVideoInvitationLimits));
  assert.match(document.getElementById('videoAvailabilityNote').textContent,/€5 RIG-tegoed.*2 videopogingen.*10 seconden.*mislukte poging/);assert.doesNotMatch(document.getElementById('videoAvailabilityNote').textContent,/Fal|USD/);
  f.binding.request=async()=>Response.json(boundedConfig({...boundedInvitation,remainingAttempts:1}));assert.equal(await w.rigRefreshVideoCapabilities(),true);assert.match(document.getElementById('videoAvailabilityNote').textContent,/1 videopoging/);
  f.binding.request=async()=>Response.json(boundedConfig({...boundedInvitation,remainingAttempts:0}));assert.equal(await w.rigRefreshVideoCapabilities(),false);assert.equal(w.rigVideoEnabled,false);assert.equal(f.loaded(),1);assert.deepEqual(w.rigVideoQualities,['standard','pro']);assert.equal(w.rigVideoInvitationLimits.remainingAttempts,0);assert.match(document.getElementById('videoAvailabilityNote').textContent,/bestaande video’s blijven beschikbaar/);
 }finally{f.dom.window.close()}
});
test('an exhausted invitation loads recovery directly and malformed limits never enable new generation',async()=>{
 const exhausted=fixture(Response.json(boundedConfig({...boundedInvitation,remainingAttempts:0})));try{assert.equal(await enableVideoIfAvailable({binding:exhausted.binding,window:exhausted.dom.window,document:exhausted.dom.window.document,loadScript:exhausted.loadScript}),false);assert.equal(exhausted.loaded(),1);}finally{exhausted.dom.window.close()}
 for(const limits of [null,{...boundedInvitation,version:'future'},{...boundedInvitation,remainingAttempts:-1},{...boundedInvitation,remainingAttempts:3},{...boundedInvitation,remainingAttempts:'2'},{...boundedInvitation,maxDurationSeconds:30},{...boundedInvitation,referenceImages:2},{...boundedInvitation,orientation:'video'}]){
  const f=fixture(Response.json(boundedConfig(limits)));try{assert.equal(await enableVideoIfAvailable({binding:f.binding,window:f.dom.window,document:f.dom.window.document,loadScript:f.loadScript}),false);assert.equal(f.loaded(),0);assert.equal(f.dom.window.rigVideoInvitationLimits,null);}finally{f.dom.window.close()}
 }
});

test('the signed-in prompt Site can recover existing jobs when capabilities are offline',async()=>{
 const f=fixture(new Response(null,{status:503}));
 try{
  const window=f.dom.window;window.rigRequirePromptEdit=true;
  assert.equal(await enableVideoIfAvailable({binding:f.binding,window,document:window.document,loadScript:f.loadScript}),false);
  assert.equal(f.loaded(),1);
  assert.equal(window.rigVideoEnabled,false);
  assert.deepEqual(window.rigVideoQualities,[]);
 }finally{f.dom.window.close();}
});

test('an omitted or unknown funding type cannot turn a legacy tester into an owner',async()=>{
 for(const config of [{enabled:true},{enabled:true,funding:'future'}]){
  const f=fixture(Response.json(config)),w=f.dom.window;
  try{
   w.rigVideoFunding='owner';
   assert.equal(await enableVideoIfAvailable({binding:f.binding,window:w,document:w.document,loadScript:f.loadScript}),true);
   assert.equal(w.rigVideoFunding,null);
   assert.doesNotMatch(w.document.getElementById('videoAvailabilityNote').textContent,/\bfal\b|usd|\$/i);
  }finally{w.close();}
 }
});
