import test from 'node:test';
import assert from 'node:assert/strict';
import {fixedFlow,settle,source} from './fixed-flow-ui-test-helper.mjs';
import {failureMessage} from './generation-failure.mjs';
import {renderStudioSocialLogin} from './social-login-ui.mjs';
import {agentUiSources} from './scripts/generate-agent-ui.mjs';

const secret='private-user@example.invalid https://example.invalid/private RIG-PRIVATE 5000 USD';
const failure={state:'failed',failureCode:'provider_subject_not_detected',refundConfirmed:true,
 failureReason:{nl:secret,en:secret,fr:secret},prompt:secret,ownerDetails:secret};
async function history(status,language='nl'){
 const html=renderStudioSocialLogin(source('index.html'),{providers:['google'],language});
 const f=await fixedFlow({html,storage:new Map([['rig-generation-job','job-7']]),statusResponse:id=>({id,...status})});
 f.el('checkGeneration').click();
 await settle(()=>!f.w.rigGenerationBusy());
 return f;
}
const clipboard=(w,writeText)=>Object.defineProperty(w.navigator,'clipboard',{value:{writeText},configurable:true});

test('all fixed web help reasons come from the public failure catalogue',()=>{
 assert.ok(source('generation-ui.js')===agentUiSources().generation,'Regenerate the local code list with node web/scripts/generate-agent-ui.mjs');
});

for(const [lang,stage,copy] of [['nl','Videostatus','Vraag kopiëren'],['en','Video status','Copy question'],['fr','État de la vidéo','Copier la question']]){
 test('a finalized history failure only copies the reviewed local question ('+lang+')',async()=>{
  const f=await history(failure,lang),{w,el}=f,writes=[];
  try{
   const before=f.calls.length;
   clipboard(w,async text=>writes.push(text));
   w.eval(source('generation-ui.js')); // reloading must not register another handler
   assert.equal(el('agentFailureButton').hidden,false);
   assert.equal(el('agentFailureQuestion').textContent,'');
   el('agentFailureCopy').click();
   el('agentFailureButton').click();
   assert.equal(el('agentFailurePreview').hidden,false);
   const text=el('agentFailureQuestion').textContent;
   assert.equal(el('agentFailurePreview').lang,lang);
   assert.ok(text.includes(stage)&&text.includes(failureMessage(failure.failureCode)[lang]+' ('+failure.failureCode+')'));
   assert.doesNotMatch(text,/private|https?:|@|job-7|USD|5000|Fal|refund|tegoed|saldo/iu);
   assert.equal(el('agentFailureCopy').textContent,copy);
   assert.deepEqual(writes,[]);
   el('agentFailureCopy').click();await settle(()=>!el('agentFailureCopy').disabled);
   assert.deepEqual(writes,[text]);
   assert.equal(f.calls.length,before);assert.equal(f.starts.length+f.uploads.length+f.checkouts.length,0);
   el('agentFailureButton').click();el('agentFailureCopy').click();
   assert.equal(el('agentFailureQuestion').textContent,'');assert.equal(writes.length,1);
  }finally{f.close();}
 });
}

for(const [lang,label] of [['nl','Kopiëren en ChatGPT openen'],['en','Copy and open ChatGPT'],['fr','Copier et ouvrir ChatGPT']]){
 test('the explicit copy and ChatGPT action opens only the fixed home page ('+lang+')',async()=>{
  const f=await history(failure,lang),{el,w}=f,writes=[],opens=[];
  try{
   const before=f.calls.length,chat=el('agentFailureChat');
   clipboard(w,async text=>writes.push(text));
   w.open=(...args)=>{opens.push(args);return null;};
   w.eval(source('generation-ui.js'));
   chat.click();assert.deepEqual(writes,[]);assert.deepEqual(opens,[]);
   el('agentFailureButton').click();
   assert.equal(chat.textContent,label);assert.equal(chat.hidden,false);
   assert.equal(chat.querySelector('img').src,el('agentDialog').querySelector('[data-agent="chatgpt"] img').src);
   const text=el('agentFailureQuestion').textContent;
   el('agentFailureCopy').click();await settle(()=>!chat.disabled);
   assert.deepEqual(opens,[]);assert.equal(el('agentFailureTab'),null);
   chat.dataset.url='https://invalid.test/';
   chat.click();chat.click();el('agentFailureCopy').click();
   await settle(()=>!chat.disabled);
   assert.deepEqual(writes,[text,text]);assert.equal(opens.length,1);
   assert.deepEqual(opens[0].slice(0,2),['https://chatgpt.com/','_blank']);
   for(const flag of ['popup','noopener','noreferrer'])assert.ok(opens[0][2].split(',').includes(flag));
   assert.equal(el('agentFavorite').querySelector('img').src,chat.querySelector('img').src);
   const link=el('agentFailureTab');
   assert.equal(link.href,'https://chatgpt.com/');assert.equal(link.target,'_blank');
   assert.ok(link.relList.contains('noopener')&&link.relList.contains('noreferrer'));
   assert.equal(link.getAttribute('referrerpolicy'),'no-referrer');
   assert.ok(el('agentFailurePreview').contains(link));assert.ok(el('quoteDialog').open);
   assert.equal(f.calls.length,before);assert.equal(f.starts.length+f.uploads.length+f.checkouts.length,0);
   el('agentFailureButton').click();assert.equal(el('agentFailureTab'),null);
  }finally{f.close();}
 });
}

test('clipboard denial keeps the selectable question and never opens a chat',async()=>{
 const f=await history(failure),{el,w}=f,opens=[];
 try{
  clipboard(w,async()=>{throw Error(secret);});w.open=url=>opens.push(url);
  el('agentFailureButton').click();el('agentFailureChat').click();
  await settle(()=>!el('agentFailureChat').disabled);
  assert.deepEqual(opens,[]);assert.equal(el('agentFailureTab'),null);
  assert.match(el('agentFailureHint').textContent,/Selecteer de vraag/);
  assert.ok(el('agentFailureQuestion').textContent.includes(failure.failureCode));
  assert.equal(el('agentFailureCopy').disabled,false);
 }finally{f.close();}
});

test('a blocked window leaves one safe link and a changed destination or account cancels it',async()=>{
 const f=await history(failure),{el,w}=f;
 try{
  clipboard(w,async()=>{});w.open=()=>{throw Error(secret);};
  el('agentFailureButton').click();el('agentFailureChat').click();
  await settle(()=>!el('agentFailureChat').disabled);
  const link=el('agentFailureTab'),click=()=>link.dispatchEvent(new w.MouseEvent('click',{bubbles:true,cancelable:true}));
  assert.equal(link.href,'https://chatgpt.com/');assert.match(link.textContent,/nieuw tabblad/);
  assert.doesNotMatch(el('agentFailureHint').textContent,/private/);
  link.href='https://invalid.test/';assert.equal(click(),false);
  link.href='https://chatgpt.com/';w.rigSessionActive=()=>false;assert.equal(click(),false);
  el('authLogout').click();assert.equal(el('agentFailureTab'),null);
 }finally{f.close();}
});

for(const during of ['switch','signout','new-status','collapse','changed-preview']){
 test('a pending clipboard write never launches ChatGPT after '+during,async()=>{
  const f=await history(failure),{el,w}=f,opens=[];let finish;
  try{
   clipboard(w,()=>new Promise(resolve=>{finish=resolve;}));w.open=url=>opens.push(url);
   el('agentFailureButton').click();el('agentFailureChat').click();
   assert.deepEqual(opens,[]);assert.equal(el('agentFailureCopy').disabled,true);
   if(during==='switch')w.rigSessionActive=()=>true;
   if(during==='signout')el('authLogout').click();
   if(during==='new-status')w.document.dispatchEvent(new w.Event('rig-generation-tracking'));
   if(during==='collapse')el('agentFailureButton').click();
   if(during==='changed-preview')el('agentFailureQuestion').textContent=secret;
   finish();await new Promise(resolve=>setTimeout(resolve,0));
   assert.deepEqual(opens,[]);assert.equal(el('agentFailureTab'),null);
  }finally{f.close();}
 });
}

test('bad and absent codes never become part of the preview, including for the owner',async()=>{
 for(const failureCode of [undefined,secret,'constructor','__proto__',['provider_failed']]){
  const f=await history({...failure,funding:'owner-provider',finalizationConfirmed:true,failureCode});
  try{
   f.el('agentFailureButton').click();
   const text=f.el('agentFailureQuestion').textContent;
   assert.ok(text.includes(failureMessage('provider_failed').nl));
   assert.doesNotMatch(text,/private|https?:|@|job-7|USD|5000|fal\.ai|constructor|__proto__|provider_failed/iu);
  }finally{f.close();}
 }
});

test('unsettled billing, unknown status and successful results never show the help button',async()=>{
 for(const status of [
  {...failure,refundConfirmed:false},
  {...failure,funding:'owner-provider',finalizationConfirmed:false},
  {state:'needs_review'}, {state:'completed',videoPath:'/api/generations/job-7/video'}
 ]){
  const f=await history(status);
  try{
   f.el('agentFailureButton').click();assert.ok(f.el('agentFailureButton').hidden);
   assert.ok(f.el('agentFailurePreview').hidden);assert.equal(f.el('agentFailureQuestion').textContent,'');
  }finally{f.close();}
 }
});

test('a finalized initial refusal also offers selectable text if the clipboard is unavailable',async()=>{
 const f=await fixedFlow({generationResponse:()=>failure}),{el,w}=f;
 try{
  await f.quote();assert.ok(el('agentFailureButton').hidden);
  el('confirmGeneration').click();await settle(()=>!w.rigGenerationBusy());
  el('agentFailureButton').click();
  const question=el('agentFailureQuestion').textContent;
  assert.ok(question.includes(failure.failureCode));
  clipboard(w,async()=>{throw new Error(secret);});
  el('agentFailureCopy').click();await settle(()=>!el('agentFailureCopy').disabled);
  assert.match(el('agentFailureHint').textContent,/Selecteer de vraag/);
  assert.equal(el('agentFailureQuestion').textContent,question);
  assert.equal(el('agentFailurePreview').querySelector('input,textarea,form,a,[contenteditable]'),null);
  assert.equal(f.starts.length,1);
 }finally{f.close();}
});

test('a fresh status hides old help and late clipboard completion cannot restore it',async()=>{
 let status=failure,finish;
 const f=await fixedFlow({statusResponse:id=>({id,...status})}),{el,w}=f;
 try{
  await f.quote();el('confirmGeneration').click();await settle(()=>!w.rigGenerationBusy());
  clipboard(w,()=>new Promise(resolve=>{finish=resolve;}));
  el('agentFailureButton').click();el('agentFailureCopy').click();
  status={state:'unknown'};
  el('recentVideo').click();await settle(()=>!w.rigGenerationBusy());
  finish();await Promise.resolve();
  assert.equal(el('agentFailureHint').textContent,'');
  assert.ok(el('agentFailureButton').hidden&&el('agentFailurePreview').hidden);
  assert.equal(el('agentFailureQuestion').textContent,'');
 }finally{f.close();}
});

test('restoring an outstanding job clears the previous failure before any new request',async()=>{
 const f=await history(failure),{el,w}=f;
 try{
  el('agentFailureButton').click();assert.ok(!el('agentFailurePreview').hidden);
  f.storage.set('rig-generation-job','job-8');
  w.rigGenerationInstance.restore();
  assert.equal(el('checkGeneration').hidden,false);
  assert.ok(el('agentFailureButton').hidden&&el('agentFailurePreview').hidden);
  assert.equal(el('agentFailureQuestion').textContent,'');
 }finally{f.close();}
});

test('a changed preview, changed session or logged-out user cannot copy',async()=>{
 const f=await history(failure),{el,w}=f,writes=[];
 try{
  clipboard(w,text=>writes.push(text));
  el('agentFailureButton').click();
  const old=el('agentFailureQuestion').textContent;
  el('agentFailureQuestion').textContent=secret;el('agentFailureCopy').click();
  el('agentFailureQuestion').textContent=old;
  w.rigSessionActive=()=>false;el('agentFailureCopy').click();
  el('authLogout').click();el('agentFailureCopy').click();
  assert.equal(el('agentFailureQuestion').textContent,'');
  assert.ok(el('agentFailureButton').hidden&&el('agentFailurePreview').hidden);
  assert.deepEqual(writes,[]);
 }finally{f.close();}
});
