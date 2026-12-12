import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {Script} from 'node:vm';
import {JSDOM} from 'jsdom';
import ingress from './closed-access-ingress.mjs';
import {EXAMPLE_ASSETS} from './public-brand-assets.mjs';
import {FACE_STATIC_ASSETS} from './face-static-assets.mjs';
import {FILTER_ORIGIN} from './frontend/multiuser/rig-filters.mjs';

const origin='https://rig.local';
const env={RIG_CLOSED_INGRESS_ENABLED:'yes',RIG_MODE:'test',RIG_MOLLIE_MODE:'test',RIG_PUBLIC_ORIGIN:origin,CLOSED_PRIVATE_SERVICE:{fetch(){throw Error('Static UI must not call the private service');}}};
const get=path=>ingress.fetch(new Request(origin+path),env);

test('the retained closed ingress serves the current bootstrap and its required flow asset',async()=>{
 for(const name of ['index.html','style.css','media.js','app.js','flow.js','payments.js','generation-ui.js','finance.js','auth-bundle.js','screen-recording-crop.mjs','rig-filters.mjs','rig-filter-gallery.mjs']){
  const response=await get('/multiuser/'+name);
  assert.equal(response.status,200,name);
  assert.equal(response.headers.get('cache-control'),'no-store');
  assert.equal(await response.text(),readFileSync(new URL('./frontend/multiuser/'+name,import.meta.url),'utf8'),name+' must match the current reviewed source');
 }
 for(const path of ['/','/auth/callback']){
  const response=await get(path);
  assert.equal(response.status,200);
  assert.match(await response.text(),/src="\/multiuser\/auth-bundle\.js"/);
 }
});

test('the retained closed ingress serves a self-contained face module, worker and unchanged local model',async()=>{
 const main=await get('/multiuser/swap-face-check.mjs');
 assert.equal(main.status,200);
 assert.match(main.headers.get('content-type'),/^application\/javascript/);
 const exports=await import('data:text/javascript;base64,'+Buffer.from(await main.text()).toString('base64'));
 assert.equal(typeof exports.checkSwapFace,'function');
 assert.equal(typeof exports.disposeSwapFaceChecker,'function');
 assert.equal(exports.SWAP_FACE_MIN_SHARPNESS,40);
 assert.equal(exports.SWAP_FACE_WORKER_URL,'/multiuser/swap-face-worker.js');
 const worker=await get(exports.SWAP_FACE_WORKER_URL);
 assert.equal(worker.status,200);
 assert.match(worker.headers.get('content-type'),/^application\/javascript/);
 assert.match(worker.headers.get('content-security-policy'),/worker-src 'self';/);
 assert.doesNotMatch(worker.headers.get('content-security-policy'),/unsafe-eval|wasm-unsafe-eval/);
 const workerScript=await worker.text();
 assert.doesNotThrow(()=>new Script(workerScript));
 for(const [path,config]of Object.entries(FACE_STATIC_ASSETS)){
  const expected=readFileSync(new URL('./vendor/face/v1/'+config.name,import.meta.url));
  const response=await get(path);
  assert.equal(response.status,200,path);
  assert.equal(response.headers.get('content-type'),config.type);
  assert.equal(response.headers.get('content-length'),String(expected.length));
  assert.equal(response.headers.get('cross-origin-resource-policy'),'same-origin');
  assert.deepEqual(Buffer.from(await response.arrayBuffer()),expected);
  const head=await ingress.fetch(new Request(origin+path,{method:'HEAD'}),env);
  assert.equal(head.status,200);
  assert.equal(head.headers.get('content-length'),String(expected.length));
  assert.equal(head.body,null);
  assert.equal((await get(path+'?download=1')).status,404);
  assert.equal((await ingress.fetch(new Request(origin+path,{method:'POST'}),env)).status,404);
  assert.equal((await ingress.fetch(new Request(origin+path,{headers:{'sec-fetch-site':'cross-site'}}),env)).status,403);
  assert.equal((await ingress.fetch(new Request(origin+path),{...env,RIG_CLOSED_INGRESS_ENABLED:'no'})).status,403);
 }
 assert.equal((await get('/multiuser/face/v1/not-listed.bin')).status,404);
});

test('the closed filter route retains test and origin guards and strips identity before fixed public media fetches',async t=>{
 const catalog=JSON.stringify({version:1,filters:[]});
 const fixtures=new Map([
  ['filters.json',{type:'application/json',bytes:catalog}],
  ['posters/dance-012345abcdef.jpg',{type:'image/jpeg',bytes:new Uint8Array([0xff,0xd8,0xff])}],
  ['clips/dance-012345abcdef.mp4',{type:'video/mp4',bytes:new Uint8Array([1,2,3,4])}]
 ]);
 const calls=[];
 t.mock.method(globalThis,'fetch',async(url,init)=>{
  calls.push({url,init});
  const asset=fixtures.get(String(url).slice((FILTER_ORIGIN+'/').length));
  assert.ok(asset);
  assert.ok(String(url).startsWith(FILTER_ORIGIN+'/'));
  return new Response(asset.bytes,{headers:{'content-type':asset.type}});
 });
 for(const [path,asset]of fixtures){
  const response=await ingress.fetch(new Request(origin+'/rig-filters/'+path,{headers:{authorization:'Bearer a.b.c',cookie:'private=1','x-rig-gateway-user':'owner','oai-authenticated-user-id':'owner','sec-fetch-site':'same-origin'}}),env);
  assert.equal(response.status,200,path);
  assert.equal(response.headers.get('content-type'),asset.type);
  assert.deepEqual(Buffer.from(await response.arrayBuffer()),Buffer.from(asset.bytes));
  const call=calls.at(-1);
  assert.equal(call.url,FILTER_ORIGIN+'/'+path);
  assert.equal(call.init.method,'GET');
  assert.equal(call.init.credentials,'omit');
  assert.equal(call.init.redirect,'manual');
  assert.equal(call.init.referrerPolicy,'no-referrer');
  assert.deepEqual(Object.fromEntries(new Headers(call.init.headers)),{accept:asset.type});
 }
 const url=origin+'/rig-filters/filters.json';
 assert.equal((await ingress.fetch(new Request(url,{headers:{'sec-fetch-site':'cross-site'}}),env)).status,403);
 assert.equal((await ingress.fetch(new Request(url),{...env,RIG_CLOSED_INGRESS_ENABLED:'no'})).status,403);
 assert.equal((await ingress.fetch(new Request(url),{...env,RIG_MODE:'live'})).status,403);
 assert.equal((await ingress.fetch(new Request('https://other.invalid/rig-filters/filters.json'),env)).status,403);
 assert.equal((await ingress.fetch(new Request(url,{method:'POST',headers:{origin}}),env)).status,405);
 assert.equal((await ingress.fetch(new Request(url,{method:'HEAD'}),env)).status,405);
 assert.equal((await get('/rig-filters/filters.json?other=1')).status,400);
 assert.equal((await get('/rig-filters/unlisted.json')).status,404);
 assert.equal((await get('/rig-filters/posters/dance-012345abcdef.jpg%2f')).status,404);
 assert.equal(calls.length,fixtures.size,'rejected routes never reach the public origin');
});

test('the closed start page offers filters and both examples, whose media keeps its reviewed bytes and access controls',async()=>{
 const dom=new JSDOM(await (await get('/')).text());
 try{
  assert.equal(dom.window.document.querySelectorAll('.example-card video').length,2);
  assert.ok(dom.window.document.getElementById('filterGallery'));
  assert.ok(dom.window.document.getElementById('filterDialog'));
  for(const [path,{type}] of Object.entries(EXAMPLE_ASSETS)){
    const bytes=readFileSync(new URL('.'+path,import.meta.url));
    const response=await get(path);
    assert.equal(response.status,200,path);
    assert.equal(response.headers.get('content-type'),type);
    assert.equal(response.headers.get('cache-control'),'no-store');
    assert.deepEqual(Buffer.from(await response.arrayBuffer()),bytes);
    const head=await ingress.fetch(new Request(origin+path,{method:'HEAD'}),env);
    assert.equal(head.status,200);
    assert.equal(head.headers.get('content-length'),String(bytes.length));
    assert.equal(head.body,null);
    if(type==='video/mp4'){
     const partial=await ingress.fetch(new Request(origin+path,{headers:{range:'bytes=0-1'}}),env);
     assert.equal(partial.status,206);
     assert.equal(partial.headers.get('content-range'),`bytes 0-1/${bytes.length}`);
     assert.deepEqual(Buffer.from(await partial.arrayBuffer()),bytes.subarray(0,2));
    }
  }
  const url=origin+Object.keys(EXAMPLE_ASSETS).find(path=>EXAMPLE_ASSETS[path].type==='video/mp4');
  assert.equal((await get('/examples/unlisted.mp4')).status,404);
  assert.equal((await ingress.fetch(new Request(url,{method:'POST'}),env)).status,404);
  assert.equal((await ingress.fetch(new Request(url,{headers:{'sec-fetch-site':'cross-site'}}),env)).status,403);
  assert.equal((await ingress.fetch(new Request(url),{...env,RIG_CLOSED_INGRESS_ENABLED:'no'})).status,403);
 }finally{dom.window.close();}
});

test('the actual embedded auth script conceals cached private UI before auth configuration resolves and reloads once',async()=>{
 const response=await get('/multiuser/auth-bundle.js'),script=await response.text();
 const dom=new JSDOM(await (await get('/')).text(),{url:origin+'/',runScripts:'outside-only'}),w=dom.window,d=w.document;
 let reloads=0,release;
 const pending=new Promise(resolve=>{release=resolve;});
 w.fetch=async()=>{await pending;return Response.json({enabled:false});};
 const browser=new Proxy(w,{get(target,name){
  if(name==='location')return {href:origin+'/',reload(){reloads++;}};
  if(name==='addEventListener'||name==='removeEventListener')return target[name].bind(target);
  return Reflect.get(target,name,target);
 }});
 w.__artifactBrowser=browser;
 try{
  // Evaluate exactly the bytes served by the retained ingress. Only reload is
  // intercepted; the hosted auth-config request stays an offline fixture.
  w.eval('(function(window){'+script+'\n})(globalThis.__artifactBrowser);');
  d.getElementById('rigStudio').hidden=false;
  d.getElementById('quoteMessage').textContent='Private cached result';
  let concealed=false;
  w.addEventListener('pagehide',()=>{concealed=d.documentElement.style.display==='none';});
  w.dispatchEvent(new w.PageTransitionEvent('pagehide',{persisted:true}));
  assert.equal(concealed,true);
  assert.equal(d.documentElement.style.getPropertyPriority('display'),'important');
  w.dispatchEvent(new w.PageTransitionEvent('pageshow',{persisted:true}));
  assert.equal(reloads,1);
  assert.equal(d.documentElement.style.display,'none');
 }finally{release();await new Promise(resolve=>setTimeout(resolve,0));dom.window.close();}
});
