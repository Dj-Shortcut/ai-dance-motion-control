import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {JSDOM} from 'jsdom';
import ingress from './closed-access-ingress.mjs';

const origin='https://rig.local';
const env={RIG_CLOSED_INGRESS_ENABLED:'yes',RIG_MODE:'test',RIG_MOLLIE_MODE:'test',RIG_PUBLIC_ORIGIN:origin,CLOSED_PRIVATE_SERVICE:{fetch(){throw Error('Static UI must not call the private service');}}};
const get=path=>ingress.fetch(new Request(origin+path),env);

test('the retained closed ingress serves the current bootstrap and its required flow asset',async()=>{
 for(const name of ['index.html','style.css','media.js','app.js','flow.js','payments.js','generation-ui.js','finance.js','auth-bundle.js']){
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

test('every example video and poster on the closed start page serves its reviewed bytes',async()=>{
 const dom=new JSDOM(await (await get('/')).text());
 try{
  const videos=[...dom.window.document.querySelectorAll('.example-card video')];
  assert.equal(videos.length,2);
  for(const video of videos){
   for(const [attribute,type] of [['src','video/mp4'],['poster','image/jpeg']]){
    const path=video.getAttribute(attribute);
    assert.ok(path.startsWith('/examples/'));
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
  }
  const url=origin+videos[0].getAttribute('src');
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
