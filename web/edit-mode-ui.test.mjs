// “In de video” (video-swap): the person from the photo replaces the person
// in the video. Offered only when the server advertises video-swap.
import test from 'node:test';
import assert from 'node:assert/strict';
import {fixedFlow,settle} from './fixed-flow-ui-test-helper.mjs';

test('“In de video” is unavailable when the server does not advertise video-swap',async()=>{
 const f=await fixedFlow({qualities:['photo-standard','photo-pro']});
 try{
  await f.pick();f.next();
  assert.equal(f.el('editModeButton').disabled,true);f.el('editModeButton').click();
  assert.equal(f.w.rigGenerationQuality(),'photo-standard');assert.equal(f.el('motionModeButton').getAttribute('aria-checked'),'true');
 }finally{f.close();}
});

test('a server offering only video-swap opens directly on “In de video”',async()=>{
 const f=await fixedFlow({qualities:['video-swap']});
 try{
  f.d.dispatchEvent(new f.w.Event('rig-video-availability'));
  await f.pick();f.next();
  assert.equal(f.el('motionModeButton').disabled,true);assert.equal(f.el('editModeButton').getAttribute('aria-checked'),'true');
  assert.equal(f.el('qualityControl').hidden,true);assert.equal(f.w.rigGenerationQuality(),'video-swap');
 }finally{f.close();}
});

test('withdrawing video-swap while it is selected returns to “Op je foto”',async()=>{
 const f=await fixedFlow();
 try{
  await f.pick();f.next();f.el('editModeButton').click();assert.equal(f.w.rigGenerationQuality(),'video-swap');
  f.w.rigVideoQualities=['photo-standard','photo-pro'];f.d.dispatchEvent(new f.w.Event('rig-video-availability'));
  assert.equal(f.w.rigGenerationQuality(),'photo-standard');assert.equal(f.el('editModeButton').disabled,true);
 }finally{f.close();}
});

test('the mode choice is an accessible radio group',async()=>{
 const f=await fixedFlow();
 try{
  await f.pick();f.next();
  assert.equal(f.el('videoModeTabs').getAttribute('role'),'radiogroup');
  for(const id of ['motionModeButton','editModeButton'])assert.equal(f.el(id).getAttribute('role'),'radio');
  assert.match(f.el('motionModeButton').textContent,/Op je foto/);assert.match(f.el('editModeButton').textContent,/In de video/);
  f.el('editModeButton').click();
  assert.equal(f.el('editModeButton').getAttribute('aria-checked'),'true');assert.equal(f.el('motionModeButton').getAttribute('aria-checked'),'false');
 }finally{f.close();}
});

test('video-swap sends an empty prompt, the transfer policy, and transfer consent on start',async()=>{
 const f=await fixedFlow();
 try{
  await f.quote({mode:'video'});
  const request=f.quotes[0];
  assert.equal(request.quality,'video-swap');assert.equal(request.prompt,'');assert.equal(request.transferPolicy,'fal-temporary-links-v1');
  assert.equal(Object.hasOwn(request,'steadyCamera'),false);assert.equal(request.faceId,'asset-2');assert.deepEqual(request.angleIds,[]);
  assert.deepEqual(f.uploads.map(upload=>upload.kind),['image','image','video']);
  assert.equal(f.prepared[0].options.minSide,720);assert.equal(f.prepared[0].options.maxDuration,15);
  assert.equal(f.uploads.find(upload=>upload.kind==='video').headers['X-Rig-Duration-Seconds'],'10');
  assert.equal(f.el('quoteTitle').textContent,'In de video');
  assert.match(f.el('quoteMessage').textContent,/^Kost: 2 video's\./);
  f.el('confirmGeneration').click();await settle(()=>f.starts.length===1&&!f.w.rigGenerationBusy());
  assert.equal(f.starts[0].transferConsent,'fal-temporary-links-v1');
 }finally{f.close();}
});

test('a quote without the agreed transfer policy cannot be confirmed',async()=>{
 const f=await fixedFlow({quoteResponse:()=>({transferPolicy:undefined})});
 try{
  await f.quote({mode:'video'});
  assert.equal(f.el('confirmGeneration').hidden,true);assert.match(f.el('quoteMessage').textContent,/bestandsoverdracht kon niet worden bevestigd/);
 }finally{f.close();}
});

test('a photo quote that unexpectedly carries a transfer policy is refused',async()=>{
 const f=await fixedFlow({quoteResponse:()=>({transferPolicy:'fal-temporary-links-v1'})});
 try{await f.quote();assert.equal(f.el('confirmGeneration').hidden,true);}finally{f.close();}
});

test('a video smaller than 720 px explains why “In de video” cannot be used',async()=>{
 const f=await fixedFlow({video:{duration:20,width:1280,height:640}});
 try{
  await f.pick();f.next();f.el('editModeButton').click();
  assert.equal(f.el('modeIssue').hidden,false);assert.match(f.el('modeIssue').textContent,/minstens 720 × 720 pixels/);
  assert.equal(f.el('prepare').disabled,true);
  f.el('motionModeButton').click();assert.equal(f.el('modeIssue').hidden,true);assert.equal(f.el('prepare').disabled,false,'Op je foto still works');
 }finally{f.close();}
});

for(const fps of [15,120]){
 test(`a ${fps} fps video explains the 23–60 frames per second limit`,async()=>{
  const f=await fixedFlow({fps});
  try{
   await f.pick();f.next();f.el('editModeButton').click();
   await settle(()=>!f.el('modeIssue').hidden);
   assert.match(f.el('modeIssue').textContent,new RegExp(`ongeveer ${fps} beelden per seconde.*23 tot 60`));assert.equal(f.el('prepare').disabled,true);
  }finally{f.close();}
 });
}

test('a 30 fps 720p video is accepted for “In de video”',async()=>{
 const f=await fixedFlow({fps:30,video:{duration:12,width:720,height:1280}});
 try{await f.pick();f.next();f.el('editModeButton').click();await settle(()=>!f.el('prepare').disabled);assert.equal(f.el('modeIssue').hidden,true);}finally{f.close();}
});

test('changing the mode after a quote invalidates the reviewed confirmation',async()=>{
 const f=await fixedFlow();
 try{
  await f.quote({mode:'video'});assert.equal(f.el('confirmGeneration').hidden,false);
  f.el('quoteDialog').close();f.el('flowBack').click();f.el('motionModeButton').click();
  assert.equal(f.el('confirmGeneration').hidden,true);assert.equal(f.w.rigPreparedMedia(),null);
  f.el('confirmGeneration').click();await new Promise(resolve=>setTimeout(resolve,10));assert.equal(f.starts.length,0);
 }finally{f.close();}
});
