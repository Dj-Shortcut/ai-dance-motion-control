'use strict';
const $ = id => document.getElementById(id);
const urls = {};
let imageSource = null;
let personFile = null;
let motionFile = null, motionLoadingFile = null;
let busy = false;
let preparationFailed = false;
let prepared = null;
const legacyPhotoActionsHome=$('startPhotoActions')?.parentElement;
const hasStartPhotoSource=()=>pairEditing()?pairEditor?.editablePhotoA()===true:Boolean(personFile?.type.startsWith('image/')&&imageSource);
window.rigStartPhotoSelection={
 canEdit:hasStartPhotoSource,
 cropButton:()=>$(pairEditing()?'pairCropA':'personCropButton'),
 async prepare(){
  if(!hasStartPhotoSource())throw Error('Kies eerst een foto om te bewerken.');
  if(pairEditing())return pairEditor.preparePhotoA();
  return (await window.rigMedia.prepareImage(imageSource,crops.person)).blob;
 },
 use(file){
  if(pairEditing()){pairEditor.usePhotoA(file);return;}
  putInputFile('personInput',file);
  usePersonFile(file,window.rigSessionActive);
 },
};
let savedPreparedSource=null,savedVideoSource=null;
let cropTarget = null;
let cleanupReview=null,cleanupEpoch=0,cleanupWork=false,returnBriefFromCrop=false;
let cleanupModulePromise=null;
const cleanupBinding=()=>({request:window.rigRequest,active:window.rigSessionActive,storage:window.rigScopedStorage});
const loadCleanup=()=>cleanupModulePromise??=(typeof window.rigLoadCleanupModule==='function'?window.rigLoadCleanupModule():import('/multiuser/cleanup-client.js')).catch(error=>{cleanupModulePromise=null;throw error;});
function cleanupAvailable(){const c=window.rigVideoCleanup;return recasting()&&window.rigVideoFunding==='owner-provider'&&window.rigVideoMode==='live'&&c?.enabled===true&&c.version==='owner-cleanup-v1'&&c.quality==='human-recast'&&c.maxDurationSeconds===15&&['VideoEncoder','VideoDecoder','AudioEncoder','AudioDecoder','Worker'].every(k=>typeof window[k]==='function')&&typeof window.crypto?.subtle?.digest==='function';}
function disposeCleanup(){cleanupEpoch++;cleanupReview?.client?.dispose();cleanupReview?.editor?.dispose();if(cleanupReview?.canvas)cleanupReview.canvas.width=cleanupReview.canvas.height=1;cleanupReview=null;for(const name of ['cleanupSource','cleanupMask'])if(urls[name]){URL.revokeObjectURL(urls[name]);delete urls[name];}for(const name of ['cleanupSourcePreview','cleanupMaskPreview']){const v=$(name);v?.pause();v?.removeAttribute('src');}if($('cleanupReview'))$('cleanupReview').hidden=true;if($('cleanupMaskFigure'))$('cleanupMaskFigure').hidden=true;}
window.rigCleanupDispose=()=>{disposeCleanup();if(prepared?.cleanup){prepared=null;$('previewPrepared').hidden=true;if(urls.prepared){URL.revokeObjectURL(urls.prepared);delete urls.prepared;}document.dispatchEvent(new Event('rig-prepared-change'));}$('cleanupEnabled').checked=false;};

const modeStorageKey='rig-video-mode:v1';
function savedMode(){try{const value=window.rigScopedStorage?.getItem(modeStorageKey);return value==='motion'||value==='edit'?value:null;}catch{return null;}}
const requirePromptEdit=window.rigRequirePromptEdit===true;
let videoMode=requirePromptEdit?'edit':savedMode()??'motion',draftRevision=0,draftHasChoices=false;
const qualityUnavailableMessage='Je gekozen kwaliteit is nu niet beschikbaar. Kies zelf een kwaliteit in Instellingen.';
const promptUnavailableMessage='Video maken is tijdelijk niet beschikbaar.';
const editUnavailableMessage='Videobewerking is nu niet beschikbaar. Kies zelf een ander videotype of probeer later opnieuw.';
const modeDurations={motion:null,edit:null,'human-recast':null};
const modeSound={motion:true,edit:true,'human-recast':true,'prompt-edit':true};
let selectedEditQuality=requirePromptEdit?'prompt-edit':null;
const defaultPrompts={motion:"Laat de persoon op mijn foto de bewegingen uit de video natuurlijk nadoen. Behoud het uiterlijk van mijn foto.",edit:"Vervang de hoofdpersoon in de video door de persoon of het dier op mijn foto. Behoud de bewegingen, de timing, de achtergrond en de camera van de video."};
const modePrompts={...defaultPrompts,'reference-pair':'','prompt-edit':'','human-recast':'Vervang de persoon in de video door de persoon op mijn foto.'};
const editing=()=>videoMode==='edit';
const availableQualities=()=>Array.isArray(window.rigVideoQualities)?window.rigVideoQualities:['standard','pro'];
const editQualities=['reference-pair','prompt-edit','edit-standard','human-recast'];
const editAvailable=()=>availableQualities().some(q=>editQualities.includes(q));
const preferredEditQuality=()=>['reference-pair','prompt-edit','human-recast','edit-standard'].find(q=>availableQualities().includes(q))??'edit-standard';
const selectedQuality=()=>editing()?(selectedEditQuality??'edit-standard'):document.querySelector('input[name="quality"]:checked')?.value;
const pairEditing=()=>selectedQuality()==='reference-pair';
let pairEditor=null,pairTrial=null;
const recasting=()=>editing()&&selectedQuality()==='human-recast';
const promptEditing=()=>editing()&&selectedQuality()==='prompt-edit';
// Only an existing priced trial can continue with the model bound to its draft.
function canPriceSelection(quality=selectedQuality()){
 if(!requirePromptEdit)return true;
 const restoredQuality=reviewingFull?(savedFullDraft?.data?.request?.quality??trialContinuation?.draft?.quality):null;
 return window.rigVideoEnabled===true&&availableQualities().includes(quality)&&(quality==='reference-pair'||quality==='prompt-edit'||quality===restoredQuality);
}
window.rigCanPriceSelection=canPriceSelection;
window.rigCanStartNewProject=()=>!requirePromptEdit||window.rigVideoEnabled===true&&availableQualities().some(q=>q==='reference-pair'||q==='prompt-edit');
const singleReference=()=>promptEditing()||recasting()||!!invitationLimits();
const modeKey=()=>pairEditing()?'reference-pair':promptEditing()?'prompt-edit':recasting()?'human-recast':videoMode;
const invitationLimits=()=>window.rigVideoInvitationLimits?.version==='first-tester-bounded-v1'?window.rigVideoInvitationLimits:null;
const invitationExhausted=()=>invitationLimits()?.remainingAttempts===0;
const durationLimit=()=>(promptEditing()?invitationLimits()?.promptEditMaxDurationSeconds:invitationLimits()?.maxDurationSeconds)??(editing()&&!promptEditing()?15:30);
const durationMinimum=()=>recasting()?6:3;
const trialSeconds=()=>recasting()?6:5;
const recastFrameHint='Kies een beeld van jezelf en zet het vast als hoofdbeeld.';
const needsRecastFrame=()=>recasting()&&personFile?.type.startsWith('video/')&&!mainReferenceBlob;
const angleLimit=()=>invitationLimits()?0:editing()?2:3;
window.rigVideoMode=()=>videoMode;
window.rigGenerationQuality=selectedQuality;
// References are local snapshots until the user confirms a generation.
let mainReferenceSelection=null;
let mainReferenceBlob=null, faceReferenceBlob=null, angleReferenceBlobs=[], referenceRevision=0;const referenceWork={capture:null,face:null,angles:null},thumbBlobs={};
const referencesBusy=()=>Object.values(referenceWork).some(Boolean);
const missingAngleCloseup=()=>!singleReference()&&angleReferenceBlobs.length>0&&!faceReferenceBlob;
const invitationReferenceMismatch=()=>!!invitationLimits()&&!!(faceReferenceBlob||angleReferenceBlobs.length);
function referenceThumb(id,blob){const angle=id.startsWith('angle'),item=$(angle?'angleReference'+id.slice(5):id+'Reference'),img=$(angle?'angleThumb'+id.slice(5):id+'Thumb');item.hidden=!blob;if(thumbBlobs[id]===blob)return;thumbBlobs[id]=blob;if(blob)img.src=setURL('ref-'+id,blob);else {if(typeof img.removeAttribute==='function')img.removeAttribute('src');else img.src='';if(urls['ref-'+id]){URL.revokeObjectURL(urls['ref-'+id]);delete urls['ref-'+id]}}}
function renderReferences(){
 const recast=recasting(),single=!!invitationLimits()||promptEditing(),limit=angleLimit();$('referencePanel').hidden=!personFile;$('moreOptions').hidden=$('referencePanel').hidden;
 $('referenceOptionsTitle').textContent=recast||single?'Hoofdbeeld kiezen':'Meer opties: close-up en hoeken';$('referenceFiles').hidden=recast||single;$('recastReferenceNote').hidden=!recast;
 referenceThumb('main',mainReferenceBlob);referenceThumb('face',faceReferenceBlob);for(let i=0;i<3;i++)referenceThumb('angle'+i,angleReferenceBlobs[i]||null);
 if(recast||promptEditing()){$('faceReference').hidden=true;for(let i=0;i<3;i++)$('angleReference'+i).hidden=true;}
 $('captureFace').hidden=recast||single;$('captureAngle').hidden=recast||single;$('faceInput').disabled=recast||single||busy||referencesBusy();
 $('captureAngle').disabled=recast||busy||referencesBusy()||!imageSource||!faceReferenceBlob||angleReferenceBlobs.length>=limit;
 $('anglesInput').disabled=recast||single||busy||referencesBusy()||!faceReferenceBlob||angleReferenceBlobs.length>=limit;$('anglesChooseLabel').setAttribute?.('aria-disabled',String($('anglesInput').disabled));$('anglesChooseLabel').textContent=faceReferenceBlob?'Kies hoeken':'Voeg eerst een close-up toe';$('anglesChooseLabel').style.opacity=$('anglesInput').disabled?'.55':'1';
 $('captureMain').disabled=busy||referencesBusy()||!imageSource;$('captureFace').disabled=recast||single||busy||referencesBusy()||!imageSource;
 $('referenceHint').textContent=single?(invitationReferenceMismatch()?'Deze uitnodiging gebruikt één foto. Verwijder de close-up en hoeken.':'Alleen je foto of vastgezette hoofdbeeld wordt gebruikt.'):recast?'Alleen je hoofdbeeld wordt gebruikt.':!personFile?.type.startsWith('video/')?'Voeg een close-up en andere hoeken toe.':!mainReferenceBlob?'Kies een beeld en zet het vast als hoofdbeeld.':!faceReferenceBlob?(angleReferenceBlobs.length?'Voeg opnieuw een close-up toe; je hoeken blijven bewaard.':'Kies een close-up met de schuif.'):angleReferenceBlobs.length>limit?`Kies maximaal ${limit} hoeken voor deze bewerking.`:angleReferenceBlobs.length<limit?`Kies maximaal ${limit} hoeken met de schuif.`:'Referenties klaar.';
}
function clearReferences(){referenceRevision++;for(const key of Object.keys(referenceWork))referenceWork[key]=null;mainReferenceBlob=null;mainReferenceSelection=null;faceReferenceBlob=null;angleReferenceBlobs=[];$('faceInput').value='';$('anglesInput').value='';renderReferences();$('referenceStatus').textContent=''}
async function captureReference(kind){
 if(!imageSource||busy||referencesBusy()||singleReference()&&kind!=='main'||kind==='angle'&&(!faceReferenceBlob||angleReferenceBlobs.length>=angleLimit()))return;
 const token={};referenceWork.capture=token;invalidate();renderReferences();
 const revision=referenceRevision,source=imageSource,crop={...crops.person},selectionTime=personFile?.type.startsWith('video/')?source.currentTime:null;
 try{
  const image=await window.rigMedia.prepareImage(source,crop);
  if(image.width<340||image.height<340||image.width/image.height<0.4||image.width/image.height>2.5)throw Error('Kies een duidelijk beeld van minstens 340 × 340 pixels.');
  if(revision!==referenceRevision||referenceWork.capture!==token)return;
  if(kind==='main'){mainReferenceBlob=image.blob;mainReferenceSelection={time:selectionTime,crop:{...crop}};}else if(kind==='face')faceReferenceBlob=image.blob;else if(angleReferenceBlobs.length<angleLimit())angleReferenceBlobs.push(image.blob);
  invalidate();renderReferences();$('referenceStatus').textContent=kind==='main'?'Hoofdbeeld vastgezet':kind==='face'?'Close-up toegevoegd':'Hoek toegevoegd';if(recasting()&&kind==='main')showError(motionFile?'Hoofdbeeld vastgezet. Druk op Maak video.':'Hoofdbeeld vastgezet. Kies nu een video.');
 }catch(error){if(referenceWork.capture===token)$('referenceStatus').textContent=error.message||'Beeld vastleggen is mislukt.';}
 finally{if(referenceWork.capture===token)referenceWork.capture=null;renderReferences();refreshButton();}
}
async function importReferences(kind,files){
 if(busy||singleReference()||!files.length)return;
 const input=$(kind==='face'?'faceInput':'anglesInput');
 if(files.some(file=>rejectMedia(input,file,'image','referenceStatus')))return;
 if(kind==='angles'&&files.length+angleReferenceBlobs.length>angleLimit()){input.value='';$('referenceStatus').textContent=`Kies maximaal ${angleLimit()} hoeken`;return;}
 const token={},source=personFile;referenceRevision++;referenceWork.capture=null;referenceWork[kind]=token;invalidate();renderReferences();
 $('referenceStatus').textContent=files.length>1?'Foto’s voorbereiden…':'Foto voorbereiden…';
 try{
  const images=[];
  // Sequential decoding avoids keeping multiple full-resolution phone photos
  // in memory. Commit a batch only when every selected image is ready.
  for(const file of files){
   if(referenceWork[kind]!==token||personFile!==source)return;
   const image=await window.rigMedia.prepareImageFile(file);images.push(image.blob);
  }
  if(referenceWork[kind]!==token||personFile!==source)return;
  if(kind==='face')faceReferenceBlob=images[0];else angleReferenceBlobs.push(...images);
  input.value='';invalidate();renderReferences();$('referenceStatus').textContent=kind==='face'?'Close-up toegevoegd':'Hoeken toegevoegd';
 }catch(error){if(referenceWork[kind]===token)$('referenceStatus').textContent=error.message||'Foto voorbereiden is mislukt.';}
 finally{if(referenceWork[kind]===token)referenceWork[kind]=null;renderReferences();refreshButton();}
}
for(const [id,kind] of [['captureMain','main'],['captureFace','face'],['captureAngle','angle']])$(id).addEventListener('click',()=>captureReference(kind));
$('removeMain').addEventListener('click',()=>{referenceRevision++;mainReferenceBlob=null;mainReferenceSelection=null;invalidate();renderReferences()});$('removeFace').addEventListener('click',()=>{referenceRevision++;referenceWork.face=null;faceReferenceBlob=null;$('faceInput').value='';invalidate();renderReferences()});
for(let i=0;i<3;i++)$('removeAngle'+i).addEventListener('click',()=>{referenceRevision++;referenceWork.angles=null;angleReferenceBlobs.splice(i,1);$('anglesInput').value='';invalidate();renderReferences()});
const fullCrop = () => ({x:0,y:0,w:100,h:100});
const crops = { person: fullCrop(), motion: fullCrop() };
function mediaType(file){return typeof file?.type==='string'?file.type.split(';',1)[0].trim().toLowerCase():''}
function acceptsMedia(file,kind){const type=mediaType(file);return kind!=='video'&&['image/jpeg','image/png','image/webp'].includes(type)||kind!=='image'&&['video/mp4','video/quicktime','video/webm'].includes(type)}
function rejectMedia(input,file,kind,status='status'){if(acceptsMedia(file,kind))return false;input.value='';$(status).textContent=kind==='image'?'Kies een JPG-, PNG- of WebP-afbeelding.':kind==='video'?'Kies een MP4-, MOV- of WebM-video.':'Kies een JPG-, PNG-, WebP-, MP4-, MOV- of WebM-bestand.';return true}
function previewBlob(file){
 // A filename, accept filter or uploaded MIME label cannot make an active
 // document safe. Give preview/download URLs a literal, non-active media MIME;
 // even mislabeled HTML/SVG bytes can only fail media decoding, not run scripts.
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
function setURL(key,file){const blob=previewBlob(file),url=URL.createObjectURL(blob);if(urls[key]) URL.revokeObjectURL(urls[key]);urls[key]=url;return url}
function showError(text){$('status').textContent=text}
function invalidate(options){
 cancelAutoCrop();disposeCleanup();const retainingOriginals=options?.reselecting===true&&reselectingOriginals();
 if(!busy&&options?.automatic!==true)draftHasChoices=true;
 const unchangedPairTrial=options?.automatic===true&&pairTrial?.revision===draftRevision;
 if(!busy&&continuationAvailable()&&!retainingOriginals&&!unchangedPairTrial)continuationOffer=false;
 if(!busy)resultRecovery=false;
 if(!busy&&(retainingOriginals||options?.automatic===true)&&trialContinuation?.revision===draftRevision)trialContinuation.revision++;
 if(!busy&&unchangedPairTrial)pairTrial.revision++;
 draftRevision++;document.dispatchEvent(new Event('rig-prepared-change'));prepared=null;$('previewPrepared').hidden=true;if(urls.prepared){URL.revokeObjectURL(urls.prepared);delete urls.prepared}refreshButton();
}
// Server capability controls the interface; the server enforces authorization.
function localPreparationCapability(){
 if(typeof window.rigMedia?.preparationCapability!=='function')return {supported:true};
 let result;try{result=window.rigMedia.preparationCapability({keepSound:recasting()||$('sound').checked});}catch{}
 if(result?.supported===true)return result;
 let message=typeof result?.message==='string'&&result.message.length<=400?result.message:'Deze browser kan deze video niet lokaal voorbereiden. Kies een andere browser die MP4-opname ondersteunt.';
 if(result?.code==='source-audio')message+=recasting()?' Deze bewerking houdt het originele geluid verplicht aan.':' Je kunt ook zelf in Instellingen het geluid uitzetten.';
 return {supported:false,message};
}
function choicePreparationCapability({trial=false}={}){
 // Verified saved MP4/JPEG assets can be quoted directly. Playback and an
 // account-bound asset read do not require creating a recorder/audio stream.
 return !trial&&reusableSavedVideo()?{supported:true}:localPreparationCapability();
}
function refreshButton(){
 if(pairEditing()&&pairEditor){
  const issue=pairEditor.issue(),enabled=window.rigVideoEnabled===true&&window.rigSessionActive?.()===true&&availableQualities().includes('reference-pair');
  const continuing=continuationAvailable()||resultRecoveryAvailable(),blocked=continuationBlocked();
  const filesReady=pairEditor.ready()&&!issue;
  const ready=enabled&&filesReady&&pairEditor.validDuration()&&!busy&&!blocked;
  $('pairIssue').textContent=issue;
  $('pairDurationIssue').textContent=pairEditor.validDuration()?'':'Kies een hele duur van 3 tot 30 seconden.';
  $('prepare').disabled=continuing?blocked:!ready;
  $('confirmBrief').disabled=!ready||!$('editPrompt').value.trim();
  $('confirmBrief').textContent=busy?'Bestanden voorbereiden…':'Bekijk de prijs';
  $('tryShortVideo').disabled=$('confirmBrief').disabled;
  $('shortTrialHint').hidden=true;$('recastTrialNote').hidden=true;
  $('cleanupOption').hidden=true;
  if($('preparationBrowserNote'))$('preparationBrowserNote').hidden=true;
  window.rigFlow?.refresh({ready:!$('prepare').disabled,inputsReady:enabled&&filesReady&&!busy&&!blocked,lockedChoice:busy,continuation:continuing,continuationLabel:continuationAvailable()?'Volledige versie maken':'Verder met deze video'});
  return;
 }
 const capability=choicePreparationCapability(),enabled=window.rigVideoEnabled===true&&window.rigSessionActive?.()===true&&availableQualities().includes(selectedQuality())&&canPriceSelection(),boundedDuration=Number($('duration').value),invitationReady=!invitationLimits()||!invitationExhausted()&&!invitationReferenceMismatch()&&Number.isInteger(boundedDuration)&&boundedDuration>=3&&boundedDuration<=durationLimit(),ready=enabled&&capability.supported&&invitationReady;
 let note=$('preparationBrowserNote');if(!note){note=document.createElement('small');note.id='preparationBrowserNote';note.setAttribute('role','status');$('videoAvailabilityNote').after(note);}note.hidden=capability.supported||window.rigSessionActive?.()!==true;note.textContent=capability.supported?'':capability.message;
 const promptReady=$('editPrompt').value.trim().length>0,continuing=continuationAvailable()||resultRecoveryAvailable();
 $('prepare').disabled=continuing?continuationBlocked():!ready||continuationBlocked()||missingAngleCloseup()||!imageSource||!motionFile;
 $('prepare').textContent=continuationAvailable()?'Maak volledige video':resultRecoveryAvailable()?'Verder met deze video':enabled?(prepared?'Verder':'Maak video'):'Nog niet beschikbaar';
 $('confirmBrief').disabled=!ready||busy||cleanupWork||referencesBusy()||missingAngleCloseup()||!promptReady;
 $('confirmBrief').textContent=busy?'Fragment voorbereiden…':preparationFailed?'Opnieuw voorbereiden':cleanupReview?(cleanupReview.mask?'Gebruik masker en bekijk prijs':'Zoek tekst en toon masker'):cleanupAvailable()&&$('cleanupEnabled').checked?'Controleer tekst en overlays':prepared?'Verder':'Bekijk de prijs';
 $('cleanupOption').hidden=!cleanupAvailable();$('cleanupEnabled').disabled=busy||cleanupWork||!cleanupAvailable();$('briefCrop').disabled=busy||cleanupWork||!motionFile;
 const start=Number($('start').value),remaining=$('motionVideo').duration-start,hasTrial=!!motionFile&&Number.isFinite(start)&&start>=0&&Number.isFinite(remaining)&&remaining>=trialSeconds()-1e-7;
 $('tryShortVideo').hidden=reviewingFull||!!invitationLimits()&&invitationLimits().remainingAttempts<2;$('tryShortVideo').disabled=!ready||!!invitationLimits()&&invitationLimits().remainingAttempts<2||!localPreparationCapability().supported||busy||cleanupWork||!!cleanupReview||referencesBusy()||missingAngleCloseup()||!imageSource||!promptReady||!hasTrial;$('shortTrialHint').hidden=reviewingFull||!motionFile||hasTrial;$('recastTrialNote').hidden=reviewingFull||!recasting();
 $('motionModeButton').disabled=busy||!availableQualities().some(q=>q==='standard'||q==='pro');$('editModeButton').disabled=busy||!editAvailable();
 window.rigFlow?.refresh({ready:!$('prepare').disabled,inputsReady:invitationReady&&!continuationBlocked()&&!!imageSource&&!!motionFile,lockedChoice:!!cleanupReview||cleanupWork,continuation:continuing,continuationLabel:continuationAvailable()?'Volledige versie maken':'Verder met deze video'});
}
function updateModeUi(){
 const edit=editing(),bounded=!!invitationLimits(),showModes=edit||editAvailable();$('sourceCameraNote').hidden=!edit&&!bounded;$('videoModePanel').hidden=!showModes;$('videoModeTabs').hidden=!showModes;$('briefTitle').textContent=edit?'In de video':'Op je foto';$('motionModeButton').setAttribute('aria-pressed',String(!edit));$('editModeButton').setAttribute('aria-pressed',String(edit));
 $('videoModeHint').textContent=edit?(availableQualities().includes(selectedQuality())?(recasting()?'Vervang een persoon met één portret. Begin met een korte proef.':'Vervang een persoon of dier met je foto. Controleer het resultaat met een korte proef.'):editUnavailableMessage):'Werkt het best met een duidelijk zichtbaar lichaam.';
 $('editPromptPanel').hidden=false;$('editPrompt').required=true;$('promptLabel').textContent=edit?'Wat wil je veranderen?':'Wat wil je maken?';$('editPrompt').placeholder=edit?'Vervang de zanger door het personage op mijn foto.':'Beschrijf het resultaat dat je wilt.';$('motionQualitySettings').hidden=edit;$('steadyOption').hidden=edit;$('backgroundOption').hidden=true;$('settingsNote').hidden=true;
 $('personChooseText').textContent='Kies een foto of video';$('personRole').textContent='Foto';$('motionChooseText').textContent='Kies een video';$('motionRole').textContent='Video';$('soundLabel').textContent=edit?'Geluid van de bronvideo behouden':'Geluid van de bewegingsvideo behouden';
 $('personInput').accept='image/jpeg,image/png,image/webp,video/mp4,video/quicktime,video/webm';$('duration').min=String(durationMinimum());$('trialDurationNote').textContent=bounded?'(3–10 s · maximaal 2 pogingen)':recasting()?'(6–15 s · proefje: 6 s)':edit?'(3–15 s · begin met 5 s)':'(3–30 s)';
 if($('flowTrialDuration'))$('flowTrialDuration').textContent=`${trialSeconds()} s · kort proefje`;else $('tryShortVideo').textContent=`Eerst een proefje · ${trialSeconds()} s`;$('shortTrialHint').textContent=`Kies een start met nog minstens ${trialSeconds()} seconden video.`;$('recastTrialNote').hidden=!recasting();$('personTip').textContent=recasting()?'Kies één duidelijke portretfoto van een persoon.':bounded?'Gebruik één duidelijke foto of een gekozen videobeeld.':'Tip: een duidelijke foto, liefst met het hele lichaam.';$('sourceCameraNote').textContent=bounded?'Je foto bepaalt het beeld; de video levert de beweging.':recasting()?'Gebruikt je video en één portret.':'Camera: uit de bronvideo';
 let attempts=$('invitationAttemptNote');if(!attempts){attempts=document.createElement('p');attempts.id='invitationAttemptNote';attempts.className='brief-camera';attempts.setAttribute('role','status');$('sourceCameraNote').after(attempts);}attempts.hidden=!bounded;attempts.textContent=bounded?window.rigVideoAvailabilityMessage??`Nog ${invitationLimits().remainingAttempts} videopogingen van maximaal 10 seconden. Een mislukte poging kan meetellen, ook als je tegoed terugkrijgt.`:'';
 $('sound').disabled=busy||recasting();$('recastSoundNote').hidden=!recasting();if(recasting()){$('sound').checked=true;$('soundLabel').textContent='Origineel geluid blijft behouden';}
 $('settingsNote').textContent=edit?'Gebruik een duidelijke referentiefoto. Beoordeel eerst een korte proef.':'Pas na je bevestiging stuurt RIG je referentiebeelden naar de videodienst. Achtergrond vervangen is nog niet beschikbaar in de webversie.';
 if($('status').textContent===editUnavailableMessage&&(!edit||editAvailable()))showError('Kies een foto en een video.');
 if(promptEditing()){
  $('briefTitle').textContent='Jouw opdracht';
  $('personTip').textContent='Kies een foto of haal één beeld uit een video.';
  $('personStepTitle').textContent='Welke foto wil je gebruiken?';
  $('personStepTitle').dataset.promptEdit='true';
  $('editPrompt').placeholder='Wat wil je dat er met je foto en video gebeurt?';
  $('trialDurationNote').textContent='(3–'+durationLimit()+' s)';
  $('sourceCameraNote').hidden=true;
  $('videoModeHint').hidden=true;
 }else{
  if($('personStepTitle')?.dataset?.promptEdit){$('personStepTitle').textContent='Wie moet erin?';delete $('personStepTitle').dataset.promptEdit;}
  $('videoModeHint').hidden=false;
 }
 if($('pairSources')){
  document.body.dataset.referencePair=String(pairEditing());
  $('pairSources').hidden=$('pairReview').hidden=!pairEditing();
  const photoActions=$('startPhotoActions'),actionsHome=pairEditing()?$('pairPhotoToolsA'):legacyPhotoActionsHome;
  if(actionsHome&&photoActions&&photoActions.parentElement!==actionsHome){
   actionsHome.append(photoActions);document.dispatchEvent(new Event('rig-photo-selection'));
  }
  if(pairEditing()){
   $('briefTitle').textContent='Jouw opdracht';$('promptLabel').textContent='Wat wil je maken?';
   $('editPrompt').placeholder='Beschrijf wat RIG met bron A en bron B moet doen.';
   $('sourceCameraNote').hidden=true;$('videoModeHint').hidden=true;
  }
 }
 renderReferences();refreshButton();
}
function setMode(next,{quality}={}){
 const nextQuality=next==='edit'?(quality??preferredEditQuality()):selectedEditQuality;
 if(requirePromptEdit&&(next!=='edit'||!['prompt-edit','reference-pair'].includes(nextQuality)))return;
 if(busy||!['motion','edit'].includes(next)||next==='edit'&&!availableQualities().includes(nextQuality)||next==='motion'&&!availableQualities().some(q=>q==='standard'||q==='pro'))return;
 if(next==='edit'&&nextQuality==='reference-pair'&&!pairEditor)pairEditor=createPairEditor();
 try{window.rigScopedStorage?.setItem(modeStorageKey,next);}catch{}
 if(next===videoMode&&(next!=='edit'||nextQuality===selectedEditQuality))return;
 const selectedSeconds=Number($('duration').value);modeDurations[modeKey()]=selectedSeconds;modePrompts[modeKey()]=$('editPrompt').value;modeSound[modeKey()]=$('sound').checked;
 videoMode=next;if(editing())selectedEditQuality=nextQuality;$('editPrompt').value=modePrompts[modeKey()];$('sound').checked=recasting()?true:modeSound[modeKey()];
 const max=motionFile?Math.min(durationLimit(),Math.floor($('motionVideo').duration)):durationLimit();$('duration').max=String(max);$('duration').value=String(Math.max(durationMinimum(),Math.min(max,modeDurations[modeKey()]??selectedSeconds)));$('duration').setCustomValidity('');
 const startMax=updateStartMax();if(!recasting()&&startMax!==null&&Number($('start').value)>startMax)applyStart(startMax);
 invalidate();updateModeUi();if(needsRecastFrame()){$('moreOptions').open=true;showError(recastFrameHint);}document.dispatchEvent(new Event('rig-generation-mode-change'));
}
function updateCapabilities(){
 if($('pairSources')&&availableQualities().includes('reference-pair')&&!reviewingFull&&!busy&&!restoreOperation&&(pairEditing()||!draftHasChoices)){
  if(!pairEditor)pairEditor=createPairEditor();
  if(!pairEditing()){videoMode='edit';selectedEditQuality='reference-pair';$('editPrompt').value=modePrompts['reference-pair'];}
 }

 if(selectedEditQuality===null&&availableQualities().includes('prompt-edit')){
  videoMode='edit';selectedEditQuality='prompt-edit';$('editPrompt').value=modePrompts['prompt-edit'];
 }
 if((cleanupReview||prepared?.cleanup)&&!cleanupAvailable())invalidate({automatic:true});
 if(selectedEditQuality===null&&editAvailable()){selectedEditQuality=preferredEditQuality();if(recasting()){$('duration').value='6';$('editPrompt').value=modePrompts['human-recast'];}}
 for(const radio of document.querySelectorAll('input[name=quality]'))radio.disabled=!availableQualities().includes(radio.value);
 const selected=document.querySelector('input[name=quality]:checked');
 // Keep an explicit quality choice through availability changes. A missing
 // default Pro capability must not silently downgrade a new draft.
 if(!editing()&&selected?.disabled&&availableQualities().some(q=>q==='standard'||q==='pro'))showError(qualityUnavailableMessage);else if($('status').textContent===qualityUnavailableMessage||$('status').textContent===promptUnavailableMessage&&window.rigCanStartNewProject())showError(personFile&&motionFile?'Klaar om verder te gaan.':'Kies een foto en een video.');
 if(editing()&&!availableQualities().includes(selectedQuality())){invalidate({automatic:true});showError(requirePromptEdit?promptUnavailableMessage:editUnavailableMessage);}
 $('duration').max=String(motionFile?Math.min(durationLimit(),Math.floor($('motionVideo').duration)):durationLimit());
 if(invitationLimits()&&Number($('duration').value)>durationLimit()){const message='Deze uitnodiging gebruikt fragmenten van 3 tot '+durationLimit()+' seconden. Kies je gewenste lengte.';$('duration').setCustomValidity(message);showError(message);}
 updateModeUi();
}
$('motionModeButton').addEventListener('click',()=>setMode('motion'));$('editModeButton').addEventListener('click',()=>setMode('edit'));
const promptChanged=()=>{clearBriefFeedback();modePrompts[modeKey()]=$('editPrompt').value;invalidate();};
$('editPrompt').addEventListener('input',promptChanged);$('editPrompt').addEventListener('change',promptChanged);
document.addEventListener('rig-video-availability',updateCapabilities);
for(const [button,input] of [['personChoose','personInput'],['personName','personInput'],['motionChoose','motionInput'],['motionName','motionInput'],['resultName','resultInput']]) $(button).addEventListener('click',()=>$(input).click());
$('previewPrepared').addEventListener('click',()=>{if(!prepared||!urls.prepared)return;$('preparedVideo').src=urls.prepared;$('downloadPrepared').href=urls.prepared;$('preparedDialog').showModal()});
$('preparedDialog').addEventListener('close',()=>$('preparedVideo').pause());
$('settingsToggle').addEventListener('click',()=>{$('settings').showModal();$('settingsToggle').setAttribute('aria-expanded','true')});
$('settings').addEventListener('close',()=>$('settingsToggle').setAttribute('aria-expanded','false'));
function drawImage(source){const c=$('personFrame'); const w=source.videoWidth||source.naturalWidth; const h=source.videoHeight||source.naturalHeight;if(!w||!h)return;imageSource=source;window.rigMedia.paint(c,source,crops.person,1280,1280);c.hidden=false;$('personChoose').hidden=true;$('personCropButton').hidden=false;refreshButton();renderReferences();document.dispatchEvent(new Event('rig-photo-selection'))}
function usePersonFile(file,isCurrent=()=>true){savedPreparedSource=null;personFile=file;imageSource=null;crops.person=fullCrop();clearReferences();invalidate({reselecting:true});$('referencePanel').hidden=false;$('referenceCapture').hidden=!file.type.startsWith('video/');const url=setURL('person',file);$('personName').textContent=file.name;$('personName').title=file.name;$('frameControl').hidden=true;$('personFrame').hidden=true;$('personCropButton').hidden=true;if(file.type.startsWith('video/')){const video=$('personVideo');video.src=url;video.onloadedmetadata=()=>{if(personFile!==file||!isCurrent())return;if(!Number.isFinite(video.duration)||video.duration<=0){showError('Deze video kon niet worden gelezen.');return}$('frameTime').max=Math.max(0,video.duration-0.01);$('frameTime').value=0;$('frameOutput').textContent='0.0 s';$('frameControl').hidden=false;video.currentTime=Math.min(0.01,video.duration)};video.onseeked=()=>{if(personFile===file&&isCurrent())drawImage(video)};video.onloadeddata=()=>{if(personFile===file&&isCurrent())drawImage(video)};video.onerror=()=>{if(personFile===file&&isCurrent())showError('Deze video kan niet worden geopend in je browser.')}}else{let image=new Image();image.onload=()=>{if(personFile===file&&isCurrent())drawImage(image)};image.onerror=()=>{if(personFile===file&&isCurrent())showError('Deze afbeelding kan niet worden geopend.')};image.src=url}if(needsRecastFrame()){$('moreOptions').open=true;showError(recastFrameHint);}else showError(motionFile?'Klaar om verder te gaan.':'Kies nu een video.')}
$('personInput').addEventListener('change',event=>{const file=event.target.files[0];if(file&&!rejectMedia(event.target,file,'media'))usePersonFile(file);});
$('frameTime').addEventListener('input',event=>{const time=Number(event.target.value);$('frameOutput').textContent=`${time.toFixed(1)} s`;imageSource=null;invalidate();$('personVideo').currentTime=time;if(!$('personVideo').seeking)drawImage($('personVideo'))});
function useMotionFile(file,isCurrent=()=>true){savedPreparedSource=null;savedVideoSource=null;motionLoadingFile=file;motionFile=null;crops.motion=fullCrop();invalidate({reselecting:true});$('motionCropped').hidden=true;$('motionCropControls').hidden=true;const video=$('motionVideo');video.pause();video.src=setURL('motion',file);video.hidden=false;$('motionChoose').hidden=true;$('motionName').textContent=file.name;$('motionName').title=file.name;video.onloadedmetadata=()=>{if(motionLoadingFile!==file||motionFile===file||!isCurrent())return;if(!Number.isFinite(video.duration)||video.duration<3){showError('Kies een video van minstens 3 seconden.');return}motionFile=file;$('trim').hidden=false;$('start').value=0;$('start').max=Math.max(0,Math.floor((video.duration-3)*10+1e-7)/10);$('duration').setCustomValidity('');modeDurations.motion=null;modeDurations.edit=null;modeDurations['human-recast']=null;$('duration').max=Math.min(durationLimit(),Math.floor(video.duration));$('duration').value=$('duration').max;updateStartMax();$('motionSeek').max=video.duration;updateMotionPreview();$('motionCropButton').hidden=false;refreshButton()};video.onerror=()=>{if(motionLoadingFile===file&&isCurrent())showError('Deze video kan niet worden geopend in je browser.')};showError(personFile?'Klaar om verder te gaan.':'Kies nu een foto.')}
$('motionInput').addEventListener('change',event=>{const file=event.target.files[0];if(file&&!rejectMedia(event.target,file,'video'))useMotionFile(file);});
for(const id of ['start','duration'])$(id).addEventListener('focus',e=>e.target.select());function updateStartMax(){const v=$('motionVideo'),duration=Number($('duration').value);if(!Number.isFinite(v.duration)||!Number.isInteger(duration)||duration<durationMinimum()||duration>durationLimit())return null;const max=Math.max(0,Math.floor((v.duration-duration)*10+1e-7)/10);$('start').max=String(max);return max}function applyStart(value){const v=$('motionVideo'),max=updateStartMax();if(max===null||!Number.isFinite(value))return;const start=Math.min(max,Math.max(0,value));$('start').value=String(start);v.currentTime=start} $('start').addEventListener('change',()=>{if($('start').value!=='')applyStart(Number($('start').value));invalidate()});$('useCurrentStart').addEventListener('click',()=>{const v=$('motionVideo');if(!Number.isFinite(v.currentTime)||!Number.isFinite(v.duration))return;$('start').value=String(Math.floor(v.currentTime*10)/10);$('start').dispatchEvent(new Event('change',{bubbles:true}));});$('duration').addEventListener('change',()=>{const input=$('duration'),value=Number(input.value),max=Number(input.max);if(!Number.isInteger(value)||value<durationMinimum()||value>durationLimit()||value>max){const msg=`Kies een duur van ${durationMinimum()} tot ${Math.min(durationLimit(),max)} seconden.`;showError(msg);input.setCustomValidity(msg)}else{input.setCustomValidity('');const startMax=updateStartMax();if(startMax!==null&&Number($('start').value)>startMax)applyStart(startMax)}invalidate()});$('sound').addEventListener('change',()=>{modeSound[modeKey()]=$('sound').checked;invalidate();});$('steady').addEventListener('change',invalidate);for(const r of document.querySelectorAll('input[name=quality]'))r.addEventListener('change',invalidate);
$('resultInput').addEventListener('change',event=>{const file=event.target.files[0];if(!file||rejectMedia(event.target,file,'video'))return;const url=setURL('result',file);$('resultVideo').src=url;$('resultVideo').hidden=false;$('resultEmpty').hidden=true;$('resultName').textContent=file.name;$('export').href=url;$('export').download=file.name;$('export').hidden=false});
$('backgroundInput').addEventListener('change',e=>{$('backgroundName').textContent=e.target.files[0]?.name||'Nog niet beschikbaar';invalidate()});
$('faceInput').addEventListener('change',e=>importReferences('face',[...e.target.files]));
$('anglesInput').addEventListener('change',e=>importReferences('angles',[...e.target.files]));
function cropValues(){return {x:Number($('cropX').value),y:Number($('cropY').value),w:Number($('cropW').value),h:Number($('cropH').value)}}
const pairCropLabel=()=>cropTarget==='pairA'?'A':cropTarget==='pairB'?'B':null;
function cropSource(){
 const label=pairCropLabel();
 return label?pairEditor?.source(label):cropTarget==='person'?imageSource:$('motionVideo');
}
function cropVideoFile(){const label=pairCropLabel();return label?pairEditor?.videoFile(label):cropTarget==='motion'?motionFile:null;}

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
  if(cropTarget==='person'||pairCropLabel()&&!cropVideoFile()){
   const issue=photoGeometryIssue(size);if(issue)throw Error(issue);
  }else if(size.width<340||size.height<340)throw Error('Kies een uitsnede van minstens 340 × 340 pixels.');
  if(cropTarget==='motion'&&editing()&&typeof window.rigMedia.videoDimensions==='function')window.rigMedia.videoDimensions(source,crop,{minSide:720});
  $('cropError').textContent='';$('applyCrop').disabled=false;
 }catch(e){$('cropError').textContent=e.message;$('applyCrop').disabled=true;}
}
// Screen-recording analysis uses a separate local video decoder. It only
// proposes the frame in this popout; the normal Apply action commits it.
let autoCropOperation=null;
function cancelAutoCrop(){if(autoCropOperation)autoCropOperation.abort.abort();autoCropOperation=null;$('autoCrop').disabled=false;}
async function suggestMotionCrop(){
 if(!cropVideoFile()||!$('cropDialog').open||busy)return;
 cancelAutoCrop();const operation={abort:new AbortController(),file:cropVideoFile(),target:cropTarget,revision:draftRevision,fields:JSON.stringify(cropValues()),request:window.rigRequest,active:window.rigSessionActive,storage:window.rigScopedStorage};autoCropOperation=operation;
 const current=()=>autoCropOperation===operation&&!operation.abort.signal.aborted&&cropTarget===operation.target&&$('cropDialog').open&&cropVideoFile()===operation.file&&draftRevision===operation.revision&&JSON.stringify(cropValues())===operation.fields&&window.rigRequest===operation.request&&window.rigSessionActive===operation.active&&window.rigScopedStorage===operation.storage&&operation.active?.()===true;
 $('autoCrop').disabled=true;$('autoCropStatus').hidden=false;$('autoCropStatus').textContent='Videovlak zoeken…';
 try{
  const suggest=window.rigSuggestScreenCrop??(await import('/multiuser/screen-recording-crop.mjs')).suggestScreenRecordingCrop;
  if(!current())return;
  const result=await suggest(operation.file,{signal:operation.abort.signal});if(!current())return;
  if(!result?.proposal||result.confidence<.9){$('autoCropStatus').textContent='Geen duidelijk videovlak gevonden. Sleep het kader zelf.';return;}
  const crop=window.rigMedia.bounds(result.proposal);window.rigMedia.dimensions(cropSource(),crop,1280,1280);
  setCropFields(crop);$('autoCropStatus').textContent='Uitsnede voorgesteld. Controleer het kader en bewaar.';
 }catch(error){if(current())$('autoCropStatus').textContent=error?.code==='canceled'?'Zoeken gestopt.': 'Geen voorstel beschikbaar. Je kunt de hoeken zelf slepen.';}
 finally{if(autoCropOperation===operation){autoCropOperation=null;$('autoCrop').disabled=false;}}
}
for(const [id,target] of [['personCropButton','person'],['motionCropButton','motion']])$(id).addEventListener('click',()=>{cancelAutoCrop();cropTarget=target;for(const k of ['x','y','w','h'])$('crop'+k.toUpperCase()).value=crops[target][k];$('cropTitle').textContent=target==='person'?'Jouw beeld uitsnijden':'Bronvideo bijsnijden';$('autoCrop').hidden=target!=='motion';$('autoCropStatus').hidden=true;$('cropDialog').showModal();previewCrop();if(target==='motion'&&!motionHasCrop())suggestMotionCrop();});
$('autoCrop').addEventListener('click',suggestMotionCrop);
$('cropDialog').addEventListener('close',cancelAutoCrop);
$('cropDialog').addEventListener('cancel',cancelAutoCrop);
window.addEventListener('pagehide',cancelAutoCrop);
for(const k of ['X','Y','W','H'])$('crop'+k).addEventListener('input',()=>{cancelAutoCrop();$('autoCropStatus').hidden=true;previewCrop();});
// Crop coordinates are percentages of the visible full source, not the viewport.
// Pointer capture keeps mouse/touch drags stable outside the selection.
function adjustedCrop(initial,handle,dx,dy){
 const source=cropSource(),width=source.videoWidth||source.naturalWidth||source.width,height=source.videoHeight||source.naturalHeight||source.height;
 if(!width||!height)return initial;
 const minW=Math.min(100,Math.ceil(6400/width)),minH=Math.min(100,Math.ceil(6400/height));
 let left=initial.x,top=initial.y,right=initial.x+initial.w,bottom=initial.y+initial.h;
 const clamp=(n,min,max)=>Math.max(min,Math.min(max,n));
 dx=Math.round(dx);dy=Math.round(dy);
 if(handle==='move'){const x=clamp(left+dx,0,100-initial.w),y=clamp(top+dy,0,100-initial.h);return{x,y,w:initial.w,h:initial.h}}
 if(handle.includes('w'))left=clamp(left+dx,0,right-minW);
 if(handle.includes('e'))right=clamp(right+dx,left+minW,100);
 if(handle.includes('n'))top=clamp(top+dy,0,bottom-minH);
 if(handle.includes('s'))bottom=clamp(bottom+dy,top+minH,100);
 return{x:left,y:top,w:right-left,h:bottom-top};
}
function setCropFields(crop){for(const k of ['x','y','w','h'])$('crop'+k.toUpperCase()).value=crop[k];previewCrop()}
let cropDrag=null;
$('cropStage').addEventListener('pointerdown',e=>{const handle=e.target.closest('[data-crop-handle]')?.dataset.cropHandle;if(!['move','nw','ne','sw','se'].includes(handle))return;cancelAutoCrop();$('autoCropStatus').hidden=true;const rect=$('cropStage').getBoundingClientRect();if(!rect.width||!rect.height)return;cropDrag={handle,initial:cropValues(),x:e.clientX,y:e.clientY,width:rect.width,height:rect.height,pointerId:e.pointerId};$('cropStage').setPointerCapture(e.pointerId);e.preventDefault()});
$('cropStage').addEventListener('pointermove',e=>{if(!cropDrag||cropDrag.pointerId!==e.pointerId)return;setCropFields(adjustedCrop(cropDrag.initial,cropDrag.handle,(e.clientX-cropDrag.x)*100/cropDrag.width,(e.clientY-cropDrag.y)*100/cropDrag.height));e.preventDefault()});
for(const type of ['pointerup','pointercancel','lostpointercapture'])$('cropStage').addEventListener(type,e=>{if(cropDrag?.pointerId===e.pointerId)cropDrag=null});
$('cropStage').addEventListener('keydown',e=>{const handle=e.target.closest('[data-crop-handle]')?.dataset.cropHandle;if(!['nw','ne','sw','se'].includes(handle))return;const step=e.shiftKey?5:1,delta={ArrowLeft:[-step,0],ArrowRight:[step,0],ArrowUp:[0,-step],ArrowDown:[0,step]}[e.key];if(!delta)return;cancelAutoCrop();$('autoCropStatus').hidden=true;setCropFields(adjustedCrop(cropValues(),handle,...delta));e.preventDefault()});
$('resetCrop').addEventListener('click',()=>{cancelAutoCrop();$('autoCropStatus').hidden=true;for(const [k,v] of Object.entries(fullCrop()))$('crop'+k.toUpperCase()).value=v;previewCrop()});
function motionHasCrop(){const c=crops.motion;return c.x!==0||c.y!==0||c.w!==100||c.h!==100}
let motionAnimation=0;
function updateMotionPreview(){const v=$('motionVideo'),active=!!motionFile&&motionHasCrop();$('motionCropped').hidden=!active;$('motionCropControls').hidden=!active;v.hidden=active||!motionFile;if(active&&v.readyState>=2){try{window.rigMedia.paint($('motionCropped'),v,crops.motion,1280,1280)}catch{}}$('motionSeek').value=Number.isFinite(v.currentTime)?v.currentTime:0;$('motionTime').textContent=`${(v.currentTime||0).toFixed(1)} s`;$('motionPlay').textContent=v.paused?'▶ Afspelen':'❚❚ Pauzeren'}
function animateMotionPreview(){cancelAnimationFrame(motionAnimation);if(!$('motionVideo').paused&&motionHasCrop()){updateMotionPreview();motionAnimation=requestAnimationFrame(animateMotionPreview)}}
$('motionPlay').addEventListener('click',async()=>{const v=$('motionVideo');if(v.paused){try{await v.play()}catch{showError('De video kon niet worden afgespeeld.')}}else v.pause()});
$('motionSeek').addEventListener('input',e=>{$('motionVideo').currentTime=Number(e.target.value)});
for(const event of ['seeked','pause','loadeddata'])$('motionVideo').addEventListener(event,updateMotionPreview);
$('motionVideo').addEventListener('timeupdate',updateMotionPreview);
$('motionVideo').addEventListener('play',()=>{updateMotionPreview();animateMotionPreview()});
$('applyCrop').addEventListener('click',()=>{cancelAutoCrop();try{window.rigMedia.bounds(cropValues());const label=pairCropLabel();
 if(label)pairEditor.setCrop(label,cropValues());else crops[cropTarget]=cropValues();
 $('cropDialog').close();invalidate();if(cropTarget==='person'&&imageSource)drawImage(imageSource);else if(cropTarget==='motion')updateMotionPreview();showError(cropTarget==='person'&&mainReferenceBlob?'Uitsnede gekozen. Zet het hoofdbeeld opnieuw vast als je deze uitsnede wilt gebruiken.':'Uitsnede gekozen. Bereid de beelden opnieuw voor.')}catch(e){$('cropError').textContent=e.message}});
function clearBriefFeedback(){
 preparationFailed=false;
 $('briefError').textContent='';$('briefError').hidden=true;$('correctBriefDuration').hidden=true;
}
function briefFeedback(message){if($('briefError').textContent!==message)$('briefError').textContent=message;$('briefError').hidden=false;showError(message);}
function availableBriefDuration(){
 const start=Number($('start').value),sourceDuration=verifiedSavedVideo()?.selectedSeconds??$('motionVideo').duration;
 return Number.isFinite(start)&&start>=0&&Number.isFinite(sourceDuration)?Math.min(durationLimit(),Math.floor(sourceDuration-start+1e-7)):0;
}
function cleanupProgress(progress){const stage=progress.stage,done=progress.completedFrames,total=progress.totalFrames;const text=stage==='detect-text'?'Tekst zoeken op dit apparaat':stage==='encode-mask'?'Masker maken':stage==='prepare-cfr-source'?'Fragment precies voorbereiden':stage==='private-source'?'Privéfragment controleren':'Fragment controleren';$('cleanupStatus').textContent=text+(Number.isFinite(progress.fraction)?`… ${Math.round(progress.fraction*100)}%`:Number.isFinite(done)&&total?`… ${done}/${total}`:'…');}
async function beginCleanupReview(base,revision,start){
 const epoch=cleanupEpoch,sourceToken=crypto.randomUUID(),portraitToken=crypto.randomUUID();
 const readSelection=()=>({revision:draftRevision,sourceToken,portraitToken,startSeconds:Number($('start').value),selectedSeconds:base.selectedSeconds,crop:{...crops.motion},quality:selectedQuality(),keepSound:$('sound').checked,prompt:$('editPrompt').value.trim()});
 const current=()=>epoch===cleanupEpoch&&revision===draftRevision&&window.rigSessionActive?.()===true&&cleanupAvailable()&&$('cleanupEnabled').checked;
 let client,editor;
 try{
  const module=await loadCleanup();if(!current())throw Error('Je selectie of aanmelding is gewijzigd.');
  client=module.createCleanupClient({getBinding:cleanupBinding,readSelection,onProgress:cleanupProgress});cleanupReview={client,editor:null,base,mask:null,current};$('closeBrief').disabled=false;$('cleanupReview').hidden=false;$('cleanupStatus').textContent='Fragment precies voorbereiden…';
  const owned=await client.prepareSource({workingBlob:base.video.blob,selectedSeconds:base.selectedSeconds});if(!current())throw Error('Je selectie of aanmelding is gewijzigd.');
  const canvas=await client.sourceFrame();if(!current()){canvas.width=canvas.height=1;throw Error('Je selectie of aanmelding is gewijzigd.');}
  const review=cleanupReview;review.owned=owned;review.canvas=canvas;review.base={...base,video:{...base.video,blob:owned.blob}};$('cleanupSourcePreview').src=setURL('cleanupSource',owned.blob);$('cleanupMaskFigure').hidden=true;
  editor=client.mountEditor({container:$('cleanupEditor'),sourceCanvas:canvas,sourceKey:owned.manifest.id,isBusy:()=>cleanupWork,onChange:()=>{if(cleanupReview!==review)return;review.mask=null;client.invalidateMask();prepared=null;$('previewPrepared').hidden=true;$('cleanupMaskFigure').hidden=true;if(urls.cleanupMask){URL.revokeObjectURL(urls.cleanupMask);delete urls.cleanupMask;}$('cleanupMaskPreview').removeAttribute('src');document.dispatchEvent(new Event('rig-prepared-change'));refreshButton();}});review.editor=editor;
  $('cleanupStatus').textContent='Bekijk het fragment. Markeer zo nodig extra tekst of iconen en laat daarna het masker maken.';briefFeedback('Er is nog geen video gestart. Dit heeft je geen tegoed gekost.');
 }catch(error){client?.dispose();editor?.dispose();if(current()){disposeCleanup();throw error;}}
}
async function advanceCleanupReview(){
 const review=cleanupReview;if(!review||cleanupWork||busy)return;cleanupWork=true;refreshButton();
 try{
  if(!review.current())throw Error('Je selectie is gewijzigd. Bereid opnieuw voor.');
  if(!review.mask){const mask=await review.client.prepareMask({readOptions:()=>review.editor.getConfig()});if(cleanupReview!==review||!review.current())return;review.mask=mask;$('cleanupMaskPreview').src=setURL('cleanupMask',mask.blob);$('cleanupMaskFigure').hidden=false;$('cleanupStatus').textContent='Speel het masker af. Alleen witte vakken worden bijgewerkt. Controleer ook gezichten en bewegingen.';briefFeedback('Klopt het masker? Gebruik het dan om de totale prijs te bekijken.');}
  else{const cleanup=await review.client.acceptMask();if(cleanupReview!==review||!review.current())return;prepared={...review.base,cleanup};setURL('prepared',prepared.video.blob);$('previewPrepared').hidden=false;clearBriefFeedback();$('briefDialog').close();document.dispatchEvent(new Event('rig-prepared-ready'));}
 }catch(error){if(cleanupReview===review)briefFeedback(error.message||'Het masker kon niet worden voorbereid.');}
 finally{cleanupWork=false;refreshButton();}
}
async function prepareWithPrompt({trial=false}={}){
 if(pairEditing()){
  if(!pairEditor||busy||!window.rigSessionActive?.()||!canPriceSelection()||!availableQualities().includes('reference-pair')||!pairEditor.ready()||pairEditor.issue()||!pairEditor.validDuration())return;
  const prompt=$('editPrompt').value.trim(),full=Number($('pairOutput').value),seconds=trial?trialSeconds():full;
  if(!prompt||prompt.length>1900||trial&&full<=seconds){briefFeedback('Controleer je opdracht en de gekozen lengte.');return;}
  busy=true;clearBriefFeedback();refreshButton();const revision=draftRevision,session=window.rigSessionActive;
  const check=()=>{if(!session()||session!==window.rigSessionActive||revision!==draftRevision||!pairEditing())throw Error('Je selectie of aanmelding is gewijzigd.');};
  try{
   const sources=await pairEditor.prepare(check);check();
   prepared={quality:'reference-pair',sources,prompt,selectedSeconds:seconds,angles:[],...(trial?{trialToken:crypto.randomUUID(),fullDurationSeconds:full}:{})};
   pairTrial=trial?{revision,token:prepared.trialToken}:null;
   $('briefDialog').close();document.dispatchEvent(new Event('rig-prepared-ready'));
  }catch(error){briefFeedback(error.message||'Je bronnen konden niet worden voorbereid.');}
  finally{busy=false;refreshButton();}
  return;
 }

 if(window.rigVideoEnabled!==true||window.rigSessionActive?.()!==true||busy||referencesBusy()||!imageSource||!motionFile)return;
 clearBriefFeedback();
 const capability=choicePreparationCapability({trial});if(!capability.supported){refreshButton();briefFeedback(capability.message);return;}
 const edit=editing(),quality=selectedQuality(),prompt=$('editPrompt').value.trim(),start=Number($('start').value),duration=cleanupReview?cleanupReview.base.selectedSeconds:trial?trialSeconds():Number($('duration').value),limit=durationLimit(),max=availableBriefDuration();
 if(invitationLimits()&&(invitationReferenceMismatch()||trial&&invitationLimits().remainingAttempts<2)){briefFeedback(invitationReferenceMismatch()?'Deze uitnodiging gebruikt één foto. Verwijder de close-up en hoeken.':'Je hebt nog één videopoging. Kies meteen je volledige fragment.');return;}
 if(!availableQualities().includes(quality)||!canPriceSelection(quality)){briefFeedback('Deze videobewerking is momenteel niet beschikbaar.');return;}
 if(recasting()&&!$('sound').checked){briefFeedback('Deze bewerking behoudt het originele geluid. Kies de bewerking opnieuw.');return;}
 if(!prompt){briefFeedback(edit?'Beschrijf wat je in de video wilt veranderen.':'Beschrijf wat je wilt maken.');$('editPrompt').reportValidity?.();$('editPrompt').focus();return;}
 if(prompt.length>1900){briefFeedback('Houd je beschrijving korter dan 1900 tekens.');return;}
 if(needsRecastFrame()){$('briefDialog').close();window.rigFlow?.revealFiles({advanced:true});$('moreOptions').open=true;showError(recastFrameHint);$('frameControl').scrollIntoView?.({behavior:'smooth',block:'center'});$('frameTime').focus();return;}
 if(!Number.isFinite(start)||start<0||max<durationMinimum()){briefFeedback(`Kies een startpunt met nog minstens ${durationMinimum()} seconden video.`);return;}
 if(!Number.isInteger(duration)||duration<durationMinimum()||duration>max){
  briefFeedback(`Kies vanaf dit startpunt een duur van ${durationMinimum()} tot ${max} seconden.`);
  $('correctBriefDuration').textContent=`Gebruik ${max} seconden`;$('correctBriefDuration').hidden=false;return;
 }
 if(editing()&&!singleReference()&&angleReferenceBlobs.length>angleLimit()){briefFeedback('Kies maximaal twee extra hoeken voor deze videobewerking.');return;}
 if(!singleReference()&&personFile?.type.startsWith('video/')&&(faceReferenceBlob||angleReferenceBlobs.length)&&!mainReferenceBlob){briefFeedback('Zet eerst je hoofdbeeld vast.');return;}
 modePrompts[modeKey()]=$('editPrompt').value;
 if(cleanupReview){await advanceCleanupReview();return;}
 const useCleanup=cleanupAvailable()&&$('cleanupEnabled').checked;
 const savedSource=!trial&&reusableSavedSource()?savedPreparedSource.media:null;
 if(savedSource&&!useCleanup){prepared={...savedSource,prompt,steady:edit?false:$('steady').checked,cleanupWanted:false};$('briefDialog').close();document.dispatchEvent(new Event('rig-prepared-ready'));return;}
 if(prepared&&prepared.prompt===prompt&&prepared.quality===quality&&prepared.selectedSeconds===duration&&Boolean(prepared.trialToken)===trial&&Boolean(prepared.cleanup)===useCleanup){$('briefDialog').close();document.dispatchEvent(new Event('rig-prepared-ready'));return;}
 const savedPrepared=savedSource&&useCleanup?savedSource:null;
 const savedVideo=!trial&&reusableSavedVideo()?savedVideoSource.media:null;
 const trialToken=trial?startTrialContinuation():null;
 preparationFailed=false;
 busy=true;$('briefDialog').setAttribute('aria-busy','true');const disabledBefore=new Map();for(const el of document.querySelectorAll('button,input,textarea')){disabledBefore.set(el,el.disabled);el.disabled=true;}
 refreshButton();invalidate();const revision=draftRevision;if(trialToken&&trialContinuation?.token===trialToken)trialContinuation.revision=revision;let complete=false;
 try{
  briefFeedback('Beeld voorbereiden…');const image=savedPrepared?.image??(mainReferenceBlob?{blob:mainReferenceBlob}:await window.rigMedia.prepareImage(imageSource,crops.person));
  briefFeedback('Video voorbereiden… Houd RIG in beeld.');
  const progress=p=>briefFeedback(`Video voorbereiden… ${Math.round(p*100)}% · Houd RIG in beeld.`);
  const encode=seconds=>{const actual=verifiedSavedVideo()?Math.min(seconds,$('motionVideo').duration-start):seconds;return edit?window.rigMedia.prepareVideo($('motionVideo'),crops.motion,start,actual,$('sound').checked,progress,{minSide:720,maxDuration:durationLimit()}):window.rigMedia.prepareVideo($('motionVideo'),crops.motion,start,actual,$('sound').checked,progress);};
  // Keep the chosen fragment, never the complete phone recording. It is sent
  // only to RIG's private storage when the user proceeds to the trial price.
  const fullSeconds=Number($('duration').value);
  let fullVideo=null;
  if(trial&&Number.isInteger(fullSeconds)&&fullSeconds>duration){briefFeedback('Je volledige fragment bewaren voor na het proefje… Houd RIG in beeld.');fullVideo=await encode(fullSeconds);if(revision!==draftRevision||window.rigSessionActive?.()!==true)throw Error('Je selectie of aanmelding is gewijzigd.');}
  const video=savedPrepared?.video??savedVideo?.video??await encode(duration);
  if(revision!==draftRevision||editing()!==edit||window.rigSessionActive?.()!==true)throw Error('Je instellingen zijn gewijzigd. Bereid je beelden opnieuw voor.');
  prepared={image,video,selectedSeconds:duration,...(trialToken?{trialToken}:{}),face:singleReference()?null:faceReferenceBlob,angles:singleReference()?[]:[...angleReferenceBlobs],quality,keepSound:$('sound').checked,steady:edit?false:$('steady').checked,prompt};
  if(savedVideo)prepared.assetRefs={videoId:savedVideo.assetRefs.videoId};
  if(fullVideo)prepared.fullDraft={...prepared,video:fullVideo,selectedSeconds:fullSeconds,originalStartSeconds:start,cleanupWanted:useCleanup};
  if(useCleanup){const base=prepared;prepared=null;await beginCleanupReview(base,revision,start);}
  else{setURL('prepared',video.blob);$('previewPrepared').hidden=false;showError('Beelden lokaal voorbereid.');complete=true;}
 }catch(e){preparationFailed=true;briefFeedback(e.message||'Je fragment kon niet worden voorbereid. Je keuzes zijn bewaard. Probeer opnieuw.');}
 finally{for(const [el,wasDisabled] of disabledBefore)el.disabled=wasDisabled;busy=false;$('briefDialog').setAttribute('aria-busy','false');updateCapabilities();}
 if(complete){clearBriefFeedback();$('briefDialog').close();document.dispatchEvent(new Event('rig-prepared-ready'));}
}
$('prepare').addEventListener('click',()=>{if($('prepare').disabled||busy)return;if(continuationAvailable()){void continueFullVideo();return;}if(resultRecoveryAvailable()){resultRecovery=false;reviewingFull=true;window.rigFlow?.revealFiles({full:true});showError('Kies je oorspronkelijke foto en video en stel de volledige lengte in. Je ziet eerst de nieuwe prijs.');return;}reviewingFull=false;clearBriefFeedback();refreshButton();$('briefDialog').showModal();$('editPrompt').focus();});
$('correctBriefDuration').addEventListener('click',()=>{
 if(busy||$('correctBriefDuration').hidden)return;
 const duration=availableBriefDuration();if(duration<durationMinimum())return;
 $('duration').value=String(duration);$('duration').setCustomValidity('');modeDurations[modeKey()]=duration;$('duration').dispatchEvent(new Event('change',{bubbles:true}));
 clearBriefFeedback();briefFeedback(`Duur ingesteld op ${duration} seconden. Bekijk de prijs om verder te gaan.`);
});
$('confirmBrief').addEventListener('click',prepareWithPrompt);
$('tryShortVideo').addEventListener('click',()=>{
 if($('tryShortVideo').disabled||busy)return;
 const start=Number($('start').value),remaining=$('motionVideo').duration-start;
 if(!Number.isFinite(start)||start<0||!Number.isFinite(remaining)||remaining<trialSeconds()-1e-7){refreshButton();return;}
 try{if(window.rigScopedStorage?.getItem('rig-generation-pending')||window.rigScopedStorage?.getItem('rig-generation-job')){$('briefDialog').close();$('quoteDialog').showModal();$('quoteMessage').textContent='Controleer eerst je bestaande opdracht voordat je een nieuw proefje start.';$('checkGeneration').hidden=false;return;}}catch{return;}
 // A trial gets its own working clip. Keep the original full selection intact.
 prepareWithPrompt({trial:true});
});

$('closeBrief').addEventListener('click',()=>{if(!busy||cleanupReview){disposeCleanup();$('briefDialog').close();refreshButton();}});
$('briefDialog').addEventListener('cancel',event=>{if(busy&&!cleanupReview)event.preventDefault();else{disposeCleanup();refreshButton();}});
$('cleanupEnabled').addEventListener('change',()=>{if(busy||cleanupWork)return;invalidate();clearBriefFeedback();});
$('briefCrop').addEventListener('click',()=>{if(busy||cleanupWork||!motionFile)return;returnBriefFromCrop=true;$('briefDialog').close();$('motionCropButton').click();});
$('cropDialog').addEventListener('close',()=>{if(returnBriefFromCrop){returnBriefFromCrop=false;if(window.rigSessionActive?.()===true){$('briefDialog').showModal();refreshButton();}}});
window.addEventListener('pagehide',event=>{if(!event.persisted)disposeCleanup();});

// Trial continuation metadata is account-scoped and bounded. Source files,
// image bytes and private URLs stay in memory and are never persisted here.
const trialStorageKey='rig-trial-continuation:v1';
let trialContinuation=null,lastCompletedResult=null,restoreOperation=null,continuationOffer=false,reviewingFull=false,resultRecovery=false,savedFullDraft=null,savedDraftAvailability=null;
const nonTrialJobs=new Set();
const continuationPriceNote='Je proefje is apart afgerekend. Je ziet en bevestigt eerst de nieuwe prijs.';
const copyMainSelection=value=>value?{time:value.time,crop:{...value.crop}}:null;

const draftFile=file=>file?{name:file.name,type:file.type,size:file.size,lastModified:file.lastModified}:null;
const sameFile=(file,meta)=>!!file&&!!meta&&file.name===meta.name&&file.type===meta.type&&file.size===meta.size&&file.lastModified===meta.lastModified;
function continuationSnapshot(){return {personFile,motionFile,person:draftFile(personFile),motion:draftFile(motionFile),mode:videoMode,editQuality:selectedEditQuality,quality:selectedQuality(),start:Number($('start').value),seconds:Number($('duration').value),prompt:$('editPrompt').value,sound:$('sound').checked,steady:$('steady').checked,cleanup:$('cleanupEnabled').checked,frameTime:Number($('frameTime').value),crops:{person:{...crops.person},motion:{...crops.motion}},mainReferenceBlob,mainSelection:mainReferenceSelection?copyMainSelection(mainReferenceSelection):null,faceReferenceBlob,angleReferenceBlobs:[...angleReferenceBlobs],faceRequired:!!faceReferenceBlob,angleCount:angleReferenceBlobs.length};}
const trialStorage=()=>window.rigDraftStorage??window.rigScopedStorage;
function clearStoredTrial(){for(const storage of new Set([trialStorage(),window.rigScopedStorage]))try{storage?.removeItem(trialStorageKey);}catch{}}
function persistTrialContinuation(){
 try{if(!trialContinuation?.quoteId){clearStoredTrial();return;}const {personFile,motionFile,mainReferenceBlob,faceReferenceBlob,angleReferenceBlobs,...draft}=trialContinuation.draft;trialStorage()?.setItem(trialStorageKey,JSON.stringify({version:1,token:trialContinuation.token,createdAt:trialContinuation.createdAt,state:trialContinuation.state,quoteId:trialContinuation.quoteId,jobId:trialContinuation.jobId??null,draft}));}catch{}
}
function readTrialContinuation(){
 try{const raw=trialStorage()?.getItem(trialStorageKey)??window.rigScopedStorage?.getItem(trialStorageKey);if(!raw||raw.length>8192)return;const value=JSON.parse(raw),d=value?.draft,validCrop=c=>c&&['x','y','w','h'].every(k=>Number.isFinite(c[k]))&&c.x>=0&&c.y>=0&&c.w>0&&c.h>0&&c.x+c.w<=100&&c.y+c.h<=100,validFile=f=>f&&typeof f.name==='string'&&f.name.length<=256&&typeof f.type==='string'&&f.type.length<=100&&Number.isSafeInteger(f.size)&&f.size>0&&Number.isFinite(f.lastModified),id=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,100}$/.test(x);
 if(value.version!==1||!id(value.token)||!id(value.quoteId)||value.jobId!==null&&!id(value.jobId)||!['pending','accepted','completed'].includes(value.state)||!Number.isFinite(value.createdAt)||Date.now()-value.createdAt>86400000||value.createdAt>Date.now()+60000||!d||!validFile(d.person)||!validFile(d.motion)||!['motion','edit'].includes(d.mode)||!['standard','pro','edit-standard','human-recast','prompt-edit'].includes(d.quality)||d.editQuality!==null&&!editQualities.includes(d.editQuality)||d.mode==='motion'&&!['standard','pro'].includes(d.quality)||d.mode==='edit'&&!editQualities.includes(d.quality)||!Number.isFinite(d.start)||d.start<0||d.start>604800||!Number.isInteger(d.seconds)||d.seconds<1||d.seconds>604800||typeof d.prompt!=='string'||d.prompt.length>1900||typeof d.sound!=='boolean'||typeof d.steady!=='boolean'||!Number.isFinite(d.frameTime)||d.frameTime<0||d.frameTime>604800||!validCrop(d.crops?.person)||!validCrop(d.crops?.motion)||typeof d.faceRequired!=='boolean'||!Number.isInteger(d.angleCount)||d.angleCount<0||d.angleCount>3||d.mainSelection!==null&&(!validCrop(d.mainSelection?.crop)||d.mainSelection.time!==null&&(!Number.isFinite(d.mainSelection.time)||d.mainSelection.time<0||d.mainSelection.time>604800)))return;
 trialContinuation={...value,revision:draftRevision,draft:{...d,personFile:null,motionFile:null,mainReferenceBlob:null,faceReferenceBlob:null,angleReferenceBlobs:[]}};
 if(window.rigDraftStorage){persistTrialContinuation();}
 }catch{}
}
function continuationBlocked(){try{return invitationExhausted()||busy||referencesBusy()||window.rigSessionActive?.()!==true||window.rigGenerationBusy?.()===true||!!window.rigScopedStorage?.getItem('rig-generation-pending')||!!window.rigScopedStorage?.getItem('rig-generation-job');}catch{return true;}}
function continuationAvailable(){return continuationOffer&&!!lastCompletedResult&&!nonTrialJobs.has(lastCompletedResult)&&(savedFullDraft?.jobId===lastCompletedResult||trialContinuation?.jobId===lastCompletedResult&&trialContinuation.state==='completed');}
function resultRecoveryAvailable(){return resultRecovery&&!!lastCompletedResult;}
function reselectingOriginals(){const d=trialContinuation?.draft;return !!d&&!d.personFile&&!d.motionFile&&(!personFile||sameFile(personFile,d.person))&&(!motionLoadingFile||sameFile(motionLoadingFile,d.motion))&&(!motionFile||sameFile(motionFile,d.motion));}
function renderContinuation(){refreshButton();$('resultTitle').textContent=lastCompletedResult&&(savedFullDraft?.jobId===lastCompletedResult||trialContinuation?.jobId===lastCompletedResult)?'Je proefje':'Je video';}
function startTrialContinuation(){continuationOffer=false;trialContinuation={token:crypto.randomUUID(),createdAt:Date.now(),state:'prepared',draft:continuationSnapshot()};return trialContinuation.token;}
const delayForDraft=()=>new Promise(resolve=>setTimeout(resolve,50));
async function waitForSources(d,assertCurrent){for(let i=0;i<600;i++){assertCurrent();if(personFile===d.personFile&&motionFile===d.motionFile&&imageSource&&$('motionVideo').readyState>=2)return;await delayForDraft();}throw Error('Je oorspronkelijke bestanden konden niet worden geopend. Kies ze opnieuw.');}
async function seekPortrait(time,assertCurrent){const video=$('personVideo');assertCurrent();if(!Number.isFinite(time)||time<0||time>video.duration)throw Error('Het gekozen hoofdbeeld valt buiten deze video.');video.currentTime=time;for(let i=0;i<200;i++){assertCurrent();if(!video.seeking&&video.readyState>=2)return;await delayForDraft();}throw Error('Het gekozen hoofdbeeld kon niet worden teruggezet.');}
function putInputFile(id,file){try{if(typeof DataTransfer==='function'){const transfer=new DataTransfer();transfer.items.add(file);$(id).files=transfer.files;}}catch{}}
// Only this verified, owned video may retain its selected integer duration
// across normalization's sub-frame trim. Portrait/reference changes do not
// change the source video, and raw phone files never receive this allowance.
function verifiedSavedVideo(){const c=savedVideoSource,m=c?.media,actual=$('motionVideo').duration;return m&&c.motionFile===motionFile&&Number.isFinite(c.durationSeconds)&&Math.abs(actual-c.durationSeconds)<=0.100001&&Math.abs(actual-m.selectedSeconds)<=0.100001&&Math.abs(c.durationSeconds-m.selectedSeconds)<=0.100001?m:null;}
function reusableSavedVideo(){const m=verifiedSavedVideo();return !!m&&crops.motion.x===0&&crops.motion.y===0&&crops.motion.w===100&&crops.motion.h===100&&Number($('start').value)===0&&Number($('duration').value)===m.selectedSeconds&&selectedQuality()===m.quality&&$('sound').checked===m.keepSound;}
function reusableSavedSource(){const c=savedPreparedSource,m=c?.media;return !!m&&reusableSavedVideo()&&c.personFile===personFile&&mainReferenceBlob===m.image.blob&&faceReferenceBlob===m.face&&angleReferenceBlobs.length===m.angles.length&&angleReferenceBlobs.every((b,i)=>b===m.angles[i])&&crops.person.x===0&&crops.person.y===0&&crops.person.w===100&&crops.person.h===100;}
function guideToFiles(message,{person=false,motion=false}={}){showError(message);$('quoteDialog').close();window.rigFlow?.revealFiles({advanced:false,full:true});const target=person?'personName':motion?'motionName':null;if(target){$(person?'personStepTitle':'motionStepTitle').scrollIntoView?.({behavior:'smooth',block:'start'});$(target).focus();}}
function guideToDuration(message){window.rigFlow?.revealFiles({advanced:true,full:true});showError(message);$('duration').scrollIntoView?.({behavior:'smooth',block:'center'});$('duration').focus();}
async function restoreFullDraft(d){
 if(!availableQualities().includes(d.quality))throw Error('Het eerder gekozen videotype of de kwaliteit is nu niet beschikbaar. Er wordt geen ander model gekozen.');
 // A real reload drops File objects. Only explicitly reselected originals can
 // recreate the draft; filenames alone are never used to read local files.
 const originalPerson=d.personFile??(sameFile(personFile,d.person)?personFile:null),originalMotion=d.motionFile??(sameFile(motionFile,d.motion)?motionFile:null);
 if(!originalPerson||!originalMotion){
  if(savedDraftAvailability?.available===false){throw Error(savedDraftAvailability.reason==='expired'?'Je volledige fragment is verlopen. Je proefje blijft bewaard.':'Bij dit eerdere proefje is het volledige fragment niet bewaard of niet meer beschikbaar. De ontbrekende beelden kunnen niet uit het proefje worden teruggehaald.');}
  guideToFiles('Kies je oorspronkelijke foto of referentievideo en bewegingsvideo opnieuw. Je eerdere instellingen zijn bewaard; ga daarna verder met je volledige video.',{person:!originalPerson,motion:!originalMotion});return false;
 }
 const binding={request:window.rigRequest,active:window.rigSessionActive,storage:window.rigScopedStorage},operation={},oldDisabled=new Map();let revision=draftRevision;
 const sessionCurrent=()=>window.rigRequest===binding.request&&window.rigSessionActive===binding.active&&window.rigScopedStorage===binding.storage&&binding.active?.()===true;
 const current=()=>restoreOperation===operation&&!operation.canceled&&sessionCurrent()&&revision===draftRevision;
 const assertCurrent=()=>{if(!current())throw Error('Je selectie of aanmelding is gewijzigd. Je eerdere selectie is niet verder teruggezet.');if(!availableQualities().includes(d.quality))throw Error('Je eerder gekozen videotype is nu niet beschikbaar.');};
 restoreOperation=operation;busy=true;for(const element of document.querySelectorAll('button,input,textarea')){oldDisabled.set(element,element.disabled);element.disabled=true;}renderContinuation();
 try{
  assertCurrent();if(personFile!==originalPerson||!imageSource){putInputFile('personInput',originalPerson);usePersonFile(originalPerson,sessionCurrent);revision=draftRevision;}if(motionFile!==originalMotion){putInputFile('motionInput',originalMotion);useMotionFile(originalMotion,sessionCurrent);revision=draftRevision;}
  const sourceDraft={...d,personFile:originalPerson,motionFile:originalMotion};await waitForSources(sourceDraft,assertCurrent);assertCurrent();
  let main=d.mainReferenceBlob;
  // Reconstruct only an explicitly selected frame, then recheck the binding
  // and draft revision before publishing any restored settings or image bytes.
  if(originalPerson.type.startsWith('video/')){
   if(!main&&d.mainSelection){await seekPortrait(d.mainSelection.time,assertCurrent);assertCurrent();const snapshot=await window.rigMedia.prepareImage($('personVideo'),d.mainSelection.crop);assertCurrent();main=snapshot.blob;}
   await seekPortrait(d.frameTime,assertCurrent);assertCurrent();
  }else if(!main&&d.mainSelection){const snapshot=await window.rigMedia.prepareImage(imageSource,d.mainSelection.crop);assertCurrent();main=snapshot.blob;}
  videoMode=d.mode;selectedEditQuality=d.mode==='edit'?d.quality:d.editQuality;
  if(d.mode==='motion')for(const radio of document.querySelectorAll('input[name=quality]'))radio.checked=radio.value===d.quality;
  crops.person={...d.crops.person};crops.motion={...d.crops.motion};$('editPrompt').value=d.prompt;modePrompts[modeKey()]=d.prompt;modeDurations[modeKey()]=d.seconds;modeSound[modeKey()]=d.sound;$('sound').checked=d.sound;$('steady').checked=d.steady;$('cleanupEnabled').checked=d.cleanup===true;
  $('duration').max=String(Math.min(durationLimit(),Math.floor($('motionVideo').duration)));$('duration').value=String(d.seconds);$('duration').setCustomValidity('');$('start').value=String(d.start);updateStartMax();$('motionVideo').currentTime=d.start;
  mainReferenceBlob=main;mainReferenceSelection=d.mainSelection?copyMainSelection(d.mainSelection):null;
  if(originalPerson.type.startsWith('video/')){$('frameTime').value=String(d.frameTime);$('frameOutput').textContent=`${d.frameTime.toFixed(1)} s`;}
  faceReferenceBlob=d.personFile?d.faceReferenceBlob:d.faceRequired?faceReferenceBlob:null;angleReferenceBlobs=d.personFile?[...d.angleReferenceBlobs]:d.angleCount?angleReferenceBlobs:[];
  invalidate();revision=draftRevision;drawImage(imageSource);updateMotionPreview();renderReferences();
  if(!recasting()&&(d.faceRequired&&!faceReferenceBlob||angleReferenceBlobs.length!==d.angleCount)){showError('Kies je eerdere close-up en hoeken opnieuw. Ze zijn niet in de browser opgeslagen. Ga daarna verder met je volledige video.');window.rigFlow?.revealFiles({advanced:true,full:true});$('moreOptions').open=true;return false;}
  return true;
 }finally{if(restoreOperation===operation){restoreOperation=null;busy=false;for(const [element,disabled] of oldDisabled)element.disabled=disabled;if(sessionCurrent())updateCapabilities();renderContinuation();}}
}
async function restoreSavedFullDraft(saved){
 const d=saved?.data,r=d?.request,uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
 const quality=r?.quality,edit=editQualities.includes(quality),min=quality==='human-recast'?6:3;
 if(quality==='reference-pair'){
  if(!availableQualities().includes(quality)||d.available!==true||!Number.isSafeInteger(d.expiresAt)||d.expiresAt<=Date.now()||!Number.isInteger(r.durationSeconds)||r.durationSeconds<3||r.durationSeconds>30||r.transferPolicy!=='fal-temporary-links-v1'||typeof r.prompt!=='string'||!r.prompt.trim()||r.prompt.length>1900||!Array.isArray(r.sources)||r.sources.length!==2||r.sources.some(s=>!uuid.test(s?.id||'')||!['image','video'].includes(s.kind)))throw Error('Je bewaarde bronnen zijn niet meer beschikbaar.');
  if(!pairEditor)pairEditor=createPairEditor();
  videoMode='edit';selectedEditQuality=quality;pairEditor.restore(r.sources,r.durationSeconds,d.assets?.sources);
  $('editPrompt').value=r.prompt;modePrompts[quality]=r.prompt;invalidate({automatic:true});updateModeUi();return true;
 }
 if(d?.available!==true||!r||!availableQualities().includes(quality)||!Number.isSafeInteger(d.expiresAt)||d.expiresAt<=Date.now()||!Number.isInteger(d.selectedSeconds)||d.selectedSeconds<min||d.selectedSeconds>(edit&&quality!=='prompt-edit'?15:30)||typeof r.prompt!=='string'||!r.prompt.trim()||r.prompt.length>1900||typeof r.keepSound!=='boolean'||!Array.isArray(r.angleIds)||r.angleIds.length>3||typeof d.cleanup!=='boolean')throw Error('Je bewaarde volledige fragment is niet meer beschikbaar. Je proefje blijft bewaard.');
 if(d.cleanup&&!cleanupAvailable()&&!(quality==='human-recast'&&window.rigVideoCleanup?.enabled===true))throw Error('Tekst en overlays bijwerken is nu niet beschikbaar. Je instellingen worden niet gewijzigd.');
 const binding={request:window.rigRequest,active:window.rigSessionActive,storage:window.rigScopedStorage},operation={},oldDisabled=new Map();let revision=draftRevision;
 const sessionCurrent=()=>window.rigRequest===binding.request&&window.rigSessionActive===binding.active&&window.rigScopedStorage===binding.storage&&binding.active?.()===true;
 const assertCurrent=()=>{if(restoreOperation!==operation||operation.canceled||!sessionCurrent()||revision!==draftRevision||savedFullDraft!==saved)throw Error('Je selectie of aanmelding is gewijzigd. Het bewaarde fragment is niet verder geopend.');};
 async function readAsset(asset,expectedId,kind){
  assertCurrent();const mime=kind==='video'?'video/mp4':'image/jpeg';
  if(!uuid.test(expectedId||'')||asset?.id!==expectedId||asset.mime!==mime||!/^\/api\/video-drafts\/[0-9a-f-]{36}\/assets\/[0-9a-f-]{36}$/.test(asset.path||'')||!asset.path.endsWith('/'+expectedId)||!/^[0-9a-f]{64}$/.test(asset.sha256||''))throw Error('Je bewaarde bestanden konden niet veilig worden geopend.');
  const response=await binding.request(asset.path,{credentials:'same-origin',cache:'no-store'});assertCurrent();
  if(!response.ok||response.headers.get('content-type')?.split(';',1)[0]!==mime)throw Error('Je oorspronkelijke bestanden zijn niet meer beschikbaar. Je proefje blijft bewaard.');
  const declared=response.headers.get('content-length');if(declared!==null&&(!/^[0-9]+$/.test(declared)||Number(declared)<1||Number(declared)>16*1024*1024))throw Error('Het bewaarde bestand is ongeldig.');
  const reader=response.body?.getReader();if(!reader)throw Error('Het bewaarde bestand kon niet worden gelezen.');
  let size=0;const chunks=[];
  try{for(;;){assertCurrent();const {done,value}=await reader.read();assertCurrent();if(done)break;size+=value.byteLength;if(size>16*1024*1024)throw Error('Het bewaarde bestand is te groot.');chunks.push(value);}}finally{try{await reader.cancel();}catch{}reader.releaseLock();}
  if(!size||declared!==null&&size!==Number(declared))throw Error('Het bewaarde bestand is onvolledig.');
  const blob=new Blob(chunks,{type:mime}),digest=await crypto.subtle.digest('SHA-256',await blob.arrayBuffer());assertCurrent();
  if([...new Uint8Array(digest)].map(x=>x.toString(16).padStart(2,'0')).join('')!==asset.sha256)throw Error('Het bewaarde bestand komt niet overeen met je selectie.');
  return blob;
 }
 restoreOperation=operation;busy=true;for(const element of document.querySelectorAll('button,input,textarea')){oldDisabled.set(element,element.disabled);element.disabled=true;}renderContinuation();showError('Je volledige fragment openen…');
 try{
  const image=await readAsset(d.assets?.image,r.imageId,'image'),video=await readAsset(d.assets?.video,r.videoId,'video');
  const face=r.faceId?await readAsset(d.assets?.face,r.faceId,'image'):null,angles=[];
  if(!Array.isArray(d.assets?.angles)||d.assets.angles.length!==r.angleIds.length)throw Error('Je bewaarde referenties zijn onvolledig.');
  for(let i=0;i<r.angleIds.length;i++)angles.push(await readAsset(d.assets.angles[i],r.angleIds[i],'image'));
  assertCurrent();
  const portrait=new File([image],'RIG-hoofdbeeld.jpg',{type:'image/jpeg'}),clip=new File([video],'RIG-volledig-fragment.mp4',{type:'video/mp4'});
  usePersonFile(portrait,sessionCurrent);revision=draftRevision;useMotionFile(clip,sessionCurrent);revision=draftRevision;
  await waitForSources({personFile:portrait,motionFile:clip},assertCurrent);assertCurrent();
  videoMode=edit?'edit':'motion';selectedEditQuality=edit?quality:null;if(!edit)for(const radio of document.querySelectorAll('input[name=quality]'))radio.checked=radio.value===quality;
  crops.person=fullCrop();crops.motion=fullCrop();mainReferenceBlob=image;mainReferenceSelection=null;faceReferenceBlob=face;angleReferenceBlobs=angles;
  $('editPrompt').value=r.prompt;modePrompts[modeKey()]=r.prompt;modeDurations[modeKey()]=d.selectedSeconds;modeSound[modeKey()]=r.keepSound;$('sound').checked=r.keepSound;$('steady').checked=r.steadyCamera===true;$('cleanupEnabled').checked=d.cleanup;
  $('duration').max=String(d.selectedSeconds);$('duration').value=String(d.selectedSeconds);$('duration').setCustomValidity('');$('start').value='0';$('motionVideo').currentTime=0;
  invalidate();revision=draftRevision;drawImage(imageSource);updateMotionPreview();renderReferences();
  if(d.cleanup&&!cleanupAvailable())throw Error('Tekst en overlays bijwerken is nu niet beschikbaar. Je proefje blijft bewaard.');
  prepared={image:{blob:image},video:{blob:video},face,angles,quality,keepSound:r.keepSound,steady:r.steadyCamera===true,prompt:r.prompt,selectedSeconds:d.selectedSeconds,cleanupWanted:d.cleanup,assetRefs:{imageId:r.imageId,videoId:r.videoId,faceId:r.faceId,angleIds:[...r.angleIds]}};
  savedPreparedSource={media:prepared,personFile:portrait,motionFile:clip};
  savedVideoSource={media:prepared,motionFile:clip,durationSeconds:d.durationSeconds};
  setURL('prepared',video);$('previewPrepared').hidden=false;
  return true;
 }finally{if(restoreOperation===operation){restoreOperation=null;busy=false;for(const [element,disabled] of oldDisabled)element.disabled=disabled;if(sessionCurrent())updateCapabilities();renderContinuation();}}
}
async function continueFullVideo(){
 if(!continuationAvailable())return;
 if(continuationBlocked())return;
 $('quoteDialog').close();
 const saved=savedFullDraft?.jobId===lastCompletedResult?savedFullDraft:null;
 if(saved){
  try{if(!await restoreSavedFullDraft(saved)||savedFullDraft!==saved||window.rigSessionActive?.()!==true)return;reviewingFull=true;clearBriefFeedback();refreshButton();window.rigFlow?.openFullReview();$('briefDialog').showModal();briefFeedback(`Volledige video: ${saved.data.selectedSeconds} seconden. ${continuationPriceNote}`);$('editPrompt').focus();}catch(error){if(window.rigSessionActive?.()===true)showError(error.message||'Je volledige fragment kon niet worden geopend. Je proefje blijft bewaard.');}
  return;
 }
 const continuation=trialContinuation;
 try{if(!await restoreFullDraft(continuation.draft)||trialContinuation!==continuation||window.rigSessionActive?.()!==true)return;
  if(continuation.draft.seconds<=trialSeconds()){trialContinuation=null;continuationOffer=false;renderContinuation();persistTrialContinuation();guideToDuration('Je oorspronkelijke keuze was even kort als het proefje. Kies zelf een langere duur onder je video en bekijk daarna de prijs.');return;}
  reviewingFull=true;clearBriefFeedback();refreshButton();window.rigFlow?.openFullReview();$('briefDialog').showModal();briefFeedback(`Volledige video: ${continuation.draft.seconds} seconden vanaf ${continuation.draft.start.toFixed(1)} s. ${continuationPriceNote}`);$('editPrompt').focus();
 }catch(error){if(window.rigSessionActive?.()===true)showError(error.message||'Je eerdere selectie kon niet worden hersteld.');}
}

document.addEventListener('rig-generation-busy-change',renderContinuation);
document.addEventListener('rig-prepared-ready',()=>{continuationOffer=false;renderContinuation();});
$('resultInput').addEventListener('change',event=>{if(event.target.files[0]&&acceptsMedia(event.target.files[0],'video')){lastCompletedResult=null;continuationOffer=false;savedFullDraft=null;renderContinuation();}});
window.rigTrialTokenForQuote=quoteId=>pairTrial?.quoteId===quoteId?pairTrial.token:trialContinuation?.quoteId===quoteId?trialContinuation.token:null;
window.rigTrialDispose=()=>{pairEditor?.reset();pairTrial=null;cancelAutoCrop();if(restoreOperation)restoreOperation.canceled=true;trialContinuation=null;savedFullDraft=null;savedPreparedSource=null;savedVideoSource=null;lastCompletedResult=null;continuationOffer=false;reviewingFull=false;resultRecovery=false;nonTrialJobs.clear();renderContinuation();};
window.rigMotionSelected=()=>Boolean(motionFile);
document.addEventListener('rig-generation-intent',event=>{const info=event.detail;if(info?.trialToken&&pairTrial?.token===info.trialToken)pairTrial.quoteId=info.quoteId;if(info?.trialToken&&trialContinuation?.token===info.trialToken){trialContinuation.quoteId=info.quoteId;trialContinuation.state='pending';persistTrialContinuation();}});
document.addEventListener('rig-generation-accepted',event=>{const info=event.detail;if(info?.trialToken&&pairTrial?.token===info.trialToken)pairTrial.jobId=info.id;if(info?.trialToken&&trialContinuation?.token===info.trialToken){trialContinuation.jobId=info.id;trialContinuation.state='accepted';persistTrialContinuation();}else if(!info?.trialToken&&info?.fromCurrent){nonTrialJobs.add(info.id);trialContinuation=null;clearStoredTrial();}savedFullDraft=null;lastCompletedResult=null;continuationOffer=false;resultRecovery=false;renderContinuation();});
document.addEventListener('rig-generation-completed',event=>{
 const id=event.detail?.id;if(typeof id!=='string'||!/^[A-Za-z0-9_-]{1,100}$/.test(id))return;
 lastCompletedResult=id;
 savedDraftAvailability=event.detail?.savedDraft??null;
 savedFullDraft=event.detail?.savedDraft?.available===true?{jobId:id,data:event.detail.savedDraft}:null;
 const localTrial=trialContinuation?.jobId===id,trial=!!savedFullDraft||localTrial;
 const hasLegacyChoices=!!personFile||!!motionLoadingFile||!pairEditing()&&draftHasChoices;
 const changedPair=pairTrial?.jobId===id?pairTrial.revision!==draftRevision:hasLegacyChoices||pairEditor?.hasChoices();
 const changed=localTrial?Number.isInteger(trialContinuation.revision)&&trialContinuation.revision!==draftRevision:!!savedFullDraft&&(savedFullDraft.data.quality==='reference-pair'?changedPair:!!personFile||!!motionLoadingFile||draftHasChoices);
 if(changed)event.detail.keepDraftView=true;
 continuationOffer=trial&&!changed&&!nonTrialJobs.has(id);
 resultRecovery=!trial&&event.detail?.fromHistory===true;
 if(trial){if(localTrial){trialContinuation.state='completed';persistTrialContinuation();}$('resultName').textContent='Jouw proefje';$('quoteMessage').textContent=`Je proefje is klaar. ${continuationPriceNote}`;}
 if(event.detail?.popup!==false&&$('quoteDialog').open){$('quoteDialog').close();if(!changed){$('resultDisplay').scrollIntoView?.({behavior:'smooth',block:'center'});$('resultVideo').focus();}}
 const unavailable=savedDraftAvailability?.available===false?savedDraftAvailability.reason:null;
 showError(unavailable==='expired'?'Je video is klaar. Het bewaarde volledige fragment is verlopen.':unavailable==='source_unavailable'?'Je video is klaar. De oorspronkelijke bestanden zijn niet meer beschikbaar.':unavailable==='missing'&&localTrial?'Je proefje is klaar. Bij dit eerdere proefje is het volledige fragment niet bewaard.':trial?changed?'Je proefje is klaar. Je nieuwe selectie blijft behouden.':'Je proefje is klaar. Je volledige selectie staat klaar.':'Je video is klaar.');renderContinuation();
});
document.addEventListener('rig-generation-failed',event=>{if(trialContinuation?.jobId===event.detail?.id){trialContinuation.state='failed';lastCompletedResult=null;renderContinuation();}});
readTrialContinuation();renderContinuation();
// Stable handoff for the future authenticated uploader; no automatic uploads.
window.rigPreparedMedia = () => prepared;
window.rigResumeFullDraft = () => continueFullVideo();
window.rigPrepareChoice = trial => prepareWithPrompt({trial:trial===true});
window.rigNewDraft = () => {if(!window.rigCanStartNewProject()||continuationBlocked())return false;pairEditor?.reset();pairTrial=null;trialContinuation=null;savedFullDraft=null;savedPreparedSource=null;savedVideoSource=null;lastCompletedResult=null;continuationOffer=false;reviewingFull=false;resultRecovery=false;persistTrialContinuation();if(availableQualities().includes('reference-pair'))setMode('edit',{quality:'reference-pair'});else if(availableQualities().includes('prompt-edit'))setMode('edit',{quality:'prompt-edit'});invalidate();renderContinuation();return true;};
window.addEventListener('pagehide',event=>{if(!event.persisted)Object.values(urls).forEach(URL.revokeObjectURL);});

$('editPrompt').value=modePrompts[modeKey()];$('duration').max=String(durationLimit());if(editing())$('duration').value='5';
updateCapabilities();

// A and B retain their order and media type from selection through the quote.
// A video stays a clip; only the interval selected here leaves the device.
function createPairEditor(){
 const labels=['A','B'],slots=[null,null],chooseFiles=[],output=$('pairOutput');
 const ready=()=>slots.every(s=>s?.ready===true&&!s.imageIssue);
 function resetSlot(i){
  const label=labels[i],video=$('pairVideo'+label),image=$('pairImage'+label);
  $('pairCrop'+label).textContent='Bijsnijden';
  slots[i]=null;image.onload=image.onerror=video.onloadedmetadata=video.onerror=null;
  video.pause();video.removeAttribute('src');video.load();image.removeAttribute('src');
  if(urls['pair'+label]){URL.revokeObjectURL(urls['pair'+label]);delete urls['pair'+label];}
  video.hidden=image.hidden=$('pairClip'+label).hidden=$('pairCrop'+label).hidden=true;
  $('pairName'+label).textContent='';$('pairFile'+label).value='';
 }
 function updateSummary(){
  for(const [i,s] of slots.entries()){
   const label=labels[i],canvas=$('pairThumb'+label);
   $('pairOptions'+label).hidden=!s?.ready||!!s.id;
   $('pairCaption'+label).textContent='Bron '+label+(s?.ready?' · '+(s.name??(s.kind==='video'?'Video':'Foto')):'');
   canvas.hidden=!s?.ready||!!s.id;
   if(!canvas.hidden){
    const source=$(s.kind==='video'?'pairVideo'+label:'pairImage'+label);
    if(s.kind!=='video'||source.readyState>=2){
     try{window.rigMedia.paint(canvas,source,s.crop,480,320);}
     catch{
      s.ready=false;canvas.hidden=$('pairOptions'+label).hidden=$('pairCrop'+label).hidden=true;
      $('pairName'+label).textContent='Deze bron kan niet worden voorbereid. Kies een ander bestand.';
      refreshButton();
     }
    }
   }
  }
  document.dispatchEvent(new Event('rig-photo-selection'));
 }
 function issue(){
  let total=0;
  for(const [i,s] of slots.entries()){
   if(!s||!s.ready||s.kind!=='video')continue;
   if(s.id){total+=s.duration;continue;}
   const label=labels[i],start=$('pairStart'+label).valueAsNumber,seconds=$('pairLength'+label).valueAsNumber;
   if(!Number.isFinite(start)||start<0||!Number.isInteger(seconds)||seconds<3||seconds>30||start+seconds>s.duration+.001)return 'Kies bij bron '+label+' een fragment van 3 tot 30 seconden binnen je video.';
   // The private service caps a 27-second pair source at 26.9 seconds.
   total+=seconds===27?26.9:seconds;
  }
  if(total>30)return 'Je twee videofragmenten mogen samen maximaal 30 seconden duren.';
  if(slots.some(s=>s?.kind==='video'&&!s.id)&&(!window.VideoEncoder||!window.VideoDecoder)){
   const capability=window.rigMedia.preparationCapability({keepSound:true});
   if(!capability.supported)return capability.message;
  }
  return '';
 }
 for(const [i,label] of labels.entries()){
  const fileInput=$('pairFile'+label),video=$('pairVideo'+label),image=$('pairImage'+label);
  video.addEventListener('seeked',updateSummary);video.addEventListener('loadeddata',updateSummary);
  const chooseFile=file=>{
   if(!file)return;
   resetSlot(i);invalidate();updateSummary();
   if(!acceptsMedia(file)){ $('pairName'+label).textContent='Kies een JPG-, PNG-, WebP-, MP4-, MOV- of WebM-bestand.';return; }
   const kind=mediaType(file).startsWith('image/')?'image':'video',slot={kind,file,name:file.name,ready:false,crop:fullCrop()};
   const target=kind==='image'?image:video;
   slots[i]=slot;
   const done=()=>{
    if(slots[i]!==slot)return;
    if(kind==='image'&&Math.min(image.naturalWidth,image.naturalHeight)<340){
     $('pairName'+label).textContent='Kies een foto van minstens 340 × 340 pixels.';
     updateSummary();refreshButton();return;
    }
    if(kind==='image'){
     slot.imageIssue=photoGeometryIssue(window.rigMedia.dimensions(image,slot.crop,1280,1280));
     if(slot.imageIssue)$('pairName'+label).textContent=slot.imageIssue+' Gebruik ‘Bijsnijden’ bij Meer opties.';
    }
    if(kind==='video'){
     slot.duration=video.duration;
     if(!Number.isFinite(slot.duration)||slot.duration<3){$('pairName'+label).textContent='Kies een video van minstens 3 seconden.';return;}
     $('pairClip'+label).hidden=false;$('pairStart'+label).value='0';
     $('pairStart'+label).max=String(slot.duration-3);
     $('pairLength'+label).max=String(Math.min(30,Math.floor(slot.duration)));
     $('pairLength'+label).value=String(Math.min(6,Math.floor(slot.duration)));
    }
    slot.ready=true;$('pairCrop'+label).hidden=false;updateSummary();refreshButton();
   };
   if(kind==='video')video.onloadedmetadata=done;else image.onload=done;
   target.onerror=()=>{if(slots[i]===slot){slot.ready=false;$('pairName'+label).textContent='Dit bestand kan niet worden gelezen. Kies een ander bestand.';updateSummary();refreshButton();}};
   $('pairName'+label).textContent=file.name;target.hidden=false;target.src=setURL('pair'+label,file);
  };
  chooseFiles[i]=chooseFile;fileInput.addEventListener('change',()=>chooseFile(fileInput.files[0]));
  $('pairCrop'+label).addEventListener('click',()=>{
   const s=slots[i];if(!s?.ready||s.id||busy)return;
   cancelAutoCrop();cropTarget='pair'+label;
   $('cropTitle').textContent='Bron '+label+' bijsnijden';$('autoCrop').hidden=s.kind!=='video';$('autoCropStatus').hidden=true;
   $('cropDialog').showModal();setCropFields(s.crop);
   if(s.kind==='video'&&Object.entries(fullCrop()).every(([k,v])=>s.crop[k]===v))void suggestMotionCrop();
  });
  for(const id of ['pairStart','pairLength'])$(id+label).addEventListener('input',()=>{
   const s=slots[i];if(!s)return;s.prepared=null;
   if(id==='pairStart'&&Number.isFinite($(id+label).valueAsNumber)&&$(id+label).valueAsNumber>=0&&$(id+label).valueAsNumber<=s.duration)video.currentTime=$(id+label).valueAsNumber;
   invalidate();
  });
 }
 output.addEventListener('input',()=>invalidate());
 return {
  editablePhotoA(){return slots[0]?.ready===true&&!slots[0].imageIssue&&slots[0].kind==='image'&&!!slots[0].file;},
  async preparePhotoA(){
   const slot=slots[0];if(!this.editablePhotoA())throw Error('Kies een foto voor bron A.');
   const revision=draftRevision,result=await window.rigMedia.prepareImage($('pairImageA'),slot.crop);
   if(slots[0]!==slot||draftRevision!==revision)throw Error('Je selectie is gewijzigd. Kies je foto opnieuw.');
   return result.blob;
  },
  usePhotoA(file){chooseFiles[0](file);},
  source(label){const s=slots[labels.indexOf(label)];return $(s?.kind==='image'?'pairImage'+label:'pairVideo'+label);},
  videoFile(label){const s=slots[labels.indexOf(label)];return s?.kind==='video'?s.file:null;},
  setCrop(label,crop){
   const s=slots[labels.indexOf(label)];
   if(s.kind==='image'){
    const issue=photoGeometryIssue(window.rigMedia.dimensions($('pairImage'+label),crop,1280,1280));
    if(issue)throw Error(issue);
    s.imageIssue='';$('pairName'+label).textContent=s.name;
   }
   s.crop=crop;s.prepared=null;updateSummary();$('pairCrop'+label).textContent=Object.entries(fullCrop()).every(([k,v])=>crop[k]===v)?'Bijsnijden':'Uitsnede wijzigen';
  },
  hasChoices(){return slots.some(Boolean)||pairEditing()&&(!!$('editPrompt').value.trim()||output.value!=='6');},
  ready,issue,validDuration:()=>Number.isInteger(output.valueAsNumber)&&output.valueAsNumber>=3&&output.valueAsNumber<=30,
  reset(){for(let i=0;i<slots.length;i++)resetSlot(i);$('flowAdvanced').open=false;output.value='6';updateSummary();},
  restore(sources,seconds,assets){
   const restored=sources.map(source=>{
    const slot={id:source.id,kind:source.kind,ready:true};
    if(source.kind==='video'){
     const asset=assets?.find(a=>a?.id===source.id&&a.kind==='video');
     if(!Number.isFinite(asset?.durationSeconds)||asset.durationSeconds<3||asset.durationSeconds>30)throw Error('De duur van je bewaarde video kon niet worden gecontroleerd.');
     slot.duration=asset.durationSeconds;
    }
    return slot;
   });
   for(const [i,source] of restored.entries()){
    resetSlot(i);slots[i]=source;$('pairName'+labels[i]).textContent='Bewaarde '+(source.kind==='video'?'video':'foto');
   }
   output.value=String(seconds);updateSummary();
  },
  async prepare(check){
   const results=[];
   for(const [i,s] of slots.entries()){
    check();const label=labels[i];
    if(s.id){results.push({id:s.id,kind:s.kind,...(s.kind==='video'?{durationSeconds:s.duration}:{})});continue;}
    if(!s.prepared){
     const duration=$('pairLength'+label).valueAsNumber;
     briefFeedback('Bron '+label+' voorbereiden…');
     let data;
     if(s.kind==='image')data=await window.rigMedia.prepareImage($('pairImage'+label),s.crop);
     else {
      const video=$('pairVideo'+label),start=$('pairStart'+label).valueAsNumber;
      const progress=p=>briefFeedback('Bron '+label+' voorbereiden… '+Math.round(p*100)+'%');
      const encoder=window.VideoEncoder&&window.VideoDecoder?await loadCleanup().catch(()=>null):null;
      check();data=encoder?.prepareReferenceClip
       ?await encoder.prepareReferenceClip({file:s.file,video,crop:s.crop,start,duration,onProgress:progress,check})
       :await window.rigMedia.prepareVideo(video,s.crop,start,duration,true,progress,{maxDuration:30});
     }
     check();s.prepared={kind:s.kind,blob:data.blob,...(s.kind==='video'?{duration}:{})};
    }
    results.push(s.prepared);
   }
   return results;
  }
 };
}
