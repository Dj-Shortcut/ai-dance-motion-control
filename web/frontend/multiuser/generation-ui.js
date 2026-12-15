'use strict';
(() => {
  const previous=window.rigGenerationInstance;
  if(previous?.current?.()){previous.restore?.();return;}
  previous?.stop?.();
  const el = id => document.getElementById(id);
  const listeners=new AbortController(),on=(target,type,handler)=>target?.addEventListener(type,handler,{signal:listeners.signal});
  const providerCurrency = micros => new Intl.NumberFormat('nl-BE',{style:'currency',currency:'USD',maximumFractionDigits:3}).format(micros/1000000);
  const ownerProvider = data => data?.funding==='owner-provider';
  const invitation=()=>window.rigVideoInvitationLimits?.version==='first-tester-bounded-v1'?window.rigVideoInvitationLimits:null;
  let boundedSession=!!invitation();
  const refreshInvitation=()=>{boundedSession=boundedSession||!!invitation();if(boundedSession&&lifecycleCurrent()&&typeof window.rigRefreshVideoCapabilities==='function')void window.rigRefreshVideoCapabilities().catch(()=>{});};
  const failureFinalized = data => ownerProvider(data)?data.finalizationConfirmed===true:data.refundConfirmed===true;
  const falTransferPolicy = 'fal-temporary-links-v1';
  // Fixed products: the server quotes a flat price; customers only see video counts.
  const products=()=>window.rigFixedProducts??{};
  const unit=()=>window.rigVideoUnitCents??250;
  const videosText=n=>n===1?'1 video':`${n} video's`;
  const videos=cents=>Math.floor(cents/unit());
  const capacityMessage='Deze video kan nu niet gemaakt worden. Kies een korter fragment of probeer later opnieuw.';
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
  function stopInstance(){if(disposed)return;disposed=true;listeners.abort();resumeRequested=false;quoteWork?.abort.abort();stopWorkflowIntent();confirmation?.verifier?.cancel?.();ownerVerifying=false;quote=null;}
  window.rigGenerationDispose=()=>{stopInstance();if(el('confirmGeneration'))el('confirmGeneration').hidden=true;};
  function recoveryHandle(){const storage=lifecycleBinding.storage,id=storage.getItem('rig-generation-job'),pending=storage.getItem('rig-generation-pending');return {id:/^[A-Za-z0-9_-]{1,100}$/.test(id||'')?id:null,pending:!!pending};}
  function showTracking(){const handle=recoveryHandle();if(!handle.id&&!handle.pending)return false;el('confirmGeneration').hidden=true;el('checkGeneration').hidden=false;document.dispatchEvent(new CustomEvent('rig-generation-tracking',{detail:handle}));if(!el('quoteDialog').open)el('quoteDialog').showModal();return true;}
  // A quote prepared in Claude has no files on this page; only its funding must still match.
  const mediaCurrent=q=>q.external===true||window.rigPreparedMedia()===q.media&&(typeof window.rigGenerationQuality!=='function'||window.rigGenerationQuality()===q.media.quality);
  const quoteStale=()=>!quote||!mediaCurrent(quote)||quote.funding!==window.rigVideoFunding;
  function suspend(){
    if(!lifecycleCurrent())return;suspended=true;resumeRequested=false;quoteWork?.abort.abort();stopWorkflowIntent();
    const attempt=confirmation;if(attempt&&!attempt.submitted){attempt.interrupted=true;confirmation=null;attempt.verifier?.cancel?.();ownerVerifying=false;setActive(false);el('confirmGeneration').disabled=false;el('confirmGeneration').hidden=quote!==attempt.quote;el('checkGeneration').hidden=true;note('De video is niet gestart. Druk opnieuw op Start mijn video als je verder wilt.');}
  }
  function flushResume(){
    if(!resumeRequested||suspended||active||confirmation?.submitted||!lifecycleCurrent()||document.visibilityState==='hidden')return;
    resumeRequested=false;if(!showTracking())return;note('Je bestaande opdracht wordt gecontroleerd…');void recoverGeneration({resumeWorkflow:false});
  }
  function resume(){if(!lifecycleCurrent())return;suspended=false;const handle=recoveryHandle();if(handle.id||handle.pending){resumeRequested=true;flushResume();}else if(quote&&!active){
    if(quoteStale()){quote=null;el('confirmGeneration').hidden=true;note('Je keuze is gewijzigd. Druk opnieuw op Maak mijn video.');return;}
    el('quoteDialog').showModal();el('confirmGeneration').hidden=false;el('confirmGeneration').disabled=false;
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
      return 'De videodienst is tijdelijk niet beschikbaar.'+(data.refundConfirmed===true?' Je krijgt je video terug.':' Je tegoed wordt nog gecontroleerd. Start de opdracht niet opnieuw.');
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
      reason=processor+' herkende geen duidelijk persoon op je foto.';
    }
    if(ownerProvider(data))return (reason||'De video kon niet worden gemaakt.')+(failureFinalized(data)?' De opdracht is afgesloten. De werkelijke Fal-kosten zie je op fal.ai.':' De opdracht wordt nog gecontroleerd. Start niet opnieuw.');
    return reason?reason+(data.refundConfirmed===true?' Je krijgt je video terug.':' Je tegoed wordt nog gecontroleerd. Start de opdracht niet opnieuw.'):null;
  }
  function showReviewedType(quality){el('quoteTitle').textContent=quality==='video-swap'?'In de video':'Op je foto';el('confirmGeneration').textContent='Start mijn video';if(window.rigVideoFunding==='credits')window.rigCustomerVerification?.mount?.(el('quoteDialog'));else window.rigCustomerVerification?.hide?.();}
  async function call(path, options={}) {
    const response=await window.rigRequest(path,{credentials:'same-origin',cache:'no-store',...options});
    let data;
    try { data=await response.json(); } catch { throw Object.assign(new Error('De dienst is momenteel niet beschikbaar.'),{status:response.status}); }
    if(response.status===409&&data?.code==='generation_capacity'&&data.generationStarted===false){
      throw Object.assign(new Error(capacityMessage),{status:409,code:data.code,generationStarted:false});
    }
    if (!response.ok) { const error=new Error(data.error || 'De dienst is momenteel niet beschikbaar.'); error.status=response.status;
      if(response.status===402&&path==='/api/generation-quotes'&&data.code==='insufficient_credits'){error.code='insufficient_credits';error.message='Je hebt niet genoeg video\'s voor deze video. Koop video\'s om verder te gaan.';}
      if([400,409].includes(response.status)&&['subject_rejected','reference_photo_previously_rejected'].includes(data.code)&&data.generationStarted===false){error.code=data.code;error.generationStarted=false;}
      if(response.status===428&&['security_setup_required','step_up_required','verification_invalid','verification_expired'].includes(data.code)){error.code=data.code;error.message=data.code==='security_setup_required'?'Stel eerst je passkey in. Start daarna je video opnieuw.':'Je apparaatbevestiging is niet geldig of verlopen. Start je video opnieuw.';}
      if(response.status===400&&data.code==='provider_limit_exceeded'){error.code='provider_limit_exceeded';error.message=capacityMessage;}
      if(response.status===400&&data.code==='fixed_duration'&&typeof data.error==='string'&&data.error.length<=300)error.code='fixed_duration';
      throw error; }
    return data;
  }
  const delay = (ms,signal) => new Promise((resolve,reject)=>{let timer;const finish=()=>{signal?.removeEventListener('abort',abort);resolve();},abort=()=>{clearTimeout(timer);signal?.removeEventListener('abort',abort);reject(Error('De verwerking is onderbroken.'));};if(signal?.aborted)return abort();timer=setTimeout(finish,ms);signal?.addEventListener('abort',abort,{once:true});});
  async function upload(kind, blob, options={}) {
    if (!(blob instanceof Blob) || blob.size < 1 || blob.size > 16*1024*1024) throw new Error('Een bestand is leeg of groter dan 16 MB.');
    const headers={'Content-Type':blob.type || 'application/octet-stream','X-Rig-Asset-Kind':kind};
    if(kind==='video'){if(!Number.isInteger(options.duration)||options.duration<3||options.duration>(options.maxDuration??10))throw new Error('Kies een geldig fragment.');headers['X-Rig-Duration-Seconds']=String(options.duration);headers['X-Rig-Keep-Sound']=String(options.keepSound===true);}
    let data = await call('/api/assets',{method:'POST',headers,body:blob,signal:options.signal});
    if (!/^[A-Za-z0-9_-]{1,100}$/.test(data.id || '')) throw new Error('Het bestand kon niet worden gecontroleerd.');
    const id=data.id;
    for (let attempts=0;data.status==='processing' && attempts<60;attempts++) {
      await delay(2000,options.signal); data=await call(`/api/assets/${encodeURIComponent(id)}`,{signal:options.signal});
      if (data.id!==id) throw new Error('Het bestand kon niet worden gecontroleerd.');
    }
    if (data.status!=='ready' || data.kind && data.kind!==kind) throw new Error('Het bestand is nog niet klaar voor gebruik.');
    return id;
  }
  function buyVideos(){if(el('quoteDialog').open)el('quoteDialog').close();document.dispatchEvent(new Event('rig-buy-videos'));}
  async function getQuote() {
    if(active||suspended||!lifecycleCurrent())return;if(window.rigScopedStorage.getItem('rig-generation-pending') || window.rigScopedStorage.getItem('rig-generation-job')){el('quoteDialog').showModal();note('Er is al een opdracht gestart. Controleer eerst de status.');el('checkGeneration').hidden=false;return;}const media=window.rigPreparedMedia();if(!media){note('Kies eerst je foto en video.');return;}
    const work={abort:new AbortController(),binding:getBinding()};quoteWork=work;
    const checkWork=()=>{if(work.abort.signal.aborted||quoteWork!==work||!bindingCurrent(work.binding)||disposed||window.rigPreparedMedia()!==media||(media.quality==='video-swap'&&window.rigSwapFaceCurrent?.(media)!==true))throw Error('Het voorbereiden is onderbroken. Je video is niet gestart.');};
    const quoteCall=async(path,options={})=>{checkWork();const result=await call(path,{...options,signal:work.abort.signal});checkWork();return result;},quoteUpload=async(kind,blob,options={})=>{checkWork();const result=await upload(kind,blob,{...options,signal:work.abort.signal});checkWork();return result;};
    setActive(true);quote=null;el('quoteDialog').showModal();el('confirmGeneration').hidden=true;
    showReviewedType(media.quality);
    try {
      const product=products()[media.quality],swap=media.quality==='video-swap';
      if(!product||!Array.isArray(window.rigVideoQualities)||!window.rigVideoQualities.includes(media.quality))throw new Error('Deze video is nu niet beschikbaar.');
      if(invitation()?.remainingAttempts===0)throw new Error('Je videopogingen zijn gebruikt. Je bestaande video’s blijven beschikbaar.');
      const seconds=media.selectedSeconds;if(!Number.isInteger(seconds)||seconds<3||seconds>product.maxSeconds)throw new Error(`Kies een fragment van 3 tot ${product.maxSeconds} seconden.`);
      if(swap?media.prompt!=='':!media.prompt?.trim())throw new Error('Je keuze is gewijzigd. Druk opnieuw op Maak mijn video.');
      if(swap&&(!(media.face?.blob instanceof Blob)||media.swapFaceChecked!==true||window.rigSwapFaceCurrent?.(media)!==true))throw new Error('Controleer eerst je foto voor In de video. Er is niets verstuurd of betaald.');
      note('Je bestanden worden veilig verstuurd…');
      const imageId=await quoteUpload('image',media.image.blob);
      const faceId=swap?await quoteUpload('image',media.face.blob):null;
      const videoId=await quoteUpload('video',media.video.blob,{duration:seconds,keepSound:media.keepSound,maxDuration:product.maxSeconds});
      const request={imageId,videoId,faceId,angleIds:[],quality:media.quality,keepSound:media.keepSound,prompt:media.prompt,...(swap?{transferPolicy:falTransferPolicy}:{steadyCamera:false})};
      if(window.rigPreparedMedia()!==media)throw new Error('Je keuze is gewijzigd. Druk opnieuw op Maak mijn video.');
      const data=await quoteCall('/api/generation-quotes',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(request)});
      if(!/^[A-Za-z0-9_-]{1,100}$/.test(data.id||'')||data.quality!==undefined&&data.quality!==media.quality||data.durationSeconds!==undefined&&!(Number.isFinite(data.durationSeconds)&&data.durationSeconds>0&&data.durationSeconds<=product.maxSeconds+0.5))throw new Error('Je video kon niet worden klaargezet. Probeer opnieuw.');
      if(swap&&data.transferPolicy!==falTransferPolicy||!swap&&data.transferPolicy!==undefined)throw new Error('De bestandsoverdracht kon niet worden bevestigd. Probeer opnieuw.');
      const ownFal=window.rigVideoFunding==='owner-provider';
      if(ownFal){
        if(window.rigVideoMode!=='live'||!ownerProvider(data)||data.providerCurrency!=='USD'||!Number.isSafeInteger(data.providerEstimateUsdMicros)||data.providerEstimateUsdMicros<1||Object.hasOwn(data,'priceCents')||Object.hasOwn(data,'currency'))throw new Error('De Fal-raming kon niet worden bevestigd.');
      }else if(ownerProvider(data)||!Number.isSafeInteger(data.priceCents)||data.priceCents<1||data.currency!=='EUR')throw new Error('Je video kon niet worden klaargezet. Probeer opnieuw.');
      const hasApproval=Object.hasOwn(data,'approvalToken')||Object.hasOwn(data,'idempotencyKey');
      if(hasApproval&&(!/^[A-Za-z0-9_-]{43}$/.test(data.approvalToken||'')||!/^[A-Za-z0-9_-]{1,100}$/.test(data.idempotencyKey||'')))throw new Error('De bevestiging is niet beschikbaar. Probeer opnieuw.');
      if(window.rigNativeSite===true&&!hasApproval)throw new Error('De bevestiging is momenteel niet beschikbaar. Probeer opnieuw.');
      const approved={funding:window.rigVideoFunding,...(hasApproval?{approvalToken:data.approvalToken,idempotencyKey:data.idempotencyKey}:{}),...(swap?{transferPolicy:falTransferPolicy}:{})};
      const cost=ownFal?0:videos(data.priceCents);
      if(ownFal){
        note(`Je gebruikt je eigen fal-account. Fal-raming: ${providerCurrency(data.providerEstimateUsdMicros)} voor ${seconds} seconden. De werkelijke Fal-kosten kunnen afwijken. Pas na je bevestiging wordt de video gestart.`);
      }else if(window.rigVideoFunding==='credits'||window.rigVideoFunding==='sponsored'){
        const sponsored=window.rigVideoFunding==='sponsored';
        if(!sponsored&&window.rigVideoMode!=='live')throw new Error('Je video\'s konden niet worden gecontroleerd.');
        const status=await quoteCall(sponsored?'/api/sponsor-invitations/status':'/api/payments/balance');
        const balance=sponsored?status?.remainingCents:status?.balance;
        if(!Number.isSafeInteger(balance)||balance<0||(sponsored?status.state!=='eligible':status.mode!=='live'||status.currency!=='EUR'||status.frozen===true))throw new Error('Je video\'s konden niet worden gecontroleerd.');
        if(window.rigPreparedMedia()!==media)throw new Error('Je keuze is gewijzigd. Druk opnieuw op Maak mijn video.');
        if(data.priceCents>balance){note(`Deze video kost ${videosText(cost)}. Je hebt nog ${videosText(videos(balance))}.`);if(!sponsored)buyVideos();return;}
        note(`Kost: ${videosText(cost)}. Je hebt nog ${videosText(videos(balance))}. Mislukt de video door ons, dan krijg je je video terug.`);
      }else{
        note(`Kost: ${videosText(cost)} van je testtegoed.`);
      }
      quote={id:data.id,media,...approved};
      el('confirmGeneration').hidden=false;
    } catch(error) {
      if(bindingCurrent(work.binding)&&!disposed){
        quote=null;
        if(error.code==='insufficient_credits'){note(error.message);buyVideos();}
        else note(work.abort.signal.aborted?'Het voorbereiden is onderbroken. Je video is niet gestart.':error.message || 'Je video kon niet worden klaargezet.');
      }
    }
    finally { if(quoteWork===work){quoteWork=null;if(!disposed&&bindingCurrent(work.binding))setActive(false);else active=false;} }
  }
  // Claude opens RIG with #rig-claude-quote=<id>. The fragment never reaches a
  // server. RIG reads this user's own unexpired quote; the usual passkey
  // confirmation below is what starts and pays for the video.
  const CLAUDE_QUOTE=/^#rig-claude-quote=([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;
  function takeClaudeQuote(){
    const hash=location.hash;if(!hash.startsWith('#rig-claude-quote'))return null;
    try{history.replaceState(history.state,'',location.pathname+location.search);}catch{}
    return CLAUDE_QUOTE.exec(hash)?.[1]??null;
  }
  async function openClaudeQuote(id){
    if(active||suspended||!lifecycleCurrent())return;
    if(window.rigScopedStorage.getItem('rig-generation-pending')||window.rigScopedStorage.getItem('rig-generation-job')){el('quoteDialog').showModal();note('Er is al een opdracht gestart. Controleer eerst de status.');el('checkGeneration').hidden=false;return;}
    const work={abort:new AbortController(),binding:getBinding()};quoteWork=work;
    const checkWork=()=>{if(work.abort.signal.aborted||quoteWork!==work||!bindingCurrent(work.binding)||disposed)throw Error('Het openen is onderbroken. Je video is niet gestart.');};
    setActive(true);quote=null;el('quoteDialog').showModal();el('confirmGeneration').hidden=true;el('checkGeneration').hidden=true;
    try {
      if(window.rigNativeSite===true)throw new Error('Open deze link in je browser om je video uit Claude te bevestigen.');
      note('Je video uit Claude wordt geopend…');
      const data=await call(`/api/generation-quotes/${id}`,{signal:work.abort.signal});checkWork();
      const product=products()[data?.quality];
      if(data?.id!==id||!product||data.quality==='video-swap'||!Array.isArray(window.rigVideoQualities)||!window.rigVideoQualities.includes(data.quality)||!(Number.isFinite(data.durationSeconds)&&data.durationSeconds>0&&data.durationSeconds<=product.maxSeconds+0.5)||!(data.expiresAt>Date.now()))throw new Error('Deze video uit Claude kan niet worden geopend. Maak hem opnieuw in Claude.');
      showReviewedType(data.quality);
      const seconds=Math.round(data.durationSeconds);
      if(window.rigVideoFunding==='owner-provider'){
        if(window.rigVideoMode!=='live'||!ownerProvider(data)||data.providerCurrency!=='USD'||!Number.isSafeInteger(data.providerEstimateUsdMicros)||data.providerEstimateUsdMicros<1)throw new Error('De Fal-raming kon niet worden bevestigd.');
        note(`In Claude voorbereid · ${seconds} seconden. Fal-raming: ${providerCurrency(data.providerEstimateUsdMicros)}. De werkelijke Fal-kosten kunnen afwijken. Pas na je bevestiging wordt de video gestart.`);
      }else{
        if(window.rigVideoFunding!=='credits'||window.rigVideoMode!=='live'||ownerProvider(data)||!Number.isSafeInteger(data.priceCents)||data.priceCents<1||data.currency!=='EUR')throw new Error('Deze video uit Claude kan hier niet worden bevestigd.');
        const status=await call('/api/payments/balance',{signal:work.abort.signal});checkWork();
        const balance=status?.balance,cost=videos(data.priceCents);
        if(!Number.isSafeInteger(balance)||balance<0||status.mode!=='live'||status.currency!=='EUR'||status.frozen===true)throw new Error('Je video\'s konden niet worden gecontroleerd.');
        if(data.priceCents>balance){note(`Deze video kost ${videosText(cost)}. Je hebt nog ${videosText(videos(balance))}.`);buyVideos();return;}
        note(`In Claude voorbereid · ${seconds} seconden. Kost: ${videosText(cost)}. Je hebt nog ${videosText(videos(balance))}. Mislukt de video door ons, dan krijg je je video terug.`);
      }
      quote={id:data.id,media:Object.freeze({quality:data.quality}),funding:window.rigVideoFunding,external:true};
      el('confirmGeneration').hidden=false;
    } catch(error) {
      if(bindingCurrent(work.binding)&&!disposed){quote=null;note(work.abort.signal.aborted?'Het openen is onderbroken. Je video is niet gestart.':error.message||'Deze video uit Claude kon niet worden geopend.');}
    }
    finally { if(quoteWork===work){quoteWork=null;if(!disposed&&bindingCurrent(work.binding))setActive(false);else active=false;} }
  }
  async function recoverGeneration({resumeWorkflow=true,fromHistory=false}={}) {
    if(active||suspended||!lifecycleCurrent())return;const intent=beginWorkflowIntent();setActive(true);el('checkGeneration').disabled=true;
    try {
      let id=window.rigScopedStorage.getItem('rig-generation-job');
      if(!id){const raw=window.rigScopedStorage.getItem('rig-generation-pending');if(!raw){note('Er is geen eerdere opdracht om te controleren.');return;}let entry;try{entry=JSON.parse(raw)}catch{throw new Error('De opgeslagen opdracht kan niet worden gelezen.')}
        if(!/^[A-Za-z0-9_-]{1,100}$/.test(entry.quoteId||'')||!/^[A-Za-z0-9_-]{1,100}$/.test(entry.idempotencyKey||''))throw new Error('De opgeslagen opdracht kan niet worden gelezen.');
        const data=await call(`/api/generation-intents/${encodeURIComponent(entry.idempotencyKey)}/reconcile`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({quoteId:entry.quoteId}),signal:intent.abort.signal});
        if(!intent.current())return;
        if(data.state==='canceled'){window.rigScopedStorage.removeItem('rig-generation-pending');el('checkGeneration').hidden=true;note('De opdracht is niet gestart. Je kunt opnieuw beginnen.');document.dispatchEvent(new CustomEvent('rig-generation-not-started'));return;}
        if(!/^[A-Za-z0-9_-]{1,100}$/.test(data.id||''))throw new Error('De opdrachtstatus is onbekend.');id=data.id;window.rigScopedStorage.setItem('rig-generation-job',id);window.rigScopedStorage.removeItem('rig-generation-pending');document.dispatchEvent(new CustomEvent('rig-generation-accepted',{detail:{id}}));}
      if(!/^[A-Za-z0-9_-]{1,100}$/.test(id||''))throw Error('De opgeslagen opdracht kan niet worden gelezen.');
      if(intent.current()){showTracking();await follow(id,intent,{resumeWorkflow,fromHistory});}
    }catch(error){if(intent.current())note(`${error.message || 'De opdrachtstatus is onbekend.'} Start geen nieuwe opdracht voordat dit is opgelost.`)}finally{if(!disposed&&bindingCurrent(intent.binding)){refreshBalance();setActive(false);el('checkGeneration').disabled=false;}else active=false;}
  }
  async function confirm() {
    if(active||suspended||!lifecycleCurrent()||!quote)return;
    if(invitation()?.remainingAttempts===0){note('Je videopogingen zijn gebruikt. Je bestaande video’s blijven beschikbaar.');el('confirmGeneration').hidden=true;return;}
    if(quoteStale()){note('Je keuze is gewijzigd. Druk opnieuw op Maak mijn video.');el('confirmGeneration').hidden=true;return;}
    const intent=beginWorkflowIntent();setActive(true);el('confirmGeneration').disabled=true;
    const current=quote,requestId=current.idempotencyKey??crypto.randomUUID(),ownFal=current.funding==='owner-provider';
    const binding={request:window.rigRequest,active:window.rigSessionActive,storage:window.rigScopedStorage};
    const sessionCurrent=()=>!disposed&&window.rigRequest===binding.request&&window.rigSessionActive===binding.active&&window.rigScopedStorage===binding.storage&&typeof binding.active==='function'&&binding.active()===true;
    const quoteCurrent=()=>quote===current&&mediaCurrent(current)&&current.funding===window.rigVideoFunding;
    const payload={quoteId:current.id,idempotencyKey:requestId,...(current.transferPolicy===falTransferPolicy?{transferConsent:falTransferPolicy}:{})};let verification=null,submitted=false;
    const attempt={quote:current,submitted:false,interrupted:false};confirmation=attempt;
    try {
      if(ownFal||current.funding==='credits'){
        if(!sessionCurrent())return;
        attempt.verifier=ownFal?window.rigOwnerVerification:window.rigCustomerVerification;
        if(typeof attempt.verifier?.prepare!=='function')throw new Error('Vernieuw RIG om deze video veilig met je passkey te bevestigen.');
        note(ownFal?'Bevestig het gebruik van je eigen Fal-tegoed op je apparaat.':'Bevestig met Face ID, je vingerafdruk of schermcode.');ownerVerifying=true;
        try{verification=await attempt.verifier.prepare(ownFal?'owner-generation':'customer-generation',payload);}finally{if(confirmation===attempt)ownerVerifying=false;}
        if(!sessionCurrent()||!intent.current())return;
        if(!quoteCurrent()){quote=null;note('Je keuze is gewijzigd. Druk opnieuw op Maak mijn video.');el('confirmGeneration').hidden=true;return;}
        if(!verification)throw new Error('De beveiligingscontrole is niet afgerond. De video is niet gestart.');
      }
      if(!intent.current())return;
      binding.storage.setItem('rig-generation-pending',JSON.stringify({quoteId:current.id,idempotencyKey:requestId}));el('confirmGeneration').hidden=true;el('checkGeneration').hidden=false;document.dispatchEvent(new CustomEvent('rig-generation-intent',{detail:{quoteId:current.id}}));quote=null;submitted=true;attempt.submitted=true;
      note('Je video wordt gestart…');
      const data=await call('/api/generations',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...payload,...(current.approvalToken?{approvalToken:current.approvalToken}:{}),...(verification?{verification}:{})})});
      if(!sessionCurrent())return;
      refreshBalance();
      if(!/^[A-Za-z0-9_-]{1,100}$/.test(data.id||''))throw new Error('De opdrachtstatus is onbekend.');
      if(data.state==='failed'&&failureFinalized(data)){window.rigScopedStorage.removeItem('rig-generation-pending');el('confirmGeneration').hidden=true;el('checkGeneration').hidden=true;note(providerFailureMessage(data)||'Je bestanden konden niet worden voorbereid. Je krijgt je video terug.');document.dispatchEvent(new CustomEvent('rig-generation-failed',{detail:{id:data.id}}));return;}
      document.dispatchEvent(new CustomEvent('rig-generation-accepted',{detail:{id:data.id,fromCurrent:true}}));window.rigScopedStorage.setItem('rig-generation-job',data.id);window.rigScopedStorage.removeItem('rig-generation-pending');recentId=data.id;el('recentVideo').hidden=false;el('confirmGeneration').hidden=true;el('checkGeneration').hidden=false;
      if(intent.current())await follow(data.id,intent);
    } catch(error) {
      if(!sessionCurrent()||!intent.current()&&!attempt.submitted)return;
      if(!submitted){
        const reusable=quoteCurrent();if(!reusable)quote=null;
        note(reusable?(error.message||'De bevestiging is geannuleerd. De video is niet gestart.'):'Je keuze is gewijzigd. Druk opnieuw op Maak mijn video.');el('confirmGeneration').hidden=!reusable;el('checkGeneration').hidden=true;return;
      }
      const clearPending=()=>{let pending;try{pending=JSON.parse(binding.storage.getItem('rig-generation-pending'));}catch{}if(pending?.quoteId===current.id&&pending.idempotencyKey===requestId)binding.storage.removeItem('rig-generation-pending');};
      if(current.funding==='credits'&&error.status===428&&['security_setup_required','step_up_required','verification_invalid','verification_expired'].includes(error.code)){
        clearPending();
        const reusable=mediaCurrent(current)&&current.funding===window.rigVideoFunding;
        quote=reusable?current:null;note(error.message);el('confirmGeneration').hidden=!reusable;el('checkGeneration').hidden=true;window.rigCustomerVerification?.mount?.(el('quoteDialog'));document.dispatchEvent(new CustomEvent('rig-generation-not-started'));return;
      }
      if([400,409].includes(error.status)&&['subject_rejected','reference_photo_previously_rejected','generation_capacity','provider_limit_exceeded'].includes(error.code)&&(error.generationStarted===false||error.code==='provider_limit_exceeded')){
        clearPending();
        note(error.code==='subject_rejected'||error.code==='reference_photo_previously_rejected'?'Deze video is niet gestart: de videodienst herkende geen geschikte persoon op je foto. Kies een andere foto.':capacityMessage);el('confirmGeneration').hidden=true;el('checkGeneration').hidden=true;document.dispatchEvent(new CustomEvent('rig-generation-not-started'));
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
      // Jobs started before the fixed flow can still need their local step.
      if(data.workflowVersion==='rig-workflow-v2'&&['awaiting_client_processing','ready_to_advance'].includes(data.state)){
        if(!intent||!resumeWorkflow){note('De lokale tussenstap staat klaar. Klik op Controleer opdracht om je bestaande video verder te verwerken.');el('checkGeneration').hidden=false;return;}
        const module=await loadCleanupModule();if(!intent.current())return;
        if(!module.cleanupSupported(window)){note('Deze browser kan de lokale tussenstap niet uitvoeren. Open je bestaande opdracht in een ondersteunde browser.');el('checkGeneration').hidden=false;return;}
        note('Je video wordt lokaal gecombineerd. Houd RIG open.');
        await module.resumeClientProcessing({jobId:id,getBinding,signal:intent.abort.signal,isCurrent:intent.current,onProgress:progress=>{if(intent.current())note(progress.stage==='approval'?'Controleer de samengestelde video en bevestig die op je apparaat.':progress.stage==='advance'?'Je bestaande opdracht gaat verder…':'Je video wordt lokaal gecombineerd…');}});
        if(!intent.current())return;
        continue;
      }
      if(data.state==='completed') {
        const expected=`/api/generations/${id}/video`;if(data.videoPath!==expected)throw new Error('Het resultaat kon niet veilig worden geopend.');
        const videoUrl=await window.rigOpenVideo(expected);
        if(intent&&!intent.current()){URL.revokeObjectURL(videoUrl);return;}
        if(!lifecycleCurrent())throw new Error('De aanmelding is beëindigd.');
        const video=el('resultVideo');video.src=videoUrl;video.hidden=false;el('resultEmpty').hidden=true;el('export').href=videoUrl;el('export').download='RIG-video.mp4';el('export').hidden=false;
        // Keep the recovery handle until this exact account/intent can publish the result.
        if(window.rigScopedStorage.getItem('rig-generation-job')===id)window.rigScopedStorage.removeItem('rig-generation-job');
        const recovery=!!window.rigScopedStorage.getItem('rig-generation-job')||!!window.rigScopedStorage.getItem('rig-generation-pending');el('checkGeneration').hidden=!recovery;
        note(recovery?'Je eerdere video is klaar. Controleer de status van je nieuwe opdracht.':'Je video is klaar.');
        if(!recovery&&el('quoteDialog').open)el('quoteDialog').close();
        el('status').textContent='Je video is klaar. Bewaar of deel hem.';
        document.dispatchEvent(new CustomEvent('rig-generation-completed',{detail:{id,popup:!recovery,fromHistory}}));return;
      }
      if(data.state==='failed'){
        document.dispatchEvent(new CustomEvent('rig-generation-failed',{detail:{id}}));
        const providerMessage=providerFailureMessage(data),finalized=failureFinalized(data);
        if(finalized)refreshBalance();
        if(finalized&&window.rigScopedStorage.getItem('rig-generation-job')===id)window.rigScopedStorage.removeItem('rig-generation-job');
        el('checkGeneration').hidden=finalized&&!window.rigScopedStorage.getItem('rig-generation-job')&&!window.rigScopedStorage.getItem('rig-generation-pending');
        const message=providerMessage||(finalized?'De video kon niet worden gemaakt. Je krijgt je video terug.':'De video kon niet worden gemaakt. Je tegoed wordt gecontroleerd.');
        note(message);el('status').textContent=message;return;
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
    if(recentState!=='completed'&&!bindRecovery(recentId)){note('Er staat al een andere aanvraag open. Controleer eerst de status van die aanvraag.');el('checkGeneration').hidden=false;return;}
    const intent=beginWorkflowIntent();setActive(true);
    try{await follow(recentId,intent,{resumeWorkflow:false,fromHistory:true});}catch{if(intent.current())note('Je video is momenteel niet beschikbaar.');}finally{if(bindingCurrent(intent.binding))setActive(false);else active=false;}
  });
  for(const event of ['rig-generation-accepted','rig-generation-failed','rig-generation-completed'])on(document,event,refreshInvitation);
  on(document,'rig-video-availability',()=>{boundedSession=boundedSession||!!invitation();});
  on(window,'focus',refreshInvitation);on(window,'pageshow',refreshInvitation);on(document,'visibilitychange',()=>{if(document.visibilityState==='visible')refreshInvitation();});
  discoverRecent();
  on(el('resultVideo'),'error',()=>{el('resultVideo').hidden=true;el('resultEmpty').hidden=false;el('export').hidden=true;el('status').textContent='Het resultaat kon niet worden geladen. Probeer later opnieuw.';});
  if(window.rigScopedStorage.getItem('rig-generation-pending')||window.rigScopedStorage.getItem('rig-generation-job')){showTracking();note('Een eerdere opdracht is nog niet afgerond. Controleer de status voordat je een nieuwe start.');}
  on(document,'rig-prepared-change',()=>{if(ownerVerifying)confirmation?.verifier?.cancel?.();quote=null;el('confirmGeneration').hidden=true;});
  on(document,'rig-generation-mode-change',()=>{if(ownerVerifying)confirmation?.verifier?.cancel?.();});
  on(document,'rig-prepared-ready',async()=>{
    if(active)return;setActive(true);let ready=false;
    try {
      if(window.rigScopedStorage.getItem('rig-generation-pending')||window.rigScopedStorage.getItem('rig-generation-job')){el('quoteDialog').showModal();note('Een eerdere opdracht wordt nog gecontroleerd.');el('checkGeneration').hidden=false;return;}
      const data=await call('/api/generations/recent');
      if(data.job && ['submitting','queued','processing','awaiting_client_processing','ready_to_advance','unknown','needs_review'].includes(data.job.state)){
        if(!/^[A-Za-z0-9_-]{1,100}$/.test(data.job.id||''))throw new Error('De vorige opdracht kon niet worden gecontroleerd.');
        window.rigScopedStorage.setItem('rig-generation-job',data.job.id);el('quoteDialog').showModal();note('Er loopt al een opdracht. Controleer eerst de status.');el('checkGeneration').hidden=false;return;
      }
      ready=true;
    } catch(error) {el('quoteDialog').showModal();note(error.message||'Een eerdere opdracht kon niet worden gecontroleerd.');el('checkGeneration').hidden=true;}
    finally {setActive(false);}
    if(ready)await getQuote();
  });
  on(el('quoteDialog'),'close',()=>{stopWorkflowIntent();confirmation?.verifier?.cancel?.();});on(el('quoteDialog'),'cancel',()=>{stopWorkflowIntent();confirmation?.verifier?.cancel?.();});on(el('closeQuote'),'click',()=>{stopWorkflowIntent();if(ownerVerifying)confirmation?.verifier?.cancel?.();el('quoteDialog').close();});on(el('confirmGeneration'),'click',confirm);on(el('checkGeneration'),'click',recoverGeneration);
  on(window,'hashchange',()=>{const id=takeClaudeQuote();if(id)void openClaudeQuote(id);});
  {const id=takeClaudeQuote();if(id)void openClaudeQuote(id);}
  window.rigGenerationInstance=Object.freeze({current:lifecycleCurrent,stop:stopInstance,restore:()=>{if(lifecycleCurrent())showTracking();}});
})();
