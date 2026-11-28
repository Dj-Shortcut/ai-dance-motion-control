import {test} from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';import {runInNewContext} from 'node:vm';
const script=readFileSync(new URL('./frontend/multiuser/media.js',import.meta.url),'utf8');
function setup({outputDuration=9,hidden=false,gap=false,blur=false,delayedPlay=false,failSetup,recorderErrorName,recorderErrorMessage='',errorOnStart=false,playPending=false,failFirstOnly=false}={}){
 let ms=0,painted=0,paintedAtStart=-1,steps=0,focus=true,resolvePlay,activeRecorder,recorders=0,recorderStops=0,failures=0,playCalls=0;const windowEvents={},docEvents={},tracks=[];
 const track=()=>{const value={stops:0,stop(){this.stops++;}};tracks.push(value);return value;};
 const video={duration:20,currentTime:0,videoWidth:640,videoHeight:480,readyState:2,seeking:false,paused:true,ended:false,pause(){this.paused=true},async play(){playCalls++;this.paused=false;if(playPending)await new Promise(()=>{});if(delayedPlay)await new Promise(resolve=>{resolvePlay=resolve})},addEventListener(){},removeEventListener(){}};
 video.captureStream=()=>{if(failSetup==='audio')throw Error('capture failed');const audio=track();return {getAudioTracks:()=>[audio],getTracks:()=>[audio]};};
 class Canvas{getContext(){return {drawImage(){painted++}}}captureStream(){const active=[track()];return {getTracks:()=>active,addTrack(value){if(failSetup==='addTrack')throw Error('track failed');active.push(value);}}}}
 const encoderError=()=>{if(!activeRecorder?.onerror||!recorderErrorName||failFirstOnly&&failures)return;failures++;activeRecorder.onerror({error:{name:recorderErrorName,message:recorderErrorMessage}});};
 class Recorder{constructor(){if(failSetup==='recorder')throw Error('recorder failed');recorders++;activeRecorder=this;this.mimeType='video/mp4';this.state='inactive'}static isTypeSupported(){return true}start(){paintedAtStart=painted;this.state='recording';if(errorOnStart)encoderError()}stop(){recorderStops++;this.state='inactive';this.ondataavailable?.({data:new Blob(['synthetic'],{type:'video/mp4'})});this.onstop?.()}}
 const check={duration:outputDuration,events:{},addEventListener(n,f){this.events[n]=f},removeEventListener(n){delete this.events[n]},set src(_){queueMicrotask(()=>this.events.loadedmetadata?.())},removeAttribute(){},load(){}};
 const document={visibilityState:hidden?'hidden':'visible',hasFocus:()=>focus,addEventListener(n,f){docEvents[n]=f},removeEventListener(n){delete docEvents[n]},createElement:k=>k==='canvas'?new Canvas():check};
 const window={addEventListener(n,f){windowEvents[n]=f},removeEventListener(n){delete windowEvents[n]}};
 const ctx={window,document,HTMLCanvasElement:Canvas,MediaRecorder:Recorder,Blob,URL:{createObjectURL:()=> 'blob:fake',revokeObjectURL(){}},performance:{now:()=>ms},setTimeout,clearTimeout,queueMicrotask,requestAnimationFrame:f=>setImmediate(()=>{steps++;ms+=34;if(!video.paused)video.currentTime+=gap&&steps===3?5.5:0.034;if(delayedPlay&&steps===30)resolvePlay?.();if(blur&&steps===3){focus=false;windowEvents.blur?.()}if(!errorOnStart)encoderError();f()}),cancelAnimationFrame:clearImmediate};
 runInNewContext(script,ctx);return {ctx,video,tracks,paintedAtStart:()=>paintedAtStart,steps:()=>steps,recorders:()=>recorders,recorderStops:()=>recorderStops,playCalls:()=>playCalls,listeners:()=>Object.keys(windowEvents).length+Object.keys(docEvents).length};
}
test('the prompt-edit invitation accepts its five-second trial and six-second full clip at the encoder',async()=>{
 const crop={x:0,y:0,w:100,h:100},options={minSide:720,maxDuration:6};
 for(const seconds of [5,6]){
  const f=setup({outputDuration:seconds});
  f.video.videoWidth=1280;f.video.videoHeight=720;
  const result=await f.ctx.window.rigMedia.prepareVideo(f.video,crop,1,seconds,false,()=>{},options);
  assert.ok(result.blob.size);
  assert.equal(f.recorders(),1);
 }
 const f=setup();
 await assert.rejects(f.ctx.window.rigMedia.prepareVideo(f.video,crop,0,7,false,()=>{},options),/3 tot 6 seconden/);
 assert.equal(f.recorders(),0);
});
test('first frame is drawn before recorder begins on an intact recording',async()=>{const f=setup();const result=await f.ctx.window.rigMedia.prepareVideo(f.video,{x:0,y:0,w:100,h:100},0,9,false);assert.ok(result.blob.size);assert.ok(f.paintedAtStart()>=1)});
test('a long playback gap fails instead of accepting a partial video',async()=>{const f=setup({gap:true});await assert.rejects(f.ctx.window.rigMedia.prepareVideo(f.video,{x:0,y:0,w:100,h:100},0,9,false),/onderbroken/)});
test('painting continues while the play promise resolves late',async()=>{const f=setup({delayedPlay:true});const result=await f.ctx.window.rigMedia.prepareVideo(f.video,{x:0,y:0,w:100,h:100},0,9,false);assert.ok(result.blob.size)});
test('losing focus stops capture and hidden tabs never begin',async()=>{const f=setup({blur:true});await assert.rejects(f.ctx.window.rigMedia.prepareVideo(f.video,{x:0,y:0,w:100,h:100},0,9,false),/onderbroken/);const hidden=setup({hidden:true});await assert.rejects(hidden.ctx.window.rigMedia.prepareVideo(hidden.video,{x:0,y:0,w:100,h:100},0,9,false),/Houd RIG in beeld/);assert.equal(hidden.paintedAtStart(),-1)});
test('focus loss interrupts even while play has not resolved',async()=>{const f=setup({blur:true,delayedPlay:true});await assert.rejects(f.ctx.window.rigMedia.prepareVideo(f.video,{x:0,y:0,w:100,h:100},0,9,false),/onderbroken/)});
test('a failed audio stream, track attachment or recorder construction stops every acquired track exactly once',async()=>{
 for(const failSetup of ['audio','addTrack','recorder']){
  const f=setup({failSetup});await assert.rejects(f.ctx.window.rigMedia.prepareVideo(f.video,{x:0,y:0,w:100,h:100},0,9,true),/failed/);
  assert.equal(f.paintedAtStart(),-1);assert.equal(f.tracks.length,failSetup==='audio'?1:2);assert.ok(f.tracks.every(track=>track.stops===1));
 }
});

for(const playPending of [false,true])test(`an MP4 encoder error stops every track promptly even with playback pending=${playPending}`,{timeout:2000},async()=>{
 const f=setup({recorderErrorName:'NotSupportedError',recorderErrorMessage:'PRIVATE filename /secret/example.mp4',playPending});
 await assert.rejects(f.ctx.window.rigMedia.prepareVideo(f.video,{x:0,y:0,w:100,h:100},0,9,true),error=>{
  assert.equal(error.code,'browser_recording_failed');assert.equal(error.recorderErrorName,'NotSupportedError');assert.match(error.message,/bestanden en keuzes blijven klaarstaan.*Probeer opnieuw/);assert.doesNotMatch(error.message,/PRIVATE|secret|example/);return true;
 });
 assert.equal(f.video.paused,true);assert.equal(f.recorders(),1);assert.equal(f.recorderStops(),1);assert.equal(f.listeners(),0);assert.equal(f.tracks.length,2);assert.ok(f.tracks.every(track=>track.stops===1));
 const stoppedAt=f.steps();await new Promise(resolve=>setImmediate(resolve));assert.equal(f.steps(),stoppedAt,'no drawing loop survives an encoder error');
});

test('an encoder error raised during start rejects safely, ignores trailing output, and never exposes an arbitrary error name',async()=>{
 const f=setup({recorderErrorName:'PRIVATE_CUSTOM_ERROR_'.repeat(100),errorOnStart:true});
 await assert.rejects(f.ctx.window.rigMedia.prepareVideo(f.video,{x:0,y:0,w:100,h:100},0,9,false),error=>{assert.equal(error.recorderErrorName,'UnknownError');assert.doesNotMatch(error.message,/PRIVATE/);return true;});
 assert.equal(f.recorders(),1);assert.equal(f.recorderStops(),1);assert.equal(f.playCalls(),0);assert.equal(f.listeners(),0);assert.ok(f.tracks.every(track=>track.stops===1));
});

test('a failed encoder preserves the source and starts another attempt only after an explicit retry',async()=>{
 const f=setup({recorderErrorName:'UnknownError',failFirstOnly:true}),crop={x:0,y:0,w:100,h:100};
 await assert.rejects(f.ctx.window.rigMedia.prepareVideo(f.video,crop,0,9,true),/MP4 voorbereiden/);
 await new Promise(resolve=>setImmediate(resolve));assert.equal(f.recorders(),1,'no automatic retry');assert.deepEqual(crop,{x:0,y:0,w:100,h:100});assert.equal(f.video.duration,20);
 const result=await f.ctx.window.rigMedia.prepareVideo(f.video,crop,0,9,true);assert.equal(f.recorders(),2);assert.equal(result.type,'video/mp4');assert.ok(result.blob.size);assert.equal(f.listeners(),0);assert.ok(f.tracks.every(track=>track.stops===1));
});
