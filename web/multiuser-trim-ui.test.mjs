// Fragment trimmer on the choose screen: 3 seconds minimum, product maximum
// (photo-standard 9 s, photo-pro 10 s, video-swap 10 s), whole seconds.
import test from 'node:test';
import assert from 'node:assert/strict';
import {fixedFlow,settle} from './fixed-flow-ui-test-helper.mjs';

const range=f=>({start:Number(f.el('flowClipStart').value),end:Number(f.el('flowClipEnd').value),length:Number(f.el('flowClipEnd').value)-Number(f.el('flowClipStart').value)});
const key=(f,id,name)=>f.el(id).dispatchEvent(new f.w.KeyboardEvent('keydown',{key:name,bubbles:true,cancelable:true}));

test('a new source starts at zero with the longest fragment the product allows',async()=>{
 const f=await fixedFlow({video:{duration:42,width:1280,height:720}});
 try{
  await f.pick();f.next();
  assert.deepEqual(range(f),{start:0,end:9,length:9});assert.equal(f.el('flowClipLength').textContent,'0:00 – 0:09 · 9 s');
  assert.equal(f.el('flowClipStart').max,'42');
 }finally{f.close();}
});

test('moving the start keeps the length and stops three seconds before the end',async()=>{
 const f=await fixedFlow({video:{duration:20,width:1280,height:720}});
 try{
  await f.pick();f.next();
  f.el('flowClipStart').value='5';f.fire(f.el('flowClipStart'),'input');assert.equal(range(f).start,5);assert.equal(range(f).length,4,'the end stays put while the start moves right');
  f.el('flowClipEnd').value='14';f.fire(f.el('flowClipEnd'),'input');assert.deepEqual(range(f),{start:5,end:14,length:9});
  f.el('flowClipStart').value='19';f.fire(f.el('flowClipStart'),'input');assert.equal(range(f).start,17);assert.equal(range(f).length,3);
 }finally{f.close();}
});

test('keyboard steps move whole seconds within the product limits',async()=>{
 const f=await fixedFlow({video:{duration:20,width:1280,height:720}});
 try{
  await f.pick();f.next();
  key(f,'flowClipEnd','ArrowLeft');assert.equal(range(f).length,8);
  key(f,'flowClipEnd','ArrowRight');key(f,'flowClipEnd','ArrowRight');assert.equal(range(f).length,9,'standard cannot exceed 9 seconds');
  key(f,'flowClipEnd','PageDown');key(f,'flowClipEnd','PageDown');assert.equal(range(f).length,3);
  key(f,'flowClipStart','ArrowRight');assert.deepEqual(range(f),{start:1,end:4,length:3});
 }finally{f.close();}
});

test('the prepared fragment uses the chosen start and length',async()=>{
 const f=await fixedFlow({video:{duration:20,width:1280,height:720}});
 try{
  await f.pick();f.next();
  f.el('flowClipStart').value='4';f.fire(f.el('flowClipStart'),'input');f.el('flowClipEnd').value='10';f.fire(f.el('flowClipEnd'),'input');
  f.next();f.consent();f.next();await settle(()=>f.quotes.length===1&&!f.w.rigGenerationBusy());
  assert.equal(f.prepared[0].start,4);assert.equal(f.prepared[0].duration,6);
  assert.equal(f.uploads.find(upload=>upload.kind==='video').headers['X-Rig-Duration-Seconds'],'6');
  assert.equal(f.el('summaryLength').textContent,'6 seconden');
 }finally{f.close();}
});

test('a trimmed fragment shorter than the maximum is kept when the quality changes',async()=>{
 const f=await fixedFlow({video:{duration:20,width:1280,height:720}});
 try{
  await f.pick();f.next();
  f.el('flowClipEnd').value='6';f.fire(f.el('flowClipEnd'),'input');assert.equal(range(f).length,6);
  f.slider(1);assert.equal(range(f).length,6);f.el('editModeButton').click();assert.equal(range(f).length,6);
 }finally{f.close();}
});

test('changing the fragment after a quote invalidates the reviewed confirmation',async()=>{
 const f=await fixedFlow();
 try{
  await f.quote();assert.equal(f.el('confirmGeneration').hidden,false);
  f.el('quoteDialog').close();f.el('flowBack').click();f.el('flowClipEnd').value='5';f.fire(f.el('flowClipEnd'),'input');
  assert.equal(f.w.rigPreparedMedia(),null);assert.equal(f.el('confirmGeneration').hidden,true);
 }finally{f.close();}
});

test('a source shorter than three seconds cannot continue',async()=>{
 const f=await fixedFlow({video:{duration:2.5,width:1280,height:720}});
 try{
  f.file('personInput','photo.jpg','image/jpeg');f.file('motionInput','short.mp4','video/mp4');f.fire(f.el('motionVideo'),'loadedmetadata');
  await settle(()=>/minstens 3 seconden/.test(f.el('status').textContent));assert.equal(f.el('prepare').disabled,true);
 }finally{f.close();}
});

test('a fresh video resets the trimmer',async()=>{
 const f=await fixedFlow({video:{duration:20,width:1280,height:720}});
 try{
  await f.pick();f.next();f.el('flowClipStart').value='6';f.fire(f.el('flowClipStart'),'input');
  f.el('flowBack').click();f.file('motionInput','other.mp4','video/mp4');f.fire(f.el('motionVideo'),'loadedmetadata');
  await settle(()=>!f.el('prepare').disabled);f.next();assert.deepEqual(range(f),{start:0,end:9,length:9});
 }finally{f.close();}
});
