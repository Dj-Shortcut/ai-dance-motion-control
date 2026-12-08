import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {build} from 'esbuild';
import {JSDOM} from 'jsdom';

const html=readFileSync(new URL('./frontend/multiuser/index.html',import.meta.url),'utf8');
const generation=readFileSync(new URL('./frontend/multiuser/generation-ui.js',import.meta.url),'utf8');
const alice='u-aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',bob='u-bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const key=(id,name)=>`rig-user:${id}:${name}`;
const storage=map=>({getItem:key=>map.get(key)??null,setItem:(key,value)=>map.set(key,String(value)),removeItem:key=>map.delete(key)});
const waitFor=async predicate=>{for(let i=0;i<100;i++){if(predicate())return;await new Promise(resolve=>setTimeout(resolve,5));}throw Error('Legacy boot did not settle');};
// Keep the real legacy boot, account binding, generation recovery and history
// protection. Replace only the identity provider; no network service is used.
const bundle=await build({
 entryPoints:[new URL('./frontend/multiuser/boot.mjs',import.meta.url).pathname],bundle:true,write:false,format:'iife',platform:'browser',target:'es2022',
 define:{window:'globalThis.__historyBrowser'},
 plugins:[{name:'fixture-auth',setup(builder){builder.onLoad({filter:/[/\\]browser-auth\.mjs$/},()=>({contents:'export const createBrowserAuth=({browser})=>browser.__historyAuth;',loader:'js'}));}}]
});

async function boot({user=alice,session=new Map(),local=new Map(),calls=[],configGate}={}){
 const dom=new JSDOM(html,{url:'https://rig.local/',runScripts:'outside-only'}),w=dom.window,d=w.document,loaded=[];
 let reloads=0;
 const location={href:w.location.href,reload(){reloads++;},assign(){throw Error('No checkout in history tests');}};
 const browser=new Proxy(w,{get(target,name){
  if(name==='location')return location;
  if(name==='sessionStorage')return storage(session);
  if(name==='localStorage')return storage(local);
  if(name==='addEventListener'||name==='removeEventListener')return target[name].bind(target);
  return Reflect.get(target,name,target);
 }});
 w.__historyBrowser=browser;
 w.Blob=Blob;w.URL.createObjectURL=()=>`blob:owned-${user}`;w.URL.revokeObjectURL=()=>{};
 for(const video of d.querySelectorAll('video'))video.pause=()=>{};
 for(const dialog of d.querySelectorAll('dialog')){dialog.showModal=function(){this.open=true;};dialog.close=function(){this.open=false;};}
 w.rigPreparedMedia=()=>null;
 w.__historyAuth={
  finishRedirect:async()=>{},currentSession:async()=>Boolean(user),sessionSubject:async()=>user,watchSession:()=>()=>{},
  async api(path,options={},expected){
   assert.ok(!expected||expected===user,'a request must use the current verified account');
   calls.push([user,path,options.method??'GET']);
   if(path==='/api/session')return Response.json({userId:user});
   if(path==='/api/video-config?referencePair=1')return Response.json({enabled:true,funding:'credits',mode:'live',currency:'EUR',qualities:['photo-standard','photo-pro','video-swap']});
   if(path==='/api/generations/recent')return Response.json({job:null});
   if(path==='/api/generations/job-1')return Response.json({id:'job-1',state:'completed',videoPath:'/api/generations/job-1/video'});
   if(path==='/api/generations/job-1/video')return new Response(new Uint8Array([1,2,3]),{headers:{'content-type':'video/mp4'}});
   if(path==='/api/generations/job-1/draft')return Response.json({available:false,reason:'missing'});
   throw Error('Unexpected fixture request: '+path);
  }
 };
 w.fetch=async()=>{if(configGate)await configGate;return Response.json({enabled:true});};
 const append=d.body.appendChild.bind(d.body);
 d.body.appendChild=node=>{
  const result=append(node);
  if(node.tagName==='SCRIPT')queueMicrotask(()=>{
   const name=new URL(node.src).pathname.split('/').at(-1);loaded.push(name);
   if(name==='generation-ui.js')w.eval(generation);
   node.dispatchEvent(new w.Event('load'));
  });
  return result;
 };
 w.eval(bundle.outputFiles[0].text);
 if(!configGate)await waitFor(()=>user?w.rigVideoEnabled===true:d.getElementById('authLogin').hidden===false);
 return {dom,w,d,browser,loaded,calls,session,local,get reloads(){return reloads;},close(){w.rigGenerationDispose?.();dom.window.close();}};
}

test('legacy history concealment is installed before authentication configuration finishes',async()=>{
 let release;const configGate=new Promise(resolve=>{release=resolve;});
 const f=await boot({configGate});
 try{
  f.w.dispatchEvent(new f.w.PageTransitionEvent('pagehide',{persisted:true}));
  assert.equal(f.d.documentElement.style.getPropertyValue('display'),'none');
  assert.equal(f.d.documentElement.style.getPropertyPriority('display'),'important');
  f.w.dispatchEvent(new f.w.PageTransitionEvent('pageshow',{persisted:true}));
  assert.equal(f.reloads,1);
  assert.equal(f.d.documentElement.style.display,'none');
 }finally{release();await waitFor(()=>f.w.rigVideoEnabled===true);f.close();}
});

test('legacy cached return conceals stale UI before other listeners and keeps recovery handles for a fresh same-account boot',async()=>{
 const session=new Map([[key(alice,'rig-generation-job'),'job-1'],[key(alice,'rig-payment-request'),'existing-payment']]);
 const crop={x:0,y:0,w:100,h:100},file={name:'selected.jpg',type:'image/jpeg',size:100,lastModified:123};
 const trial=JSON.stringify({version:1,token:'trial-1',createdAt:Date.now(),state:'completed',quoteId:'quote-1',jobId:'job-1',draft:{
  person:file,motion:{...file,name:'clip.mp4',type:'video/mp4'},mode:'motion',editQuality:null,quality:'pro',start:0,seconds:10,prompt:'Mijn gekozen dans.',sound:true,steady:false,cleanup:false,frameTime:0,crops:{person:crop,motion:crop},mainSelection:null,faceRequired:false,angleCount:0
 }});
 const local=new Map([[key(alice,'rig-trial-continuation:v1'),trial]]),calls=[];
 const old=await boot({session,local,calls});let fresh;
 try{
  const active=old.w.rigSessionActive,request=old.w.rigRequest;
  assert.equal(old.w.rigDraftStorage.getItem('rig-trial-continuation:v1'),trial);
  old.w.dispatchEvent(new old.w.PageTransitionEvent('pageshow',{persisted:false}));
  assert.equal(old.reloads,0);assert.equal(active(),true);
  assert.equal(old.d.documentElement.style.display,'');
  let hiddenBeforeOtherListener=false;
  old.w.addEventListener('pagehide',()=>{hiddenBeforeOtherListener=old.d.documentElement.style.display==='none'&&!active();});
  old.w.dispatchEvent(new old.w.PageTransitionEvent('pagehide',{persisted:true}));
  assert.equal(hiddenBeforeOtherListener,true);assert.equal(old.d.getElementById('rigStudio').hidden,true);
  await assert.rejects(request('/api/generations'),/beëindigd/);
  const before=calls.length;
  old.w.dispatchEvent(new old.w.PageTransitionEvent('pageshow',{persisted:true}));
  assert.equal(old.reloads,1);assert.equal(old.d.documentElement.style.display,'none');
  assert.equal(calls.length,before,'the disposed document cannot resume a stale request');
  assert.equal(session.get(key(alice,'rig-generation-job')),'job-1');
  assert.equal(session.get(key(alice,'rig-payment-request')),'existing-payment');
  assert.equal(local.get(key(alice,'rig-trial-continuation:v1')),trial);
  fresh=await boot({session,local,calls});
  assert.equal(fresh.d.documentElement.style.display,'');assert.equal(fresh.w.rigSessionActive(),true);
  assert.equal(fresh.w.rigDraftStorage.getItem('rig-trial-continuation:v1'),trial);
  assert.equal(fresh.d.getElementById('checkGeneration').hidden,false);
  fresh.d.getElementById('checkGeneration').click();
  await waitFor(()=>fresh.d.getElementById('resultVideo').getAttribute('src')===`blob:owned-${alice}`);
  assert.equal(calls.some(([,path,method])=>path==='/api/generations'&&method==='POST'),false);
  assert.equal(session.get(key(alice,'rig-payment-request')),'existing-payment');
 }finally{fresh?.close();old.close();}
});

for(const user of [bob,null])test(`a fresh legacy boot as ${user?'another account':'a signed-out visitor'} cannot restore the previous account's private job`,async()=>{
 const session=new Map([[key(alice,'rig-generation-job'),'job-1']]),calls=[];
 const old=await boot({session,calls});let f;
 try{
  old.d.getElementById('resultVideo').src='blob:old-private-result';
  old.w.dispatchEvent(new old.w.PageTransitionEvent('pagehide',{persisted:true}));
  old.w.dispatchEvent(new old.w.PageTransitionEvent('pageshow',{persisted:true}));
  assert.equal(old.d.documentElement.style.display,'none');
  assert.equal(old.w.rigSessionActive(),false);
  assert.equal(old.d.getElementById('resultVideo').hasAttribute('src'),false);
  f=await boot({user,session,calls});
  assert.equal(f.d.getElementById('resultVideo').hasAttribute('src'),false);
  assert.equal(f.d.getElementById('export').hasAttribute('href'),false);
  assert.equal(f.d.getElementById('checkGeneration').hidden,true);
  assert.equal(f.d.getElementById('rigStudio').hidden,!user);
  assert.equal(f.loaded.includes('generation-ui.js'),Boolean(user));
  assert.equal(calls.some(([,path])=>path.startsWith('/api/generations/job-1')),false);
  assert.equal(calls.some(([,path,method])=>path==='/api/generations'&&method==='POST'),false);
  assert.equal(session.get(key(alice,'rig-generation-job')),'job-1');
 }finally{f?.close();old.close();}
});
