import test from 'node:test';import assert from 'node:assert/strict';import {JSDOM} from 'jsdom';import {enableVideoIfAvailable} from './frontend/multiuser/video-capability.mjs';
const FIXED=['photo-standard','photo-pro','video-swap'];
function fixture(result){const dom=new JSDOM('<p id="videoAvailabilityNote">nog niet beschikbaar</p>');let active=true,loaded=0,events=0,requested=[];dom.window.document.addEventListener('rig-video-availability',()=>events++);const binding={isActive:()=>active,request:async(path)=>{requested.push(path);const value=typeof result==='function'?result(path):result;return value instanceof Response?value.clone():value}};return {dom,binding,loadScript:async name=>{assert.equal(name,'generation-ui.js');loaded++},stop:()=>{active=false},loaded:()=>loaded,events:()=>events,requested};}
const enable=f=>enableVideoIfAvailable({binding:f.binding,window:f.dom.window,document:f.dom.window.document,loadScript:f.loadScript});
const note=f=>f.dom.window.document.getElementById('videoAvailabilityNote').textContent;

test('video UI remains disabled for missing, malformed, rejected or inactive capability',async()=>{for(const result of [new Response(null,{status:404}),Response.json({enabled:false}),Response.json({enabled:'true'}),new Response('not json')]){const f=fixture(result);assert.equal(await enable(f),false);assert.equal(f.loaded(),0);assert.notEqual(f.dom.window.rigVideoEnabled,true);assert.equal(f.events(),0);f.dom.window.close()}});

test('the fixed products are read from the modern configuration path, with the prompt path as fallback',async()=>{
 const f=fixture(Response.json({enabled:true,funding:'credits',mode:'live',currency:'EUR',qualities:FIXED}));
 try{assert.equal(await enable(f),true);assert.deepEqual(f.requested,['/api/video-config?referencePair=1']);assert.deepEqual(f.dom.window.rigVideoQualities,FIXED);}finally{f.dom.window.close();}
 const g=fixture(path=>path.endsWith('referencePair=1')?new Response(null,{status:404}):Response.json({enabled:true,funding:'credits',mode:'live',currency:'EUR',qualities:FIXED}));
 try{assert.equal(await enable(g),true);assert.deepEqual(g.requested,['/api/video-config?referencePair=1','/api/video-config?promptEdit=1']);}finally{g.dom.window.close();}
});

test('a server without fixed products loads no generation action',async()=>{
 for(const qualities of [undefined,['standard','pro'],['standard','pro','edit-standard','reference-pair']]){
  const f=fixture(Response.json({enabled:true,funding:'credits',mode:'live',currency:'EUR',qualities}));
  try{assert.equal(await enable(f),false);assert.notEqual(f.dom.window.rigVideoEnabled,true);}finally{f.dom.window.close();}
 }
});

test('unknown or duplicated qualities are refused',async()=>{
 for(const qualities of [['photo-standard','future'],['photo-pro','photo-pro'],[],'photo-pro']){
  const f=fixture(Response.json({enabled:true,funding:'credits',mode:'live',currency:'EUR',qualities}));
  try{assert.equal(await enable(f),false);assert.equal(f.loaded(),0);}finally{f.dom.window.close();}
 }
});

test('an explicitly identified private test owner sees the real provider cost',async()=>{const f=fixture(Response.json({enabled:true,funding:'owner',qualities:FIXED}));assert.equal(await enable(f),true);assert.equal(f.loaded(),1);assert.equal(f.events(),1);assert.equal(f.dom.window.rigVideoEnabled,true);assert.match(note(f),/echt fal-tegoed/);f.dom.window.close()});
test('session loss while capability or script loads never enables video',async()=>{let finish;const f=fixture(null);f.binding.request=()=>new Promise(resolve=>{finish=resolve});const p=enable(f);f.stop();finish(Response.json({enabled:true,qualities:FIXED}));assert.equal(await p,false);assert.equal(f.loaded(),0);assert.notEqual(f.dom.window.rigVideoEnabled,true);f.dom.window.close();const g=fixture(Response.json({enabled:true,qualities:FIXED}));assert.equal(await enableVideoIfAvailable({binding:g.binding,window:g.dom.window,document:g.dom.window.document,loadScript:async()=>g.stop()}),false);assert.notEqual(g.dom.window.rigVideoEnabled,true);g.dom.window.close()});
test('network or script failures leave generation disabled',async()=>{const f=fixture(null);f.binding.request=async()=>{throw Error('network')};assert.equal(await enable(f),false);assert.equal(f.loaded(),0);f.dom.window.close();const g=fixture(Response.json({enabled:true,qualities:FIXED}));assert.equal(await enableVideoIfAvailable({binding:g.binding,window:g.dom.window,document:g.dom.window.document,loadScript:async()=>{throw Error('script')}}),false);assert.notEqual(g.dom.window.rigVideoEnabled,true);g.dom.window.close()});

test('sponsored capability states free videos and does not reload generation listeners',async()=>{const f=fixture(Response.json({enabled:true,funding:'sponsored',qualities:FIXED}));assert.equal(await enable(f),true);assert.equal(f.dom.window.rigVideoFunding,'sponsored');assert.match(note(f),/gratis/);assert.equal(await enable(f),true);assert.equal(f.loaded(),1);f.dom.window.close()});

test('an exhausted owner trial retains status/recovery UI without enabling another generation',async()=>{const f=fixture(Response.json({enabled:false,unavailableReason:'owner_test_limit'}));try{assert.equal(await enable(f),false);assert.equal(await enable(f),false);assert.equal(f.loaded(),1);assert.equal(f.dom.window.rigVideoEnabled,false);assert.equal(f.dom.window.rigVideoUnavailableReason,'owner_test_limit');assert.match(note(f),/eenmalige eigenaarstest.*bestaande video-opdracht blijft bereikbaar/);}finally{f.dom.window.close();}});

test('paid capability keeps credit funding and video language only with verified euro live mode',async()=>{
 for(const config of [{enabled:true,funding:'credits',qualities:FIXED},{enabled:true,funding:'credits',mode:'test',currency:'EUR',qualities:FIXED},{enabled:true,funding:'credits',mode:'live',currency:'USD',qualities:FIXED}]){
  const f=fixture(Response.json(config));try{assert.equal(await enable(f),false);assert.equal(f.loaded(),0);}finally{f.dom.window.close();}
 }
 const f=fixture(Response.json({enabled:true,funding:'credits',mode:'live',currency:'EUR',qualities:FIXED}));
 try{assert.equal(await enable(f),true);assert.equal(f.dom.window.rigVideoFunding,'credits');assert.equal(f.dom.window.rigVideoMode,'live');assert.match(note(f),/video’s/);assert.doesNotMatch(note(f),/fal|testmodus|€/);}finally{f.dom.window.close();}
});

test('direct owner capability requires live USD and keeps the provider account distinct from RIG credits',async()=>{
 for(const config of [{enabled:true,funding:'owner-provider',qualities:FIXED},{enabled:true,funding:'owner-provider',mode:'test',providerCurrency:'USD',qualities:FIXED},{enabled:true,funding:'owner-provider',mode:'live',providerCurrency:'EUR',qualities:FIXED}]){
  const f=fixture(Response.json(config));try{assert.equal(await enable(f),false);assert.equal(f.loaded(),0);}finally{f.dom.window.close();}
 }
 const f=fixture(Response.json({enabled:true,funding:'owner-provider',mode:'live',providerCurrency:'USD',qualities:['photo-pro']}));
 try{assert.equal(await enable(f),true);assert.equal(f.dom.window.rigVideoFunding,'owner-provider');assert.equal(f.dom.window.rigVideoMode,'live');assert.match(note(f),/eigen fal-account/);assert.doesNotMatch(note(f),/Mollie|RIG-tegoed|testmodus/);}finally{f.dom.window.close();}
});

test('human recast is still accepted only for a live direct-provider owner and revocation clears all qualities',async()=>{
 for(const funding of [undefined,'credits','sponsored']){const f=fixture(Response.json({enabled:true,funding,mode:'live',currency:'EUR',qualities:[...FIXED,'human-recast']}));try{assert.equal(await enable(f),false);assert.equal(f.loaded(),0);}finally{f.dom.window.close();}}
 const f=fixture(Response.json({enabled:true,funding:'owner-provider',mode:'live',providerCurrency:'USD',qualities:[...FIXED,'human-recast']}));try{assert.equal(await enable(f),true);f.binding.request=async()=>Response.json({enabled:false});assert.equal(await enable(f),false);assert.deepEqual(f.dom.window.rigVideoQualities,[]);assert.equal(f.events(),2);}finally{f.dom.window.close();}
});

test('the cleanup capability no longer exposes any customer cleanup UI',async()=>{
 const f=fixture(Response.json({enabled:true,funding:'owner-provider',mode:'live',providerCurrency:'USD',qualities:[...FIXED,'human-recast'],cleanup:{enabled:true,version:'owner-cleanup-v1',quality:'human-recast',maxDurationSeconds:15}}));
 try{assert.equal(await enable(f),true);assert.equal(f.dom.window.rigVideoCleanup,undefined);}finally{f.dom.window.close();}
});

const boundedInvitation={version:'first-tester-bounded-v1',maxDurationSeconds:10,remainingAttempts:2,referenceImages:1,orientation:'image'};
test('invitation testers keep their old qualities and do not get the fixed products',async()=>{
 const f=fixture(Response.json({enabled:true,funding:'credits',mode:'live',currency:'EUR',qualities:['standard','pro'],invitationLimits:boundedInvitation})),w=f.dom.window;
 try{assert.equal(await enable(f),false);assert.equal(w.rigVideoEnabled,false);assert.deepEqual(w.rigVideoInvitationLimits,boundedInvitation);assert.match(note(f),/2 videopogingen/);}finally{w.close()}
 const g=fixture(Response.json({enabled:true,funding:'credits',mode:'live',currency:'EUR',qualities:FIXED,invitationLimits:boundedInvitation}));
 try{assert.equal(await enable(g),false,'an invitation never combines with fixed products');assert.equal(g.loaded(),0);}finally{g.dom.window.close()}
});
test('malformed invitation limits never enable new generation',async()=>{
 for(const limits of [null,{...boundedInvitation,version:'future'},{...boundedInvitation,remainingAttempts:-1},{...boundedInvitation,remainingAttempts:3},{...boundedInvitation,maxDurationSeconds:30}]){
  const f=fixture(Response.json({enabled:true,funding:'credits',mode:'live',currency:'EUR',qualities:['standard','pro'],invitationLimits:limits}));try{assert.equal(await enable(f),false);assert.equal(f.loaded(),0);assert.equal(f.dom.window.rigVideoInvitationLimits,null);}finally{f.dom.window.close()}
 }
});

test('the signed-in Site can recover existing jobs when capabilities are offline',async()=>{
 const f=fixture(new Response(null,{status:503}));
 try{const window=f.dom.window;window.rigNativeSite=true;assert.equal(await enable(f),false);assert.equal(f.loaded(),1);assert.equal(window.rigVideoEnabled,false);assert.deepEqual(window.rigVideoQualities,[]);}finally{f.dom.window.close();}
});

test('an omitted or unknown funding type cannot turn a legacy tester into an owner',async()=>{
 for(const config of [{enabled:true,qualities:FIXED},{enabled:true,funding:'future',qualities:FIXED}]){
  const f=fixture(Response.json(config)),w=f.dom.window;
  try{w.rigVideoFunding='owner';assert.equal(await enable(f),true);assert.equal(w.rigVideoFunding,null);assert.doesNotMatch(note(f),/\bfal\b|usd|\$/i);}finally{w.close();}
 }
});
