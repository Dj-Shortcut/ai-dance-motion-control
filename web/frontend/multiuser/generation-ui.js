'use strict';
(() => {
  const previous=window.rigGenerationInstance;
  if(previous?.current?.()){previous.restore?.();return;}
  previous?.stop?.();
  const el = id => document.getElementById(id);
  const listeners=new AbortController(),on=(target,type,handler)=>target?.addEventListener(type,handler,{signal:listeners.signal});
  const currency = n => new Intl.NumberFormat('nl-BE',{style:'currency',currency:'EUR'}).format(n/100);
  const providerCurrency = micros => new Intl.NumberFormat('nl-BE',{style:'currency',currency:'USD',maximumFractionDigits:3}).format(micros/1000000);
  const ownerProvider = data => data?.funding==='owner-provider';
  const privateTestOwner = () => window.rigVideoFunding==='owner'&&window.rigVideoMode!=='live';
  const invitation=()=>window.rigVideoInvitationLimits?.version==='first-tester-bounded-v1'?window.rigVideoInvitationLimits:null;
  let boundedSession=!!invitation();
  const refreshInvitation=()=>{boundedSession=boundedSession||!!invitation();if(boundedSession&&lifecycleCurrent()&&typeof window.rigRefreshVideoCapabilities==='function')void window.rigRefreshVideoCapabilities().catch(()=>{});};
  const mayShowPricePreview = () => ['credits','sponsored','owner-provider'].includes(window.rigVideoFunding)||privateTestOwner();
  const failureFinalized = data => ownerProvider(data)?data.finalizationConfirmed===true:data.refundConfirmed===true;
  const falTransferPolicy = 'fal-temporary-links-v1';
  function transferNotice({pair,promptEdit,cleanup,recast,ownFal}) {
    const service=ownFal||privateTestOwner()?'Fal':'de videodienst';
    if(pair)return `Na je bevestiging ontvangt ${service} beide bestanden en je opdracht. Beide bestanden en het resultaat krijgen tijdelijke links (24 uur) die iedereen met de link kan openen.`;
    if(promptEdit)return `Na je bevestiging ontvangt ${service} je gekozen foto, fragment en opdracht. De foto, de video en het resultaat krijgen tijdelijke links (24 uur) die iedereen met de link kan openen.`;
    const files=cleanup?'hoofdportret, bronvideo, masker, opgeschoonde clip en resultaat':recast?'hoofdportret, bronvideo en resultaat':'gekozen foto’s, bronvideo en resultaat';
    return `Voor deze bewerking gebruikt ${service} tijdelijke links voor je ${files} (24 uur). Iedereen met zo’n link kan die bestanden openen. Met ‘Bevestig videobewerking’ ga je daarmee akkoord.`;
  }
  const selectionReasons = {
    'specialist-motion': 'Dit model kan de beweging uit je video op het onderwerp van je foto toepassen.',
    'scene-replacement': 'Dit model kan het onderwerp uit je ene bestand in de scène van je andere bestand plaatsen.',
    'comparative-quality': 'Dit model scoorde hoger in een gepubliceerde test met een vergelijkbare opdracht.',
    'price-among-suitable': 'Van de modellen die even geschikt bleken, heeft dit model de laagste geraamde prijs.',
    'compatible-inputs': 'Dit model ondersteunt je opdracht, je beide bestanden en de gekozen duur.',
  };
  function selectionMessage(data) {
    const label=data.modelLabel;
    if(typeof label!=='string'||label.length>80||!/^\p{L}[\p{L}\d .()-]*$/u.test(label))throw Error('Het gekozen model kon niet worden bevestigd. Bekijk de prijs opnieuw.');
    const reason=Object.hasOwn(selectionReasons,data.selectionReason)?selectionReasons[data.selectionReason]:selectionReasons['compatible-inputs'];
    return 'Gekozen model: '+label+'. '+reason;
  }
  let quote = null, active = false, recentId=null,recentState=null,ownerVerifying=false;
  let workflowIntent=null,cleanupModule=null,disposed=false,suspended=false,resumeRequested=false,confirmation=null,quoteWork=null;
  const loadCleanupModule=()=>cleanupModule??=(typeof window.rigLoadCleanupModule==='function'?window.rigLoadCleanupModule():import('/multiuser/cleanup-client.js')).catch(error=>{cleanupModule=null;throw error;});
  const getBinding=()=>({request:window.rigRequest,active:window.rigSessionActive,storage:window.rigScopedStorage,verification:window.rigOwnerVerification});
  const bindingCurrent=binding=>window.rigRequest===binding.request&&window.rigSessionActive===binding.active&&window.rigScopedStorage===binding.storage&&window.rigOwnerVerification===binding.verification&&binding.active?.()===true;
  const lifecycleBinding=getBinding(),lifecycleCurrent=()=>!disposed&&bindingCurrent(lifecycleBinding);
  function stopWorkflowIntent(){workflowIntent?.abort.abort();workflowIntent=null;}
  function beginWorkflowIntent(){stopWorkflowIntent();const binding=getBinding(),intent={abort:new AbortController(),binding};intent.current=()=>workflowIntent===intent&&!intent.abort.signal.aborted&&bindingCurrent(binding);workflowIntent=intent;return intent;}
  function bindRecovery(id){
    const storage=window.rigScopedStorage,stored=storage.getItem('rig-generation-job');
    if(storage.getItem('rig-generation-pending')||stored&&stored!==id)return false;
    if(!stored)storage.setItem('rig-generation-job',id);
    el('checkGeneration').hidden=false;return true;
  }

  const setActive=value=>{active=value;el('recentVideo').disabled=value;el('checkGeneration').disabled=value;el('checkGeneration').textContent=value?'Status wordt gecontroleerd…':'Controleer opdracht';document.dispatchEvent(new Event('rig-generation-busy-change'));if(!value&&resumeRequested)queueMicrotask(flushResume);};
  window.rigGenerationBusy=()=>active||ownerVerifying;
  let quotePortraitURL=null;
  function clearQuotePortrait(){
    const preview=el('quotePortraitPreview'),image=el('quotePortraitImage');if(preview)preview.hidden=true;if(image)image.removeAttribute('src');
    if(quotePortraitURL){URL.revokeObjectURL(quotePortraitURL);quotePortraitURL=null;}
  }
  function showQuotePortrait(media){
    clearQuotePortrait();
    if(window.rigSessionActive?.()!==true||!el('quotePortraitPreview')||!el('quotePortraitImage')||media.quality!=='human-recast'||!(media.image?.blob instanceof Blob)||media.image.blob.type!=='image/jpeg')throw new Error('Het gebruikte hoofdbeeld kon niet worden getoond. Bereid je beelden opnieuw voor.');
    // Keep the exact prepared bytes while fixing their interpretation to a
    // non-active raster MIME. The original File is never used for this preview.
    quotePortraitURL=URL.createObjectURL(new Blob([media.image.blob],{type:'image/jpeg'}));
    el('quotePortraitImage').src=quotePortraitURL;el('quotePortraitPreview').hidden=false;
  }
  function stopInstance(){if(disposed)return;disposed=true;listeners.abort();resumeRequested=false;quoteWork?.abort.abort();stopWorkflowIntent();confirmation?.verifier?.cancel?.();ownerVerifying=false;quote=null;clearQuotePortrait();if(estimateTimer!==null)clearTimeout(estimateTimer);estimateSequence++;}
  window.rigGenerationDispose=()=>{stopInstance();window.rigCleanupDispose?.();window.rigTrialDispose?.();if(el('confirmGeneration'))el('confirmGeneration').hidden=true;};
  function recoveryHandle(){const storage=lifecycleBinding.storage,id=storage.getItem('rig-generation-job'),pending=storage.getItem('rig-generation-pending');return {id:/^[A-Za-z0-9_-]{1,100}$/.test(id||'')?id:null,pending:!!pending};}
  function showTracking(){const handle=recoveryHandle();if(!handle.id&&!handle.pending)return false;el('confirmGeneration').hidden=true;el('checkGeneration').hidden=false;document.dispatchEvent(new CustomEvent('rig-generation-tracking',{detail:handle}));el('quoteDialog').showModal();return true;}
  function suspend(){
    if(!lifecycleCurrent())return;suspended=true;resumeRequested=false;quoteWork?.abort.abort();stopWorkflowIntent();clearQuotePortrait();
    const attempt=confirmation;if(attempt&&!attempt.submitted){attempt.interrupted=true;confirmation=null;attempt.verifier?.cancel?.();ownerVerifying=false;setActive(false);el('confirmGeneration').disabled=false;el('confirmGeneration').hidden=quote!==attempt.quote;el('checkGeneration').hidden=true;note('De video is niet gestart. Bevestig opnieuw als je verder wilt.');}
  }
  function flushResume(){
    if(!resumeRequested||suspended||active||confirmation?.submitted||!lifecycleCurrent()||document.visibilityState==='hidden')return;
    resumeRequested=false;if(!showTracking())return;note('Je bestaande opdracht wordt gecontroleerd…');void recoverGeneration({resumeWorkflow:false});
  }
  function resume(){if(!lifecycleCurrent())return;suspended=false;const handle=recoveryHandle();if(handle.id||handle.pending){resumeRequested=true;flushResume();}else if(quote&&!active){
    if(window.rigPreparedMedia()!==quote.media||quote.funding!==window.rigVideoFunding||typeof window.rigGenerationQuality==='function'&&window.rigGenerationQuality()!==quote.media.quality){quote=null;el('confirmGeneration').hidden=true;note('Je videotype of instellingen zijn gewijzigd. Bereken de prijs opnieuw.');return;}
    try{if(quote.media.quality==='human-recast')showQuotePortrait(quote.media);el('quoteDialog').showModal();el('confirmGeneration').hidden=false;el('confirmGeneration').disabled=false;}catch{quote=null;clearQuotePortrait();el('confirmGeneration').hidden=true;note('Het gebruikte hoofdbeeld kon niet worden hersteld. Bekijk de prijs opnieuw.');}
  }}
  on(window,'pagehide',suspend);
  on(window,'pageshow',event=>{if(suspended||event.persisted)resume();});
  on(document,'visibilitychange',()=>{if(document.visibilityState==='hidden')suspend();else if(document.visibilityState==='visible')resume();});
  const note = text => { el('quoteMessage').textContent = text; };
  const refreshBalance = () => document.dispatchEvent(new Event('rig-balance-changed'));
  function providerFailureMessage(data){
    if(data.state!=='failed')return null;
    if(data.failureCode==='provider_billing_locked'){
      if(ownerProvider(data))return 'Je Fal-account heeft onvoldoende tegoed. Controleer je saldo op fal.ai.'+(failureFinalized(data)?' De opdracht is afgesloten.':' De opdracht wordt nog gecontroleerd. Start niet opnieuw.');
      return 'De videodienst is tijdelijk niet beschikbaar.'+(data.refundConfirmed===true?' Je RIG-tegoed is teruggezet.':' Je RIG-tegoed wordt nog gecontroleerd. Start de opdracht niet opnieuw.');
    }
    const reported=data.failureReason?.nl;
    const processor=ownerProvider(data)?'Fal':'De videodienst';
    let reason=null;
    if(typeof reported==='string'&&reported.length<=500){
      // An older server can still return the previous customer-facing wording.
      reason=ownerProvider(data)?reported:reported.replace(/^Fal(?:\.ai)?\b/i,'De videodienst').replace(/\bFal(?:\.ai)?\b/gi,'de videodienst');
    }else if(data.failureCode==='provider_input_unavailable'){
      reason=processor+' kon je foto of video niet openen.';
    }else if(data.failureCode==='provider_subject_not_detected'){
      reason=processor+' herkende geen duidelijk menselijk bovenlichaam op je foto.';
    }
    if(ownerProvider(data))return (reason||'De video kon niet worden gemaakt.')+(failureFinalized(data)?' De opdracht is afgesloten. De werkelijke Fal-kosten zie je op fal.ai.':' De opdracht wordt nog gecontroleerd. Start niet opnieuw.');
    return reason?reason+(data.refundConfirmed===true?' Je RIG-tegoed is teruggezet.':' Je RIG-tegoed wordt nog gecontroleerd. Start de opdracht niet opnieuw.'):null;
  }
  function showReviewedType(quality){const edit=quality==='edit-standard'||quality==='human-recast';el('quoteTitle').textContent=edit?'In de video':['reference-pair','prompt-edit'].includes(quality)?'Jouw opdracht':'Op je foto';el('confirmGeneration').textContent=window.rigVideoFunding==='credits'?'Bevestig video':['reference-pair','prompt-edit'].includes(quality)?'Bevestig video':edit?'Bevestig videobewerking':'Bevestig persoonsvideo';if(window.rigVideoFunding==='credits')window.rigCustomerVerification?.mount?.(el('quoteDialog'));else window.rigCustomerVerification?.hide?.();}
  async function call(path, options={}) {
    const response=await window.rigRequest(path,{credentials:'same-origin',cache:'no-store',...options});
    let data;
    try { data=await response.json(); } catch { throw Object.assign(new Error('De dienst is momenteel niet beschikbaar.'),{status:response.status}); }
    if(response.status===409&&data?.code==='generation_capacity'&&data.generationStarted===false){
      throw Object.assign(new Error(data.error || 'RIG heeft momenteel onvoldoende capaciteit voor dit fragment.'),{status:409,code:data.code,generationStarted:false});
    }
    if (!response.ok) { const error=new Error(data.error || 'De dienst is momenteel niet beschikbaar.'); error.status=response.status;
      if(response.status===402&&path==='/api/generation-quotes'&&data.code==='insufficient_credits'&&data.currency==='EUR'&&Number.isSafeInteger(data.priceCents)&&data.priceCents>0)error.message='Deze video kost '+currency(data.priceCents)+'. Je hebt onvoldoende RIG-tegoed. Kies een kortere video of voeg tegoed toe.';
      if([400,409].includes(response.status)&&['subject_rejected','reference_photo_previously_rejected'].includes(data.code)&&data.generationStarted===false){error.code=data.code;error.generationStarted=false;}if(response.status===428&&['security_setup_required','step_up_required','verification_invalid','verification_expired'].includes(data.code)){error.code=data.code;error.message=data.code==='security_setup_required'?'Stel eerst je passkey in. Bevestig daarna je video opnieuw.':'Je apparaatbevestiging is niet geldig of verlopen. Bevestig je video opnieuw.';}if(response.status===400&&data.code==='provider_limit_exceeded'&&typeof data.error==='string'&&data.error.length>0&&data.error.length<=300)error.code='provider_limit_exceeded';throw error; }
    return data;
  }
  const delay = (ms,signal) => new Promise((resolve,reject)=>{let timer;const finish=()=>{signal?.removeEventListener('abort',abort);resolve();},abort=()=>{clearTimeout(timer);signal?.removeEventListener('abort',abort);reject(Error('De verwerking is onderbroken.'));};if(signal?.aborted)return abort();timer=setTimeout(finish,ms);signal?.addEventListener('abort',abort,{once:true});});
  async function upload(kind, blob, options={}) {
    if (!(blob instanceof Blob) || blob.size < 1 || blob.size > 16*1024*1024) throw new Error('Een bestand is leeg of groter dan 16 MB.');
    const headers={'Content-Type':blob.type || 'application/octet-stream','X-Rig-Asset-Kind':options.referencePair&&kind==='video'&&options.duration===27?'reference-video':kind};
    if(kind==='video'){if(!Number.isInteger(options.duration)||options.duration<3||options.duration>(options.maxDuration??30))throw new Error('Kies een geldig fragment.');headers['X-Rig-Duration-Seconds']=String(options.duration);headers['X-Rig-Keep-Sound']=String(options.keepSound===true);}
    let data = await call('/api/assets',{method:'POST',headers,body:blob,signal:options.signal});
    if (!/^[A-Za-z0-9_-]{1,100}$/.test(data.id || '')) throw new Error('Het bestand kon niet worden gecontroleerd.');
    const id=data.id;
    for (let attempts=0;data.status==='processing' && attempts<60;attempts++) {
      await delay(2000,options.signal); data=await call(`/api/assets/${encodeURIComponent(id)}`,{signal:options.signal});
      if (data.id!==id) throw new Error('Het bestand kon niet worden gecontroleerd.');
    }
    if (data.status!=='ready' || data.kind && data.kind!==kind) throw new Error('Het bestand is nog niet klaar voor gebruik.');
    return options.referencePair?data:id;
  }
  async function getQuote() {
    if(active||suspended||!lifecycleCurrent())return;clearQuotePortrait();if(window.rigScopedStorage.getItem('rig-generation-pending') || window.rigScopedStorage.getItem('rig-generation-job')){el('uploadDialog').close();el('quoteDialog').showModal();note('Er is al een opdracht gestart. Controleer eerst de status.');el('checkGeneration').hidden=false;return;}const media=window.rigPreparedMedia();if(!media){note('Bereid eerst je beelden voor.');return;}
    const work={abort:new AbortController(),binding:getBinding()};quoteWork=work;
    const checkWork=()=>{if(work.abort.signal.aborted||quoteWork!==work||!bindingCurrent(work.binding)||disposed)throw Error('Het voorbereiden is onderbroken. Je video is niet gestart. Bekijk de prijs opnieuw.');};
    const quoteCall=async(path,options={})=>{checkWork();const result=await call(path,{...options,signal:work.abort.signal});checkWork();return result;},quoteUpload=async(kind,blob,options={})=>{checkWork();const result=await upload(kind,blob,{...options,signal:work.abort.signal});checkWork();return result;};
    setActive(true);quote=null;el('confirmUpload').disabled=true;el('uploadDialog').close();el('quoteDialog').showModal();el('confirmGeneration').hidden=true;
    showReviewedType(media.quality);
    try {
      if(window.rigCanPriceSelection?.(media.quality)===false)throw new Error('Deze videobewerking is tijdelijk niet beschikbaar.');
      const pair=media.quality==='reference-pair',recast=media.quality==='human-recast',promptEdit=media.quality==='prompt-edit',edit=pair||recast||promptEdit||media.quality==='edit-standard',bounded=invitation(),limit=(promptEdit?bounded?.promptEditMaxDurationSeconds:bounded?.maxDurationSeconds)??(edit&&!promptEdit&&!pair?15:30),min=recast?6:3;
      if(bounded&&(bounded.remainingAttempts===0||media.trialToken&&bounded.remainingAttempts<2))throw new Error(bounded.remainingAttempts===0?'Je videopogingen zijn gebruikt. Je bestaande video’s blijven beschikbaar.':'Je hebt nog één videopoging. Kies meteen je volledige fragment.');
      if(bounded&&(edit&&!promptEdit||media.face||media.angles.length))throw new Error('Deze uitnodiging gebruikt één foto, zonder close-up of extra hoeken.');
      if(bounded&&media.fullDraft&&media.fullDraft.selectedSeconds>limit)throw new Error('Kies voor deze uitnodiging een korter volledig fragment binnen je uitnodiging.');
      if(edit&&(!Array.isArray(window.rigVideoQualities)||!window.rigVideoQualities.includes(media.quality)))throw new Error('Video bewerken is momenteel niet beschikbaar.');
      const seconds=media.selectedSeconds??Number(el('duration').value);if(!Number.isInteger(seconds)||seconds<min||seconds>limit)throw new Error(`Kies een geheel aantal seconden tussen ${min} en ${limit}.`);
      if(!media.prompt?.trim()||media.prompt.trim().length>1900)throw new Error('Beschrijf eerst kort wat je wilt maken.');
      if(edit&&media.steady)throw new Error('Bij videobewerking volgt de camera je bronvideo.');
      if(recast&&media.keepSound!==true)throw new Error('Deze bewerking behoudt het originele geluid. Bereid je video opnieuw voor.');
      if(promptEdit&&(media.face||media.angles.length))throw new Error('Deze opdracht gebruikt één foto. Bereid je selectie opnieuw voor.');
      if(recast&&(media.face||media.angles.length))throw new Error('Deze bewerking gebruikt één portret, zonder extra close-up of hoeken.');
      if(media.angles.length && !media.face) throw new Error('Kies eerst een close-up voor de extra hoeken.');
      note('Je bestanden worden veilig voorbereid…');
      const cleanup=media.cleanup;
      if(cleanup){const module=await loadCleanupModule();if(!recast||!module.cleanupAllowed(window)||cleanup.version!=='owner-cleanup-v1'||cleanup.reviewed!==true||!/^[A-Za-z0-9_-]{1,100}$/.test(cleanup.sourceId||'')||!/^[A-Za-z0-9_-]{1,100}$/.test(cleanup.maskId||''))throw new Error('Controleer het masker opnieuw voor je de prijs bekijkt.');}
      const refs=media.assetRefs;
      let request,imageId,videoId,faceId,angleIds=[];
      if(pair){
        if(!Array.isArray(media.sources)||media.sources.length!==2||media.sources.some(source=>!['image','video'].includes(source?.kind)))throw Error('Kies twee bronnen.');
        const sources=[],videoDurations=[];
        for(const source of media.sources){
          const asset=source.id?source:await quoteUpload(source.kind,source.blob,{referencePair:true,duration:source.duration,keepSound:true,maxDuration:30});
          if(source.kind==='video'){
            if(!Number.isFinite(asset.durationSeconds)||asset.durationSeconds<3||asset.durationSeconds>30)throw Error('De duur van je voorbereide video kon niet worden gecontroleerd.');
            videoDurations.push(asset.durationSeconds);
          }
          sources.push({id:asset.id,kind:source.kind});
        }
        if(videoDurations.length===2&&videoDurations[0]+videoDurations[1]>30){
          const measured=videoDurations.map(n=>n.toLocaleString('nl-BE',{maximumFractionDigits:6})).join(' en ');
          throw Error('Je voorbereide videofragmenten duren '+measured+' seconden. Kies een korter fragment zodat ze samen binnen 30 seconden blijven.');
        }
        request={quality:media.quality,sources,durationSeconds:seconds,prompt:media.prompt,transferPolicy:falTransferPolicy};
      }else{
        imageId=refs?.imageId??await quoteUpload('image',media.image.blob);
        videoId=cleanup?cleanup.sourceId:refs?.videoId??await quoteUpload('video',media.video.blob,{duration:seconds,keepSound:media.keepSound,maxDuration:limit});
        faceId=media.face?(refs?.faceId??await quoteUpload('face',media.face)):null;
        for(let i=0;i<media.angles.length;i++)angleIds.push(refs?.angleIds?.[i]??await quoteUpload('angle',media.angles[i]));
        request={imageId,videoId,faceId,angleIds,quality:media.quality,keepSound:media.keepSound,prompt:media.prompt,...(edit?{transferPolicy:falTransferPolicy}:{steadyCamera:media.steady}),...(cleanup?{cleanupMaskId:cleanup.maskId}:{})};
      }
      if(window.rigPreparedMedia()!==media)throw new Error('Je instellingen zijn gewijzigd. Bereid je bestanden opnieuw voor.');
      const data=await quoteCall('/api/generation-quotes',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(request)});
      if(!/^[A-Za-z0-9_-]{1,100}$/.test(data.id||'')||!Number.isFinite(data.durationSeconds)||!Number.isInteger(data.billedSeconds)||data.billedSeconds!==Math.ceil(data.durationSeconds))throw new Error('De prijs kon niet worden bevestigd.');
      const ownFal=window.rigVideoFunding==='owner-provider';
      if(ownFal){
        if(window.rigVideoMode!=='live'||!ownerProvider(data)||data.providerCurrency!=='USD'||!Number.isSafeInteger(data.providerEstimateUsdMicros)||data.providerEstimateUsdMicros<1||data.durationSeconds<3||Object.hasOwn(data,'priceCents')||Object.hasOwn(data,'currency'))throw new Error('De Fal-raming kon niet worden bevestigd.');
      }else if(ownerProvider(data)||!Number.isSafeInteger(data.priceCents)||data.priceCents<1||data.currency!=='EUR')throw new Error('De prijs kon niet worden bevestigd.');
      if(pair&&data.durationSeconds!==seconds||(pair||recast||promptEdit?data.quality!==media.quality:data.quality!==undefined&&data.quality!==media.quality)||data.durationSeconds>limit||recast&&data.durationSeconds<5)throw new Error('De prijs hoort niet bij je gekozen videobewerking.');
      if(edit&&data.transferPolicy!==falTransferPolicy||!edit&&data.transferPolicy!==undefined)throw new Error('De bestandsoverdracht kon niet worden bevestigd. Bereid je bestanden opnieuw voor.');
      if(cleanup?data.workflowVersion!=='rig-workflow-v2':data.workflowVersion==='rig-workflow-v2')throw new Error('De volledige verwerkingsprijs kon niet worden bevestigd. Bekijk opnieuw de prijs.');
      if(recast&&data.outputResolution!=='1080P')throw new Error('De 1080p-kwaliteit kon niet worden bevestigd. Vraag opnieuw de prijs op.');
      const hasApproval=Object.hasOwn(data,'approvalToken')||Object.hasOwn(data,'idempotencyKey');
      if(hasApproval&&(!/^[A-Za-z0-9_-]{43}$/.test(data.approvalToken||'')||!/^[A-Za-z0-9_-]{1,100}$/.test(data.idempotencyKey||'')))throw new Error('De prijsbevestiging is niet beschikbaar. Bereid je bestanden opnieuw voor.');
      const approved={funding:window.rigVideoFunding,...(hasApproval?{approvalToken:data.approvalToken,idempotencyKey:data.idempotencyKey}:{}),...(edit?{transferPolicy:falTransferPolicy}:{})};
      if(ownFal){
        if(window.rigNativeSite===true&&!hasApproval){note('De Fal-raming is beschikbaar, maar je bevestiging kon niet worden voorbereid. Bereid je bestanden opnieuw voor.');return;}
        quote={id:data.id,media,...approved};
        note(`Je gebruikt je eigen fal-account. Fal-raming: ${providerCurrency(data.providerEstimateUsdMicros)} voor ${data.billedSeconds} seconden. De werkelijke Fal-kosten kunnen afwijken. Pas na je bevestiging wordt de video gestart.`);
      }else if(window.rigVideoFunding==='credits'){
        if(window.rigVideoMode!=='live')throw new Error('Je betaalde tegoed kon niet worden gecontroleerd.');
        const status=await quoteCall('/api/payments/balance');
        if(status?.mode!=='live'||status.currency!=='EUR'||status.frozen===true||!Number.isSafeInteger(status.balance)||status.balance<0)throw new Error('Je RIG-tegoed kon niet worden gecontroleerd.');
        if(window.rigPreparedMedia()!==media)throw new Error('Je instellingen zijn gewijzigd. Bereid je bestanden opnieuw voor.');
        if(data.priceCents>status.balance){note(`Deze video kost ${currency(data.priceCents)}. Je hebt ${currency(status.balance)} RIG-tegoed. Koop tegoed of kies een korter fragment.`);return;}
        if(window.rigNativeSite===true&&!hasApproval){note(`Deze video kost ${currency(data.priceCents)}. De prijsbevestiging is momenteel niet beschikbaar. Bereid je bestanden opnieuw voor.`);return;}
        quote={id:data.id,media,...approved};note(`Als je bevestigt, betaal je ${currency(data.priceCents)} uit je RIG-tegoed. Je hebt ${currency(status.balance)} beschikbaar. Je video duurt ${data.durationSeconds.toFixed(2)} seconden.`);
      }else if(window.rigVideoFunding==='sponsored'){
        const status=await quoteCall('/api/sponsor-invitations/status');
        if(status?.state!=='eligible'||!Number.isSafeInteger(status.remainingCents)||status.remainingCents<0||status.remainingCents>500)throw new Error('Je gratis testtegoed kon niet worden gecontroleerd.');
        if(window.rigPreparedMedia()!==media)throw new Error('Je instellingen zijn gewijzigd. Bereid je bestanden opnieuw voor.');
        if(data.priceCents>status.remainingCents){note(`Deze video kost ${currency(data.priceCents)}. Je hebt ${currency(status.remainingCents)} gratis testtegoed; dat is niet voldoende. Kies een korter fragment of een andere kwaliteit.`);return;}
        if(window.rigNativeSite===true&&!hasApproval){note(`Deze video kost ${currency(data.priceCents)}. De prijsbevestiging is momenteel niet beschikbaar. Bereid je bestanden opnieuw voor.`);return;}
        quote={id:data.id,media,...approved};note(`Als je bevestigt, gaat ${currency(data.priceCents)} van je gratis testtegoed af. Je hebt ${currency(status.remainingCents)} testtegoed. Je video duurt ${data.durationSeconds.toFixed(2)} seconden.`);
      }else{
        if(window.rigNativeSite===true&&!hasApproval){note(`Deze video kost ${currency(data.priceCents)}. De prijsbevestiging is momenteel niet beschikbaar. Bereid je bestanden opnieuw voor.`);return;}
        if(privateTestOwner()){
          if(!Number.isSafeInteger(data.providerEstimateUsdMicros)||data.providerEstimateUsdMicros<1)throw new Error('De actuele fal-prijs kon niet worden gecontroleerd.');
          quote={id:data.id,media,...approved};note(`Als je bevestigt, gaat ${currency(data.priceCents)} van je fictieve testtegoed af. fal.ai-raming (echt fal-tegoed): ${providerCurrency(data.providerEstimateUsdMicros)} voor ${data.billedSeconds} seconden. De werkelijke fal-kost kan afwijken. Je video duurt ${data.durationSeconds.toFixed(2)} seconden.`);
        }else{
          quote={id:data.id,media,...approved};note(`Als je bevestigt, kost deze video ${currency(data.priceCents)}. Je video duurt ${data.durationSeconds.toFixed(2)} seconden.`);
        }
      }
      if(cleanup)note(el('quoteMessage').textContent+'\nDit is de totale raming voor tekst en overlays bijwerken en je persoon in de video plaatsen. Sluit RIG tijdens de lokale tussenstap niet af; je kunt een onderbroken opdracht later hervatten.');
      if(pair&&media.trialToken){
        const full=media.fullDurationSeconds;
        if(!Number.isInteger(full)||full<=seconds||full>limit)throw Error('De lengte voor het vervolg klopt niet.');
        const stored=await quoteCall('/api/video-drafts',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({trialQuoteId:data.id,quality:media.quality,fullDurationSeconds:full})});
        if(stored.saved!==true||!Number.isSafeInteger(stored.expiresAt)||stored.expiresAt<=Date.now())throw Error('Je bronnen konden niet worden bewaard voor het vervolg.');
      }
      if(media.trialToken&&media.fullDraft){
        const full=media.fullDraft;
        const reviewedMessage=el('quoteMessage').textContent;
        if(!Number.isInteger(full.selectedSeconds)||full.selectedSeconds<=seconds||full.selectedSeconds>limit||full.quality!==media.quality||full.prompt!==media.prompt||full.keepSound!==media.keepSound)throw Error('Je volledige selectie kon niet veilig worden bewaard.');
        note('Je volledige fragment wordt privé bewaard, zodat je na je proefje meteen verder kunt…');
        const fullVideoId=await quoteUpload('video',full.video.blob,{duration:full.selectedSeconds,keepSound:full.keepSound,maxDuration:limit});
        if(window.rigPreparedMedia()!==media)throw Error('Je instellingen zijn gewijzigd. Bereid je bestanden opnieuw voor.');
        const stored=await quoteCall('/api/video-drafts',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({quoteId:data.id,fullVideoId,imageId,faceId,angleIds,selectedSeconds:full.selectedSeconds,quality:media.quality,keepSound:media.keepSound,prompt:media.prompt,...(edit?{transferPolicy:falTransferPolicy}:{steadyCamera:media.steady}),cleanup:full.cleanupWanted===true,originalStartSeconds:full.originalStartSeconds})});
        if(stored.saved!==true||!Number.isSafeInteger(stored.expiresAt)||stored.expiresAt<=Date.now())throw Error('Je volledige fragment kon niet worden bewaard. Start je proefje nog niet.');
        document.dispatchEvent(new CustomEvent('rig-trial-draft-saved',{detail:{quoteId:data.id,expiresAt:stored.expiresAt}}));
        // Restore the reviewed price/consent text; storage never authorizes Fal.
        note(reviewedMessage);
        note(el('quoteMessage').textContent+'\nJe volledige gekozen fragment blijft maximaal 24 uur privé beschikbaar voor het vervolg.');
        if(cleanup)note(el('quoteMessage').textContent+'\nVoor de volledige versie controleer je het masker opnieuw.');
      }
      if(pair)note(el('quoteMessage').textContent+'\n\n'+selectionMessage(data));
      if(recast){note(el('quoteMessage').textContent+'\nKwaliteit: '+data.outputResolution.toLowerCase()+'.');showQuotePortrait(media);}
      if(edit)note(el('quoteMessage').textContent+'\n\n'+transferNotice({pair,promptEdit,cleanup,recast,ownFal}));
      el('confirmGeneration').hidden=false;
    } catch(error) { if(bindingCurrent(work.binding)&&!disposed){quote=null;clearQuotePortrait();note(work.abort.signal.aborted?'Het voorbereiden is onderbroken. Je video is niet gestart. Bekijk de prijs opnieuw.':error.message || 'De prijs kon niet worden berekend.');} }
    finally { if(quoteWork===work){quoteWork=null;if(!disposed&&bindingCurrent(work.binding)){setActive(false);el('confirmUpload').disabled=false;}else active=false;} }
  }
  async function recoverGeneration({resumeWorkflow=true,fromHistory=false}={}) {
    if(active||suspended||!lifecycleCurrent())return;const intent=beginWorkflowIntent();setActive(true);el('checkGeneration').disabled=true;
    try {
      let id=window.rigScopedStorage.getItem('rig-generation-job');
      if(!id){const raw=window.rigScopedStorage.getItem('rig-generation-pending');if(!raw){note('Er is geen eerdere opdracht om te controleren.');return;}let entry;try{entry=JSON.parse(raw)}catch{throw new Error('De opgeslagen opdracht kan niet worden gelezen.')}
        if(!/^[A-Za-z0-9_-]{1,100}$/.test(entry.quoteId||'')||!/^[A-Za-z0-9_-]{1,100}$/.test(entry.idempotencyKey||''))throw new Error('De opgeslagen opdracht kan niet worden gelezen.');
        const data=await call(`/api/generation-intents/${encodeURIComponent(entry.idempotencyKey)}/reconcile`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({quoteId:entry.quoteId}),signal:intent.abort.signal});
        if(!intent.current())return;
        if(data.state==='canceled'){window.rigScopedStorage.removeItem('rig-generation-pending');el('checkGeneration').hidden=true;note('De opdracht is niet gestart. Je kunt opnieuw een prijs berekenen.');document.dispatchEvent(new CustomEvent('rig-generation-not-started'));return;}
        if(!/^[A-Za-z0-9_-]{1,100}$/.test(data.id||''))throw new Error('De opdrachtstatus is onbekend.');id=data.id;window.rigScopedStorage.setItem('rig-generation-job',id);window.rigScopedStorage.removeItem('rig-generation-pending');document.dispatchEvent(new CustomEvent('rig-generation-accepted',{detail:{id,trialToken:window.rigTrialTokenForQuote?.(entry.quoteId)??null}}));}
      if(!/^[A-Za-z0-9_-]{1,100}$/.test(id||''))throw Error('De opgeslagen opdracht kan niet worden gelezen.');
      if(intent.current()){showTracking();await follow(id,intent,{resumeWorkflow,fromHistory});}
    }catch(error){if(intent.current())note(`${error.message || 'De opdrachtstatus is onbekend.'} Start geen nieuwe opdracht voordat dit is opgelost.`)}finally{if(!disposed&&bindingCurrent(intent.binding)){refreshBalance();setActive(false);el('checkGeneration').disabled=false;}else active=false;}
  }
  async function confirm() {
    if(active||suspended||!lifecycleCurrent()||!quote)return;
    if(invitation()?.remainingAttempts===0){note('Je videopogingen zijn gebruikt. Je bestaande video’s blijven beschikbaar.');el('confirmGeneration').hidden=true;return;}
    if(invitation()&&quote.media.trialToken&&invitation().remainingAttempts<2){note('Je hebt nog één videopoging. Kies meteen je volledige fragment van maximaal 10 seconden.');el('confirmGeneration').hidden=true;return;}
    if(window.rigPreparedMedia()!==quote.media||quote.funding!==window.rigVideoFunding||typeof window.rigGenerationQuality==='function'&&window.rigGenerationQuality()!==quote.media.quality){note('Je videotype of instellingen zijn gewijzigd. Bereken de prijs opnieuw.');el('confirmGeneration').hidden=true;return;}
    const intent=beginWorkflowIntent();setActive(true);el('confirmGeneration').disabled=true;
    const current=quote,requestId=current.idempotencyKey??crypto.randomUUID(),ownFal=current.funding==='owner-provider';
    const binding={request:window.rigRequest,active:window.rigSessionActive,storage:window.rigScopedStorage};
    const sessionCurrent=()=>!disposed&&window.rigRequest===binding.request&&window.rigSessionActive===binding.active&&window.rigScopedStorage===binding.storage&&typeof binding.active==='function'&&binding.active()===true;
    const quoteCurrent=()=>quote===current&&window.rigPreparedMedia()===current.media&&current.funding===window.rigVideoFunding&&(typeof window.rigGenerationQuality!=='function'||window.rigGenerationQuality()===current.media.quality);
    const payload={quoteId:current.id,idempotencyKey:requestId,...(current.transferPolicy===falTransferPolicy?{transferConsent:falTransferPolicy}:{})};let verification=null,submitted=false;
    const attempt={quote:current,submitted:false,interrupted:false};confirmation=attempt;
    try {
      if(ownFal||current.funding==='credits'){
        if(!sessionCurrent())return;
        attempt.verifier=ownFal?window.rigOwnerVerification:window.rigCustomerVerification;
        if(typeof attempt.verifier?.prepare!=='function')throw new Error('Vernieuw RIG om deze video veilig met je passkey te bevestigen.');
        note(ownFal?'Bevestig het gebruik van je eigen Fal-tegoed op je apparaat.':'Bevestig deze video met Face ID, je vingerafdruk of schermcode.');ownerVerifying=true;
        try{verification=await attempt.verifier.prepare(ownFal?'owner-generation':'customer-generation',payload);}finally{if(confirmation===attempt)ownerVerifying=false;}
        if(!sessionCurrent()||!intent.current())return;
        if(!quoteCurrent()){quote=null;note('Je videotype of instellingen zijn gewijzigd. Bereken de prijs opnieuw.');el('confirmGeneration').hidden=true;return;}
        if(!verification)throw new Error('De beveiligingscontrole is niet afgerond. De video is niet gestart.');
      }
      if(!intent.current())return;
      binding.storage.setItem('rig-generation-pending',JSON.stringify({quoteId:current.id,idempotencyKey:requestId}));el('confirmGeneration').hidden=true;el('checkGeneration').hidden=false;document.dispatchEvent(new CustomEvent('rig-generation-intent',{detail:{trialToken:current.media.trialToken??null,quoteId:current.id}}));quote=null;clearQuotePortrait();submitted=true;attempt.submitted=true;
      note('Je opdracht wordt gestart…');
      const data=await call('/api/generations',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...payload,...(current.approvalToken?{approvalToken:current.approvalToken}:{}),...(verification?{verification}:{})})});
      if(!sessionCurrent())return;
      refreshBalance();
      if(!/^[A-Za-z0-9_-]{1,100}$/.test(data.id||''))throw new Error('De opdrachtstatus is onbekend.');
      if(data.state==='failed'&&failureFinalized(data)){window.rigScopedStorage.removeItem('rig-generation-pending');el('confirmGeneration').hidden=true;el('checkGeneration').hidden=true;note(providerFailureMessage(data)||'Je bestanden konden niet worden voorbereid. Je tegoed is teruggezet.');document.dispatchEvent(new CustomEvent('rig-generation-failed',{detail:{id:data.id}}));return;}
      document.dispatchEvent(new CustomEvent('rig-generation-accepted',{detail:{id:data.id,trialToken:current.media.trialToken??null,fromCurrent:true}}));window.rigScopedStorage.setItem('rig-generation-job',data.id);window.rigScopedStorage.removeItem('rig-generation-pending');recentId=data.id;el('recentVideo').hidden=false;el('confirmGeneration').hidden=true;el('checkGeneration').hidden=false;
      if(intent.current())await follow(data.id,intent);
    } catch(error) {
      if(!sessionCurrent()||!intent.current()&&!attempt.submitted)return;
      if(!submitted){
        const reusable=quoteCurrent();if(!reusable)quote=null;
        note(reusable?(error.message||'De bevestiging is geannuleerd. De video is niet gestart.'):'Je videotype of instellingen zijn gewijzigd. Bereken de prijs opnieuw.');el('confirmGeneration').hidden=!reusable;el('checkGeneration').hidden=true;return;
      }
      if(current.funding==='credits'&&error.status===428&&['security_setup_required','step_up_required','verification_invalid','verification_expired'].includes(error.code)){
        let pending;try{pending=JSON.parse(binding.storage.getItem('rig-generation-pending'));}catch{}
        if(pending?.quoteId===current.id&&pending.idempotencyKey===requestId)binding.storage.removeItem('rig-generation-pending');
        const reusable=window.rigPreparedMedia()===current.media&&current.funding===window.rigVideoFunding&&(typeof window.rigGenerationQuality!=='function'||window.rigGenerationQuality()===current.media.quality);
        quote=reusable?current:null;note(error.message);el('confirmGeneration').hidden=!reusable;el('checkGeneration').hidden=true;window.rigCustomerVerification?.mount?.(el('quoteDialog'));document.dispatchEvent(new CustomEvent('rig-generation-not-started'));return;
      }
      if([400,409].includes(error.status)&&['subject_rejected','reference_photo_previously_rejected','generation_capacity'].includes(error.code)&&error.generationStarted===false){
        let pending;try{pending=JSON.parse(window.rigScopedStorage.getItem('rig-generation-pending'));}catch{}
        if(pending?.quoteId===current.id&&pending.idempotencyKey===requestId)window.rigScopedStorage.removeItem('rig-generation-pending');
        note(error.code!=='subject_rejected'?error.message:'Deze video is niet gestart: het gekozen videotype past niet bij je referentie. Kies zelf een passend videotype, bereid je beelden opnieuw voor en controleer de nieuwe prijs.');el('confirmGeneration').hidden=true;el('checkGeneration').hidden=true;document.dispatchEvent(new CustomEvent('rig-generation-not-started'));
      }else{note(`${error.message || 'De opdrachtstatus is onbekend.'} Start niet opnieuw voordat de status is gecontroleerd.`);el('confirmGeneration').hidden=true;el('checkGeneration').hidden=false;}
    }
    finally{if(confirmation===attempt){confirmation=null;ownerVerifying=false;if(sessionCurrent()){setActive(false);refreshBalance();el('confirmGeneration').disabled=false;}else active=false;}}
  }
  async function follow(id,intent=null,{resumeWorkflow=true,fromHistory=false}={}) {
    let temporaryFailures=0;
    for(let i=0;i<180;i++) {
      if(intent&&!intent.current())return;
      let data;
      try {
        data=await call(`/api/generations/${encodeURIComponent(id)}`,intent?{signal:intent.abort.signal}:{});
        temporaryFailures=0;
      } catch(error) {
        if(!lifecycleCurrent()||suspended||intent&&!intent.current())return;
        const temporary=error.name==='TypeError'||error.name==='TimeoutError'||[408,500,502,503,504].includes(error.status);
        if(!temporary)throw error;
        if(++temporaryFailures>3){
          el('checkGeneration').hidden=false;
          note('De status is tijdelijk niet beschikbaar. Je kunt dezelfde opdracht later controleren.');
          return;
        }
        note('De status is tijdelijk niet beschikbaar. RIG controleert je opdracht opnieuw…');
        await delay(5000*2**(temporaryFailures-1),intent?.abort.signal);
        continue;
      }
      if(intent&&!intent.current())return;
      if(id===recentId)recentState=data.state;
      if(data.workflowVersion==='rig-workflow-v2'&&['awaiting_client_processing','ready_to_advance'].includes(data.state)){
        if(!intent||!resumeWorkflow){note('De lokale tussenstap staat klaar. Klik op Controleer opdracht om je bestaande video verder te verwerken.');el('checkGeneration').hidden=false;return;}
        const module=await loadCleanupModule();if(!intent.current())return;
        if(!module.cleanupSupported(window)){note('Deze browser kan de lokale tussenstap niet uitvoeren. Open je bestaande opdracht in een ondersteunde browser.');el('checkGeneration').hidden=false;return;}
        note('Je video wordt lokaal gecombineerd; het oorspronkelijke beeld en geluid blijven buiten het masker behouden. Houd RIG open.');
        await module.resumeClientProcessing({jobId:id,getBinding,signal:intent.abort.signal,isCurrent:intent.current,onProgress:progress=>{if(intent.current())note(progress.stage==='approval'?'Controleer de samengestelde video en bevestig die op je apparaat.':progress.stage==='advance'?'Je bestaande opdracht gaat verder…':'Je video wordt lokaal gecombineerd…');}});
        if(!intent.current())return;
        continue;
      }
      if(data.state==='completed') {
        const expected=`/api/generations/${id}/video`;if(data.videoPath!==expected)throw new Error('Het resultaat kon niet veilig worden geopend.');
        const videoUrl=await window.rigOpenVideo(expected);
        if(intent&&!intent.current()){URL.revokeObjectURL(videoUrl);return;}
        if(!lifecycleCurrent())throw new Error('De aanmelding is beëindigd.');
        const video=el('resultVideo');video.src=videoUrl;video.hidden=false;el('resultEmpty').hidden=true;el('resultName').textContent='Jouw nieuwe video';el('export').href=videoUrl;el('export').download='RIG-video.mp4';el('export').hidden=false;
        let savedDraft=null;
        try{const draft=await call(`/api/generations/${encodeURIComponent(id)}/draft`,intent?{signal:intent.abort.signal}:{});if(typeof draft?.available==='boolean')savedDraft=draft;}catch{}
        if(intent&&!intent.current()||!lifecycleCurrent())return;
        // Keep the recovery handle until every awaited read has finished and
        // this exact account/intent can actually publish the completed result.
        if(window.rigScopedStorage.getItem('rig-generation-job')===id)window.rigScopedStorage.removeItem('rig-generation-job');
        const recovery=!!window.rigScopedStorage.getItem('rig-generation-job')||!!window.rigScopedStorage.getItem('rig-generation-pending');el('checkGeneration').hidden=!recovery;
        note(recovery?'Je eerdere video is klaar. Controleer de status van je nieuwe opdracht.':'Je video is klaar.');
        document.dispatchEvent(new CustomEvent('rig-generation-completed',{detail:{id,popup:!recovery,fromHistory,savedDraft}}));return;
      }
      if(data.state==='failed'){
        document.dispatchEvent(new CustomEvent('rig-generation-failed',{detail:{id}}));
        const providerMessage=providerFailureMessage(data),finalized=failureFinalized(data);
        if(finalized)refreshBalance();
        if(finalized&&window.rigScopedStorage.getItem('rig-generation-job')===id)window.rigScopedStorage.removeItem('rig-generation-job');
        el('checkGeneration').hidden=finalized&&!window.rigScopedStorage.getItem('rig-generation-job')&&!window.rigScopedStorage.getItem('rig-generation-pending');
        note(providerMessage||(finalized?'De video kon niet worden gemaakt. Je tegoed is teruggezet.':'De video kon niet worden gemaakt. Je tegoed wordt gecontroleerd.'));return;
      }
      if(['unknown','needs_review'].includes(data.state)){note('De opdracht wordt gecontroleerd. Start niet opnieuw.');return;}
      note('Je video wordt gemaakt…');await delay(5000,intent?.abort.signal);
    }
    note('Je opdracht loopt nog. Je kunt de status later opnieuw bekijken.');
  }
  async function discoverRecent(){
    const binding=getBinding();
    try{
      const data=await call('/api/generations/recent');if(!bindingCurrent(binding))return;
      if(data.job&&['completed','submitting','queued','processing','awaiting_client_processing','ready_to_advance','unknown','needs_review','failed'].includes(data.job.state)&&/^[A-Za-z0-9_-]{1,100}$/.test(data.job.id||'')){
        recentId=data.job.id;recentState=data.job.state;el('recentVideo').hidden=false;
        if(recentState!=='completed'&&bindRecovery(recentId))showTracking();
      }
    }catch{}
  }
  on(el('recentVideo'),'click',async()=>{
    if(!recentId||active)return;el('quoteDialog').showModal();
    let pendingTrial=false;try{const entry=JSON.parse(window.rigScopedStorage.getItem('rig-generation-pending')||'null');pendingTrial=!!entry&&!!window.rigTrialTokenForQuote?.(entry.quoteId);}catch{}
    if(pendingTrial&&!window.rigScopedStorage.getItem('rig-generation-job')){await recoverGeneration({resumeWorkflow:false,fromHistory:true});return;}
    if(recentState!=='completed'&&!bindRecovery(recentId)){note('Er staat al een andere aanvraag open. Controleer eerst de status van die aanvraag.');el('checkGeneration').hidden=false;return;}
    const intent=beginWorkflowIntent();setActive(true);
    try{await follow(recentId,intent,{resumeWorkflow:false,fromHistory:true});}catch{if(intent.current())note('Je video is momenteel niet beschikbaar.');}finally{if(bindingCurrent(intent.binding))setActive(false);else active=false;}
  });
  // The Mac app shows a non-binding fal USD estimate before submission.
  // This preliminary preview uses only browser metadata and the fixed dated
  // reference rate from the test backend; it never authorizes a charge.
  let estimateSequence=0, estimateTimer=null, lastEstimateKey=null, lastEstimate=null, inFlightKey=null, inFlight=null;
  async function updateProviderEstimate(seq){
    const target=el('providerEstimate'), video=el('motionVideo');
    if(!mayShowPricePreview()){target.hidden=true;target.textContent='';return;}
    if(el('cleanupEnabled')?.checked&&window.rigVideoCleanup?.enabled===true&&window.rigVideoFunding==='owner-provider'&&window.rigGenerationQuality?.()==='human-recast'){target.textContent='Totale Fal-raming na controle van tekst en overlays.';target.hidden=false;return;}
    const duration=Number(el('duration').value), start=Number(el('start').value);
    const quality=typeof window.rigGenerationQuality==='function'?window.rigGenerationQuality():document.querySelector('input[name="quality"]:checked')?.value;
    if(window.rigCanPriceSelection?.(quality)===false || invitation()?.remainingAttempts===0 || !(typeof window.rigMotionSelected==='function'?window.rigMotionSelected():el('motionInput').files.length) || !Number.isFinite(video.duration) || !Number.isFinite(duration) || !Number.isFinite(start) || duration<(quality==='human-recast'?6:3) || duration>((quality==='prompt-edit'?invitation()?.promptEditMaxDurationSeconds:invitation()?.maxDurationSeconds)??(['edit-standard','human-recast'].includes(quality)?15:30)) || start<0 || start+duration>video.duration+0.05){target.hidden=true;target.textContent='';return;}
    try {
      const params=new URLSearchParams({quality,duration:String(duration)});
      const key=`${window.rigVideoFunding}:${window.rigVideoMode}:${params}`;
      let data;
      if(lastEstimateKey===key && lastEstimate) data=lastEstimate;
      else {
        if(inFlightKey!==key || !inFlight){
          const pending=call(`/api/estimate/fal?${params}`);
          inFlightKey=key;inFlight=pending;
          pending.finally(()=>{if(inFlight===pending){inFlight=null;inFlightKey=null;}}).catch(()=>{});
        }
        data=await inFlight;
      }
      if(seq!==estimateSequence)return;
      if(!mayShowPricePreview()){target.hidden=true;target.textContent='';return;}
      if(data.quality!==quality || data.durationSeconds!==duration)throw Error();
      if(window.rigVideoFunding==='credits'){
        const proposed=data.customerProposal;
        if(window.rigVideoMode!=='live'||proposed?.currency!=='EUR'||proposed.binding!==false||!Number.isSafeInteger(proposed.priceCents)||proposed.priceCents<1)throw Error();
        lastEstimateKey=key;lastEstimate=data;
        target.textContent=`Raming: ${currency(proposed.priceCents)}. Je bevestigt de definitieve prijs vóór de video wordt gemaakt.`;target.hidden=false;return;
      }
      if(window.rigVideoFunding==='sponsored'){
        const proposed=data.customerProposal;
        if(proposed?.currency!=='EUR'||proposed.binding!==false||!Number.isSafeInteger(proposed.priceCents)||proposed.priceCents<1)throw Error();
        lastEstimateKey=key;lastEstimate=data;
        target.textContent=`Raming: ${currency(proposed.priceCents)} uit je gratis testtegoed. De prijs kan veranderen nadat de duur is gecontroleerd.`;target.hidden=false;return;
      }
      if(data.providerEstimate?.currency!=='USD' || !Number.isSafeInteger(data.providerEstimate?.usdMicros) || data.providerEstimate?.usdMicros<1 || data.providerEstimate?.binding!==false)throw Error();
      const usd=new Intl.NumberFormat('nl-BE',{style:'currency',currency:'USD'}).format(data.providerEstimate.usdMicros/1000000);
      if(window.rigVideoFunding==='owner-provider'){
        if(window.rigVideoMode!=='live'||!ownerProvider(data)||!Number.isSafeInteger(data.billedSeconds)||data.billedSeconds!==Math.ceil(duration))throw Error();
        lastEstimateKey=key;lastEstimate=data;
        target.textContent=`Fal-raming: ${usd} · ${data.billedSeconds} s. Je gebruikt je eigen fal-account. Je bevestigt vóór de video start; de werkelijke kosten kunnen afwijken.`;target.hidden=false;return;
      }
      lastEstimateKey=key;lastEstimate=data;
      const checked=/^\d{4}-\d{2}-\d{2}$/.test(data.providerEstimate.rateCheckedOn||'')?` (tarief gecontroleerd op ${data.providerEstimate.rateCheckedOn})`:'';
      target.textContent=`fal.ai-raming: ${usd} · ${data.billedSeconds} s${checked}. De uiteindelijke fal-kost kan afwijken.`;target.hidden=false;
    }catch(error){if(seq===estimateSequence){target.textContent=window.rigVideoFunding==='owner-provider'&&quality==='human-recast'&&error?.status===400&&error.code==='provider_limit_exceeded'?error.message:error?.status===429?'Te veel prijsaanvragen. Wacht even en probeer opnieuw.':window.rigVideoFunding==='owner-provider'||privateTestOwner()?'De fal.ai-raming is tijdelijk niet beschikbaar.':'De prijsraming is tijdelijk niet beschikbaar.';target.hidden=false;}}
  }
  function scheduleProviderEstimate(){
    const seq=++estimateSequence;
    el('providerEstimate').hidden=true;
    if(estimateTimer!==null)clearTimeout(estimateTimer);
    estimateTimer=setTimeout(()=>{estimateTimer=null;void updateProviderEstimate(seq);},250);
  }
  for(const target of [el('duration'),el('start'),...document.querySelectorAll('input[name=quality]')]){on(target,'input',scheduleProviderEstimate);on(target,'change',scheduleProviderEstimate)}
  on(el('cleanupEnabled'),'change',scheduleProviderEstimate);
  on(el('motionInput'),'change',()=>{estimateSequence++;if(estimateTimer!==null)clearTimeout(estimateTimer);estimateTimer=null;el('providerEstimate').hidden=true;});
  // Wait for app.js to update the duration after metadata has loaded.
  on(el('motionVideo'),'loadedmetadata',()=>queueMicrotask(scheduleProviderEstimate));
  on(document,'rig-generation-mode-change',()=>{if(ownerVerifying)confirmation?.verifier?.cancel?.();scheduleProviderEstimate();});
  on(document,'rig-video-availability',()=>{boundedSession=boundedSession||!!invitation();scheduleProviderEstimate();});
  for(const event of ['rig-generation-accepted','rig-generation-failed','rig-generation-completed'])on(document,event,refreshInvitation);
  on(window,'focus',refreshInvitation);on(window,'pageshow',refreshInvitation);on(document,'visibilitychange',()=>{if(document.visibilityState==='visible')refreshInvitation();});
  discoverRecent();
  on(el('resultVideo'),'error',()=>{el('resultVideo').hidden=true;el('resultEmpty').hidden=false;el('export').hidden=true;el('status').textContent='Het resultaat kon niet worden geladen. Probeer later opnieuw.';});
  if(window.rigScopedStorage.getItem('rig-generation-pending')||window.rigScopedStorage.getItem('rig-generation-job')){showTracking();note('Een eerdere opdracht is nog niet afgerond. Controleer de status voordat je een nieuwe start.');}
  on(document,'rig-prepared-change',()=>{clearQuotePortrait();if(ownerVerifying)confirmation?.verifier?.cancel?.();quote=null;el('confirmGeneration').hidden=true;});
  on(document,'rig-prepared-ready',async()=>{
    if(active)return;setActive(true);
    try {
      if(window.rigScopedStorage.getItem('rig-generation-pending')||window.rigScopedStorage.getItem('rig-generation-job')){el('quoteDialog').showModal();note('Een eerdere opdracht wordt nog gecontroleerd.');el('checkGeneration').hidden=false;return;}
      const data=await call('/api/generations/recent');
      if(data.job && ['submitting','queued','processing','awaiting_client_processing','ready_to_advance','unknown','needs_review'].includes(data.job.state)){
        if(!/^[A-Za-z0-9_-]{1,100}$/.test(data.job.id||''))throw new Error('De vorige opdracht kon niet worden gecontroleerd.');
        window.rigScopedStorage.setItem('rig-generation-job',data.job.id);el('quoteDialog').showModal();note('Er loopt al een opdracht. Controleer eerst de status.');el('checkGeneration').hidden=false;return;
      }
      el('uploadDialog').showModal();
    } catch(error) {el('quoteDialog').showModal();note(error.message||'Een eerdere opdracht kon niet worden gecontroleerd.');el('checkGeneration').hidden=true;}
    finally {setActive(false);}
  });on(el('closeUpload'),'click',()=>el('uploadDialog').close());on(el('confirmUpload'),'click',getQuote);
  on(el('quoteDialog'),'close',()=>{stopWorkflowIntent();confirmation?.verifier?.cancel?.();clearQuotePortrait();});on(el('quoteDialog'),'cancel',()=>{stopWorkflowIntent();confirmation?.verifier?.cancel?.();});on(el('closeQuote'),'click',()=>{stopWorkflowIntent();clearQuotePortrait();if(ownerVerifying)confirmation?.verifier?.cancel?.();el('quoteDialog').close();});on(el('confirmGeneration'),'click',confirm);on(el('checkGeneration'),'click',recoverGeneration);
  window.rigGenerationInstance=Object.freeze({current:lifecycleCurrent,stop:stopInstance,restore:()=>{if(lifecycleCurrent())showTracking();}});
})();
