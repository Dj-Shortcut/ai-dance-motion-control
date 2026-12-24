import {RetailPriceLimitError} from './profit-policy.mjs';
import {expectedResultDuration,resultDurationTolerance, ResultDurationMismatchError} from './result-video-duration.mjs';
import {referenceAdapter,referenceModelAccepts,buildSelectedReferencePayload} from './reference-model-adapters.mjs';
import {REFERENCE_PAIR,validReferencePairDuration,validReferencePairMedia} from './reference-pair-contract.mjs';
import {failureMessage} from './generation-failure.mjs';
import {PROMPT_EDIT,PROMPT_EDIT_MODEL,PROMPT_EDIT_QUEUE,PROMPT_EDIT_CONTRACT,validPromptEditVideo,promptEditInstruction} from './prompt-edit-contract.mjs';
import {isProductionGenerationContext} from './production-generation-context.mjs';
import {providerJSON,providerInputValidation,providerSubmissionRejection,completedStatusFailure,historicalFailureCode} from './provider-response.mjs';
import {isProviderInputUrl} from './rig-provider-inputs.mjs';
import {isR2InputUrl} from './rig-r2-inputs.mjs';
import {validateInlineInput,INLINE_REQUEST_MAX_BYTES} from './rig-inline-inputs.mjs';
import {RECAST_QUALITY,RECAST_MODEL,RECAST_QUEUE_FAMILY,RECAST_PROVIDER_CONTRACT,RECAST_SETTINGS,validRecastSettings,validRecastVideo} from './recast-contract.mjs';
import {invitationRenderContract,validInvitationRenderContract,checkInvitationRate} from './invitation-render-budget.mjs';
import {InvalidResultMp4Error} from './result-mp4-inspect.mjs';
import {FIXED_PRODUCTS,PHOTO_STANDARD,PHOTO_PRO,VIDEO_SWAP,isFixedQuality,fixedDurationAllowed} from './fixed-products.mjs';
// RIG generation module. External adapters must satisfy README contract.
// All prices are configured by the operator in integer eurocents; no defaults.
const ID = /^[a-zA-Z0-9_-]{1,100}$/;
export const GENERATION_QUOTE_READ=/^\/api\/generation-quotes\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;
const REQ_ID = /^[a-zA-Z0-9_-]{1,100}$/;
const QUEUE = 'https://queue.fal.run';
const SUBJECT_REJECTED='Deze foto is niet geschikt voor persoonsbeweging. Kies Video bewerken, of gebruik een foto met een duidelijk zichtbaar menselijk bovenlichaam.';
const CAMERA_PROMPT = 'Single continuous wide full-body shot. The tripod camera remains stationary at fixed distance and focal length. Keep the person centered, visible from head to both shoes, with generous space above, below and beside them for every dance movement. Maintain the initial framing, stable background and realistic proportions throughout. ';
// Ask for clean output in the existing generation, without a separate paid
// cleanup job. This does not modify source files or guarantee text removal.
const TEXT_CLEANUP_PROMPT = 'Remove all visible text, letters, captions, subtitles, app interfaces, logos and overlays. Restore the scene beneath, preserving the subject, movement, camera and audio. ';
const MODEL = Object.freeze({ standard: 'fal-ai/kling-video/v3/standard/motion-control', pro: 'fal-ai/kling-video/v3/pro/motion-control', 'edit-standard':'fal-ai/kling-video/o3/standard/video-to-video/edit',[RECAST_QUALITY]:RECAST_MODEL,[PROMPT_EDIT]:PROMPT_EDIT_MODEL,
  [PHOTO_STANDARD]:FIXED_PRODUCTS[PHOTO_STANDARD].model,[PHOTO_PRO]:FIXED_PRODUCTS[PHOTO_PRO].model,[VIDEO_SWAP]:FIXED_PRODUCTS[VIDEO_SWAP].model });
// Photo products use the motion-control payload; the video swap is the O3 identity edit.
const MOTION_QUALITIES=['standard','pro',PHOTO_STANDARD,PHOTO_PRO];
const O3_IDENTITY_CONTRACT='o3-identity-only-v1';
// This transfer changes who can read Fal's temporary copies. It is opt-in per
// quoted O3 edit, never inferred from the user, model default or runtime owner.
const TEMPORARY_FAL_LINKS='fal-temporary-links-v1';
const RESPONSE_HEADERS = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
const respond = (value, code=200) => Response.json(value,{status:code,headers:RESPONSE_HEADERS});
const fail = (message,code) => respond({error:message},code);
const capacityResponse = () => respond({code:'generation_capacity',error:failureMessage('generation_capacity').nl,generationStarted:false},409);
const rejectRecastPair = status => respond({error:'Dit model heeft deze foto eerder afgewezen bij dit fragment. Vraag een nieuwe prijsopgave met een andere verwerking of kies een andere foto.',code:'reference_photo_previously_rejected',generationStarted:false},status);
const rejectSubject = code => respond({error:SUBJECT_REJECTED,code:'subject_rejected',generationStarted:false},code);

export function isFalMedia(value) {
  try { const u = new URL(value); return u.protocol==='https:' && !u.username && !u.password && !u.port && !u.hash && u.hostname==='v3b.fal.media' && /^\/files\/b\/[A-Za-z0-9_-]+\/[A-Za-z0-9_.-]+$/.test(u.pathname); } catch { return false; }
}
function validAsset(x, kind) { return !!x && x.verified===true && x.kind===kind && isFalMedia(x.url); }
function validTemporaryAsset(x,kind,ref) {
  if(!validAsset(x,kind)||x.inline===true||x.id!==ref.id||x.sha256!==ref.sha256||!Number.isSafeInteger(x.size)||x.size<=0)return false;
  try{const u=new URL(x.url);return u.href===u.origin+u.pathname;}catch{return false;}
}
function validPrepared(x,kind,id) { return !!x && x.verified===true && x.kind===kind && x.id===id && /^[a-f0-9]{64}$/.test(x.sha256??''); }
// Fixed products carry a flat price (s.pricing.fixed), never a per-second rate.
function fixedPrice(s,quality) { const cents=s.pricing.fixed?.[quality];return isFixedQuality(quality)&&cents===FIXED_PRODUCTS[quality].priceCents?cents:null; }
function configuredRate(s,quality) { return isFixedQuality(quality)?null:quality===RECAST_QUALITY?s.pricing.recast:quality==='edit-standard'?s.pricing.editStandard:s.pricing[quality]; }
// Paused 8 Dec 2026: their private result download has never completed in production.
export const PHOTO_PRODUCTS_PAUSED=false;
const photoResult=quality=>quality===PHOTO_STANDARD||quality===PHOTO_PRO;
export const photoPausedFor=(quality,userId,ownerId)=>PHOTO_PRODUCTS_PAUSED&&photoResult(quality)&&!(typeof ownerId==='string'&&ownerId.length>0&&userId===ownerId);
function qualityEnabled(s,quality,userId) { if(photoPausedFor(quality,userId,s.photoTestOwner))return false; if(isFixedQuality(quality))return fixedPrice(s,quality)!==null; const rate=configuredRate(s,quality);return Number.isSafeInteger(rate)&&rate>0; }
function validEditVideo(video) { return video.durationVerified===true&&Number.isFinite(video.durationSeconds)&&video.durationSeconds>=3&&video.durationSeconds<=15&&Number.isSafeInteger(video.width)&&video.width>=720&&video.width<=3840&&Number.isSafeInteger(video.height)&&video.height>=720&&video.height<=3840&&Number.isFinite(video.fps)&&video.fps>=23&&video.fps<=60; }
const inlineFiveSeconds=duration=>Number.isFinite(duration)&&duration>=4.9&&duration<=5;
function editPrompt(prompt,hasIdentity=false) { return `Edit @Video1 using the subject shown in @Image1 as the replacement subject. Keep the original camera framing, camera movement and scene timing. ${hasIdentity?'Use @Element1 for the replacement subject identity and its appearance from different angles. ':''}${TEXT_CLEANUP_PROMPT}${prompt}`; }
function identityEditPrompt(prompt) { return `Edit @Video1 in place. Replace only the main subject's appearance with @Element1. @Video1 alone defines the scene, background, shot size, camera, body and facial motion, and timing. Keep its original audio. The identity photos define appearance only; never copy their room, pose or framing. ${TEXT_CLEANUP_PROMPT}${prompt}`; }
// Kling v2.6 Pro motion control: same limits as the reference-pair adapter.
function photoStandardMedia(image,video){ const dim=n=>Number.isSafeInteger(n)&&n>=340&&n<=3850;return dim(image.width)&&dim(image.height)&&image.width/image.height>=0.4&&image.width/image.height<=2.5&&dim(video.width)&&dim(video.height); }
const VIDEO_SWAP_PROMPT=identityEditPrompt('').trim();
function generationPrompt(data){
 if(data.quality===REFERENCE_PAIR)return data.prompt;
 if(data.quality===PROMPT_EDIT)return promptEditInstruction(data.prompt);
 if(data.quality===RECAST_QUALITY)return data.prompt;

 if(data.quality===VIDEO_SWAP)return VIDEO_SWAP_PROMPT;
 if(data.quality==='edit-standard')return data.transferPolicy===TEMPORARY_FAL_LINKS?identityEditPrompt(data.prompt):editPrompt(data.prompt,Boolean(data.faceId));
 const prefix=(data.steadyCamera?CAMERA_PROMPT:'')+TEXT_CLEANUP_PROMPT+(data.faceId?'The replacement subject is @Element1. ':'');
 // Every permitted1900-unit user description fits with the fixed prefixes,
 // including identity and camera guidance. Never silently discard its ending.
 return prefix+data.prompt;
}
function configured(s) {
  if (s?.mode !== 'test'&&!(s?.mode==='live'&&isProductionGenerationContext(s.productionContext,{origin:s.trustedOrigin}))) return false;
  try { if (new URL(s?.trustedOrigin).origin !== s.trustedOrigin || !s.trustedOrigin.startsWith('https://')) return false; } catch { return false; }
  if(s.mode==='live'&&(typeof s?.jobs?.admitProviderWork!=='function'||typeof s?.jobs?.hasProviderCapacity!=='function'))return false;
  return typeof s?.authenticate === 'function' && typeof s?.assets?.getOwned === 'function' && typeof s?.assets?.uploadOwned === 'function' && typeof s?.quotes?.create === 'function' && typeof s?.quotes?.getOwned === 'function' && typeof s?.jobs?.getByIdempotency === 'function' && typeof s?.jobs?.getRecent === 'function' && typeof s?.jobs?.begin === 'function' && typeof s?.jobs?.getOwned === 'function' && typeof s?.jobs?.authorizeDispatch === 'function' && typeof s?.jobs?.markSubmitted === 'function' && typeof s?.jobs?.markUnknown === 'function' && typeof s?.jobs?.markPreparationFailed === 'function' && typeof s?.jobs?.claimPoll === 'function' && typeof s?.jobs?.releasePoll === 'function' && typeof s?.jobs?.markCompleted === 'function' && typeof s?.jobs?.markProviderFailed === 'function' && typeof s?.results?.store === 'function' && typeof s?.results?.read === 'function' && typeof s?.falKey === 'string' && s.falKey.length>0 && s.falKey.length<1024 && Number.isSafeInteger(s?.pricing?.standard) && s.pricing.standard>0 && Number.isSafeInteger(s?.pricing?.pro) && s.pricing.pro>0 && typeof s.pricing.version==='string' && s.pricing.version.length>0;
}
function publicFunding(value) {
  if(value.fundingKind==='owner-provider'){
    const estimate=value.providerEstimateUsdMicros??value.input?.providerEstimateUsdMicros;
    if(!Number.isSafeInteger(estimate)||estimate<=0)throw Error('Invalid confirmed provider estimate');
    return {funding:'owner-provider',providerCurrency:'USD',providerEstimateUsdMicros:estimate};
  }
  return {priceCents:value.priceCents,currency:'EUR'};
}
function failedPreparation(job,message){
  return {...publicJob(job),...(job.fundingKind==='owner-provider'?{finalizationConfirmed:true,message:`${message} Er is geen videogeneratie naar fal verstuurd.`}:{refundConfirmed:true,message:`${message} Je tegoed is teruggezet.`})};
}
function publicJob(job) {
  const reason=job.state==='failed'?failureMessage(job.failureCode):null;
  return {id:job.id,state:job.state,...publicFunding(job),...(reason?{failureCode:job.failureCode,failureReason:reason,error:reason.nl}:{})};
}
async function readJSON(req) {
  if (!/^application\/json(?:\s*;|\s*$)/i.test(req.headers.get('content-type') ?? '')) return null;
  const declared=req.headers.get('content-length');
  if (declared && (!/^\d+$/.test(declared) || Number(declared)>8192)) return null;
  if (!req.body) return null;
  const reader=req.body.getReader(), chunks=[]; let length=0;
  try {
    for (;;) {
      const {done,value}=await reader.read(); if(done) break;
      length+=value.byteLength;
      if(length>8192) { await reader.cancel(); return null; }
      chunks.push(value);
    }
    const bytes=new Uint8Array(length); let offset=0;
    for (const chunk of chunks) { bytes.set(chunk,offset);offset+=chunk.byteLength; }
    return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
  } catch { try { await reader.cancel(); } catch {} return null; }
}

function logFalError(step, job, model, status, reason) {
  // Provider prose, status fields and parse exceptions can echo customer inputs.
  try {
    console.error('rig-fal-error', JSON.stringify({step, job, model, status, reason: failureMessage(reason) ? reason : null}));
  } catch {}
}
function discardUnreadBody(response) {
  if (!response.bodyUsed) void response.body?.cancel().catch(() => {});
}
function inputData(o) {
  if (!o || typeof o !== 'object' || Array.isArray(o)) return null;
  if(o.quality===REFERENCE_PAIR){
    const {sources, prompt, durationSeconds, transferPolicy}=o;
    if(Object.keys(o).some(k=>!['quality','sources','prompt','durationSeconds','transferPolicy'].includes(k))||
       !Array.isArray(sources)||sources.length!==2||typeof prompt!=='string'||!prompt.trim()||prompt.length>1900||
       !validReferencePairDuration(durationSeconds)||transferPolicy!==TEMPORARY_FAL_LINKS)return null;
    if(sources.some(x=>!x||typeof x.id!=='string'||!ID.test(x.id)||!['image','video'].includes(x.kind)||
       Object.keys(x).some(k=>k!=='id'&&k!=='kind'))||sources[0].id===sources[1].id)return null;
    return {quality:REFERENCE_PAIR,sources:sources.map(({id,kind})=>({id,kind})),prompt,durationSeconds,transferPolicy};
  }
  const { imageId, videoId, faceId=null, angleIds=[], quality, prompt='', keepSound=true, steadyCamera=!['edit-standard',VIDEO_SWAP,RECAST_QUALITY,PROMPT_EDIT].includes(quality), transferPolicy }=o;
  if (!ID.test(imageId??'') || !ID.test(videoId??'') || !Object.hasOwn(MODEL, quality) || typeof prompt!=='string' || prompt.length>1900 || typeof keepSound!=='boolean' || typeof steadyCamera!=='boolean' || !(faceId===null || ID.test(faceId)) || !Array.isArray(angleIds) || angleIds.length>3 || angleIds.some(x=>typeof x!=='string'||!ID.test(x)) || (angleIds.length>0 && !faceId)) return null;
  if (quality==='edit-standard' && (!prompt.trim() || steadyCamera)) return null;
  // The swap uses one fixed server-side instruction and always the quote-bound temporary transfer.
  if (quality===VIDEO_SWAP && (prompt!=='' || steadyCamera || angleIds.length>2 || transferPolicy!==TEMPORARY_FAL_LINKS)) return null;
  // Kling v2.6 motion control receives no identity element.
  if (quality===PHOTO_STANDARD && (faceId!==null || angleIds.length)) return null;
  if (quality===PROMPT_EDIT && (!prompt.trim() || imageId===videoId || faceId!==null || angleIds.length || steadyCamera || transferPolicy!==TEMPORARY_FAL_LINKS)) return null;
  if(quality===RECAST_QUALITY&&(!prompt.trim()||faceId!==null||angleIds.length||steadyCamera||keepSound!==true||transferPolicy!==TEMPORARY_FAL_LINKS||['resolution','enhance_realism','enable_safety_checker'].some(key=>Object.hasOwn(o,key))))return null;
  // Extra edit identities use the current quote-bound temporary transfer.
  // Historical gateway/inline probes remain limited to their original pair.
  if (quality==='edit-standard' && faceId!==null && transferPolicy!==TEMPORARY_FAL_LINKS) return null;
  if(Object.hasOwn(o,'transferPolicy')&&(!['edit-standard',VIDEO_SWAP,RECAST_QUALITY,PROMPT_EDIT].includes(quality)||transferPolicy!==TEMPORARY_FAL_LINKS))return null;
  return {imageId,videoId,faceId,angleIds:[...angleIds],quality,prompt,keepSound,steadyCamera,...(transferPolicy?{transferPolicy}:{})};
}

function sourceSelection(data) {
  if(data.quality===REFERENCE_PAIR)return data.sources;
  return [{id:data.imageId,kind:'image'},{id:data.videoId,kind:'video'},
    ...(data.faceId?[data.faceId,...data.angleIds]:[]).map(id=>({id,kind:'image'}))];
}
function matchesPairQuote(quote){
  const {data,refs,prompt,providerContract}=quote.input;
  const adapter=referenceAdapter(quote.model);
  return !!adapter&&providerContract===adapter.contract&&prompt===data.prompt&&quote.durationSeconds===data.durationSeconds&&
    refs.length===2&&refs.every((ref,i)=>ref?.id===data.sources[i].id&&ref.kind===data.sources[i].kind&&/^[a-f0-9]{64}$/.test(ref.sha256??'')&&
      (ref.kind==='image'?ref.durationSeconds===undefined:ref.durationVerified===true))&&validReferencePairMedia(refs);
}

// `create` and `begin` are deliberately contracts, not in-memory stand-ins.
// An isolated fail-closed router: no credentials, asset store, or durable ledger => 503.
export function createGenerationHandler(services, fetchImpl=fetch) {
  return async (req) => {
    if (!configured(services)) return fail('Genereren is nog niet beschikbaar.',503);
    let user; try {user=await services.authenticate(req);} catch {return fail('Aanmelden vereist.',401);}
    if (!user || typeof user.id!=='string' || !ID.test(user.id)) return fail('Aanmelden vereist.',401);
    const url=new URL(req.url), path=url.pathname;
    if(req.method==='POST' && (url.origin!==services.trustedOrigin || req.headers.get('origin')!==services.trustedOrigin)) return fail('Ongeldige oorsprong.',403);
    const intent=path.match(/^\/api\/generation-intents\/([A-Za-z0-9_-]{1,100})\/reconcile$/);
    if(req.method==='POST' && intent){
      if(typeof services.jobs.reconcileIntent!=='function')return fail('Opdrachtstatus is tijdelijk niet beschikbaar.',503);
      const data=await readJSON(req);if(!data||!ID.test(data.quoteId??''))return fail('Controleer je aanvraag.',400);
      try{const result=await services.jobs.reconcileIntent(user.id,intent[1],data.quoteId);
        if(result?.kind==='canceled')return respond({state:'canceled'});
        if(result?.kind==='existing'&&result.job?.userId===user.id&&result.job.quoteId===data.quoteId)return respond(await publicFailure(result.job));
        return fail('Deze aanvraagcode is al gebruikt.',409);
      }catch{return fail('Opdrachtstatus is tijdelijk niet beschikbaar.',503);}
    }
    if(req.method==='GET' && path==='/api/generations/recent') {
      try {const job=await services.jobs.getRecent(user.id);if(!job)return respond({job:null});if(job.userId!==user.id)return fail('Opdracht niet gevonden.',404);return respond({job:{...await publicFailure(job),...(job.state==='completed'?{videoPath:`/api/generations/${job.id}/video`}:{})}});} catch{return fail('Status is tijdelijk niet beschikbaar.',503);}
    }
    // Read one unexpired photo quote of this user, e.g. one prepared in Claude,
    // so RIG Studio can show it before the usual passkey confirmation.
    const quoteRead=req.method==='GET'&&GENERATION_QUOTE_READ.exec(path);
    if(quoteRead){
      let quote; try {quote=await services.quotes.getOwned(user.id,quoteRead[1]);} catch {return fail('Prijsopgave is tijdelijk niet beschikbaar.',503);}
      const quality=quote?.input?.data?.quality;
      if(!quote||quote.userId!==user.id||quote.id!==quoteRead[1]||![PHOTO_STANDARD,PHOTO_PRO].includes(quality))return fail('Deze prijs is niet gevonden.',404);
      if(!(quote.expiresAt>Date.now()))return fail('Deze prijs is verlopen. Vraag opnieuw de prijs op.',410);
      try {return respond({id:quote.id,quality,durationSeconds:quote.durationSeconds,billedSeconds:Math.ceil(quote.durationSeconds),...publicFunding(quote),expiresAt:quote.expiresAt,keepSound:quote.input.data.keepSound===true});}
      catch {return fail('Prijsopgave is tijdelijk niet beschikbaar.',503);}
    }
    if (req.method==='POST' && path==='/api/generation-quotes') {
      const raw=await readJSON(req);
      if(['edit-standard',VIDEO_SWAP].includes(raw?.quality)&&Array.isArray(raw.angleIds)&&raw.angleIds.length>2)return fail('Gebruik voor videobewerking maximaal vier foto’s: een hoofdbeeld, een close-up en twee hoeken.',400);
      const data=inputData(raw); if (!data) return fail('Controleer je invoer.',400);
      if (!qualityEnabled(services,data.quality,user.id)) return fail('Dit videomodel is nog niet beschikbaar.',503);
      if(services.mode==='live'&&data.quality==='edit-standard'&&data.transferPolicy!==TEMPORARY_FAL_LINKS)return fail('Bevestig de tijdelijke bestandslinks voor deze videobewerking.',400);
      const prompt=generationPrompt(data);if(prompt.length>2500)return fail('Houd je beschrijving korter.',400);
      // The verified media service limits concurrent work. Resolve assets one at
      // a time so one user's photo/video cannot exhaust that limit itself.
      const pair=data.quality===REFERENCE_PAIR, sources=sourceSelection(data), assets=[];
      try {for(const {id} of sources)assets.push(await services.assets.getOwned(user.id,id));} catch {return fail('Bestanden zijn tijdelijk niet beschikbaar.',503);}
      if(assets.some((a,i)=>!validPrepared(a,sources[i].kind,sources[i].id)))return fail('Kies geldige voorbereide bestanden.',400);
      const [image,video]=assets;
      if(pair&&!validReferencePairMedia(assets))return respond({code:'reference_pair_format',error:'Kies twee voorbereide bestanden. Elk videofragment moet 3 tot 30 seconden duren en alle videofragmenten samen maximaal 30 seconden.'},400);
      const durationSeconds=pair?data.durationSeconds:video.durationSeconds;
      const refs=assets.map(asset=>({
        id:asset.id,kind:asset.kind,sha256:asset.sha256,
        // Keep the measured framing even after the private media expires. Never persist its URL.
        ...(Number.isSafeInteger(asset.width)&&Number.isSafeInteger(asset.height)?{width:asset.width,height:asset.height}:{}),
        ...(pair?{mime:asset.mime,size:asset.size}:{}),
        ...(pair&&asset.kind==='video'?{durationSeconds:asset.durationSeconds,durationVerified:asset.durationVerified,fps:asset.fps}:{})
      }));
      if(MOTION_QUALITIES.includes(data.quality)){
        try{if(typeof services.jobs.hasKnownSubjectRejection!=='function')throw Error('Subject check unavailable');if(await services.jobs.hasKnownSubjectRejection(user.id,image.sha256))return rejectSubject(400)}catch{return fail('De fotocontrole is tijdelijk niet beschikbaar.',503)}
      }
      let recastRejected=false;
      if(services.mode==='live'&&qualityEnabled(services,RECAST_QUALITY)&&(pair||data.quality===RECAST_QUALITY)&&refs.some(ref=>ref.kind==='image')&&refs.some(ref=>ref.kind==='video')){
        try { recastRejected=await services.jobs.hasRejectedRecastPair(user.id,refs); } catch {return fail('De fotocontrole is tijdelijk niet beschikbaar.',503);}
        if(recastRejected&&!pair)return rejectRecastPair(400);
      }
      // durationSeconds MUST be obtained by an independent trusted server verifier,
      // not from a browser, file name or untrusted user-provided metadata.
      if (!pair&&(video.durationVerified!==true || !Number.isFinite(video.durationSeconds) || video.durationSeconds<3 || video.durationSeconds>30)) return fail('De videoduur kon niet veilig worden vastgesteld.',400);
      if(services.invitationLimits){try{invitationRenderContract({model:MODEL[data.quality],input:{data},durationSeconds})}catch{return fail('Kies voor je gratis test een fragment van 3 tot 10 seconden en één foto, zonder extra close-up of hoeken.',400)}}
      if (data.quality===PROMPT_EDIT && !validPromptEditVideo(video)) return respond({code:'prompt_edit_video_format',error:'Kies een fragment van 3 tot 30 seconden met minstens 700 pixels per zijde en 24 tot 60 beelden per seconde.'},400);
      if (isFixedQuality(data.quality) && !fixedDurationAllowed(data.quality,video.durationSeconds)) return respond({code:'fixed_duration',error:`Kies een fragment van 3 tot ${FIXED_PRODUCTS[data.quality].maxSeconds} seconden.`,maxDurationSeconds:FIXED_PRODUCTS[data.quality].maxSeconds},400);
      if (data.quality===VIDEO_SWAP && !validEditVideo(video)) return fail('Kies een video van minstens 720 pixels breed en hoog, met 23 tot 60 beelden per seconde.',400);
      if (data.quality===PHOTO_STANDARD && !photoStandardMedia(image,video)) return fail('Kies een foto en video van 340 tot 3850 pixels per zijde; de foto mag niet extreem smal of breed zijn.',400);
      if (data.quality==='edit-standard' && !validEditVideo(video)) return fail('Kies voor deze videobewerking 3 tot 15 seconden, minstens 720 pixels breed en hoog, met 23 tot 60 beelden per seconde.',400);
      if(data.quality===RECAST_QUALITY&&!validRecastVideo(video))return fail('Kies voor personen vervangen een voorbereid fragment van minstens 5 en maximaal 15 echte seconden. Bereid je video opnieuw voor; een fragment van 4,92 seconden is te kort.',400);
      if (data.quality==='edit-standard' && data.transferPolicy!==TEMPORARY_FAL_LINKS && services.inlineO3Owner===user.id && !inlineFiveSeconds(video.durationSeconds)) return fail('Kies voor deze privéproef een fragment van 5 seconden.',400);
      let cents,providerEstimateUsdMicros=null,model=MODEL[data.quality],selection;
      try{
        if(pair){
          selection=await services.trialGuard.chooseReferenceModel({prompt,sources:refs,durationSeconds,recastRejected});
          model=selection.model;
          providerEstimateUsdMicros=selection.estimateUsdMicros;
        }
        if(services.mode==='live'){
          if(!pair)providerEstimateUsdMicros=await services.trialGuard.estimate(data.quality,durationSeconds,refs);
          cents=await services.trialGuard.retailPrice(data.quality,durationSeconds,providerEstimateUsdMicros);
        }else cents=isFixedQuality(data.quality)?fixedPrice(services,data.quality):Math.ceil(durationSeconds)*configuredRate(services,data.quality);
      }catch(error){
        if(pair&&error?.code==='reference_model_unsupported')return respond({code:error.code,error:'Geen beschikbaar model ondersteunt deze opdracht met deze bestanden en duur.'},400);
        if(error instanceof RetailPriceLimitError||((pair||data.quality===PROMPT_EDIT)&&error?.code==='provider_limit_exceeded'))return respond({code:'provider_limit_exceeded',error:'Dit fragment valt buiten de limiet per video. Kies een korter fragment.'},400);
        return fail('Prijs is tijdelijk niet beschikbaar.',503)
      }
      if (!Number.isSafeInteger(cents) || cents<=0) return fail('Prijs is niet beschikbaar.',503);
      if(services.trialGuard){
        const args={durationSeconds,priceCents:cents},guard=services.trialGuard;
        const availability=pair&&typeof guard.quoteAvailability==='function'?await guard.quoteAvailability(args):await guard.permits(args);
        if(pair&&availability==='insufficient_credits')return respond({code:'insufficient_credits',error:'Onvoldoende tegoed.',priceCents:cents,currency:'EUR',durationSeconds},402);
        if(availability!==true)return fail(guard.limitMessage||'Deze video past niet binnen het beschikbare testbudget.',400);
      }
      if(!pair&&services.mode!=='live'&&services.trialGuard){try{providerEstimateUsdMicros=await services.trialGuard.estimate(data.quality,durationSeconds,refs)}catch{return fail('De prijs is niet beschikbaar of valt buiten de testlimiet.',503)}}
      // Keep the private selection evidence with the immutable quote. Only the
      // chosen model and the reason for choosing it are public. Media transfer waits for consent and reservation.
      const input={data,refs,prompt,...(pair?{providerContract:referenceAdapter(model).contract,modelSelection:selection.audit}:{}),...(data.quality===PROMPT_EDIT?{providerContract:PROMPT_EDIT_CONTRACT}:{}),...(['edit-standard',VIDEO_SWAP].includes(data.quality)&&data.transferPolicy===TEMPORARY_FAL_LINKS?{providerContract:O3_IDENTITY_CONTRACT}:{}),...(data.quality===RECAST_QUALITY?{providerContract:RECAST_PROVIDER_CONTRACT,providerSettings:{...RECAST_SETTINGS}}:{}),...(providerEstimateUsdMicros!==null?{providerEstimateUsdMicros}:{})};
      let quote; try {
        if(services.mode==='live'&&!await services.jobs.hasProviderCapacity(user.id,providerEstimateUsdMicros))return capacityResponse();
        quote=await services.quotes.create({userId:user.id,model,input,priceCents:cents,pricingVersion:services.pricing.version,durationSeconds});} catch {return fail('Prijsopgave is tijdelijk niet beschikbaar.',503);}
      if (!quote || !ID.test(quote.id??'') || !Number.isFinite(quote.expiresAt) || quote.expiresAt<=Date.now()) return fail('Prijsopgave is tijdelijk niet beschikbaar.',503);
      return respond({id:quote.id,quality:data.quality,...(pair?{modelLabel:referenceAdapter(model).label,selectionReason:selection.audit.reason}:{}),durationSeconds,billedSeconds:Math.ceil(durationSeconds),...(data.quality===RECAST_QUALITY?{outputResolution:input.providerSettings.resolution}:{}),...publicFunding({...quote,priceCents:cents,providerEstimateUsdMicros}),expiresAt:quote.expiresAt,...(data.transferPolicy?{transferPolicy:data.transferPolicy,transferConsentRequired:true}:{}),...(services.mode==='test'&&services.testOwnerId===user.id&&providerEstimateUsdMicros!==null?{providerEstimateUsdMicros}:{})},201);
    }
    if (req.method==='POST' && path==='/api/generations') {
      const data=await readJSON(req);
      if (!data || !ID.test(data.quoteId??'') || !ID.test(data.idempotencyKey??'')) return fail('Controleer je aanvraag.',400);
      // Recover a previously accepted submission even after its quote expires.
      let prior; try {prior=await services.jobs.getByIdempotency(user.id,data.idempotencyKey);} catch {return fail('Aanvraagstatus is tijdelijk niet beschikbaar.',503);}
      if(prior){if(prior.userId!==user.id || prior.quoteId!==data.quoteId)return fail('Deze aanvraagcode is al gebruikt.',409);return respond(await publicFailure(prior));}
      let quote; try {quote=await services.quotes.getOwned(user.id,data.quoteId);} catch {return fail('Prijsopgave is tijdelijk niet beschikbaar.',503);}
      // Existing jobs remain recoverable above. An unstarted edit must obtain
      // a fresh quote for the changed identity-only provider contract.
      if(quote?.userId===user.id&&quote.model===MODEL['edit-standard']&&quote.input?.data?.transferPolicy===TEMPORARY_FAL_LINKS&&(quote.input.providerContract!==O3_IDENTITY_CONTRACT||Array.isArray(quote.input.data.angleIds)&&quote.input.data.angleIds.length>2))return fail('Vraag opnieuw de prijs op om deze videobewerking te bevestigen.',409);
      if(quote?.userId===user.id&&quote.input?.data?.quality!==REFERENCE_PAIR&&quote.model===PROMPT_EDIT_MODEL&&(quote.input?.providerContract!==PROMPT_EDIT_CONTRACT||quote.input?.prompt!==promptEditInstruction(quote.input?.data?.prompt)||quote.input?.refs?.length!==2))return fail('Vraag opnieuw de prijs op om deze videobewerking te bevestigen.',409);
      if(quote?.userId===user.id&&quote.input?.data?.quality!==REFERENCE_PAIR&&quote.model===RECAST_MODEL&&(quote.input?.providerContract!==RECAST_PROVIDER_CONTRACT||!validRecastSettings(quote.input?.providerSettings)||quote.input?.prompt!==quote.input?.data?.prompt||quote.input?.refs?.length!==2))return fail('Vraag opnieuw de prijs op om deze personenvervanging te bevestigen.',409);
      if (!quote || quote.userId!==user.id || !Number.isSafeInteger(quote.priceCents) || quote.priceCents<=0 || !Number.isFinite(quote.expiresAt) || quote.expiresAt<=Date.now() || !quote.input || !inputData(quote.input.data) || !Array.isArray(quote.input.refs) || quote.input.refs.length<2 || quote.input.refs.length>6) return fail('Prijsopgave is niet geldig of verlopen.',409);
      const pair=quote.input.data.quality===REFERENCE_PAIR;
      if(pair&&!matchesPairQuote(quote))return fail('Vraag de prijs opnieuw op en bevestig die opnieuw.',409);
      if ((!pair&&quote.model!==MODEL[quote.input.data.quality]) || !qualityEnabled(services,quote.input.data.quality,user.id)) return fail('Dit videomodel is niet beschikbaar. Vraag opnieuw de prijs op.',409);
      if(services.mode==='live'&&quote.input.data.quality==='edit-standard'&&quote.input.data.transferPolicy!==TEMPORARY_FAL_LINKS)return fail('Bevestig de tijdelijke bestandslinks voor deze videobewerking.',409);
      const temporaryLinks=(pair||[MODEL['edit-standard'],RECAST_MODEL,PROMPT_EDIT_MODEL].includes(quote.model))&&quote.input.data.transferPolicy===TEMPORARY_FAL_LINKS;
      // Consent authorizes this quote only. Reject before credit reservation,
      // media export or provider work, while preserving prior-job recovery.
      if(Object.hasOwn(data,'transferPolicy')||(temporaryLinks?data.transferConsent!==TEMPORARY_FAL_LINKS:Object.hasOwn(data,'transferConsent')))return fail('Bevestig opnieuw de prijs en de tijdelijke bestandslinks.',400);
      const inlineEdit=!temporaryLinks&&quote.model===MODEL['edit-standard']&&services.inlineO3Owner===user.id;
      if(inlineEdit&&!inlineFiveSeconds(quote.durationSeconds))return fail('Kies voor deze privéproef 5 seconden en vraag de prijs opnieuw op.',409);
      if(services.mode==='live'){
        try{
          if(!await services.trialGuard.quoteCurrent(quote))return fail('Vraag de prijs opnieuw op en bevestig die opnieuw.',409);
          if(!await services.jobs.hasProviderCapacity(user.id,quote.input.providerEstimateUsdMicros,quote.fundingKind)){
            const accepted=await services.jobs.getByIdempotency(user.id,data.idempotencyKey);
            if(accepted?.userId===user.id&&accepted.quoteId===quote.id)return respond(await publicFailure(accepted));
            if(accepted)return fail('Deze aanvraagcode is al gebruikt.',409);
            return capacityResponse();
          }
        }catch(e){console.error('rig-submit-failed',JSON.stringify({step:'price',name:e?.name,message:String(e?.message??'').replace(/https?:\/\/\S+/g,'<url>').slice(0,200)}));return fail('De prijs kon tijdelijk niet worden gecontroleerd.',503)}
      }
      if(services.trialGuard && !await services.trialGuard.permits({durationSeconds:quote.durationSeconds,priceCents:quote.priceCents,quote}))return fail(services.trialGuard.limitMessage||'Deze prijs past niet binnen het beschikbare testbudget.',409);
      if(MOTION_QUALITIES.includes(quote.input.data.quality)){
        const imageRef=quote.input.refs[0];
        if(!imageRef||imageRef.kind!=='image'||imageRef.id!==quote.input.data.imageId||!/^[a-f0-9]{64}$/.test(imageRef.sha256??''))return fail('Prijsopgave is niet geldig of verlopen.',409);
        try{if(typeof services.jobs.hasKnownSubjectRejection!=='function')throw Error('Subject check unavailable');if(await services.jobs.hasKnownSubjectRejection(user.id,imageRef.sha256))return rejectSubject(409)}catch{return fail('De fotocontrole is tijdelijk niet beschikbaar.',503)}
      }
      if(services.mode==='live'&&quote.model===RECAST_MODEL){
        try {if(await services.jobs.hasRejectedRecastPair(user.id,quote.input.refs))return rejectRecastPair(409);} catch {return fail('De fotocontrole is tijdelijk niet beschikbaar.',503);}
      }
      const authorizationError=quote.fundingKind==='owner-provider'?'Je fal-opdracht kon niet veilig worden vastgelegd.':'Tegoed kon niet worden gereserveerd.';
      let started; try {started=await services.jobs.begin({userId:user.id,quoteId:data.quoteId,idempotencyKey:data.idempotencyKey,quote,verification:data.verification,verificationPayload:{quoteId:data.quoteId,idempotencyKey:data.idempotencyKey,...(Object.hasOwn(data,'transferConsent')?{transferConsent:data.transferConsent}:{})}});} catch(e) {console.error('rig-submit-failed',JSON.stringify({step:'begin',name:e?.name,message:String(e?.message??'').replace(/https?:\/\/\S+/g,'<url>').slice(0,200)}));return fail(authorizationError,503);}
      if(started?.kind==='verification'&&started.response instanceof Response)return started.response;
      if (!started || !['created','existing','conflict','insufficient','pending','subject_rejected','reference_photo_previously_rejected','pricing'].includes(started.kind)) {console.error('rig-submit-failed',JSON.stringify({step:'begin-kind',kind:String(started?.kind)}));return fail(authorizationError,503);}
      if (started.kind==='pricing') return fail('Vraag de prijs opnieuw op en bevestig die opnieuw.',409);
      if (started.kind==='reference_photo_previously_rejected') return rejectRecastPair(409);
      if (started.kind==='subject_rejected') return rejectSubject(409);
      if (started.kind==='conflict') return fail('Deze aanvraagcode of prijsopgave is al gebruikt.',409);
      if (started.kind==='insufficient') return fail(quote.fundingKind==='owner-provider'?'Je fal-opdracht is niet beschikbaar of je account wordt gecontroleerd.':'Onvoldoende tegoed.',402);
      if (started.kind==='pending') return fail('Een eerdere opdracht is nog niet afgerond. Controleer eerst de status.',409);
      if (!started.job || !ID.test(started.job.id??'')) return fail('Aanvraagstatus is onzeker.',503);
      if (started.kind==='existing') return respond(await publicFailure(started.job));
      const jobId=started.job.id;
      const acceptedJob={...started.job,priceCents:quote.priceCents,fundingKind:quote.fundingKind,providerEstimateUsdMicros:quote.input.providerEstimateUsdMicros};
      let providerInput,providerBody,preparationFailure='Bestanden konden niet worden voorbereid.',preparationCode='preparation_failed';
      try {
        // Quotes bind immutable content hashes, so replacing an owned asset
        // after pricing cannot alter the bytes sent to fal.
        const selected=inputData(quote.input.data), refs=quote.input.refs;
        let pricingRefs=refs;
        const sources=sourceSelection(selected);
        if(refs.length!==sources.length || typeof quote.input.prompt!=='string' || quote.input.prompt.length>2500)throw Error('invalid quote');
        if(selected.quality===REFERENCE_PAIR){
          const owned=[];
          for(const ref of refs){
            const asset=await services.assets.getOwned(user.id,ref.id);
            if(!validPrepared(asset,ref.kind,ref.id)||asset.sha256!==ref.sha256||ref.kind==='video'&&asset.durationSeconds!==ref.durationSeconds)throw Error('Reference changed');
            owned.push(asset);
          }
          if(!referenceModelAccepts(quote.model,{sources:owned,durationSeconds:quote.durationSeconds,seedanceReviewedHashes:services.trialGuard.seedanceReviewedHashes}))throw Error('Invalid reference pair');
          // Older quotes keep the content hashes but may lack the media dimensions.
          // Reprice the original model using the metadata of those same owned bytes.
          pricingRefs=owned;
        }
        if(services.trialGuard){if(services.mode==='live')preparationFailure='De prijs moet opnieuw worden gecontroleerd. Vraag een nieuwe prijsopgave.';const estimate=quote.input.providerEstimateUsdMicros;if(!Number.isSafeInteger(estimate)||estimate<=0)throw Error('Missing confirmed provider estimate');const current=await services.trialGuard.estimate(quote.input.data.quality,quote.durationSeconds,pricingRefs,quote.model);if(current>estimate)throw Error('Provider price increased');preparationFailure='Bestanden konden niet worden voorbereid.';}
        if(services.trialGuard && !await services.trialGuard.claimOnce({userId:user.id,jobId,quote}))throw Error('Trial allowance unavailable');
        if(selected.quality==='edit-standard'||selected.quality===VIDEO_SWAP){
          const verified=await services.assets.getOwned(user.id,selected.videoId);
          if(!validPrepared(verified,'video',selected.videoId)||verified.sha256!==refs[1]?.sha256||!validEditVideo(verified)||inlineEdit&&!inlineFiveSeconds(verified.durationSeconds)||selected.quality===VIDEO_SWAP&&(!temporaryLinks||!fixedDurationAllowed(VIDEO_SWAP,verified.durationSeconds)))throw Error('Invalid prepared edit video');
        }
        if(selected.quality===RECAST_QUALITY){
          const verified=await services.assets.getOwned(user.id,selected.videoId);
          if(!validPrepared(verified,'video',selected.videoId)||verified.sha256!==refs[1]?.sha256||!validRecastVideo(verified))throw Error('Invalid prepared recast video');
        }
        // Production reserves its permanent provider/resource allowance before
        // exporting any owned bytes. Refunds never erase this cost admission.
        if(services.mode==='live'){
          preparationFailure='De limiet voor nieuwe videopogingen is bereikt. Je tegoed is niet verbruikt.';
          if(await services.jobs.admitProviderWork(user.id,jobId)!==true){
            if(!await services.jobs.hasProviderCapacity(user.id,quote.input.providerEstimateUsdMicros,quote.fundingKind)){
              preparationCode='generation_capacity';
              preparationFailure=failureMessage(preparationCode).nl;
            }
            throw Error('Provider work admission refused');
          }
          preparationFailure='Bestanden konden niet worden voorbereid.';
        }
        const uploaded=[];
        for(let i=0;i<refs.length;i++){
          const {id,kind}=sources[i],ref=refs[i];
          if(!ref||ref.id!==id||ref.kind!==kind||!/^[a-f0-9]{64}$/.test(ref.sha256??''))throw Error('invalid reference');
          const asset=await services.assets.uploadOwned(user.id,ref.id,ref.sha256,['edit-standard',VIDEO_SWAP,RECAST_QUALITY,PROMPT_EDIT,REFERENCE_PAIR].includes(selected.quality)?{jobId,model:quote.model,...(temporaryLinks?{transferPolicy:TEMPORARY_FAL_LINKS}:{})}:undefined);
          if(temporaryLinks){
            if(!validTemporaryAsset(asset,kind,ref))throw Error('Invalid temporary Fal input');
          }else if(inlineEdit){
            if(asset?.id!==ref.id||asset.sha256!==ref.sha256||!await validateInlineInput(asset,{kind,sha256:ref.sha256}))throw Error('Invalid inline input');
          }else if(asset?.inline===true|| (selected.quality==='edit-standard' ? !(asset?.verified===true&&asset.kind===kind&&(services.inputR2Config?isR2InputUrl(asset.url,{config:services.inputR2Config,kind}):isProviderInputUrl(asset.url,services.inputGatewayOrigin,kind))) : !validAsset(asset,kind)))throw Error('invalid uploaded asset');
          uploaded.push(asset);
        }
        const [image,video,...rest]=uploaded;
        if(selected.quality===REFERENCE_PAIR){
          if(!temporaryLinks||!validReferencePairMedia(uploaded)||uploaded.some((a,i)=>a.kind==='video'&&a.durationSeconds!==refs[i].durationSeconds))throw Error('Invalid uploaded reference pair');
          providerInput=buildSelectedReferencePayload(quote.model,{sources:uploaded,prompt:quote.input.prompt,durationSeconds:quote.durationSeconds,seedanceReviewedHashes:services.trialGuard.seedanceReviewedHashes});
        }else if(selected.quality===PROMPT_EDIT){
          if(!temporaryLinks||!validPromptEditVideo(video)||video.durationSeconds!==quote.durationSeconds||rest.length)throw Error('Invalid prompt edit input');
          providerInput={video_url:video.url,image_urls:[image.url],prompt:quote.input.prompt,keep_audio:selected.keepSound,duration:Math.ceil(video.durationSeconds),resolution:'1080p',hdr:false};
        }else if(selected.quality===RECAST_QUALITY){
          if(!temporaryLinks||quote.input.providerContract!==RECAST_PROVIDER_CONTRACT||!validRecastSettings(quote.input.providerSettings)||quote.input.prompt!==selected.prompt||!validRecastVideo(video)||rest.length)throw Error('Invalid recast input');
          providerInput={video_url:video.url,reference_image_urls:[image.url],prompt:quote.input.prompt,...RECAST_SETTINGS};
        }else if(selected.quality==='edit-standard'||selected.quality===VIDEO_SWAP){
          if(!validEditVideo(video)||!quote.input.prompt.includes('@Video1'))throw Error('Invalid edit input');
          if(selected.quality===VIDEO_SWAP&&(!temporaryLinks||quote.input.prompt!==VIDEO_SWAP_PROMPT||!fixedDurationAllowed(VIDEO_SWAP,video.durationSeconds)))throw Error('Invalid video swap input');
          if(temporaryLinks){
            if(quote.input.providerContract!==O3_IDENTITY_CONTRACT||!quote.input.prompt.includes('@Element1'))throw Error('Invalid edit identity');
            // All selected photos condition one identity element. No image_urls
            // field may condition the scene: the video is the sole base footage.
            // With a close-up, main + at most two angles fit its three references.
            const identity={frontal_image_url:selected.faceId?rest[0].url:image.url,reference_image_urls:[image.url,...(selected.faceId?rest.slice(1).map(x=>x.url):[])]};
            providerInput={video_url:video.url,elements:[identity],prompt:quote.input.prompt,keep_audio:selected.keepSound,enable_safety_checker:true,shot_type:'customize'};
          }else{
            // Historical private gateway/inline probes retain their original
            // two-input contract and never receive the new scene-role mapping.
            if(!quote.input.prompt.includes('@Image1'))throw Error('Invalid edit input');
            providerInput={video_url:video.url,image_urls:[image.url],prompt:quote.input.prompt,keep_audio:selected.keepSound,enable_safety_checker:true};
          }
        }else{
          const bounded=quote.input.invitationRender!==undefined;
          if(bounded&&(!validInvitationRenderContract(quote)||rest.length||selected.faceId||selected.angleIds.length||!Number.isFinite(video.durationSeconds)||video.durationSeconds>10))throw Error('Invalid bounded invitation input');
          if(isFixedQuality(selected.quality)&&(bounded||!fixedDurationAllowed(selected.quality,video.durationSeconds)))throw Error('Invalid photo product input');
          if(selected.quality===PHOTO_STANDARD){
            // Mirrors the reviewed Kling v2.6 Pro reference adapter payload.
            if(rest.length||selected.faceId)throw Error('Invalid photo product input');
            providerInput={prompt:quote.input.prompt,image_url:image.url,video_url:video.url,character_orientation:'video',keep_original_sound:selected.keepSound};
          }else
          providerInput={image_url:image.url,video_url:video.url,character_orientation:bounded?'image':'video',prompt:quote.input.prompt,keep_original_sound:selected.keepSound,enable_safety_checker:true};
          if(selected.faceId){providerInput.elements=[{frontal_image_url:rest[0].url,reference_image_urls:selected.angleIds.length?rest.slice(1).map(x=>x.url):[image.url]}];if(!providerInput.prompt.includes('@Element1'))providerInput.prompt+=' The person is @Element1.';}
        }
        // Inline bytes stay only in this authenticated server-to-provider body.
        // Bound the complete encoding before the atomic dispatch decision; no
        // fallback upload, public link or paid retry is permitted on overflow.
        providerBody=JSON.stringify(providerInput);
        if(inlineEdit&&new TextEncoder().encode(providerBody).byteLength>INLINE_REQUEST_MAX_BYTES)throw Error('Inline request too large');
        // Uploads may take time. Recheck the selected model immediately before
        // the atomic dispatch decision without changing the confirmed price.
        if(services.mode==='live'){
          preparationFailure='De prijs moet opnieuw worden gecontroleerd. Vraag een nieuwe prijsopgave.';
          const current=await services.trialGuard.estimate(quote.input.data.quality,quote.durationSeconds,pricingRefs,quote.model);
          if(current>quote.input.providerEstimateUsdMicros)throw Error('Provider price increased during preparation');
          if(quote.input.invitationRender!==undefined)checkInvitationRate(quote,current);
        }
      } catch {
        // No generation request has been sent yet. Release once, transactionally.
        try {
          const failed=await services.jobs.markPreparationFailed(user.id,jobId,preparationCode);
          return respond(failedPreparation(failed,preparationFailure));
        } catch {
          try {await services.jobs.markUnknown(user.id,jobId);} catch {}
          return respond({...publicJob(acceptedJob),state:'unknown',message:quote.fundingKind==='owner-provider'?'Je fal-opdracht wordt gecontroleerd. Start niet opnieuw.':'Het tegoed wordt gecontroleerd.'},202);
        }
      }
      // Serialize the one dispatch decision with account freezes. A lost DB
      // response is ambiguous: never submit or automatically release it.
      let authorized;
      try {authorized=await services.jobs.authorizeDispatch(user.id,jobId);} catch {
        try {await services.jobs.markUnknown(user.id,jobId);} catch {}
        return respond({...publicJob(acceptedJob),state:'unknown',message:'De opdracht wordt gecontroleerd.'},202);
      }
      if(authorized!==true){
        try {const failed=await services.jobs.markPreparationFailed(user.id,jobId);return respond(failedPreparation(failed,'De opdracht kon niet worden gestart.'));}
        catch {try {await services.jobs.markUnknown(user.id,jobId);} catch {}return respond({...publicJob(acceptedJob),state:'unknown',message:'De opdracht wordt gecontroleerd.'},202);}
      }
      try {
        const signal=AbortSignal.timeout(30000);
        // Photo products: private inputs, but a 24-hour unlisted result like every route that has completed in production.
        const lifecycle=temporaryLinks||photoResult(quote.input.data.quality)?{expiration_duration_seconds:86400}:{expiration_duration_seconds:86400,initial_acl:{default:'forbid',rules:[]}};
        const r=await fetchImpl(`${QUEUE}/${quote.model}`,{method:'POST',redirect:'manual',signal,headers:{Authorization:`Key ${services.falKey}`,'Content-Type':'application/json','X-Fal-No-Retry':'1','X-Fal-Request-Start-Timeout':'300','x-app-fal-disable-fallback':'true','X-Fal-Store-IO':'0','X-Fal-Object-Lifecycle-Preference':JSON.stringify(lifecycle)},body:providerBody});
        if(!r.ok){
          const proof = typeof services.jobs.markSubmissionRejected === 'function'
            ? await providerSubmissionRejection(r,{signal,userId:user.id,jobId,model:quote.model}) : null;
          discardUnreadBody(r);
          logFalError('submit',jobId,quote.model,r.status,proof?.code);
          if(proof){
            const failed=await services.jobs.markSubmissionRejected(user.id,jobId,proof);
            return respond(await publicFailure(failed));
          }
          throw Error('ambiguous');
        }
        const result=await providerJSON(r,{signal}); if (!REQ_ID.test(result.request_id??'')) throw Error('ambiguous');
        await services.jobs.markSubmitted(user.id,jobId,result.request_id);
        return respond({...publicJob(acceptedJob),state:'queued'},202);
      } catch {
        try {await services.jobs.markUnknown(user.id,jobId);} catch {}
        return respond({...publicJob(acceptedJob),state:'unknown',message:'De inzending wordt gecontroleerd. Start niet opnieuw.'},202);
      }
    }
    async function publicFailure(job) {
      if(job.state!=='failed')return publicJob(job);
      const inputFailure=['provider_input_unavailable','provider_subject_not_detected'].includes(job.failureCode);
      if(inputFailure&&job.falRequestId!=null&&!REQ_ID.test(job.falRequestId))return publicJob(job);
      const owner=job.fundingKind==='owner-provider';
      const confirm=owner?services.jobs.confirmFailureFinalized:inputFailure&&job.falRequestId!=null?services.jobs.confirmInputFailureRefund:services.jobs.confirmFailureRefund;
      if(typeof confirm!=='function')return publicJob(job);
      try {return {...publicJob(job),...(await confirm.call(services.jobs,user.id,job.id,job.falRequestId??null)===true?(owner?{finalizationConfirmed:true}:{refundConfirmed:true}):{})};}catch{return publicJob(job);}
    }
    const match=path.match(/^\/api\/generations\/([a-zA-Z0-9_-]{1,100})(\/video)?$/);
    if(req.method==='GET' && match) {
      let job; try {job=await services.jobs.getOwned(user.id,match[1]);} catch {return fail('Status is tijdelijk niet beschikbaar.',503);}
      if(!job || job.userId!==user.id) return fail('Opdracht niet gevonden.',404);
      if(match[2]) { if(job.state!=='completed') return fail('Video is nog niet beschikbaar.',404); try {return await services.results.read(job);} catch {return fail('Video is tijdelijk niet beschikbaar.',503);} }
      if(job.state==='completed') return respond({...publicJob(job),videoPath:`/api/generations/${job.id}/video`});
      if(job.state!=='queued' || !REQ_ID.test(job.falRequestId??'')) return respond(await publicFailure(job));
      let allowInlineEcho=false,resultTransferPolicy,requestFamily,model,expectedSeconds,toleranceSeconds;
      try{
        const q=await services.quotes.getOwned(user.id,job.quoteId);
        if(!q||q.userId!==user.id||q.id!==job.quoteId||!inputData(q.input?.data))return fail('Status is tijdelijk niet beschikbaar.',503);
        model=q.model;
        expectedSeconds=expectedResultDuration(q);
        toleranceSeconds=resultDurationTolerance(q);
        const pair=q.input.data.quality===REFERENCE_PAIR;
        if(pair?!referenceAdapter(model):MODEL[q.input.data.quality]!==model){console.error('rig-status-model-mismatch',JSON.stringify({job:job.id}));return fail('Status is tijdelijk niet beschikbaar.',503);}
        requestFamily=pair?referenceAdapter(model).queue:model===PROMPT_EDIT_MODEL?PROMPT_EDIT_QUEUE:model===RECAST_MODEL?RECAST_QUEUE_FAMILY:'fal-ai/kling-video';
        if((pair||[MODEL['edit-standard'],RECAST_MODEL,PROMPT_EDIT_MODEL].includes(q.model))&&q.input.data.transferPolicy===TEMPORARY_FAL_LINKS)resultTransferPolicy=TEMPORARY_FAL_LINKS;
        if(photoResult(q.input.data.quality))resultTransferPolicy=TEMPORARY_FAL_LINKS;
        allowInlineEcho=resultTransferPolicy===undefined&&services.inlineO3Owner===user.id&&q.model===MODEL['edit-standard']&&inlineFiveSeconds(q.durationSeconds);
      }catch{console.error('rig-status-quote-failed',JSON.stringify({job:job.id}));return fail('Status is tijdelijk niet beschikbaar.',503);}
      const url=`${QUEUE}/${requestFamily}/requests/${encodeURIComponent(job.falRequestId)}`;
      let claim; try {claim=await services.jobs.claimPoll(user.id,job.id);} catch {return fail('Status is tijdelijk niet beschikbaar.',503);}
      if(!claim || claim.kind!=='acquired' || !REQ_ID.test(claim.token??'')) {
        // Re-read: another poll may have completed just before the claim.
        try {const latest=await services.jobs.getOwned(user.id,job.id);if(!latest || latest.userId!==user.id)return fail('Opdracht niet gevonden.',404);if(latest.state==='completed')return respond({...publicJob(latest),videoPath:`/api/generations/${latest.id}/video`});if(latest.state!=='queued')return respond(await publicFailure(latest));} catch {return fail('Status is tijdelijk niet beschikbaar.',503);}
        return respond({...publicJob(job),state:'processing'});
      }
      const signal=AbortSignal.timeout(60_000);
      const lookupFailure=deadline=>historicalFailureCode({
        fetchImpl, falKey:services.falKey, model, requestId:job.falRequestId, signal:deadline
      });
      async function checkHistoricalFailure() {
        const reason=await lookupFailure(signal);
        if (!reason) throw Error('No terminal provider evidence');
        const failed = await services.jobs.markProviderFailed(user.id, job.id, job.falRequestId, claim.token, reason);
        return respond(await publicFailure(failed));
      }
      try {
        const status=await fetchImpl(`${url}/status`,{signal,redirect:'manual',headers:{Authorization:`Key ${services.falKey}`}});
        if(!status.ok){
          discardUnreadBody(status);
          logFalError('status',job.id,model,status.status);
          if(status.status===404 || status.status===504)return await checkHistoricalFailure();
          throw Error('fal status '+status.status);
        }
        const s=await providerJSON(status,{signal});
        if(s?.request_id!==job.falRequestId || !['IN_QUEUE','IN_PROGRESS','COMPLETED'].includes(s.status)) {
          logFalError('status-body',job.id,model,status.status);
          throw Error('fal status body');
        }
        if(s.status!=='COMPLETED') return respond({...publicJob(job),state:s.status==='IN_QUEUE'?'queued':'processing'});
        if(s.error || s.error_type) {
          const reason=await completedStatusFailure(s,{signal,lookupFailure,requestId:job.falRequestId,allowInlineEcho,model,
            fetchResult:deadline=>fetchImpl(url,{signal:deadline,redirect:'manual',headers:{Authorization:`Key ${services.falKey}`}})});
          logFalError('completed-with-error',job.id,model,status.status,reason);
          if(!reason)return respond({...publicJob(job),state:'needs_review'});
          const failed=await services.jobs.markProviderFailed(user.id,job.id,job.falRequestId,claim.token,reason);
          return respond(await publicFailure(failed));
        }
        const response=await fetchImpl(url,{signal,redirect:'manual',headers:{Authorization:`Key ${services.falKey}`}});
        if(!response.ok){
          const reason=await providerInputValidation(response,{signal,requestId:job.falRequestId,allowInlineEcho,model});
          discardUnreadBody(response);
          logFalError('result',job.id,model,response.status,reason);
          if(reason){
            const failed=await services.jobs.markProviderFailed(user.id,job.id,job.falRequestId,claim.token,reason);
            return respond(await publicFailure(failed));
          }
          if([404,422,504].includes(response.status))return await checkHistoricalFailure();
          throw Error('fal result '+response.status);
        }
        if(response.status!==200 || response.redirected || !/^application\/json(?:\s*;|$)/i.test(response.headers.get('content-type')||'')){
          throw Error('Unverified provider result');
        }
        const result=await providerJSON(response,{signal});
        if(!result || typeof result!=='object' || Array.isArray(result) ||
           (Object.hasOwn(result,'request_id') && result.request_id!==job.falRequestId) ||
           typeof result.video?.url!=='string' || !result.video.url.trim()){
          throw Error('Unverified provider result');
        }
        if(!isFalMedia(result.video.url) || (resultTransferPolicy && new URL(result.video.url).search)){
          throw new InvalidResultMp4Error('Unsupported result URL');
        }
        const key=await services.results.store(job,result.video.url,{signal,expectedSeconds,toleranceSeconds,...(resultTransferPolicy?{transferPolicy:resultTransferPolicy}:{})});
        const completed=await services.jobs.markCompleted(user.id,job.id,job.falRequestId,key,claim.token);
        return respond({...publicJob(completed),videoPath:`/api/generations/${job.id}/video`});
      } catch(error) {
        // A complete provider artifact that deterministically fails the bounded
        // MP4 contract must not be downloaded and parsed again on every poll.
        if(error instanceof InvalidResultMp4Error || error instanceof ResultDurationMismatchError){
          const reason=error instanceof ResultDurationMismatchError?'output_duration_mismatch':'output_invalid';
          console.error('rig-result-rejected',JSON.stringify({job:job.id,model,reason,expectedSeconds,seconds:error.seconds??null}));
          try{const failed=await services.jobs.markProviderFailed(user.id,job.id,job.falRequestId,claim.token,reason);return respond(await publicFailure(failed));}
          catch{return fail('Status is tijdelijk niet beschikbaar.',503);}
        }
        console.error('rig-status-poll-failed',JSON.stringify({job:job.id,model}));
        return fail('Status is tijdelijk niet beschikbaar.',503);
      }
      finally {try {await services.jobs.releasePoll(user.id,job.id,claim.token);} catch {/* lease expiry permits recovery */}}
    }
    return fail('Niet gevonden.',404);
  };
}
