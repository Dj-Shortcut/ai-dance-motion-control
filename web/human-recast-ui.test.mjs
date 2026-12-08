// Older per-second qualities (standard, pro, edit-standard, human-recast,
// prompt-edit, reference-pair) may still be advertised by a server; the
// customer flow ignores them and only offers the three fixed products.
import test from 'node:test';
import assert from 'node:assert/strict';
import {fixedFlow,settle,source} from './fixed-flow-ui-test-helper.mjs';

const LEGACY=['standard','pro','edit-standard','human-recast','prompt-edit','reference-pair'];

test('a server advertising only legacy qualities cannot start the fixed flow',async()=>{
 const f=await fixedFlow({qualities:LEGACY});
 try{
  assert.equal(f.w.rigCanStartNewProject(),false);
  f.file('personInput','photo.jpg','image/jpeg');f.file('motionInput','dance.mp4','video/mp4');f.fire(f.el('motionVideo'),'loadedmetadata');
  await new Promise(resolve=>setTimeout(resolve,20));
  assert.equal(f.el('prepare').disabled,true);assert.equal(f.el('prepare').textContent,'Nog niet beschikbaar');
 }finally{f.close();}
});

test('legacy qualities next to fixed products never reach a quote request',async()=>{
 const f=await fixedFlow({qualities:[...LEGACY,'photo-standard','photo-pro','video-swap']});
 try{
  await f.quote({tier:'pro'});
  assert.equal(f.quotes.length,1);assert.equal(f.quotes[0].quality,'photo-pro');
  for(const legacy of LEGACY)assert.notEqual(f.w.rigGenerationQuality(),legacy);
 }finally{f.close();}
});

test('only one photo quality offered keeps the slider fixed on that quality',async()=>{
 for(const [quality,cost] of [['photo-standard','Standaard · kost 1 video'],['photo-pro',"Pro · kost 2 video's"]]){
  const f=await fixedFlow({qualities:[quality]});
  try{
   f.d.dispatchEvent(new f.w.Event('rig-video-availability'));
   await f.pick();f.next();
   assert.equal(f.el('qualitySlider').disabled,true);assert.equal(f.w.rigGenerationQuality(),quality);assert.equal(f.el('qualityCost').textContent,cost);
   f.slider(quality==='photo-pro'?0:1);assert.equal(f.w.rigGenerationQuality(),quality);
  }finally{f.close();}
 }
});

test('a quote answering a different quality than requested cannot be confirmed',async()=>{
 const f=await fixedFlow({quoteResponse:()=>({quality:'pro'})});
 try{await f.quote();assert.equal(f.el('confirmGeneration').hidden,true);assert.match(f.el('quoteMessage').textContent,/kon niet worden klaargezet/);}finally{f.close();}
});

test('a quote longer than the product maximum cannot be confirmed',async()=>{
 const f=await fixedFlow({quoteResponse:()=>({durationSeconds:15})});
 try{await f.quote();assert.equal(f.el('confirmGeneration').hidden,true);}finally{f.close();}
});

test('the generation script contains no Recast portrait, cleanup mask or reference-pair composer',()=>{
 const scripts=['app.js','flow.js','generation-ui.js'].map(source).join('\n');
 assert.doesNotMatch(scripts,/recastPortrait|cleanupMask|maskReview|pairSource|reference-pair-composer|tryShortVideo|rig-trial-continuation/);
});

test('an older workflow job is still followed to its result without a new generation',async()=>{
 let polls=0;
 const storage=new Map([['rig-generation-job','job-3']]);
 const f=await fixedFlow({storage,statusResponse:id=>(++polls<2?{id,state:'processing'}:{id,state:'completed',videoPath:`/api/generations/${id}/video`})});
 try{
  await settle(()=>!f.el('checkGeneration').hidden);
  f.w.setTimeout=(fn)=>setTimeout(fn,0);
  f.el('checkGeneration').click();
  await settle(()=>f.el('resultTitle').textContent==='Je video is klaar',`status: ${f.el('quoteMessage').textContent}`);
  assert.equal(f.starts.length,0);assert.equal(f.quotes.length,0);
 }finally{f.close();}
});
