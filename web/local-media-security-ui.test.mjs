import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {JSDOM} from 'jsdom';

const html=readFileSync(new URL('./frontend/multiuser/index.html',import.meta.url),'utf8');
const app=readFileSync(new URL('./frontend/multiuser/app.js',import.meta.url),'utf8');
function fixture(){
 const dom=new JSDOM(html,{url:'https://rig.example.chatgpt.site/',runScripts:'outside-only'}),w=dom.window,d=w.document,el=id=>d.getElementById(id),created=[],revoked=[];
 w.rigVideoEnabled=true;w.rigSessionActive=()=>true;w.rigVideoQualities=['photo-standard','photo-pro','video-swap'];
 w.URL.createObjectURL=blob=>{const url=`blob:https://rig.example.chatgpt.site/${created.length}`;created.push({blob,url});return url;};w.URL.revokeObjectURL=url=>revoked.push(url);
 w.requestAnimationFrame=()=>1;w.cancelAnimationFrame=()=>{};
 for(const video of d.querySelectorAll('video')){
  for(const [key,value] of Object.entries({duration:10,currentTime:0,paused:true,readyState:2,videoWidth:1280,videoHeight:720}))Object.defineProperty(video,key,{configurable:true,writable:true,value});
  video.pause=()=>{};
 }
 w.Image=class{constructor(){this.naturalWidth=1280;this.naturalHeight=720;}set src(value){this.url=value;this.onload();}};
 w.rigMedia={paint(){},bounds:crop=>crop,dimensions:()=>({width:1280,height:720}),videoDimensions:()=>({width:1280,height:720}),prepareImageFile:async()=>({blob:new w.Blob(['prepared'],{type:'image/jpeg'}),width:1280,height:720})};
 w.eval(app);
 const files=(id,...values)=>{Object.defineProperty(el(id),'files',{configurable:true,value:values});el(id).dispatchEvent(new w.Event('change',{bubbles:true}));};
 const file=(name,type,bytes='media')=>new w.File([bytes],name,{type});
 const text=blob=>new Promise((resolve,reject)=>{const reader=new w.FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=()=>reject(reader.error);reader.readAsText(blob);});
 return {dom,w,el,created,revoked,files,file,text};
}

test('every local media input rejects active documents and wrong media roles before creating a URL',()=>{
 const f=fixture();
 try{
  for(const id of ['personInput','motionInput']){
   for(const [name,type] of [['photo.jpg','text/html'],['video.mp4','image/svg+xml'],['unknown.mp4','']]){
    f.files(id,f.file(name,type,'<svg onload="alert(1)"></svg>'));
    assert.equal(f.created.length,0,`${id} must reject ${type||'an unknown MIME type'}`);
   }
  }
  f.files('motionInput',f.file('not-a-video.jpg','image/jpeg'));
  f.files('personInput',f.file('not-a-photo.mp4','video/mp4'));
  assert.equal(f.created.length,0);assert.equal(f.el('resultVideo').hasAttribute('src'),false);assert.equal(f.el('export').hasAttribute('href'),false);
  assert.equal(f.el('personInput').getAttribute('accept').includes('video'),false,'the photo picker offers only images');
 }finally{f.dom.window.close();}
});

test('previews use new blobs with fixed non-active MIME types, never the selected File',async()=>{
 const f=fixture(),payload='<html><script>window.injected=true</script></html>';
 try{
  for(const type of ['image/jpeg','image/png','image/webp']){
   const source=f.file('untrusted.html',type,payload);f.files('personInput',source);
   const {blob}=f.created.at(-1);assert.notEqual(blob,source);assert.equal(blob.type,type);assert.equal(await f.text(blob),payload);
   assert.equal(f.w.injected,undefined);
  }
  for(const type of ['video/mp4','video/quicktime','video/webm']){
   const source=f.file('untrusted.html',type,payload);f.files('motionInput',source);
   const {blob,url}=f.created.at(-1);assert.notEqual(blob,source);assert.equal(blob.type,type);assert.equal(f.el('motionVideo').src,url);
  }
  f.files('motionInput',f.file('clip.mp4','video/mp4;codecs=avc1.42E01E'));
  assert.equal(f.created.at(-1).blob.type,'video/mp4');assert.equal(f.el('motionVideo').src,f.created.at(-1).url);assert.equal(f.el('clipPreview').src,f.created.at(-1).url);
 }finally{f.dom.window.close();}
});

test('replacing local media revokes the old URL and page exit revokes current URLs',()=>{
 const f=fixture();
 try{
  f.files('motionInput',f.file('first.mp4','video/mp4'));const first=f.created.at(-1).url;
  f.files('motionInput',f.file('second.webm','video/webm'));const second=f.created.at(-1).url;
  assert.deepEqual(f.revoked,[first]);assert.equal(f.el('motionVideo').src,second);
  f.w.dispatchEvent(new f.w.Event('pagehide'));assert.ok(f.revoked.includes(second));
 }finally{f.dom.window.close();}
});

test('a cached page preserves local media links until the document actually exits',()=>{
 const f=fixture();try{
  f.files('personInput',f.file('person.jpg','image/jpeg'));
  f.files('motionInput',f.file('motion.mp4','video/mp4'));
  const urls=f.created.map(entry=>entry.url),motion=f.el('motionVideo').src;
  f.w.dispatchEvent(new f.w.PageTransitionEvent('pagehide',{persisted:true}));
  assert.equal(urls.some(url=>f.revoked.includes(url)),false,'a cached document still owns its media');
  f.w.dispatchEvent(new f.w.PageTransitionEvent('pageshow',{persisted:true}));
  assert.equal(f.el('motionVideo').src,motion);
  f.w.dispatchEvent(new f.w.PageTransitionEvent('pagehide',{persisted:false}));
  assert.ok(urls.every(url=>f.revoked.includes(url)),'an actual page exit still releases all local media');
 }finally{f.dom.window.close();}
});
