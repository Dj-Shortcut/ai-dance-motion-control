import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {fixedFlow,settle} from './fixed-flow-ui-test-helper.mjs';
const media=readFileSync(new URL('./frontend/multiuser/media.js',import.meta.url),'utf8');

function capability({recording=true,mp4=true,canvas=true,audio=true,throws=false}={}){
 let allocations=0,streams=0,recorders=0;
 class Canvas{}class Video{}
 if(canvas)Canvas.prototype.captureStream=()=>{streams++;throw Error('A support check must never create a stream');};
 if(audio)Video.prototype.captureStream=()=>{streams++;throw Error('A support check must never capture source audio');};
 class Recorder{constructor(){recorders++;}static isTypeSupported(){if(throws)throw Error('codec unsupported');return mp4;}}
 const context={window:{},HTMLCanvasElement:Canvas,HTMLVideoElement:Video,document:{createElement(){allocations++;throw Error('A support check must never allocate a canvas');}},...(recording?{MediaRecorder:Recorder}:{})};
 runInNewContext(media,context);
 return {check:context.window.rigMedia.preparationCapability,untouched:()=>({allocations,streams,recorders})};
}

test('pure capability check detects actual required APIs without reading media or creating capture resources',()=>{
 const available=capability();assert.equal(available.check({keepSound:true}).supported,true);assert.match(available.check({keepSound:false}).mime,/^video\/mp4/);
 assert.deepEqual(available.untouched(),{allocations:0,streams:0,recorders:0});
 for(const options of [{recording:false},{mp4:false},{canvas:false},{throws:true}]){const f=capability(options);assert.equal(f.check({keepSound:false}).supported,false);assert.equal(f.check({keepSound:false}).code,'mp4-recording');assert.deepEqual(f.untouched(),{allocations:0,streams:0,recorders:0});}
 const silentOnly=capability({audio:false});assert.equal(silentOnly.check({keepSound:true}).code,'source-audio');assert.equal(silentOnly.check({keepSound:false}).supported,true);
});

test('a browser without source-audio capture prepares a silent fragment instead of blocking the video',async()=>{
 const f=await fixedFlow({capability:({keepSound})=>keepSound?{supported:false,code:'source-audio',message:'Geluid kan hier niet mee.'}:{supported:true}});
 try{
  await f.quote();
  assert.equal(f.prepared.length,1);assert.equal(f.prepared[0].keepSound,false);
  assert.equal(f.quotes[0].keepSound,false);assert.equal(f.uploads.find(upload=>upload.kind==='video').headers['X-Rig-Keep-Sound'],'false');
 }finally{f.close();}
});

test('missing MP4 recording shows the browser message before any preparation or upload',async()=>{
 const f=await fixedFlow({capability:{supported:false,code:'mp4-recording',message:'Deze browser kan geen MP4-fragment maken. Gebruik Safari of Chrome.'}});
 try{
  await f.toConfirm();f.next();await settle(()=>f.el('confirmStatus').textContent!=='');
  assert.equal(f.el('confirmStatus').textContent,'Deze browser kan geen MP4-fragment maken. Gebruik Safari of Chrome.');
  assert.equal(f.prepared.length,0);assert.equal(f.uploads.length,0);assert.equal(f.quotes.length,0);
 }finally{f.close();}
});

test('a fully capable browser keeps the sound of the chosen fragment',async()=>{
 const f=await fixedFlow();
 try{await f.quote();assert.equal(f.prepared[0].keepSound,true);assert.equal(f.quotes[0].keepSound,true);}finally{f.close();}
});

test('reopening the same reviewed choice reuses the prepared files without encoding again',async()=>{
 const f=await fixedFlow();
 try{
  await f.quote();f.el('quoteDialog').close();f.next();
  await settle(()=>f.quotes.length===2&&!f.w.rigGenerationBusy());
  assert.equal(f.prepared.length,1,'the fragment is prepared once');
 }finally{f.close();}
});
