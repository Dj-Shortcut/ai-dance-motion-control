import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {JSDOM} from 'jsdom';
const html=readFileSync(new URL('./frontend/multiuser/index.html',import.meta.url),'utf8');
const app=readFileSync(new URL('./frontend/multiuser/app.js',import.meta.url),'utf8');
const media=readFileSync(new URL('./frontend/multiuser/media.js',import.meta.url),'utf8');
const tick=()=>new Promise(resolve=>setTimeout(resolve,0));
function fixture(){
 const dom=new JSDOM(html,{url:'https://rig.example.chatgpt.site/',runScripts:'outside-only'}),w=dom.window,d=w.document,el=id=>d.getElementById(id),created=[],revoked=[],images=[],paints=[];
 w.Blob=Blob;w.File=File;w.rigVideoEnabled=true;w.rigSessionActive=()=>true;w.rigVideoQualities=['photo-standard','photo-pro','video-swap'];
 w.MediaRecorder=class{static isTypeSupported(){return true;}};w.HTMLCanvasElement.prototype.captureStream=()=>{};w.HTMLMediaElement.prototype.captureStream=()=>{};
 w.URL.createObjectURL=blob=>{const url='blob:local-'+created.length;created.push({blob,url});return url;};w.URL.revokeObjectURL=url=>revoked.push(url);
 let automatic=true;
 w.Image=class{
  constructor(){this.naturalWidth=8064;this.naturalHeight=6048;images.push(this);}
  set src(value){this.url=value;if(value&&automatic)queueMicrotask(()=>this.onload?.());}
 };
 w.HTMLCanvasElement.prototype.getContext=function(){return {drawImage:(source,...args)=>paints.push({canvas:this,source,args})};};
 w.HTMLCanvasElement.prototype.toBlob=function(done,type,quality){done(new Blob([`${this.width}x${this.height}:${quality}`],{type}));};
 w.requestAnimationFrame=()=>1;w.cancelAnimationFrame=()=>{};
 for(const dialog of d.querySelectorAll('dialog')){dialog.showModal=function(){this.open=true;};dialog.close=function(){this.open=false;};}
 for(const video of d.querySelectorAll('video')){
  for(const [key,value] of Object.entries({duration:60,currentTime:0,paused:true,readyState:2,videoWidth:3840,videoHeight:2160}))Object.defineProperty(video,key,{configurable:true,writable:true,value});
  video.pause=()=>{};
 }
 w.eval(media);w.rigMedia.prepareVideo=async()=>({blob:new Blob(['prepared clip'],{type:'video/mp4'}),duration:5,width:1280,height:720});w.eval(app);
 const files=(id,...values)=>{Object.defineProperty(el(id),'files',{configurable:true,value:values});el(id).dispatchEvent(new w.Event('change',{bubbles:true}));};
 const file=(name,type,large=false)=>new File([large?new Uint8Array(20*1024*1024):'media'],name,{type});
 const load=async()=>{files('personInput',file('phone.jpg','image/jpeg'));await tick();files('motionInput',file('4k.mp4','video/mp4'));el('motionVideo').dispatchEvent(new w.Event('loadedmetadata'));};
 const prepare=async()=>{el('prepare').click();el('prepare').click();el('privacyConsent').checked=true;el('privacyConsent').dispatchEvent(new w.Event('change'));el('prepare').click();for(let i=0;i<50&&!w.rigPreparedMedia();i++)await tick();};
 return {dom,w,el,created,revoked,images,paints,files,file,load,prepare,manual:()=>{automatic=false;}};
}

test('a large phone photo becomes a bounded JPEG before the generation handoff',async()=>{
 const f=fixture();
 try{
  await f.load();
  const source=f.file('48mp-phone.png','image/png',true);assert.ok(source.size>16*1024*1024);
  f.files('personInput',source);await tick();assert.equal(f.el('personFrame').width,1280);assert.equal(f.el('personFrame').height,960);
  await f.prepare();const prepared=f.w.rigPreparedMedia();assert.ok(prepared,f.el('confirmStatus').textContent);
  assert.equal(prepared.image.blob.type,'image/jpeg');assert.ok(prepared.image.blob.size<16*1024*1024);assert.notEqual(prepared.image.blob,source);
  assert.equal(prepared.face,null);assert.equal(prepared.angles.length,0);
  assert.equal(prepared.video.blob.type,'video/mp4');
 }finally{f.dom.window.close();}
});
test('a photo still decoding cannot replace a newer photo choice',async()=>{
 const f=fixture();
 try{
  await f.load();f.manual();
  f.files('personInput',f.file('old.jpg','image/jpeg'));const old=f.images.at(-1);
  f.files('personInput',f.file('new.png','image/png'));const current=f.images.at(-1);
  old.onload();await tick();assert.equal(f.el('personFrame').hidden,true,'the stale decoder is ignored');assert.equal(f.el('prepare').disabled,true);
  current.onload();await tick();assert.equal(f.el('personFrame').hidden,false);assert.equal(f.el('prepare').disabled,false);
  f.files('personInput',f.file('broken.jpg','image/jpeg'));f.images.at(-1).onerror();await tick();
  assert.match(f.el('status').textContent,/kan niet worden geopend/);assert.equal(f.el('prepare').disabled,true);
 }finally{f.dom.window.close();}
});
test('a 4K source video is prepared through the bounded fragment step only',async()=>{
 const f=fixture();
 try{
  let options;f.w.rigMedia.prepareVideo=async(_v,_c,_s,duration,_k,_p,opts)=>{options=opts;return {blob:new Blob(['prepared clip'],{type:'video/mp4'}),duration,width:1280,height:720};};
  await f.load();await tick();await f.prepare();assert.ok(f.w.rigPreparedMedia());assert.equal(options.maxDuration,15);
 }finally{f.dom.window.close();}
});
test('the real photo decoder rejects active formats without a URL and fixes raster MIME independently of filenames',async()=>{
 const f=fixture();
 try{
  const initial=f.created.length;
  await assert.rejects(f.w.rigMedia.prepareImageFile(f.file('photo.jpg','image/svg+xml')),/JPG/);assert.equal(f.created.length,initial);
  const original=f.file('not-an-active-document.html','image/png',true),prepared=await f.w.rigMedia.prepareImageFile(original);
  const decoded=f.created[initial];assert.equal(decoded.blob.type,'image/png');assert.notEqual(decoded.blob,original);assert.ok(f.revoked.includes(decoded.url));
  assert.equal(prepared.width,1280);assert.equal(prepared.height,960);assert.equal(prepared.blob.type,'image/jpeg');assert.equal(f.images.at(-1).url,'');
 }finally{f.dom.window.close();}
});
