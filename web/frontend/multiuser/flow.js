'use strict';
// Result screen lifecycle: progress, finished video, save/share and "Nog eentje".
(() => {
 window.rigFlowDispose?.();
 const el=id=>document.getElementById(id);
 if(!window.rigFlow||!el('resultTitle')||!el('quoteDialog'))return;
 const binding={request:window.rigRequest,active:window.rigSessionActive},controller=new AbortController();
 let disposed=false,processing=false,shareFile=null,shareSequence=0;
 const current=()=>!disposed&&window.rigRequest===binding.request&&window.rigSessionActive===binding.active&&binding.active?.()===true;
 const on=(target,type,handler,options={})=>target?.addEventListener(type,handler,{...options,signal:controller.signal});
 const hasSubmittedGeneration=()=>Boolean(window.rigScopedStorage?.getItem('rig-generation-pending')||window.rigScopedStorage?.getItem('rig-generation-job'));
 function renderNewVideo(){
  el('newVideo').hidden=window.rigFlow.view()!=='result'||processing;
  el('newVideo').disabled=window.rigCanStartNewProject?.()===false||window.rigGenerationBusy?.()===true||hasSubmittedGeneration();
 }
 function showProcessing(){
  if(!current())return;
  processing=true;shareSequence++;shareFile=null;
  el('resultDisplay').classList.add('is-processing');
  el('shareResult').hidden=true;el('export').hidden=true;el('resultVideo').pause();el('resultVideo').hidden=true;el('resultEmpty').hidden=false;
  el('resultTitle').textContent='Je video wordt gemaakt';el('status').textContent='Je video wordt gemaakt. Dit duurt meestal enkele minuten.';
  window.rigFlow.show('result',{focus:false});renderNewVideo();
  el('quoteDialog').classList.add('flow-processing');if(!el('quoteDialog').open)el('quoteDialog').showModal();
 }
 function finish(title){processing=false;el('resultDisplay').classList.remove('is-processing');el('quoteDialog').classList.remove('flow-processing');if(title)el('resultTitle').textContent=title;renderNewVideo();}
 async function prepareShare(){
  const sequence=++shareSequence;shareFile=null;el('shareResult').hidden=true;
  if(typeof navigator.share!=='function'||typeof navigator.canShare!=='function')return;
  const url=el('resultVideo').src;if(!url.startsWith('blob:'))return;
  try{
   const response=await fetch(url);const blob=await response.blob();
   if(!current()||processing||sequence!==shareSequence||el('resultVideo').src!==url||blob.size<1||blob.size>64*1024*1024)return;
   const file=new File([blob],'RIG-video.mp4',{type:'video/mp4'});
   if(navigator.canShare({files:[file]})){shareFile=file;el('shareResult').hidden=false;}
  }catch{}
 }
 on(el('newVideo'),'click',()=>{if(!current())return;if(window.rigNewDraft?.()!==false){shareSequence++;shareFile=null;el('newVideo').hidden=true;}});
 on(el('shareResult'),'click',async()=>{if(!current()||!shareFile)return;try{await navigator.share({files:[shareFile],title:'Mijn RIG-video'});}catch(error){if(error.name!=='AbortError')el('status').textContent='Delen lukte niet. Je kunt de video bewaren.';}});
 for(const name of ['rig-generation-accepted','rig-generation-intent','rig-generation-tracking'])on(document,name,showProcessing);
 on(document,'rig-generation-completed',()=>{finish('Je video is klaar');window.rigFlow.show('result');void prepareShare();});
 on(document,'rig-generation-failed',()=>{finish('Je video is niet gelukt');window.rigFlow.show('result',{focus:false});});
 // A refused or cancelled start returns to the confirmation screen.
 on(document,'rig-generation-not-started',()=>{finish();if(!hasSubmittedGeneration())window.rigFlow.show('confirm',{focus:false});});
 on(document,'rig-generation-busy-change',renderNewVideo);
 on(document,'rig-video-availability',renderNewVideo);
 const observer=new MutationObserver(()=>{if(current()&&el('quoteDialog').open&&!el('checkGeneration').hidden&&el('confirmGeneration').hidden&&hasSubmittedGeneration())showProcessing();});
 observer.observe(el('checkGeneration'),{attributes:true,attributeFilter:['hidden']});
 function dispose(){if(disposed)return;disposed=true;controller.abort();observer.disconnect();shareSequence++;shareFile=null;el('resultDisplay').classList.remove('is-processing');if(window.rigFlowDispose===dispose)delete window.rigFlowDispose;}
 window.rigFlowDispose=dispose;
 on(window,'pagehide',event=>{if(!event.persisted)dispose();});
 on(window,'pageshow',event=>{if(event.persisted&&current()&&hasSubmittedGeneration())showProcessing();});
 on(el('authLogout'),'click',dispose);
 if(hasSubmittedGeneration())queueMicrotask(()=>{if(current()&&el('quoteDialog').open)showProcessing();});
})();
