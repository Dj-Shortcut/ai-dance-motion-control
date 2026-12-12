'use strict';
// RIG customer flow: one photo + one video, three fixed products.
// Start (choose files) -> Choose (where, fragment, quality) -> Confirm -> Result.
// Prices are flat and quoted by the server; the interface only counts videos.
(() => {
const $=id=>document.getElementById(id);
// Keep in sync with web/fixed-products.mjs (classic script; no module import).
const VIDEO_CENTS=250;
const PRODUCTS=Object.freeze({
 'photo-standard':Object.freeze({priceCents:250,maxSeconds:9}),
 'photo-pro':Object.freeze({priceCents:500,maxSeconds:10}),
 'video-swap':Object.freeze({priceCents:500,maxSeconds:10})
});
const MIN_SECONDS=3,SWAP_MIN_SIDE=720,SWAP_MIN_FPS=23,SWAP_MAX_FPS=60;
// Photo products receive the existing motion instruction; the swap uses one
// fixed server-side instruction and must be sent without a prompt.
const PHOTO_PROMPT='Laat de persoon op mijn foto de bewegingen uit de video natuurlijk nadoen. Behoud het uiterlijk van mijn foto.';
const videosText=n=>n===1?'1 video':`${n} video's`;
const videoCount=cents=>Number.isSafeInteger(cents)&&cents>0?Math.floor(cents/VIDEO_CENTS):0;
const clock=value=>{const t=Math.round(value);return `${Math.floor(t/60)}:${String(t%60).padStart(2,'0')}`};
const decimal=value=>new Intl.NumberFormat('nl-BE',{maximumFractionDigits:1}).format(value);
window.rigFixedProducts=PRODUCTS;window.rigVideoUnitCents=VIDEO_CENTS;

const urls={};
let personFile=null,imageSource=null,motionFile=null,motionLoadingFile=null;
let mode='photo',tier='standard',clipStart=0,clipLength=0,view='start',busy=false,prepared=null,revision=0;
let swapCheck={file:null,fps:null,pending:false};
let swapFace=null,filterGallery=null,selectedFilter=null,disposed=false,motionSelection=0,disposeFaceChecker=null;
const filterBinding={active:window.rigSessionActive,storage:window.rigScopedStorage},FILTER_SELECTION_KEY='rig-selected-filter:v1';
const filterSessionCurrent=()=>!disposed&&window.rigSessionActive===filterBinding.active&&window.rigScopedStorage===filterBinding.storage&&filterBinding.active?.()===true;
const crops={person:{x:0,y:0,w:100,h:100},motion:{x:0,y:0,w:100,h:100}};
const fullCrop=()=>({x:0,y:0,w:100,h:100});

const quality=()=>mode==='video'?'video-swap':tier==='pro'?'photo-pro':'photo-standard';
const product=()=>PRODUCTS[quality()];
const offered=q=>Array.isArray(window.rigVideoQualities)&&window.rigVideoQualities.includes(q);
const photoOffered=()=>offered('photo-standard')||offered('photo-pro');
const enabled=()=>window.rigVideoEnabled===true&&window.rigSessionActive?.()===true&&offered(quality());
const motionDuration=()=>{const d=$('motionVideo').duration;return motionFile&&Number.isFinite(d)?d:0;};
const maxLength=()=>Math.max(0,Math.min(product().maxSeconds,Math.floor(motionDuration()-clipStart+1e-7)));
const costVideos=(q=quality())=>PRODUCTS[q].priceCents/VIDEO_CENTS;
const balanceKnown=()=>Number.isSafeInteger(window.rigBalanceCents)&&window.rigBalanceCents>=0;
// Only credit-funded accounts have a video balance; the owner's own provider account has none.
const countsBalance=()=>['credits','sponsored','owner'].includes(window.rigVideoFunding);
const balanceTooLow=()=>countsBalance()&&balanceKnown()&&window.rigBalanceCents<product().priceCents;
const generationOpen=()=>{try{return !!window.rigScopedStorage?.getItem('rig-generation-pending')||!!window.rigScopedStorage?.getItem('rig-generation-job');}catch{return true;}};

window.rigGenerationQuality=quality;
window.rigPreparedMedia=()=>prepared;
window.rigSwapFaceCurrent=media=>media===prepared&&media?.quality==='video-swap'&&faceReady();
window.rigMotionSelected=()=>Boolean(motionFile);
window.rigCanStartNewProject=()=>window.rigVideoEnabled===true&&(photoOffered()||offered('video-swap'));
window.rigStartPhotoSelection={
 canEdit:()=>Boolean(personFile&&imageSource),
 cropButton:()=>$('personCropButton'),
 async prepare(){if(!personFile||!imageSource)throw Error('Kies eerst een foto om te bewerken.');return (await window.rigMedia.prepareImage(imageSource,crops.person)).blob;},
 use(file){putInputFile('personInput',file);usePersonFile(file);}
};

function mediaType(file){return typeof file?.type==='string'?file.type.split(';',1)[0].trim().toLowerCase():'';}
function acceptsMedia(file,kind){const type=mediaType(file);return kind==='image'?['image/jpeg','image/png','image/webp'].includes(type):['video/mp4','video/quicktime','video/webm'].includes(type);}
function previewBlob(file){
 // A filename or uploaded MIME label cannot make an active document safe.
 // Preview URLs always carry a literal, non-active media type.
 switch(mediaType(file)){
  case 'image/jpeg':return new Blob([file],{type:'image/jpeg'});
  case 'image/png':return new Blob([file],{type:'image/png'});
  case 'image/webp':return new Blob([file],{type:'image/webp'});
  case 'video/mp4':return new Blob([file],{type:'video/mp4'});
  case 'video/quicktime':return new Blob([file],{type:'video/quicktime'});
  case 'video/webm':return new Blob([file],{type:'video/webm'});
  default:throw Error('Dit bestandstype kan niet veilig worden geopend.');
 }
}
function setURL(key,file){const url=URL.createObjectURL(previewBlob(file));if(urls[key])URL.revokeObjectURL(urls[key]);urls[key]=url;return url;}
function putInputFile(id,file){try{const transfer=new DataTransfer();transfer.items.add(file);$(id).files=transfer.files;}catch{}}
function status(text){$('status').textContent=text;}
// Only Start explains the next pick; later steps have their own verdicts.
function startHint(text){status(view==='start'?text:'');}
function invalidate(){
 revision++;
 if(prepared){prepared=null;document.dispatchEvent(new Event('rig-prepared-change'));}
 render();
}

// ---------- Screens ----------
const screens=()=>[...document.querySelectorAll('[data-flow-screen]')];
const titles={choose:'Wat moet er gebeuren?',confirm:'Klaar om te maken'};
function show(next,{focus=true}={}){
 view=next;if(next==='choose'||next==='confirm')status('');render();
 if(!focus)return;
 const target=next==='start'?$('startTitle'):next==='result'?$('resultTitle'):$('flowTitle');
 target?.focus?.({preventScroll:true});window.scrollTo?.({top:0,behavior:'instant'});
}
function render(){
 document.body.dataset.flowView=view;
 for(const screen of screens())screen.hidden=screen.dataset.flowScreen!==view;
 const stepped=view==='choose'||view==='confirm';
 $('flowNavigation').hidden=!stepped;
 if(stepped){
  const step=view==='choose'?2:3;
  $('flowStep').textContent=`Stap ${step} van 3`;$('flowTitle').textContent=titles[view];
  for(const [index,bar] of [...$('flowProgress').children].entries())bar.dataset.complete=String(index<step);
 }
 renderStart();renderChoose();renderConfirm();renderPrimary();
}
function renderStart(){
 const loaded=!!personFile&&!!imageSource,video=!!motionFile;
 $('personChoose').hidden=loaded;$('personFrame').hidden=!loaded;$('personName').hidden=!personFile;$('personCropButton').hidden=!loaded;
 $('motionChoose').hidden=!!motionLoadingFile;$('motionVideo').hidden=!motionLoadingFile;$('motionName').hidden=!motionLoadingFile;$('motionCropButton').hidden=!video;
 for(const id of ['personChoose','personName','motionChoose','motionName','personCropButton','motionCropButton'])$(id).disabled=busy;
 const credit=$('selectedFilterCredit');
 if(credit){credit.hidden=!selectedFilter;if(selectedFilter){credit.textContent=`Video van ${selectedFilter.maker} · Pexels`;credit.href=selectedFilter.source;}}
 filterGallery?.render();
}

// The photo stays in this browser. Check the exact file/crop before any upload.
const faceCropKey=()=>JSON.stringify(crops.person);
function faceCurrent(){return swapFace&&swapFace.file===personFile&&swapFace.cropKey===faceCropKey()&&swapFace.session===window.rigSessionActive&&swapFace.session?.()===true;}
function faceReady(){return Boolean(faceCurrent()&&!swapFace.pending&&swapFace.result?.status==='usable');}
function resetFaceCheck(){swapFace?.abort.abort();swapFace=null;}
function faceMessage(){
 if(!personFile)return 'Kies eerst een foto.';
 if(!faceCurrent()||swapFace.pending)return 'Foto controleren…';
 if(swapFace.error)return 'De foto kon niet worden gecontroleerd. Probeer opnieuw of kies een andere foto.';
 if(swapFace.result?.status==='no-face')return 'Geen gezicht gevonden. Kies een foto waarop je gezicht duidelijk zichtbaar is.';
 if(swapFace.result?.status==='blurry')return 'Je gezicht is te wazig. Kies een scherpere foto.';
 return 'Je gezicht is duidelijk genoeg voor In de video.';
}
// Same 0–100 score as the Android app: 600 and above is 100.
function faceScore(sharpness){return Math.min(100,Math.max(0,Math.round(Math.sqrt(Math.max(0,sharpness)/600)*100)));}
function renderFaceCheck(){
 const panel=$('faceCheck');if(!panel)return;
 panel.hidden=mode!=='video';if(panel.hidden)return;
 const good=faceReady(),pending=!faceCurrent()||swapFace.pending;
 panel.dataset.state=good?'good':pending?'checking':'bad';
 $('faceCheckTitle').textContent=good?'Goede foto':pending?'Foto controleren…':swapFace.result?.status==='blurry'?'Gezicht te wazig':swapFace.result?.status==='no-face'?'Geen gezicht':'Niet te controleren';
 $('faceCheckMessage').textContent=faceMessage();
 const score=swapFace?.result?.sharpness;
 $('faceCheckScore').hidden=!Number.isFinite(score);$('faceCheckScore').textContent=Number.isFinite(score)?`Scherpte: ${faceScore(score)} van 100`:'';
 $('faceCheckRetry').hidden=pending||good;$('faceCheckRetry').disabled=busy;
 $('faceCheckChange').hidden=good;$('faceCheckChange').disabled=busy;
}
async function checkSwapPhoto(){
 if(disposed||mode!=='video'||!personFile||!imageSource||window.rigSessionActive?.()!==true)return;
 if(faceCurrent())return swapFace.promise;
 resetFaceCheck();
 const operation={file:personFile,cropKey:faceCropKey(),crop:{...crops.person},session:window.rigSessionActive,abort:new AbortController(),pending:true,result:null,error:null,promise:null};
 swapFace=operation;render();
 const current=()=>!disposed&&swapFace===operation&&!operation.abort.signal.aborted&&faceCurrent();
 operation.promise=(async()=>{
  try{
   let check=window.rigCheckSwapFace;
   if(!check){const module=await import('/multiuser/swap-face-check.mjs');if(disposed){module.disposeSwapFaceChecker();return;}disposeFaceChecker=module.disposeSwapFaceChecker;check=module.checkSwapFace;}
   if(!current())return;
   const result=await check({file:operation.file,crop:operation.crop,signal:operation.abort.signal});
   if(current())operation.result=result;
  }catch(error){if(current())operation.error=error;}
  finally{if(current()){operation.pending=false;render();}}
 })();
 return operation.promise;
}
$('faceCheckRetry')?.addEventListener('click',()=>{if(!busy){resetFaceCheck();void checkSwapPhoto();}});
$('faceCheckChange')?.addEventListener('click',()=>{if(!busy)$('personInput').click();});
function swapIssue(){
 if(mode!=='video'||!motionFile)return '';
 const video=$('motionVideo');
 try{window.rigMedia.videoDimensions(video,crops.motion,{minSide:SWAP_MIN_SIDE});}
 catch{return 'Deze video is te klein voor ‘In de video’. Kies een video van minstens 720 × 720 pixels, of kies ‘Op je foto’.';}
 if(swapCheck.file===motionFile&&Number.isFinite(swapCheck.fps)&&(swapCheck.fps<SWAP_MIN_FPS||swapCheck.fps>SWAP_MAX_FPS))
  return `Deze video heeft ongeveer ${Math.round(swapCheck.fps)} beelden per seconde. ‘In de video’ werkt met video’s van 23 tot 60 beelden per seconde. Kies een andere video, of kies ‘Op je foto’.`;
 return '';
}
function renderChoose(){
 const photo=mode==='photo';
 $('motionModeButton').setAttribute('aria-checked',String(photo));$('editModeButton').setAttribute('aria-checked',String(!photo));
 $('motionModeButton').disabled=busy||!photoOffered();$('editModeButton').disabled=busy||!offered('video-swap');
 const issue=swapIssue();$('modeIssue').textContent=issue;$('modeIssue').hidden=!issue;
 renderFaceCheck();
 $('qualityControl').hidden=!photo;
 $('qualitySlider').value=tier==='pro'?'1':'0';$('qualitySlider').disabled=busy||!offered('photo-standard')||!offered('photo-pro');
 $('qualitySlider').setAttribute('aria-valuetext',tier==='pro'?'Pro':'Standaard');
 $('qualityCost').textContent=(tier==='pro'?'Pro':'Standaard')+' · kost '+videosText(costVideos());
 const duration=motionDuration(),valid=duration>=MIN_SECONDS,first=$('flowClipStart'),last=$('flowClipEnd');
 first.disabled=last.disabled=!valid||busy;first.max=last.max=valid?String(duration):'0';
 first.value=String(clipStart);last.value=String(clipStart+clipLength);
 $('flowClipLength').textContent=valid?`${clock(clipStart)} – ${clock(clipStart+clipLength)} · ${decimal(clipLength)} s`:'—';
 const rail=first.parentElement;rail?.style.setProperty('--clip-start',valid?`${clipStart/duration*100}%`:'0%');rail?.style.setProperty('--clip-end',valid?`${(clipStart+clipLength)/duration*100}%`:'100%');
 $('clipHint').textContent=`Van ${MIN_SECONDS} tot ${product().maxSeconds} seconden.`;
}
function renderConfirm(){
 const photo=mode==='photo';
 $('summaryMode').textContent=photo?'Op je foto':'In de video';
 $('summaryQualityRow').hidden=!photo;$('summaryQuality').textContent=tier==='pro'?'Pro':'Standaard';
 $('summaryLength').textContent=`${decimal(clipLength)} seconden`;
 $('confirmCost').textContent=window.rigVideoFunding==='owner-provider'?'Kost: je eigen fal-account':'Kost: '+videosText(costVideos());
 $('privacyConsent').disabled=busy;
}
function renderPrimary(){
 const primary=$('prepare'),footer=primary.closest('footer');
 primary.hidden=view==='result';
 $('newVideo').hidden=view!=='result';
 if(footer)footer.dataset.view=view;
 if(view==='start'){
  primary.textContent=window.rigCanStartNewProject()?'Verder':'Nog niet beschikbaar';
  primary.disabled=busy||!window.rigCanStartNewProject()||!imageSource||!motionFile||motionDuration()<MIN_SECONDS;
 }else if(view==='choose'){
  primary.textContent='Verder';
  primary.disabled=busy||!enabled()||!!swapIssue()||(mode==='video'&&(!faceReady()||swapCheck.pending&&swapCheck.file===motionFile))||clipLength<MIN_SECONDS||clipLength>product().maxSeconds;
 }else if(view==='confirm'){
  const low=balanceTooLow();
  primary.textContent=busy?'Bezig met voorbereiden…':low?'Koop video\'s':'Maak mijn video';
  primary.dataset.action=low?'buy':'make';
  primary.disabled=busy||!enabled()||(mode==='video'&&!faceReady())||(!low&&!$('privacyConsent').checked)||(!low&&generationOpen());
 }
}

// ---------- Choosing files ----------
function drawPerson(source){
 const w=source.naturalWidth||source.videoWidth,h=source.naturalHeight||source.videoHeight;if(!w||!h)return;
 imageSource=source;
 try{window.rigMedia.paint($('personFrame'),source,crops.person,1280,1280);}catch{}
 render();document.dispatchEvent(new Event('rig-photo-selection'));
 if(mode==='video')void checkSwapPhoto();
}
function usePersonFile(file){
 resetFaceCheck();
 personFile=file;imageSource=null;crops.person=fullCrop();invalidate();
 const url=setURL('person',file),image=new Image();
 image.onload=()=>{if(personFile!==file)return;if(Math.min(image.naturalWidth,image.naturalHeight)<340){status('Kies een foto van minstens 340 × 340 pixels.');personFile=null;render();return;}drawPerson(image);startHint(motionFile?'Klaar. Druk op Verder.':'Kies nu een video.');};
 image.onerror=()=>{if(personFile===file){personFile=null;status('Deze afbeelding kan niet worden geopend.');render();}};
 image.src=url;
}
function useMotionFile(file,filter=null){
 motionSelection++;filterGallery?.cancelRestore?.();
 selectedFilter=filter;
 if(filterSessionCurrent())try{if(filter)filterBinding.storage?.setItem(FILTER_SELECTION_KEY,JSON.stringify({version:1,filter}));else filterBinding.storage?.removeItem(FILTER_SELECTION_KEY);}catch{}
 cancelAutoCrop();if(cropTarget==='motion'&&$('cropDialog').open)$('cropDialog').close();
 motionLoadingFile=file;motionFile=null;crops.motion=fullCrop();clipStart=0;clipLength=0;swapCheck={file:null,fps:null,pending:false};invalidate();
 const video=$('motionVideo');video.pause();video.src=setURL('motion',file);$('clipPreview').src=urls.motion;
 video.onloadedmetadata=()=>{
  if(motionLoadingFile!==file||motionFile===file)return;
  if(!Number.isFinite(video.duration)||video.duration<MIN_SECONDS){selectedFilter=null;if(filterSessionCurrent())try{filterBinding.storage?.removeItem(FILTER_SELECTION_KEY);}catch{}status('Kies een video van minstens 3 seconden.');render();return;}
  motionFile=file;clipStart=0;clipLength=Math.min(product().maxSeconds,Math.floor(video.duration+1e-7));
  try{video.currentTime=Math.min(0.1,video.duration);}catch{}
  startHint(personFile?'Klaar. Druk op Verder.':'Kies nu een foto.');render();
  if(mode==='video')void checkFrameRate();
 };
 video.onerror=()=>{if(motionLoadingFile===file){motionLoadingFile=null;selectedFilter=null;if(filterSessionCurrent())try{filterBinding.storage?.removeItem(FILTER_SELECTION_KEY);}catch{}status('Deze video kan niet worden geopend in je browser.');render();}};
 render();
}
for(const [button,input] of [['personChoose','personInput'],['personName','personInput'],['motionChoose','motionInput'],['motionName','motionInput']])$(button).addEventListener('click',()=>{if(!busy)$(input).click();});
$('personInput').addEventListener('change',event=>{const file=event.target.files[0];if(!file)return;if(!acceptsMedia(file,'image')){event.target.value='';status('Kies een JPG-, PNG- of WebP-foto.');return;}usePersonFile(file);});
$('motionInput').addEventListener('change',event=>{const file=event.target.files[0];if(!file)return;if(!acceptsMedia(file,'video')){event.target.value='';status('Kies een MP4-, MOV- of WebM-video.');return;}useMotionFile(file);});

// Best-effort frame-rate probe for 'In de video'. Browsers without frame
// callbacks skip it; the server still verifies the prepared fragment.
async function measureFrameRate(file){
 const probe=document.createElement('video');
 if(typeof probe.requestVideoFrameCallback!=='function')return null;
 probe.muted=true;probe.playsInline=true;probe.preload='auto';
 const url=URL.createObjectURL(previewBlob(file));probe.src=url;
 try{
  await new Promise((resolve,reject)=>{const timer=setTimeout(reject,4000);probe.onloadedmetadata=()=>{clearTimeout(timer);resolve();};probe.onerror=()=>{clearTimeout(timer);reject();};});
  const times=[];
  await new Promise(resolve=>{
   const timer=setTimeout(resolve,2000);
   const step=(now,meta)=>{times.push(meta.mediaTime);if(times.length>=14){clearTimeout(timer);resolve();}else probe.requestVideoFrameCallback(step);};
   probe.requestVideoFrameCallback(step);probe.play().catch(()=>{clearTimeout(timer);resolve();});
  });
  probe.pause();
  const deltas=times.slice(1).map((t,i)=>t-times[i]).filter(d=>d>0.001&&d<1).sort((a,b)=>a-b);
  if(deltas.length<6)return null;
  return 1/deltas[Math.floor(deltas.length/2)];
 }catch{return null;}
 finally{probe.removeAttribute('src');try{probe.load();}catch{}URL.revokeObjectURL(url);}
}
async function checkFrameRate(){
 const file=motionFile;if(!file||swapCheck.file===file)return;
 swapCheck={file,fps:null,pending:true};render();
 const fps=await (window.rigMeasureFrameRate??measureFrameRate)(file);
 if(swapCheck.file!==file)return;
 swapCheck={file,fps,pending:false};render();
}

// ---------- Choose screen ----------
// A fragment left at the longest allowed length follows the new product's
// maximum; a shorter, deliberately trimmed fragment is kept when it still fits.
function fitClip(wasMax){const max=maxLength();clipLength=wasMax?max:Math.max(Math.min(clipLength,max),Math.min(MIN_SECONDS,max));}
function setMode(next){
 if(busy||next===mode||!['photo','video'].includes(next))return;
 if(next==='photo'&&!photoOffered()||next==='video'&&!offered('video-swap'))return;
 const wasMax=clipLength===maxLength();
 mode=next;
 if(mode==='photo'&&!offered(quality()))tier=offered('photo-standard')?'standard':'pro';
 fitClip(wasMax);
 invalidate();document.dispatchEvent(new Event('rig-generation-mode-change'));
 if(mode==='video'){void checkFrameRate();void checkSwapPhoto();}
}
$('motionModeButton').addEventListener('click',()=>setMode('photo'));
$('editModeButton').addEventListener('click',()=>setMode('video'));
$('qualitySlider').addEventListener('input',()=>{
 const next=$('qualitySlider').value==='1'?'pro':'standard';if(busy||next===tier)return;
 if(!offered(next==='pro'?'photo-pro':'photo-standard')){render();return;}
 const wasMax=clipLength===maxLength();tier=next;fitClip(wasMax);invalidate();document.dispatchEvent(new Event('rig-generation-mode-change'));
});
function setClip(start,length){clipStart=Math.max(0,start);clipLength=length;invalidate();seekPreview();}
$('flowClipStart').addEventListener('input',()=>{
 const duration=motionDuration();if(duration<MIN_SECONDS)return;
 const end=clipStart+clipLength;
 let start=Math.min(Math.max(0,Number($('flowClipStart').value)),duration-MIN_SECONDS);
 start=Math.round(start*10)/10;
 let length=Math.floor(end-start+1e-7);
 length=Math.max(MIN_SECONDS,Math.min(product().maxSeconds,length,Math.floor(duration-start+1e-7)));
 setClip(start,length);
});
$('flowClipEnd').addEventListener('input',()=>{
 const duration=motionDuration();if(duration<MIN_SECONDS)return;
 const length=Math.max(MIN_SECONDS,Math.min(product().maxSeconds,Math.floor(Number($('flowClipEnd').value)-clipStart+1e-7),Math.floor(duration-clipStart+1e-7)));
 setClip(clipStart,length);
});
// Whole-second keyboard steps; a tenth-second native step would round away.
for(const [id,edge] of [['flowClipStart','start'],['flowClipEnd','end']])$(id).addEventListener('keydown',event=>{
 if($(id).disabled||event.altKey||event.ctrlKey||event.metaKey)return;
 const delta={ArrowLeft:-1,ArrowDown:-1,ArrowRight:1,ArrowUp:1,PageDown:-5,PageUp:5}[event.key];
 if(delta===undefined)return;event.preventDefault();
 const duration=motionDuration(),max=product().maxSeconds;
 if(edge==='end')setClip(clipStart,Math.max(MIN_SECONDS,Math.min(max,clipLength+delta,Math.floor(duration-clipStart+1e-7))));
 else{const start=Math.min(Math.max(0,clipStart+delta),duration-MIN_SECONDS);setClip(start,Math.max(MIN_SECONDS,Math.min(max,clipLength,Math.floor(duration-start+1e-7))));}
});
const preview=$('clipPreview');
function seekPreview(){if(preview.readyState>=1){try{preview.currentTime=clipStart;}catch{}}}
preview.addEventListener('loadedmetadata',seekPreview);
preview.addEventListener('click',()=>{if(preview.paused){if(preview.currentTime<clipStart||preview.currentTime>=clipStart+clipLength)seekPreview();void preview.play().catch(()=>{});}else preview.pause();});
preview.addEventListener('timeupdate',()=>{if(!preview.paused&&preview.currentTime>=clipStart+clipLength){preview.pause();seekPreview();}});

// ---------- Confirm screen ----------
function drawConfirm(){
 for(const [source,target,crop] of [[imageSource,$('confirmPhoto'),crops.person],[$('motionVideo'),$('confirmVideo'),crops.motion]]){
  try{if(source)window.rigMedia.paint(target,source,crop,480,600);}catch{}
 }
}
$('privacyConsent').addEventListener('change',renderPrimary);
async function prepareMedia(){
 if(busy||!enabled()||!imageSource||!motionFile||!$('privacyConsent').checked)return;
 if(generationOpen()){status('Er loopt nog een opdracht. Bekijk eerst de status via Mijn video\'s.');return;}
 const q=quality(),limit=product().maxSeconds,start=clipStart,seconds=clipLength;
 if(q==='video-swap'&&!faceReady()){void checkSwapPhoto();$('confirmStatus').textContent=faceMessage();return;}
 // Reopen the same reviewed files after a closed confirmation, without encoding again.
 if(prepared&&prepared.quality===q&&prepared.selectedSeconds===seconds){document.dispatchEvent(new Event('rig-prepared-ready'));return;}
 if(!Number.isInteger(seconds)||seconds<MIN_SECONDS||seconds>limit||start+seconds>motionDuration()+1e-3){$('confirmStatus').textContent=`Kies een fragment van ${MIN_SECONDS} tot ${limit} seconden.`;return;}
 try{const issue=photoGeometryIssue(window.rigMedia.dimensions(imageSource,crops.person,1280,1280));if(issue){$('confirmStatus').textContent=issue==='Kies een minder brede of minder hoge uitsnede.'?'Je foto is te breed of te hoog. Snij je foto bij (Foto bijsnijden) en probeer opnieuw.':'Je foto is te klein. Kies een foto van minstens 340 × 340 pixels.';return;}}catch{}
 let keepSound=true,capability=window.rigMedia.preparationCapability?.({keepSound:true})??{supported:true};
 if(!capability.supported&&capability.code==='source-audio'){keepSound=false;capability=window.rigMedia.preparationCapability({keepSound:false});}
 if(!capability.supported){$('confirmStatus').textContent=capability.message;return;}
 busy=true;const current=revision,session=window.rigSessionActive;render();
 const say=text=>{$('confirmStatus').textContent=text;};
 const check=()=>{if(current!==revision||session!==window.rigSessionActive||window.rigSessionActive?.()!==true)throw Error('Je keuze of aanmelding is gewijzigd. Probeer opnieuw.');};
 try{
  say('Je foto voorbereiden…');
  const image=await window.rigMedia.prepareImage(imageSource,crops.person);check();
  const face=q==='video-swap'?await window.rigMedia.prepareImage(imageSource,swapFace.result.closeUp):null;check();
  say('Je fragment voorbereiden… Houd RIG in beeld.');
  const video=await window.rigMedia.prepareVideo($('motionVideo'),crops.motion,start,seconds,keepSound,p=>say(`Je fragment voorbereiden… ${Math.round(p*100)}% · Houd RIG in beeld.`),{maxDuration:15,...(q==='video-swap'?{minSide:SWAP_MIN_SIDE}:{})});
  check();
  prepared={image,video,selectedSeconds:seconds,quality:q,keepSound,steady:false,prompt:q==='video-swap'?'':PHOTO_PROMPT,face,swapFaceChecked:q==='video-swap',angles:[],filter:selectedFilter};
  say('Je bestanden staan klaar.');
 }catch(error){prepared=null;say(error?.message||'Je fragment kon niet worden voorbereid. Probeer opnieuw.');}
 finally{busy=false;render();}
 if(prepared)document.dispatchEvent(new Event('rig-prepared-ready'));
}
function buyVideos(){$('creditsButton').click();}
$('prepare').addEventListener('click',()=>{
 const primary=$('prepare');if(primary.disabled||busy)return;
 if(view==='start'){show('choose');if(mode==='video'){void checkFrameRate();void checkSwapPhoto();}return;}
 if(view==='choose'){$('confirmStatus').textContent='';show('confirm');drawConfirm();return;}
 if(view==='confirm'){if(primary.dataset.action==='buy')buyVideos();else void prepareMedia();}
});
$('flowBack').addEventListener('click',()=>{if(busy)return;show(view==='confirm'?'choose':'start');});
document.addEventListener('rig-buy-videos',buyVideos);
for(const event of ['rig-balance-updated','rig-video-availability','rig-generation-busy-change'])document.addEventListener(event,()=>{
 if(event==='rig-video-availability'&&mode==='photo'&&!photoOffered()&&offered('video-swap'))mode='video';
 if(event==='rig-video-availability'&&mode==='video'&&!offered('video-swap')&&photoOffered())mode='photo';
 if(event==='rig-video-availability'&&mode==='photo'&&!offered(quality())&&photoOffered())tier=offered('photo-standard')?'standard':'pro';
 if(mode==='video')void checkSwapPhoto();
 render();
});

// ---------- Cropping ----------
let cropTarget=null,autoCropOperation=null;
const cropSource=()=>cropTarget==='person'?imageSource:$('motionVideo');
function cropValues(){return {x:Number($('cropX').value),y:Number($('cropY').value),w:Number($('cropW').value),h:Number($('cropH').value)};}
function setCropFields(crop){for(const k of ['x','y','w','h'])$('crop'+k.toUpperCase()).value=crop[k];previewCrop();}
function photoGeometryIssue({width,height}){
 if(width<340||height<340)return 'Kies een uitsnede van minstens 340 × 340 pixels.';
 if(width/height<.4||width/height>2.5)return 'Kies een minder brede of minder hoge uitsnede.';
 return '';
}
function previewCrop(){
 try{
  const canvas=$('cropPreview'),selection=$('cropSelection'),crop=window.rigMedia.bounds(cropValues()),source=cropSource();
  const size=window.rigMedia.dimensions(source,crop,1280,1280);
  window.rigMedia.paint(canvas,source,fullCrop(),640,360);
  if(canvas.width>0&&canvas.height>0)$('cropStage').style.width=`min(100%, ${Math.floor(260*canvas.width/canvas.height)}px)`;
  Object.assign(selection.style,{left:`${crop.x}%`,top:`${crop.y}%`,width:`${crop.w}%`,height:`${crop.h}%`});
  if(cropTarget==='person'){const issue=photoGeometryIssue(size);if(issue)throw Error(issue);}
  else if(size.width<340||size.height<340)throw Error('Kies een uitsnede van minstens 340 × 340 pixels.');
  $('cropError').textContent='';$('applyCrop').disabled=false;
 }catch(e){$('cropError').textContent=e.message;$('applyCrop').disabled=true;}
}
function cancelAutoCrop(){if(autoCropOperation)autoCropOperation.abort.abort();autoCropOperation=null;$('autoCrop').disabled=false;}
// Screen recordings: propose the embedded video area; Apply still commits it.
async function suggestMotionCrop(){
 if(cropTarget!=='motion'||!motionFile||!$('cropDialog').open||busy)return;
 cancelAutoCrop();const operation={abort:new AbortController(),file:motionFile,fields:JSON.stringify(cropValues()),active:window.rigSessionActive};autoCropOperation=operation;
 const current=()=>autoCropOperation===operation&&!operation.abort.signal.aborted&&cropTarget==='motion'&&$('cropDialog').open&&motionFile===operation.file&&JSON.stringify(cropValues())===operation.fields&&window.rigSessionActive===operation.active&&operation.active?.()===true;
 $('autoCrop').disabled=true;$('autoCropStatus').hidden=false;$('autoCropStatus').textContent='Videovlak zoeken…';
 try{
  const suggest=window.rigSuggestScreenCrop??(await import('/multiuser/screen-recording-crop.mjs')).suggestScreenRecordingCrop;
  if(!current())return;
  const result=await suggest(operation.file,{signal:operation.abort.signal});if(!current())return;
  if(!result?.proposal||result.confidence<.9){$('autoCropStatus').textContent='Geen duidelijk videovlak gevonden. Sleep het kader zelf.';return;}
  const crop=window.rigMedia.bounds(result.proposal);window.rigMedia.dimensions(cropSource(),crop,1280,1280);
  setCropFields(crop);$('autoCropStatus').textContent='Uitsnede voorgesteld. Controleer het kader en bewaar.';
 }catch(error){if(current())$('autoCropStatus').textContent=error?.code==='canceled'?'Zoeken gestopt.':'Geen voorstel beschikbaar. Je kunt de hoeken zelf slepen.';}
 finally{if(autoCropOperation===operation){autoCropOperation=null;$('autoCrop').disabled=false;}}
}
const motionHasCrop=()=>Object.entries(fullCrop()).some(([k,v])=>crops.motion[k]!==v);
for(const [id,target] of [['personCropButton','person'],['motionCropButton','motion']])$(id).addEventListener('click',()=>{
 if(busy||!cropSource())return;
 cancelAutoCrop();cropTarget=target;for(const k of ['x','y','w','h'])$('crop'+k.toUpperCase()).value=crops[target][k];
 $('cropTitle').textContent=target==='person'?'Foto bijsnijden':'Video bijsnijden';$('autoCrop').hidden=target!=='motion';$('autoCropStatus').hidden=true;
 $('cropDialog').showModal();previewCrop();if(target==='motion'&&!motionHasCrop())void suggestMotionCrop();
});
$('autoCrop').addEventListener('click',suggestMotionCrop);
$('cropDialog').addEventListener('close',cancelAutoCrop);
for(const k of ['X','Y','W','H'])$('crop'+k).addEventListener('input',()=>{cancelAutoCrop();$('autoCropStatus').hidden=true;previewCrop();});
function adjustedCrop(initial,handle,dx,dy){
 const source=cropSource(),width=source.videoWidth||source.naturalWidth||source.width,height=source.videoHeight||source.naturalHeight||source.height;
 if(!width||!height)return initial;
 const minW=Math.min(100,Math.ceil(6400/width)),minH=Math.min(100,Math.ceil(6400/height)),clamp=(n,min,max)=>Math.max(min,Math.min(max,n));
 let left=initial.x,top=initial.y,right=initial.x+initial.w,bottom=initial.y+initial.h;dx=Math.round(dx);dy=Math.round(dy);
 if(handle==='move')return {x:clamp(left+dx,0,100-initial.w),y:clamp(top+dy,0,100-initial.h),w:initial.w,h:initial.h};
 if(handle.includes('w'))left=clamp(left+dx,0,right-minW);
 if(handle.includes('e'))right=clamp(right+dx,left+minW,100);
 if(handle.includes('n'))top=clamp(top+dy,0,bottom-minH);
 if(handle.includes('s'))bottom=clamp(bottom+dy,top+minH,100);
 return {x:left,y:top,w:right-left,h:bottom-top};
}
let cropDrag=null;
$('cropStage').addEventListener('pointerdown',e=>{const handle=e.target.closest('[data-crop-handle]')?.dataset.cropHandle;if(!['move','nw','ne','sw','se'].includes(handle))return;cancelAutoCrop();$('autoCropStatus').hidden=true;const rect=$('cropStage').getBoundingClientRect();if(!rect.width||!rect.height)return;cropDrag={handle,initial:cropValues(),x:e.clientX,y:e.clientY,width:rect.width,height:rect.height,pointerId:e.pointerId};$('cropStage').setPointerCapture(e.pointerId);e.preventDefault();});
$('cropStage').addEventListener('pointermove',e=>{if(!cropDrag||cropDrag.pointerId!==e.pointerId)return;setCropFields(adjustedCrop(cropDrag.initial,cropDrag.handle,(e.clientX-cropDrag.x)*100/cropDrag.width,(e.clientY-cropDrag.y)*100/cropDrag.height));e.preventDefault();});
for(const type of ['pointerup','pointercancel','lostpointercapture'])$('cropStage').addEventListener(type,e=>{if(cropDrag?.pointerId===e.pointerId)cropDrag=null;});
$('cropStage').addEventListener('keydown',e=>{const handle=e.target.closest('[data-crop-handle]')?.dataset.cropHandle;if(!['nw','ne','sw','se'].includes(handle))return;const step=e.shiftKey?5:1,delta={ArrowLeft:[-step,0],ArrowRight:[step,0],ArrowUp:[0,-step],ArrowDown:[0,step]}[e.key];if(!delta)return;cancelAutoCrop();$('autoCropStatus').hidden=true;setCropFields(adjustedCrop(cropValues(),handle,...delta));e.preventDefault();});
$('resetCrop').addEventListener('click',()=>{cancelAutoCrop();$('autoCropStatus').hidden=true;setCropFields(fullCrop());});
$('applyCrop').addEventListener('click',()=>{
 cancelAutoCrop();
 try{
  window.rigMedia.bounds(cropValues());crops[cropTarget]=cropValues();$('cropDialog').close();
  if(cropTarget==='person'&&imageSource){resetFaceCheck();drawPerson(imageSource);}
  if(cropTarget==='motion'){swapCheck=swapCheck.file===motionFile?swapCheck:{file:null,fps:null,pending:false};}
  invalidate();status('Uitsnede bewaard.');
 }catch(e){$('cropError').textContent=e.message;}
});

// ---------- Generation lifecycle hooks used by flow.js ----------
window.rigFlow={
 show:(next,options)=>show(next,options),
 view:()=>view,
 newDraft(){
  if(busy||generationOpen()||window.rigGenerationBusy?.()===true)return false;
  prepared=null;$('privacyConsent').checked=false;$('confirmStatus').textContent='';invalidate();show('start');return true;
 }
};
window.rigNewDraft=()=>window.rigFlow.newDraft();
function dispose(){if(disposed)return;disposed=true;resetFaceCheck();disposeFaceChecker?.();disposeFaceChecker=null;filterGallery?.dispose();cancelAutoCrop();Object.values(urls).forEach(url=>URL.revokeObjectURL(url));}
window.addEventListener('pagehide',event=>{if(!event.persisted)dispose();});
$('authLogout').addEventListener('click',dispose);
// Load the optional catalog without delaying the customer's own uploads.
if($('filterGallery'))void (async()=>{
 try{
  const create=window.rigCreateFilterGallery??(await import('/multiuser/rig-filter-gallery.mjs')).createFilterGallery;
  if(!filterSessionCurrent())return;
  let savedFilter=null;try{savedFilter=filterBinding.storage?.getItem(FILTER_SELECTION_KEY);}catch{}
  filterGallery=create({document,canSelect:()=>!busy&&filterSessionCurrent(),current:()=>selectedFilter,
   restore:{metadata:savedFilter,canApply:()=>filterSessionCurrent()&&!busy&&motionSelection===0&&!motionLoadingFile&&window.rigVideoEnabled===true},
   select(file,filter){
    if(busy||!filterSessionCurrent())return false;
    if(filter.bestInVideo&&!offered('video-swap'))return {error:'Deze video werkt met In de video. Dat is voor je account nog niet beschikbaar.'};
    if(filter.bestInVideo)setMode('video');
    putInputFile('motionInput',file);useMotionFile(file,filter);return true;
   }});
 }catch{/* The normal file picker remains available when the catalog cannot load. */}
})();
render();
})();
