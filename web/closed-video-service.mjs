import {referenceModelCandidates,selectReferenceModel} from './reference-model-selection.mjs';
import {estimateReferenceModel,reviewedSeedanceHashes} from './reference-model-adapters.mjs';
import {REFERENCE_PAIR,referencePairEnabled,validReferencePairDuration} from './reference-pair-contract.mjs';
import {PROMPT_EDIT,PROMPT_EDIT_MODEL,promptEditEnabled} from './prompt-edit-contract.mjs';
import {workflowLeaseResponse} from './media-lease-response.mjs';
import {createVideoDraftHandler,videoDraftPath} from './video-drafts.mjs';
import {isProductionGenerationContext,productionFundingKind} from './production-generation-context.mjs';
// Shared, ledger-funded private composition; test remains the default. Not routed or deployed by this module.
// The caller must authenticate the subject and provide an actual shared media
// lease; client identity headers must never be passed as trustedUserId.
import {createAssets} from './assets.mjs';
import {createD1GenerationStores} from './d1.mjs';
import {createResultStore} from './results.mjs';
import {privateResultFetch} from './upload.mjs';
import {createGenerationHandler} from './generation.mjs';
import {createRouter,d1Limit} from './router.mjs';
import {getFalPricePreflight,recastPricePerSecond} from './price-preflight.mjs';
import {RECAST_QUALITY,RECAST_MODEL,RECAST_MIN_DURATION,RECAST_MAX_DURATION} from './recast-contract.mjs';
import {createSponsoredInvitationStore} from './sponsored-invitation.mjs';
import {r2InputsConfig} from './rig-r2-inputs.mjs';
import {loadProfitPolicy,retailPriceCents,flatRetailPriceCents,RetailPriceLimitError,validProfitSnapshot,profitable} from './profit-policy.mjs';
import {FIXED_PRODUCTS,VIDEO_SWAP,isFixedQuality,fixedDurationAllowed} from './fixed-products.mjs';
import {invitationRenderLimits,validInvitationRenderContract,validInvitationEstimate,invitationPolicyPermitted} from './invitation-render-budget.mjs';
const id=/^[A-Za-z0-9_-]{1,100}$/;
const version=/^[A-Za-z0-9_.-]{1,40}$/;
const integer=(s,max)=>typeof s==='string'&&/^[1-9][0-9]*$/.test(s)&&Number.isSafeInteger(+s)&&+s<=max;
const editEnabled=env=>env.RIG_EDIT_ENABLED==='yes'&&integer(env.RIG_PRICE_EDIT,250);
const recastEnabled=(env,{trustedUserId,accessMode,productionContext}={})=>accessMode==='paid'&&isProductionGenerationContext(productionContext,{db:env.DB,origin:env.RIG_PUBLIC_ORIGIN})&&productionFundingKind(productionContext,trustedUserId)==='owner-provider'&&trustedUserId===env.RIG_PRODUCTION_OWNER_USER_ID&&env.RIG_OWNER_RECAST_VALIDATION_ENABLED==='yes'&&productionContext.env.RIG_OWNER_RECAST_VALIDATION_ENABLED==='yes'&&integer(env.RIG_PRICE_RECAST,250);
const unavailable=()=>Response.json({error:'Videogeneratie is nog niet beschikbaar.'},{status:503,headers:{'cache-control':'no-store'}});
function valid(env,{productionContext}={}){
 const modeOk=env?.RIG_MODE==='test'&&env.RIG_MOLLIE_MODE==='test'||env?.RIG_MODE==='live'&&env.RIG_MOLLIE_MODE==='live'&&isProductionGenerationContext(productionContext,{db:env.DB,origin:env.RIG_PUBLIC_ORIGIN});
 try{return env.RIG_CLOSED_VIDEO_ENABLED==='yes'&&modeOk&&new URL(env.RIG_PUBLIC_ORIGIN).origin===env.RIG_PUBLIC_ORIGIN&&env.RIG_PUBLIC_ORIGIN.startsWith('https://')&&typeof env.DB?.prepare==='function'&&typeof env.DB?.batch==='function'&&typeof env.RIG_MEDIA?.fetch==='function'&&typeof env.RIG_MEDIA_SECRET==='string'&&env.RIG_MEDIA_SECRET.length>=32&&typeof env.BUCKET?.get==='function'&&typeof env.BUCKET?.put==='function'&&typeof env.BUCKET?.head==='function'&&typeof env.FAL_KEY==='string'&&env.FAL_KEY.length>0&&env.FAL_KEY.length<1024&&!/[\r\n]/.test(env.FAL_KEY)&&integer(env.RIG_PRICE_STANDARD,250)&&integer(env.RIG_PRICE_PRO,250)&&version.test(env.RIG_PRICE_VERSION||'')&&integer(env.RIG_CLOSED_VIDEO_MAX_CENTS,env.RIG_MODE==='live'?1200:800)&&integer(env.RIG_CLOSED_VIDEO_MAX_USD_MICROS,6000000)}catch{return false}
}
// Only provider hosts required by existing transfer/queue code. Redirects are
// never followed: particularly important for Authorization and signed URLs.
function providerTransport(fetcher){return async(input,init={})=>{const u=new URL(String(input));if(u.protocol!=='https:'||u.username||u.password||u.port||u.hash||!['fal.ai','fal.run','fal.media'].some(d=>u.hostname===d||u.hostname.endsWith('.'+d))||init.redirect!=='manual')throw Error('Untrusted provider endpoint');const r=await fetcher(input,init);if(r.status>=300&&r.status<400)throw Error('Provider redirect refused');return r;};}
function guard(env,priceFetch,{trustedUserId,accessMode,productionContext}){
 const seedanceReviewedHashes=reviewedSeedanceHashes(env.RIG_SEEDANCE_REVIEWED_MEDIA_SHA256);
 const recastAvailable=recastEnabled(env,{trustedUserId,accessMode,productionContext});
 // Photo products reuse the always-on motion endpoints; the video swap reuses
 // the O3 edit transfer path and is therefore gated by the existing edit switch.
 function fixedProductAvailable(quality){return isFixedQuality(quality)&&(quality!==VIDEO_SWAP||editEnabled(env));}
 function checkReferenceAccess(seconds){
  if(accessMode!=='paid'||!referencePairEnabled(env)||!validReferencePairDuration(seconds))throw Error('Invalid reference-pair estimate');
 }
 function checkProviderLimit(cost){
  if(!Number.isSafeInteger(cost)||cost<=0)throw Error('Invalid estimated cost');
  if(cost>+env.RIG_CLOSED_VIDEO_MAX_USD_MICROS)throw Object.assign(Error('Provider cost exceeds limit'),{code:'provider_limit_exceeded'});
  return cost;
 }
 async function availability({durationSeconds,priceCents,quote}){
  if(!Number.isFinite(durationSeconds)||durationSeconds<3||durationSeconds>30||!Number.isSafeInteger(priceCents)||priceCents<=0||priceCents>+env.RIG_CLOSED_VIDEO_MAX_CENTS)return false;
  if(env.RIG_MODE==='live'){
   const invitation=await invitationRenderLimits(env.DB,trustedUserId);
   if(invitation&&(invitation.remainingAttempts<1||durationSeconds>invitation.maxDurationSeconds))return false;
   const kind=quote?.fundingKind??productionFundingKind(productionContext,trustedUserId);
   if(!['credits','owner-provider'].includes(kind))return false;
   if(quote){
    const policy=await loadProfitPolicy(env.DB),snapshot=quote.input?.profitSnapshot;
    if(!validProfitSnapshot(snapshot,{policy,fundingKind:kind,retailPriceCents:priceCents,providerEstimateUsdMicros:quote.input?.providerEstimateUsdMicros})||!profitable(snapshot))return false;
   }
   if(kind==='owner-provider'){
    if(productionFundingKind(productionContext,trustedUserId)!=='owner-provider')return false;
    const row=await env.DB.prepare('SELECT NOT EXISTS(SELECT 1 FROM rig_frozen_accounts WHERE user_id=?) AS unfrozen').bind(trustedUserId).first();
    return row?.unfrozen===1;
   }
  }
  if(accessMode!=='sponsored'){
   const row=await env.DB.prepare('SELECT COALESCE(SUM(delta),0) AS cents,NOT EXISTS(SELECT 1 FROM rig_frozen_accounts WHERE user_id=?) AS unfrozen FROM rig_ledger WHERE user_id=?').bind(trustedUserId,trustedUserId).first();
   if(row?.unfrozen!==1||!Number.isSafeInteger(row.cents))return false;
   return row.cents>=priceCents?true:'insufficient_credits';
  }
  try{const state=await createSponsoredInvitationStore(env.DB).eligibility(trustedUserId);return state.state==='eligible'&&state.remainingCents>=priceCents}catch{return false}
 }
 async function retailPrice(quality,durationSeconds,providerEstimateUsdMicros){
  if(quality===RECAST_QUALITY&&!recastAvailable)throw Error('Recast unavailable');
  if(isFixedQuality(quality)){
   if(!fixedProductAvailable(quality)||!fixedDurationAllowed(quality,durationSeconds))throw Error('Invalid retail price');
   return flatRetailPriceCents(await loadProfitPolicy(env.DB),{quality,priceCents:FIXED_PRODUCTS[quality].priceCents,providerEstimateUsdMicros,
    fundingKind:productionFundingKind(productionContext,trustedUserId),maxPriceCents:+env.RIG_CLOSED_VIDEO_MAX_CENTS});
  }
  const rate=quality===RECAST_QUALITY?+env.RIG_PRICE_RECAST:(quality==='edit-standard'||quality===PROMPT_EDIT||quality===REFERENCE_PAIR)?+env.RIG_PRICE_EDIT:quality==='pro'?+env.RIG_PRICE_PRO:+env.RIG_PRICE_STANDARD;
  return retailPriceCents(await loadProfitPolicy(env.DB),{quality,billedSeconds:Math.ceil(durationSeconds),rateCents:rate,providerEstimateUsdMicros,
   fundingKind:productionFundingKind(productionContext,trustedUserId),maxPriceCents:+env.RIG_CLOSED_VIDEO_MAX_CENTS});
 }
 // Can this account be quoted this model at this estimate? Only the two limit
 // refusals rule a model out. Any other failure (for example a price policy that
 // cannot be read) leaves the choice as it was and surfaces at the quote itself.
 async function withinAccountLimits(durationSeconds,estimateUsdMicros){
  try{checkProviderLimit(estimateUsdMicros);await retailPrice(REFERENCE_PAIR,durationSeconds,estimateUsdMicros);return true;}
  catch(error){return !(error instanceof RetailPriceLimitError||error?.code==='provider_limit_exceeded');}
 }
 return {
 seedanceReviewedHashes,
 async quoteCurrent(quote){
  const policy=await loadProfitPolicy(env.DB),snapshot=quote?.input?.profitSnapshot;
  if(env.RIG_MODE==='live'&&await invitationRenderLimits(env.DB,trustedUserId)&&(!invitationPolicyPermitted(policy)||!validInvitationRenderContract(quote)))return false;
  return validProfitSnapshot(snapshot,{policy,fundingKind:quote?.fundingKind,retailPriceCents:quote?.priceCents,providerEstimateUsdMicros:quote?.input?.providerEstimateUsdMicros})&&profitable(snapshot);
 },
 retailPrice,
 limitMessage:accessMode==='sponsored'?'Je gratis testtegoed is hiervoor niet voldoende. Kies een kortere video of Standaard.':productionFundingKind(productionContext,trustedUserId)==='owner-provider'?'Deze video valt buiten de ingestelde videolimiet of je account wordt gecontroleerd.':'Je beschikbare RIG-tegoed is hiervoor niet voldoende of je account wordt gecontroleerd.',
 quoteAvailability:availability,
 async permits(request){return await availability(request)===true;},
 async chooseReferenceModel(request){
  checkReferenceAccess(request.durationSeconds);
  const inputs={...request,seedanceReviewedHashes,sceneEditors:{klingEdit:promptEditEnabled(env),recast:recastAvailable&&!request.recastRejected}};
  const {candidates}=referenceModelCandidates(inputs);
  const offers=await Promise.allSettled(candidates.map(async ({model})=>{
   const preflight=await priceFetch(env.FAL_KEY,REFERENCE_PAIR,model);
   return [model,estimateReferenceModel(model,preflight,request.durationSeconds,request.sources,seedanceReviewedHashes)];
  }));
  const prices=Object.fromEntries(offers.filter(offer=>offer.status==='fulfilled').map(offer=>offer.value));
  const within=new Map();
  for(const [model,estimate] of Object.entries(prices))within.set(model,await withinAccountLimits(request.durationSeconds,estimate));
  const selected=selectReferenceModel({...inputs,prices,sellable:model=>within.get(model)===true});
  checkProviderLimit(selected.estimateUsdMicros);
  return {model:selected.model,estimateUsdMicros:selected.estimateUsdMicros,audit:{
   intent:selected.intent,reason:selected.selectionReason,evidenceId:selected.evidenceId,qualityRank:selected.qualityRank,
   candidates:candidates.map(({model,evidenceId,qualityRank})=>({model,evidenceId,qualityRank,estimateUsdMicros:prices[model]??null}))
  }};
 },
 async estimate(quality,durationSeconds,refs,model){
  const recast=quality===RECAST_QUALITY,pair=quality===REFERENCE_PAIR;
  if(pair){
    checkReferenceAccess(durationSeconds);
    if ((model===RECAST_MODEL&&!recastAvailable)||(model===PROMPT_EDIT_MODEL&&!promptEditEnabled(env))) throw Error('Scene editor unavailable');
  }else if(isFixedQuality(quality)){
   if(!fixedProductAvailable(quality)||!fixedDurationAllowed(quality,durationSeconds))throw Error('Invalid estimate');
  }else if(!(['standard','pro'].includes(quality)||(quality==='edit-standard'&&editEnabled(env))||(quality===PROMPT_EDIT&&promptEditEnabled(env))||(recast&&recastAvailable))||!Number.isFinite(durationSeconds)||durationSeconds<(recast?RECAST_MIN_DURATION:3)||durationSeconds>(recast?RECAST_MAX_DURATION:quality==='edit-standard'?15:30))throw Error('Invalid estimate');
  const preflight=await priceFetch(env.FAL_KEY,quality,pair?model:undefined);
  const rate=recast?recastPricePerSecond(preflight):preflight?.prices?.[quality];
  if(!pair&&(preflight?.currency!=='USD'||preflight?.unit!=='second'||!Number.isFinite(rate)||rate<=0))throw Error('Price unavailable');
  const n=pair?estimateReferenceModel(model,preflight,durationSeconds,refs,seedanceReviewedHashes):Math.ceil(rate*1e6)*Math.ceil(durationSeconds);
  checkProviderLimit(n);
  if(env.RIG_MODE==='live'&&await invitationRenderLimits(env.DB,trustedUserId)){
   if(!validInvitationEstimate(quality,durationSeconds,Math.ceil(rate*1e6))||!invitationPolicyPermitted(await loadProfitPolicy(env.DB)))throw Error('Invitation contract ceiling exceeded');
  }
  return n;},
 async claimOnce({userId,jobId,quote}={}){
  if(userId!==trustedUserId||!quote||!Number.isSafeInteger(quote.priceCents)||quote.priceCents<=0)return false;
  if(accessMode==='sponsored'){
   if(env.RIG_SPONSORED_ENABLED!=='yes')return false;
   const reservation=await createSponsoredInvitationStore(env.DB).reserveForJob(userId,jobId);
   return reservation.state==='reserved'&&reservation.amountCents===quote.priceCents;
  }
  if(!id.test(jobId||'')||!id.test(quote.id||'')||quote.userId!==userId||typeof quote.model!=='string'||typeof quote.pricingVersion!=='string'||!Number.isFinite(quote.durationSeconds))return false;
  if(env.RIG_MODE==='live'&&quote.fundingKind==='owner-provider'){
   if(productionFundingKind(productionContext,userId)!=='owner-provider'||!Number.isSafeInteger(quote.providerEstimateUsdMicros)||quote.providerEstimateUsdMicros<=0)return false;
   const row=await env.DB.prepare(`SELECT 1 AS authorized FROM rig_generation_jobs j
    JOIN rig_generation_quotes q ON q.id=j.quote_id AND q.user_id=j.user_id
    JOIN rig_owner_provider_usage u ON u.job_id=j.id AND u.quote_id=q.id AND u.user_id=j.user_id
    WHERE j.id=? AND j.user_id=? AND q.id=? AND q.model=? AND q.price_cents=? AND q.price_cents=j.price_cents
     AND q.pricing_version=? AND q.duration_seconds=? AND q.expires_at>? AND q.funding_kind='owner-provider'
     AND u.state='authorized' AND u.estimated_usd_micros=?
     AND CASE WHEN json_valid(q.input_json) THEN json_type(q.input_json,'$.providerEstimateUsdMicros')='integer' AND json_extract(q.input_json,'$.providerEstimateUsdMicros')=u.estimated_usd_micros ELSE 0 END
     AND j.state='submitting' AND j.fal_request_id IS NULL AND j.poll_token IS NULL
     AND EXISTS(SELECT 1 FROM rig_payment_environment WHERE id=1 AND mode='live')
     AND NOT EXISTS(SELECT 1 FROM rig_frozen_accounts WHERE user_id=j.user_id)
     AND NOT EXISTS(SELECT 1 FROM rig_ledger WHERE event_id IN ('reserve:'||j.id,'release:'||j.id,'settle:'||j.id))
     AND NOT EXISTS(SELECT 1 FROM rig_generation_jobs active WHERE active.user_id=j.user_id AND active.id<>j.id AND active.state IN ('submitting','unknown','queued'))`)
    .bind(jobId,userId,quote.id,quote.model,quote.priceCents,quote.pricingVersion,quote.durationSeconds,Date.now(),quote.providerEstimateUsdMicros).first();
   return row?.authorized===1;
  }
  if(env.RIG_MODE==='live'&&quote.fundingKind!=='credits')return false;
  // Each explicitly confirmed owner request spends its existing ledger funds.
  // Historical global trial markers are deliberately irrelevant. This check
  // requires the exact reserved job; authorizeDispatch supplies the subsequent
  // atomic, one-time decision immediately before the provider queue request.
  const row=await env.DB.prepare(`SELECT 1 AS authorized FROM rig_generation_jobs j
   JOIN rig_generation_quotes q ON q.id=j.quote_id AND q.user_id=j.user_id
   WHERE j.id=? AND j.user_id=? AND q.id=? AND q.model=? AND q.price_cents=?
    AND q.price_cents=j.price_cents AND q.pricing_version=? AND q.duration_seconds=? AND q.expires_at>? ${env.RIG_MODE==='live'?"AND q.funding_kind='credits'":''}
    AND j.state='submitting' AND j.fal_request_id IS NULL AND j.poll_token IS NULL
    AND EXISTS(SELECT 1 FROM rig_payment_environment WHERE id=1 AND mode=?)
    AND NOT EXISTS(SELECT 1 FROM rig_frozen_accounts WHERE user_id=j.user_id)
    AND EXISTS(SELECT 1 FROM rig_ledger l WHERE l.event_id='reserve:'||j.id AND l.user_id=j.user_id AND l.order_id IS NULL AND l.delta=-j.price_cents)
    AND NOT EXISTS(SELECT 1 FROM rig_ledger WHERE event_id IN ('release:'||j.id,'settle:'||j.id))
    AND COALESCE((SELECT SUM(delta) FROM rig_ledger WHERE user_id=j.user_id),0)>=0
    AND NOT EXISTS(SELECT 1 FROM rig_generation_jobs active WHERE active.user_id=j.user_id AND active.id<>j.id AND active.state IN ('submitting','unknown','queued'))`)
   .bind(jobId,userId,quote.id,quote.model,quote.priceCents,quote.pricingVersion,quote.durationSeconds,Date.now(),env.RIG_MODE).first();
  return row?.authorized===1;
 }
};}
// lease.acquire/complete must be durable, shared and never expire automatically.
// No secrets or mock provider are created here; the host supplies dependencies.
export async function createClosedVideoService(env,{trustedUserId,lease,verifyTenant,providerFetch=fetch,gatewayFetch=fetch,priceFetch,accessMode='owner',productionContext}={}){
 const paid=env.RIG_MODE==='live'&&accessMode==='paid'&&isProductionGenerationContext(productionContext,{db:env.DB,origin:env.RIG_PUBLIC_ORIGIN});
 if(!valid(env,{productionContext})||!id.test(trustedUserId||'')||(!paid&&!['owner','sponsored'].includes(accessMode))||(!paid&&env.RIG_MODE!=='test')||(accessMode==='sponsored'&&env.RIG_SPONSORED_ENABLED!=='yes')||typeof lease?.acquire!=='function'||typeof lease?.complete!=='function'||typeof verifyTenant!=='function'||typeof providerFetch!=='function'||(priceFetch!==undefined&&typeof priceFetch!=='function'))return unavailable;
 try{const state=await env.DB.prepare('SELECT mode FROM rig_payment_environment WHERE id=1').first();if(state?.mode!==env.RIG_MODE)return unavailable;}catch{return unavailable;}
 const r2Inputs=env.RIG_R2_INPUTS_ENABLED==='yes'?r2InputsConfig(env):null;
 if(env.RIG_R2_INPUTS_ENABLED==='yes'&&!r2Inputs)return unavailable;
 const testOwnerId=env.RIG_MODE==='test'&&accessMode==='owner'&&trustedUserId===env.RIG_VIDEO_OWNER_USER_ID?trustedUserId:undefined;
 const inlineO3Owner=env.RIG_O3_INLINE_INPUTS_ENABLED==='yes'?testOwnerId:undefined;
 const recastAvailable=recastEnabled(env,{trustedUserId,accessMode,productionContext});
 const transport=providerTransport(providerFetch), currentPrice=priceFetch||((key,quality,referenceModel)=>getFalPricePreflight(key,transport,{includeEdit:editEnabled(env),includePromptEdit:paid&&promptEditEnabled(env),includeReferencePair:paid&&referencePairEnabled(env),includeRecast:recastAvailable,quality,referenceModel}));
 const makeAssets=()=>createAssets({mode:env.RIG_MODE,...(paid?{productionContext}:{}),origin:env.RIG_PUBLIC_ORIGIN,media:env.RIG_MEDIA,mediaSecret:env.RIG_MEDIA_SECRET,falKey:env.FAL_KEY,providerFetch:transport,gatewayOrigin:env.RIG_SITES_BRIDGE_ORIGIN,gatewayFetch,r2Inputs,inlineO3Owner,authenticate:async()=>({id:trustedUserId}),limit:async(user,scope)=>d1Limit({env,category:'asset',userId:user,method:scope==='asset-read'?'GET':'POST'})});
 const router=createRouter({...(paid?{productionContext}:{}),identity:async()=>trustedUserId,limit:d1Limit,makeAssets:async()=>makeAssets(),makeGenerationServices:async()=>{
  const stores=createD1GenerationStores(env.DB,{mode:env.RIG_MODE,dispatchMode:accessMode,...(paid?{productionContext,fundingNetwork:transport}:{})});
  if(accessMode==='sponsored'){
   const baseProvider=stores.jobs.markProviderFailed;
   const baseConfirm=stores.jobs.confirmInputFailureRefund;
   stores.jobs.confirmInputFailureRefund=async(user,job,falRequestId)=>{
    if(!await baseConfirm(user,job,falRequestId))return false;
    return (await createSponsoredInvitationStore(env.DB).releaseInputFailure(user,job,falRequestId)).state==='released';
   };
   stores.jobs.markProviderFailed=async(user,job,falRequestId,token,reason)=>{
    const result=await baseProvider(user,job,falRequestId,token,reason);
    if(['provider_input_unavailable','provider_subject_not_detected'].includes(reason)&&!await stores.jobs.confirmInputFailureRefund(user,job,falRequestId))throw Error('Sponsor refund requires review');
    return result;
   };
   const base=stores.jobs.markPreparationFailed;
   stores.jobs.markPreparationFailed=async(user,job)=>{
    const result=await base(user,job);
    const released=await createSponsoredInvitationStore(env.DB).releasePreparationFailure(user,job);
    if(released.state!=='released'){
     // Failure before claim has no sponsor reservation to release. If a row
     // exists but could not be safely released, require manual reconciliation.
     const row=await env.DB.prepare('SELECT 1 AS found FROM rig_sponsored_reservations WHERE job_id=? AND user_id=?').bind(job,user).first();
     if(row)throw Error('Sponsor refund requires review');
    }
    return result;
   };
  }
  return {...stores,...(paid?{productionContext,fundingKind:productionFundingKind(productionContext,trustedUserId),invitationLimits:await invitationRenderLimits(env.DB,trustedUserId)}:{}),inputGatewayOrigin:env.RIG_SITES_BRIDGE_ORIGIN,inputR2Config:r2Inputs,inlineO3Owner,testOwnerId,photoTestOwner:env.RIG_PHOTO_TEST_USER_ID,assets:makeAssets(),results:createResultStore(env.BUCKET,privateResultFetch(env.FAL_KEY,transport)),falKey:env.FAL_KEY,pricing:{standard:+env.RIG_PRICE_STANDARD,pro:+env.RIG_PRICE_PRO,...(paid&&referencePairEnabled(env)?{[REFERENCE_PAIR]:+env.RIG_PRICE_EDIT}:{}),...(paid&&promptEditEnabled(env)?{[PROMPT_EDIT]:+env.RIG_PRICE_EDIT}:{}),...(editEnabled(env)?{editStandard:+env.RIG_PRICE_EDIT}:{}),...(recastAvailable?{recast:+env.RIG_PRICE_RECAST}:{}),fixed:Object.fromEntries(Object.entries(FIXED_PRODUCTS).filter(([quality])=>quality!==VIDEO_SWAP||editEnabled(env)).map(([quality,product])=>[quality,product.priceCents])),version:env.RIG_PRICE_VERSION},trialGuard:guard(env,currentPrice,{trustedUserId,accessMode,productionContext})};
 },generationFactory:s=>{const generation=createGenerationHandler(s,transport),drafts=createVideoDraftHandler({...s,bucket:env.BUCKET});return req=>videoDraftPath(new URL(req.url).pathname,req.method)?drafts(req):generation(req);}});
 return async req=>{
  const p=new URL(req.url).pathname;
  if(!videoDraftPath(p,req.method)&&!['/api/assets','/api/generation-quotes','/api/generations','/api/generations/recent'].includes(p)&&!/^\/api\/generation-intents\/[A-Za-z0-9_-]{1,100}\/reconcile$/.test(p)&&!/^\/api\/generations\/[A-Za-z0-9_-]{1,100}(?:\/video)?$/.test(p))return new Response(null,{status:404});
  try{if(await verifyTenant(env)!==true)return unavailable();}catch{return unavailable()}
  // Only asset preparation starts a remote transform. Status, recovery, result
  // reads and generation use their own D1 idempotency/uncertainty state and
  // must remain available even when this transform lock needs review.
  const draft=videoDraftPath(p,req.method);
  if(!draft&&(p!=='/api/assets'||req.method!=='POST')){try{return await router(req,env)}catch{return unavailable()}}
  let claim;try{claim=await lease.acquire(trustedUserId)}catch{return unavailable()}
  if(claim?.state!=='acquired'||typeof claim.token!=='string')return unavailable();
  // Drafts only read prepared bytes or store bounded metadata. A failed draft
  // cannot leave a remote transform running. Release shared admission before
  // returning the already-materialized bytes to a potentially slow client.
  let response,outcome=draft?'settled':'uncertain';
  try{
   response=await router(req,env);if(!(response instanceof Response))throw Error('No result');
   const uncertain=response.headers.get('x-rig-media-uncertain')==='1';
   const settled=response.status<500||response.headers.get('x-rig-media-settled')==='1';
   if(!uncertain&&settled)outcome='settled';
  }catch{response=unavailable()}
  try{await lease.complete(claim.token,outcome)}catch{
   await response.body?.cancel().catch(()=>{});
   return unavailable();
  }
  if(draft&&response.ok&&['image/jpeg','video/mp4'].includes(response.headers.get('content-type'))&&response.body)return workflowLeaseResponse(response,()=>{});
  const headers=new Headers(response.headers);headers.delete('x-rig-media-settled');headers.delete('x-rig-media-uncertain');
  return new Response(response.body,{status:response.status,statusText:response.statusText,headers});
 };
}
export const closedVideoTesting={valid,providerTransport,guard};
