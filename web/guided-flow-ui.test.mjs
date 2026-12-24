// Fixed-product customer flow: Start -> Choose -> Confirm -> Result.
// Customers count videos (250 credit cents each); the server's flat quote is
// still created and confirmed, but no euro or per-second price is shown.
import test from 'node:test';
import assert from 'node:assert/strict';
import {FIXED_PRODUCTS} from './fixed-products.mjs';
import {failureMessage} from './generation-failure.mjs';
import {renderStudioSocialLogin} from './social-login-ui.mjs';
import {fixedFlow,settle,source} from './fixed-flow-ui-test-helper.mjs';

const PHOTO_PROMPT=/^Laat de persoon op mijn foto/;

test('the frontend products mirror the server fixed products',async()=>{
 const f=await fixedFlow();
 try{
  for(const [quality,product] of Object.entries(FIXED_PRODUCTS)){
   assert.equal(f.w.rigFixedProducts[quality].priceCents,product.priceCents,quality);
   assert.equal(f.w.rigFixedProducts[quality].maxSeconds,product.maxSeconds,quality);
  }
  assert.deepEqual(Object.keys(f.w.rigFixedProducts).sort(),Object.keys(FIXED_PRODUCTS).sort());
  assert.equal(f.w.rigVideoUnitCents,250);
 }finally{f.close();}
});

test('the start screen asks for one photo and one video and only then continues',async()=>{
 const f=await fixedFlow();
 try{
  assert.ok(f.showing('start'));assert.equal(f.el('flowNavigation').hidden,true);
  assert.match(f.el('startTitle').textContent,/Zet je foto in beweging/);
  assert.match(f.view('start').textContent,/Eén foto \+ één video = jouw nieuwe video\./);
  assert.match(f.el('personChoose').textContent,/Kies foto/);assert.match(f.el('motionChoose').textContent,/Kies video/);
  assert.equal(f.el('prepare').disabled,true);
  f.file('personInput','photo.jpg','image/jpeg');await settle(()=>!f.el('personFrame').hidden);
  assert.equal(f.el('prepare').disabled,true,'a video is still missing');
  f.file('motionInput','dance.mp4','video/mp4');f.fire(f.el('motionVideo'),'loadedmetadata');
  await settle(()=>!f.el('prepare').disabled);
  f.next();assert.ok(f.showing('choose'));assert.equal(f.el('flowStep').textContent,'Stap 2 van 3');
  f.el('flowBack').click();assert.ok(f.showing('start'));
 }finally{f.close();}
});

test('wrong file types and too short videos are refused with a clear Dutch message',async()=>{
 const f=await fixedFlow({video:{duration:2,width:1280,height:720}});
 try{
  f.file('personInput','notes.html','text/html');assert.match(f.el('status').textContent,/JPG-, PNG- of WebP-foto/);
  f.file('motionInput','clip.gif','image/gif');assert.match(f.el('status').textContent,/MP4-, MOV- of WebM-video/);
  f.file('personInput','photo.jpg','image/jpeg');f.file('motionInput','short.mp4','video/mp4');f.fire(f.el('motionVideo'),'loadedmetadata');
  await settle(()=>/minstens 3 seconden/.test(f.el('status').textContent));assert.equal(f.el('prepare').disabled,true);
 }finally{f.close();}
});

test('the header balance chip counts whole videos and opens the buy sheet',async()=>{
 for(const [cents,label] of [[1250,"5 video's"],[250,'1 video'],[499,'1 video'],[0,"0 video's"]]){
  const f=await fixedFlow({payments:true,balance:cents});
  try{
   await settle(()=>f.el('creditsButton').textContent.includes('video'));
   assert.equal(f.el('creditsButton').textContent.trim(),label);
   assert.equal(f.w.rigBalanceCents,cents);
   assert.doesNotMatch(f.el('creditsButton').textContent,/€|EUR|,\d\d/);
   f.el('creditsButton').click();await settle(()=>f.el('creditsDialog').open&&f.el('packageList').children.length===3);
   assert.match(f.el('creditsTitle').textContent,/Koop video's/);
   assert.deepEqual([...f.el('packageList').children].map(node=>node.textContent.replace(/\s+/g,' ').trim()),["2 video's · € 5,00","4 video's · € 10,00","10 video's · € 25,00"]);
   assert.match(f.el('creditsRefundNote').textContent,/Mislukt de video door ons, dan krijg je je video terug\./);
  }finally{f.close();}
 }
});

test('the quality slider is only for “Op je foto” and switches the cost between 1 and 2 videos',async()=>{
 const f=await fixedFlow();
 try{
  await f.pick();f.next();
  assert.equal(f.el('motionModeButton').getAttribute('aria-checked'),'true');
  assert.equal(f.el('qualityControl').hidden,false);assert.equal(f.el('qualitySlider').value,'0');
  assert.equal(f.el('qualityCost').textContent,'Standaard · kost 1 video');assert.equal(f.w.rigGenerationQuality(),'photo-standard');
  f.slider(1);assert.equal(f.el('qualityCost').textContent,"Pro · kost 2 video's");assert.equal(f.w.rigGenerationQuality(),'photo-pro');assert.equal(f.el('qualitySlider').getAttribute('aria-valuetext'),'Pro');
  f.slider(0);assert.equal(f.el('qualityCost').textContent,'Standaard · kost 1 video');assert.equal(f.w.rigGenerationQuality(),'photo-standard');
  f.el('editModeButton').click();assert.equal(f.el('qualityControl').hidden,true);assert.equal(f.w.rigGenerationQuality(),'video-swap');
  await settle(()=>!f.el('prepare').disabled);f.next();
  assert.equal(f.el('summaryMode').textContent,'In de video');assert.equal(f.el('summaryQualityRow').hidden,true);assert.equal(f.el('confirmCost').textContent,"Kost: 2 video's");
  f.el('flowBack').click();f.el('motionModeButton').click();f.slider(1);f.next();
  assert.equal(f.el('summaryMode').textContent,'Op je foto');assert.equal(f.el('summaryQuality').textContent,'Pro');assert.equal(f.el('confirmCost').textContent,"Kost: 2 video's");
  f.el('flowBack').click();f.slider(0);f.next();assert.equal(f.el('confirmCost').textContent,'Kost: 1 video');
 }finally{f.close();}
});

test('the trimmer maximum follows the chosen product: 9 s standard, 10 s pro and 10 s in the video',async()=>{
 const f=await fixedFlow({video:{duration:30,width:1280,height:720}});
 try{
  await f.pick();f.next();
  const length=()=>Number(f.el('flowClipEnd').value)-Number(f.el('flowClipStart').value);
  assert.equal(length(),9);assert.match(f.el('clipHint').textContent,/Van 3 tot 9 seconden\./);
  f.el('flowClipEnd').value='25';f.fire(f.el('flowClipEnd'),'input');assert.equal(length(),9,'standard stays at 9 seconds');
  f.slider(1);assert.match(f.el('clipHint').textContent,/Van 3 tot 10 seconden\./);
  f.el('flowClipEnd').value='25';f.fire(f.el('flowClipEnd'),'input');assert.equal(length(),10);
  f.slider(0);assert.equal(length(),9,'returning to standard shortens the fragment');
  f.el('editModeButton').click();assert.match(f.el('clipHint').textContent,/Van 3 tot 10 seconden\./);
  f.el('flowClipEnd').value='25';f.fire(f.el('flowClipEnd'),'input');assert.equal(length(),10);
  f.el('flowClipEnd').value='1';f.fire(f.el('flowClipEnd'),'input');assert.equal(length(),3,'the minimum is three seconds');
 }finally{f.close();}
});

test('a short source caps the fragment at its own length',async()=>{
 const f=await fixedFlow({video:{duration:5.4,width:1280,height:720}});
 try{
  await f.pick();f.next();
  assert.equal(Number(f.el('flowClipEnd').value)-Number(f.el('flowClipStart').value),5);
  f.el('flowClipEnd').value='9';f.fire(f.el('flowClipEnd'),'input');
  assert.equal(Number(f.el('flowClipEnd').value)-Number(f.el('flowClipStart').value),5);
 }finally{f.close();}
});

for(const [tier,quality,videos] of [['standard','photo-standard','1 video'],['pro','photo-pro',"2 video's"]]){
 test(`“Op je foto” ${tier} sends one ${quality} request with the motion prompt and starts after one confirmation`,async()=>{
  const f=await fixedFlow({payments:true});
  try{
   await f.quote({tier});
   assert.equal(f.quotes.length,1);
   const request=f.quotes[0];
   assert.deepEqual(Object.keys(request).sort(),['angleIds','faceId','imageId','keepSound','prompt','quality','steadyCamera','videoId']);
   assert.equal(request.quality,quality);assert.equal(request.faceId,null);assert.deepEqual(request.angleIds,[]);assert.equal(request.steadyCamera,false);assert.match(request.prompt,PHOTO_PROMPT);
   assert.equal(Object.hasOwn(request,'transferPolicy'),false);
   const video=f.uploads.find(upload=>upload.kind==='video');assert.equal(video.headers['X-Rig-Duration-Seconds'],tier==='pro'?'10':'9');
   assert.equal(f.prepared[0].options.maxDuration,15);
   assert.equal(f.el('quoteMessage').textContent,`Kost: ${videos}. Je hebt nog 5 video's. Mislukt de video door ons, dan krijg je je video terug.`);
   assert.equal(f.el('confirmGeneration').textContent,'Start mijn video');assert.equal(f.starts.length,0,'a quote never starts a video by itself');
   f.el('confirmGeneration').click();await settle(()=>f.showing('result')&&!f.el('resultVideo').hidden);
   assert.equal(f.starts.length,1);assert.equal(f.starts[0].quoteId,'quote-1');assert.equal(Object.hasOwn(f.starts[0],'transferConsent'),false);
   assert.equal(f.el('resultTitle').textContent,'Je video is klaar');assert.equal(f.el('export').hidden,false);
  }finally{f.close();}
 });
}

test('the flow never shows a euro or per-second price before the result',async()=>{
 const f=await fixedFlow({payments:true});
 const texts=[];
 try{
  await f.pick();texts.push(f.flowText());f.next();texts.push(f.flowText());f.slider(1);texts.push(f.flowText());f.next();texts.push(f.flowText());
  f.consent();f.next();await settle(()=>!f.el('confirmGeneration').hidden);texts.push(f.flowText().replace(f.el('creditsDialog').textContent,''));
  for(const text of texts){assert.doesNotMatch(text,/€|EUR|per seconde|\/\s*s(ec)?\b|prijs berekenen|Bekijk de prijs|Bereken de prijs|proefje/i);}
  assert.equal(f.calls.some(([path])=>path.startsWith('/api/estimate')),false,'no price estimate is requested');
 }finally{f.close();}
});

test('a balance below the product price changes the confirm button into “Koop video\'s” and opens the buy sheet',async()=>{
 const f=await fixedFlow({payments:true,balance:250});
 try{
  await settle(()=>f.w.rigBalanceCents===250);
  await f.toConfirm({tier:'pro'});
  assert.equal(f.el('prepare').textContent,"Koop video's");assert.equal(f.el('prepare').dataset.action,'buy');
  f.next();await settle(()=>f.el('creditsDialog').open&&f.el('packageList').children.length>0);
  assert.equal(f.quotes.length,0);assert.equal(f.prepared.length,0,'no media is prepared before buying');
  f.el('creditsDialog').close();f.el('flowBack').click();f.slider(0);f.next();
  assert.equal(f.el('prepare').textContent,'Maak mijn video',"one video still pays for standard");
 }finally{f.close();}
});

test('a server balance that turns out too low after the quote closes the quote and opens the buy sheet',async()=>{
 const f=await fixedFlow({payments:true,balance:1250});
 try{
  await settle(()=>f.w.rigBalanceCents===1250);
  f.balance=250;
  await f.quote({tier:'pro'});
  await settle(()=>f.el('creditsDialog').open);
  assert.equal(f.el('quoteDialog').open,false);assert.equal(f.el('confirmGeneration').hidden,true);assert.equal(f.starts.length,0);
 }finally{f.close();}
});

test('an insufficient-credits quote refusal opens the buy sheet instead of an error',async()=>{
 const f=await fixedFlow({payments:true,quoteResponse:()=>Response.json({error:'Onvoldoende tegoed.',code:'insufficient_credits'},{status:402})});
 try{
  await f.quote();await settle(()=>f.el('creditsDialog').open);
  assert.equal(f.starts.length,0);assert.match(f.el('quoteMessage').textContent,/niet genoeg video's/);
 }finally{f.close();}
});

test('the confirm screen requires privacy consent before preparing anything',async()=>{
 const f=await fixedFlow();
 try{
  await f.toConfirm();f.consent(false);
  assert.equal(f.el('prepare').disabled,true);assert.equal(f.el('prepare').textContent,'Maak mijn video');
  assert.equal(f.el('confirmPhoto').tagName,'CANVAS');assert.equal(f.el('confirmVideo').tagName,'CANVAS');
  assert.match(f.view('confirm').querySelector('a[href="/privacy"]')?.textContent??'',/privacy/i);
  f.consent(true);assert.equal(f.el('prepare').disabled,false);
 }finally{f.close();}
});

for(const [status,code] of [[409,'generation_capacity'],[400,'provider_limit_exceeded']]){
 test(`a ${code} refusal shows the shorter-fragment advice and returns to the confirmation`,async()=>{
  const f=await fixedFlow({generationResponse:()=>Response.json({error:'raw provider detail',code,generationStarted:false},{status})});
  try{
   await f.quote();f.el('confirmGeneration').click();
   await settle(()=>/Kies een korter fragment/.test(f.el('quoteMessage').textContent)&&!f.w.rigGenerationBusy());
   assert.equal(f.el('quoteMessage').textContent,'Deze video kan nu niet gemaakt worden. Kies een korter fragment of probeer later opnieuw.');
   assert.equal(f.storage.has('rig-generation-pending'),false);assert.ok(f.showing('confirm'));assert.doesNotMatch(f.el('quoteMessage').textContent,/raw provider/);
  }finally{f.close();}
 });
}

test('capacity refusals at quote time use the same advice',async()=>{
 const f=await fixedFlow({quoteResponse:()=>Response.json({error:'Te lang voor de videodienst.',code:'provider_limit_exceeded'},{status:400})});
 try{await f.quote();assert.equal(f.el('quoteMessage').textContent,'Deze video kan nu niet gemaakt worden. Kies een korter fragment of probeer later opnieuw.');assert.equal(f.el('confirmGeneration').hidden,true);}finally{f.close();}
});

test('a fixed_duration refusal shows the server explanation',async()=>{
 const f=await fixedFlow({quoteResponse:()=>Response.json({error:'Dit fragment mag maximaal 9 seconden duren.',code:'fixed_duration',maxDurationSeconds:9},{status:400})});
 try{await f.quote();assert.equal(f.el('quoteMessage').textContent,'Dit fragment mag maximaal 9 seconden duren.');assert.equal(f.starts.length,0);}finally{f.close();}
});

test('photos outside 340–3850 px or aspect 0.4–2.5 get a clear message before any upload',async()=>{
 for(const [image,message] of [[{width:4000,height:1000},/te breed of te hoog/],[{width:300,height:300},/minstens 340 × 340/]]){
  const f=await fixedFlow({image});
  try{
   f.file('personInput','photo.jpg','image/jpeg');await new Promise(resolve=>setTimeout(resolve,10));
   if(image.width<340){assert.match(f.el('status').textContent,message);assert.equal(f.el('personFrame').hidden,true);continue;}
   await f.toConfirm();f.next();await settle(()=>f.el('confirmStatus').textContent!=='');
   assert.match(f.el('confirmStatus').textContent,message);assert.equal(f.uploads.length,0);assert.equal(f.quotes.length,0);
  }finally{f.close();}
 }
});

test('the result offers save and “Nog eentje” starts a fresh draft without old consent',async()=>{
 const f=await fixedFlow();
 try{
  await f.complete();
  assert.equal(f.el('newVideo').hidden,false);assert.match(f.el('newVideo').textContent,/Nog eentje/);
  assert.equal(f.el('export').download,'RIG-video.mp4');
  f.el('newVideo').click();assert.ok(f.showing('start'));assert.equal(f.el('privacyConsent').checked,false);assert.equal(f.w.rigPreparedMedia(),null);
 }finally{f.close();}
});

test('a failed video reports the refund in videos',async()=>{
 const f=await fixedFlow({statusResponse:id=>({id,state:'failed',refundConfirmed:true})});
 try{
  await f.quote();f.el('confirmGeneration').click();
  await settle(()=>f.el('resultTitle').textContent==='Je video is niet gelukt'&&!f.w.rigGenerationBusy());
  assert.match(f.el('quoteMessage').textContent,/Je krijgt je video terug\./);
 }finally{f.close();}
});

const timeoutJob={id:'job-1',state:'failed',failureCode:'provider_timeout',refundConfirmed:true};
for(const [language,refund] of [
 ['nl','Je RIG-tegoed is teruggezet.'],
 ['en','Your RIG credits have been restored.'],
 ['fr','Vos crédits RIG ont été rétablis.']
])test(`a provider timeout shows the public reason and restored balance, also in history (${language})`,async()=>{
 const html=renderStudioSocialLogin(source('index.html'),{providers:['google'],language});
 const message=failureMessage('provider_timeout')[language]+' '+refund;
 const f=await fixedFlow({html,payments:true,balance:500,statusResponse:()=>{
  f.balance=500;
  return {...timeoutJob,failureReason:{nl:'Private provider diagnostic'}};
 }});
 try{
  await f.quote({tier:'pro'});f.el('confirmGeneration').click();
  await settle(()=>f.starts.length===1&&!f.w.rigGenerationBusy()&&f.w.rigBalanceCents===500);
  for(const reopen of [false,true]){
   if(reopen){f.el('closeQuote').click();f.el('recentVideo').click();await settle(()=>!f.w.rigGenerationBusy());}
   assert.ok(f.el('quoteDialog').open&&f.showing('result'));
   assert.equal(f.el('quoteMessage').textContent,message);assert.equal(f.el('status').textContent,message);
   assert.equal(f.el('creditsButton').textContent,"2 video's");
   assert.ok(f.el('checkGeneration').hidden&&f.el('confirmGeneration').hidden&&f.el('resultVideo').hidden);
   assert.equal(f.storage.has('rig-generation-job'),false);assert.equal(f.storage.has('rig-generation-pending'),false);
   assert.equal(f.el('newVideo').disabled,false);assert.equal(f.starts.length,1);
  }
 }finally{f.close();}
});

test('a refunded timeout discovered after a reload closes only the matching job and stays closed',async()=>{
 for(const saved of ['job-1',null,'job-2']){
  const storage=new Map(saved?[['rig-generation-job',saved]]:[]);
  const f=await fixedFlow({storage,recentJob:timeoutJob});
  try{
   await settle(()=>!f.el('recentVideo').hidden);
   assert.equal(storage.get('rig-generation-job'),saved==='job-2'?saved:undefined);
   if(saved==='job-1'){
    assert.ok(f.el('quoteDialog').open&&f.el('checkGeneration').hidden);
    assert.match(f.el('quoteMessage').textContent,/tijd verstreken.*tegoed is teruggezet/);
    assert.equal(f.el('newVideo').disabled,false);
   }else if(!saved)assert.ok(f.showing('start')&&!f.el('quoteDialog').open);
   else assert.doesNotMatch(f.el('quoteMessage').textContent,/teruggezet/);
   assert.equal(f.starts.length,0);
  }finally{f.close();}
 }
});

test('a timeout without refund proof keeps the same job available for a recheck',async()=>{
 let confirmed=false;
 const f=await fixedFlow({statusResponse:()=>({...timeoutJob,refundConfirmed:confirmed||'true'})});
 try{
  await f.quote();f.el('confirmGeneration').click();
  await settle(()=>f.starts.length===1&&!f.w.rigGenerationBusy());
  assert.match(f.el('quoteMessage').textContent,/tijd verstreken.*tegoed wordt nog gecontroleerd/);
  assert.equal(f.storage.get('rig-generation-job'),timeoutJob.id);assert.equal(f.el('checkGeneration').hidden,false);
  confirmed=true;f.el('checkGeneration').click();await settle(()=>!f.w.rigGenerationBusy());
  assert.match(f.el('quoteMessage').textContent,/tegoed is teruggezet/);
  assert.equal(f.storage.has('rig-generation-job'),false);assert.equal(f.starts.length,1);
 }finally{f.close();}
});

test('a timeout already finalized at submission leaves no stale processing message',async()=>{
 const f=await fixedFlow({generationResponse:()=>Response.json(timeoutJob)});
 try{
  await f.quote();f.el('confirmGeneration').click();
  await settle(()=>f.starts.length===1&&!f.w.rigGenerationBusy());
  f.el('closeQuote').click();
  assert.match(f.el('status').textContent,/tijd verstreken.*tegoed is teruggezet/);
  assert.equal(f.el('recentVideo').hidden,false);assert.equal(f.el('newVideo').disabled,false);
  assert.equal(f.calls.some(([path])=>path==='/api/generations/job-1'),false);
 }finally{f.close();}
});

test('a timeout on the owner’s own Fal account makes no RIG refund claim',async()=>{
 const job={...timeoutJob,funding:'owner-provider',finalizationConfirmed:true};
 const f=await fixedFlow({funding:job.funding,recentJob:job,storage:new Map([['rig-generation-job',job.id]])});
 try{
  await settle(()=>!f.el('recentVideo').hidden);
  assert.match(f.el('quoteMessage').textContent,/tijd verstreken.*afgesloten.*fal\.ai/);
  assert.doesNotMatch(f.el('quoteMessage').textContent,/tegoed|teruggezet/i);
  assert.equal(f.storage.has('rig-generation-job'),false);
 }finally{f.close();}
});

test('removed customer features are absent from the page and scripts',async()=>{
 const html=source('index.html'),scripts=['app.js','flow.js','generation-ui.js'].map(source).join('\n');
 for(const id of ['briefDialog','uploadDialog','preparedDialog','tryShortVideo','providerEstimate','settingsDialog','faceInput','angleInput','pairSourceA','pairSourceB','cleanupMask','duration'])assert.doesNotMatch(html,new RegExp(`id="${id}"`),id);
 assert.doesNotMatch(html+scripts,/Bekijk de prijs|Bereken de prijs|proefje|Meer opties|Bron A|Bron B|\/api\/estimate\/fal/i);
 const f=await fixedFlow();
 try{assert.equal(f.d.querySelectorAll('[data-flow-screen]').length,4);assert.deepEqual([...f.d.querySelectorAll('[data-flow-screen]')].map(node=>node.dataset.flowScreen),['start','choose','confirm','result']);}finally{f.close();}
});

test('an open earlier job shows its progress and blocks another video',async()=>{
 const storage=new Map([['rig-generation-job','job-7']]);
 const f=await fixedFlow({storage,statusResponse:id=>({id,state:'processing'})});
 try{
  await settle(()=>f.el('quoteDialog').open&&f.showing('result'));
  assert.equal(f.el('checkGeneration').hidden,false);assert.equal(f.el('resultTitle').textContent,'Je video wordt gemaakt');
  assert.equal(f.el('newVideo').hidden,true);assert.equal(f.w.rigNewDraft(),false,'no new draft while a job is open');
 }finally{f.close();}
});
