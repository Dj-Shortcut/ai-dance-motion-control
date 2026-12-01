// Run with a local Chrome/Chromium, ffmpeg and ffprobe. The mock transport and
// browser network policy confine this release check to the loopback interface.
import assert from 'node:assert/strict';
import {mkdir,mkdtemp,readFile,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createServer} from 'node:http';
import {spawn,execFileSync} from 'node:child_process';
import {once} from 'node:events';
import {build} from 'esbuild';
import {referenceAdapter} from '../reference-model-adapters.mjs';
import {referenceModelCandidates, selectReferenceModel} from '../reference-model-selection.mjs';

const temporary=await mkdtemp(join(tmpdir(),'rig-pair-browser-'));
const frontend=new URL('../frontend/multiuser/',import.meta.url);
const chrome=process.env.CHROME_BIN??(process.platform==='darwin'?'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome':'chromium');
let browser,server,diagnostic='';
try{
 for(const [id,frequency,dimensions,seconds] of [['A',440,'720x720',29],['B',880,'960x720',17],['small-scene',880,'640x360',14]]){
  execFileSync('ffmpeg',['-hide_banner','-loglevel','error','-f','lavfi','-i','testsrc2=size='+dimensions+':rate=30:duration='+seconds,'-f','lavfi','-i','sine=frequency='+frequency+':duration='+seconds,'-c:v','libx264','-c:a','aac','-movflags','faststart',join(temporary,id+'.mp4')]);
  if(id!=='small-scene')execFileSync('ffmpeg',['-hide_banner','-loglevel','error','-f','lavfi','-i','color='+ (id==='A'?'red':'blue')+':s=640x360','-frames:v','1',join(temporary,id+'.jpg')]);
 }
 execFileSync('ffmpeg',['-hide_banner','-loglevel','error','-f','lavfi','-i','color=lime:s=640x360','-frames:v','1',join(temporary,'edited.jpg')]);
 execFileSync('ffmpeg',['-hide_banner','-loglevel','error','-f','lavfi','-i','color=red:s=50x50','-frames:v','1',join(temporary,'small.jpg')]);
 // A phone can encode landscape pixels and attach rotation metadata. A fixed
 // asymmetric pattern lets us compare the customer's crop with the real export.
 execFileSync('ffmpeg',['-hide_banner','-loglevel','error','-f','lavfi','-i','smptebars=size=2400x1080:rate=24:duration=4.5','-c:v','libx264','-threads','2','-preset','ultrafast',join(temporary,'portrait-coded.mp4')]);
 execFileSync('ffmpeg',['-hide_banner','-loglevel','error','-display_rotation','90','-i',join(temporary,'portrait-coded.mp4'),'-c','copy','-movflags','faststart',join(temporary,'portrait-display.mp4')]);
 const audioPackets=path=>JSON.parse(execFileSync('ffprobe',['-v','error','-select_streams','a:0','-show_packets','-show_data_hash','sha256','-show_entries','packet=pts_time,duration_time,data_hash','-of','json',path])).packets;
 const audioInB=audioPackets(join(temporary,'B.mp4'));
 const photoResult=await readFile(join(temporary,'edited.jpg')),createdPhoto=await readFile(join(temporary,'A.jpg'));
 const fixtureVideo=await readFile(join(temporary,'A.mp4'));
 const appBoot= `
 window.rigRequirePromptEdit=true;window.rigNativeSite=true;
 if(new URLSearchParams(location.search).get('case')==='videovideo'){
  const supported=AudioEncoder.isConfigSupported.bind(AudioEncoder);
  AudioEncoder.isConfigSupported=config=>config.codec.startsWith('mp4a')?Promise.resolve({supported:false,config}):supported(config);
 }
 window.rigScopedStorage=sessionStorage;window.rigSessionActive=()=>true;
 window.rigRequest=(path,options)=>{if(!path.startsWith('/api/'))throw Error('Unexpected route');return fetch(path,options);};
 window.rigOpenVideo=async()=>URL.createObjectURL(await (await fetch('/A.mp4')).blob());
 window.rigCustomerVerification={mount(){},hide(){},async prepare(){return {challengeId:'fixture',credential:{id:'fixture'}};}};
 document.querySelector('#authGate').hidden=true;document.querySelector('#rigStudio').hidden=false;
 const script=name=>new Promise((resolve,reject)=>{const s=document.createElement('script');s.src='/'+name;s.onload=resolve;s.onerror=reject;document.body.append(s);});
 for(const name of ['media.js','app.js','flow.js'])await script(name);
 const {mountStartPhoto}=await import('/start-photo.mjs');
 mountStartPhoto({browser:window,document,binding:{request:window.rigRequest,isActive:window.rigSessionActive},selection:window.rigStartPhotoSelection});
 const {enableVideoIfAvailable}=await import('/video-capability.mjs');
 await enableVideoIfAvailable({binding:{request:window.rigRequest,isActive:window.rigSessionActive},window,document,loadScript:script});
 window.fixtureReady=true;`;
 const codec=(await build({entryPoints:[new URL('reference-clip.mjs',frontend).pathname],bundle:true,platform:'browser',format:'esm',write:false})).outputFiles[0].contents;
 const html=(await readFile(new URL('index.html',frontend),'utf8')).replace(/<script[^>]+auth-bundle.js[^>]*><\/script>/,'<script type="module" src="/boot.js"></script>');
 const resources=new Map([['/',[html,'text/html']],['/boot.js',[appBoot,'text/javascript']],['/multiuser/cleanup-client.js',[codec,'text/javascript']]]);
 for(const name of ['app.js','flow.js','generation-ui.js','media.js','video-capability.mjs','start-photo.mjs','style.css']){
  const item=[await readFile(new URL(name,frontend)),name.endsWith('.css')?'text/css':'text/javascript'];
  resources.set('/'+name,item);resources.set('/multiuser/'+name,item);
 }
 for(const name of ['A.mp4','B.mp4','small-scene.mp4','portrait-display.mp4','A.jpg','B.jpg','small.jpg'])resources.set('/'+name,[name==='A.mp4'?fixtureVideo:await readFile(join(temporary,name)),name.endsWith('jpg')?'image/jpeg':'video/mp4']);
 const assets=[],quotes=[],jobs=[],photoOperations=[],drafts=new Map(),notice=[];let insufficient=false,historyJob=null,legacyConfig=false;
 const savedMedia=new Map();
 server=createServer(async(req,res)=>{
  try{
   if(req.url.startsWith('/api/')){
    const raw=Buffer.concat(await Array.fromAsync(req)),body=raw.length&&!['/api/assets','/api/start-photo'].includes(req.url)?JSON.parse(raw):{};
    if(req.url==='/api/start-photo'&&req.method==='POST'){
     const fields=await new Response(raw,{headers:{'content-type':req.headers['content-type']}}).formData(),mode=fields.get('mode');
     assert.equal(fields.get('prompt'),mode==='create'?'Een rood personage':'Maak het personage groen');
     if(mode==='create')assert.equal(fields.get('image'),null);
     else{
      assert.equal(mode,'edit');const file=fields.get('image');assert.equal(file.type,'image/jpeg');
      const bytes=Buffer.from(await file.arrayBuffer());
      const dimensions=JSON.parse(execFileSync('ffprobe',['-v','error','-show_streams','-of','json','pipe:0'],{input:bytes})).streams[0];
      assert.equal(dimensions.width,576,'photo editor received the cropped A, never the legacy person slot');
     }
     photoOperations.push(mode);res.writeHead(200,{'content-type':'image/jpeg'}).end(mode==='create'?createdPhoto:photoResult);return;
    }
    let data;
    if(req.url==='/api/video-config?referencePair=1')data={enabled:true,qualities:legacyConfig?['prompt-edit']:['reference-pair'],funding:'credits',mode:'live',currency:'EUR'};
    else if(req.url==='/api/start-photo')data={available:true,canCreate:true,canEdit:true};
    else if(req.url==='/api/generations/recent')data={job:historyJob?{id:historyJob,state:'completed'}:null};
    else if(req.url==='/api/payments/balance')data={balance:500,mode:'live',currency:'EUR'};
    else if(req.url==='/api/assets'){
     const id=crypto.randomUUID(),role=req.headers['x-rig-asset-kind'];
     const kind=role==='reference-video'?'video':role;
     const path=join(temporary,id+(kind==='video'?'.mp4':'.jpg'));await writeFile(path,raw);
     const meta=JSON.parse(execFileSync('ffprobe',['-v','error','-show_streams','-show_format','-of','json',path]));
     if(kind==='video'){
      assert.equal(req.headers['x-rig-keep-sound'],'true');const selected=Number(req.headers['x-rig-duration-seconds']);assert.ok([3,4,13,27].includes(selected));assert.equal(role,selected===27?'reference-video':'video');if(selected===3)assert.ok(Number(meta.format.duration)>=3.08,'minimum duration tail');
      if(selected===27||req.headers['content-type']==='video/webm'){
       assert.equal(req.headers['content-type'],'video/webm');
       assert.equal(meta.streams.find(s=>s.codec_type==='audio')?.codec_name,'opus');
       assert.equal(meta.streams.find(s=>s.codec_type==='video')?.codec_name,'vp8');
      }
      assert.ok(Math.abs(Number(meta.format.duration)-selected)<.51,'chosen interval');
      assert.ok(meta.streams.some(s=>s.codec_type==='audio'),'audio stream retained');
      if(selected===3){
       const end=0.5+selected;
       const crossing=audioInB.find(p=>Number(p.pts_time)<end && Number(p.pts_time)+Number(p.duration_time)>end);
       assert.ok(crossing,'input contains AAC spanning the selected end');
       assert.ok(audioPackets(path).every(p=>p.data_hash!==crossing.data_hash),'a complete source packet from outside the selection was copied');
      }
      const hashes=execFileSync('ffmpeg',['-v','error','-i',path,'-an','-vf','fps=2','-f','framemd5','-']).toString().split('\n').filter(l=>l&&!l.startsWith('#')).map(l=>l.split(',').at(-1).trim());
      assert.ok(new Set(hashes).size>4,'clip retains distinct frames');
     }else {assert.equal(meta.streams[0].codec_name,'mjpeg');if(assets.length===0){
       assert.equal(meta.streams[0].width,640,'explicitly selected replacement has its own crop');
       const pixel=execFileSync('ffmpeg',['-v','error','-i',path,'-vf','scale=1:1','-pix_fmt','rgb24','-f','rawvideo','-']);
       assert.ok(pixel[1]>200&&pixel[0]<60&&pixel[2]<60,'selected edited photo reaches quote');
      }}
     // The private normalization contract is exercised by cloud-media-service.test.mjs.
     const selected=Number(req.headers['x-rig-duration-seconds']);
     let normalized=meta,normalizedMime=req.headers['content-type'],normalizedSize=raw.length;
     if(kind==='video'&&normalizedMime==='video/webm'){
      // The private normalizer returns MP4. Derive the planner metadata from a
      // real H.264 conversion of these bytes, including the 27s/3s trim policy.
      const mp4=join(temporary,id+'-normalized.mp4'),normalizedSeconds=selected===27?26.9:selected===3?3.1:selected;
      execFileSync('ffmpeg',['-hide_banner','-loglevel','error','-i',path,'-t',String(normalizedSeconds),'-c:v','libx264','-threads','2','-preset','ultrafast','-c:a','aac','-movflags','faststart',mp4]);
      normalized=JSON.parse(execFileSync('ffprobe',['-v','error','-show_streams','-show_format','-of','json',mp4]));
      normalizedMime='video/mp4';normalizedSize=Number(normalized.format.size);
     }
     const stream=normalized.streams.find(s=>s.codec_type==='video');
     const rateValue=stream.avg_frame_rate==='0/0'?stream.r_frame_rate:stream.avg_frame_rate;
     const [rate,scale]=rateValue.split('/').map(Number);
     savedMedia.set(id,{id,kind,width:stream.width,height:stream.height,mime:normalizedMime,size:normalizedSize,
      ...(kind==='video'?{durationVerified:true,fps:rate/scale,durationSeconds:selected===27?26.9:selected===3?3.1:selected}:{})});
     assets.push({id,kind});data={...savedMedia.get(id),status:'ready'};
    }else if(req.url==='/api/generation-quotes'){
     const id=crypto.randomUUID();assert.equal(body.quality,'reference-pair');assert.equal(body.transferPolicy,'fal-temporary-links-v1');
     assert.deepEqual(Object.keys(body).sort(),['quality','sources','durationSeconds','prompt','transferPolicy'].sort());
     assert.ok(body.sources.every(s=>assets.some(a=>a.id===s.id&&a.kind===s.kind)));
     if(insufficient){res.writeHead(402,{'content-type':'application/json'}).end(JSON.stringify({code:'insufficient_credits',currency:'EUR',priceCents:699,error:'Onvoldoende tegoed.'}));return;}
     const inputs={sceneEditors:{klingEdit:true,recast:true},prompt:body.prompt,durationSeconds:body.durationSeconds,sources:body.sources.map(s=>savedMedia.get(s.id))};
     let candidates;
     try{({candidates}=referenceModelCandidates(inputs));}catch(error){
      if(error.code!=='reference_model_unsupported')throw error;
      res.writeHead(400,{'content-type':'application/json'}).end(JSON.stringify({code:error.code,error:'Geen beschikbaar model ondersteunt deze opdracht met deze bestanden en duur.'}));return;
     }
     // Only the prices and provider are fixtures. Choose the model with the production planner.
     const prices=Object.fromEntries(candidates.map((c,i)=>[c.model,100000+i*50000]));
     const selected=selectReferenceModel({...inputs,prices});
     const modelLabel=referenceAdapter(selected.model).label,selectionReason=selected.selectionReason;
     assert.equal(typeof selectionReason,'string');
     quotes.push({id,request:body,modelLabel,selectionReason});data={id,quality:body.quality,modelLabel,selectionReason,durationSeconds:body.durationSeconds,billedSeconds:body.durationSeconds,transferPolicy:body.transferPolicy,currency:'EUR',priceCents:151,approvalToken:'a'.repeat(43),idempotencyKey:crypto.randomUUID()};
    }else if(req.url==='/api/video-drafts'){
     assert.ok(quotes.some(q=>q.id===body.trialQuoteId));drafts.set(body.trialQuoteId,body.fullDurationSeconds);data={saved:true,expiresAt:Date.now()+60000};
    }else if(req.url==='/api/generations'){
     assert.equal(body.transferConsent,'fal-temporary-links-v1');assert.ok(body.verification);jobs.push(body.quoteId);data={id:body.quoteId,state:'completed'};
    }else if(req.url.endsWith('/draft')){
     const id=req.url.split('/').at(-2),q=quotes.find(q=>q.id===id),seconds=drafts.get(id);
     data=seconds?{available:true,quality:'reference-pair',selectedSeconds:seconds,durationSeconds:seconds,expiresAt:Date.now()+60000,request:{...q.request,durationSeconds:seconds},assets:{sources:q.request.sources.map(s=>savedMedia.get(s.id))}}:{available:false,reason:'missing'};
    }else if(req.url.startsWith('/api/generations/'))data={id:req.url.split('/').at(-1),state:'completed',videoPath:req.url+'/video'};
    else throw Error('Unexpected mock API '+req.url);
    res.setHeader('content-type','application/json');res.end(JSON.stringify(data));return;
   }
   const item=resources.get(req.url.split('?')[0]);
   if(!item){res.writeHead(404).end();return;}
   const [content,mime]=item;
   res.setHeader('content-type',mime);res.setHeader('content-security-policy',"default-src 'self'; img-src 'self' blob:; media-src 'self' blob:; style-src 'self' 'unsafe-inline'; connect-src 'self'");res.end(content);
  }catch(error){notice.push(error.stack);res.writeHead(500).end('{}');}
 });
 server.listen(0,'127.0.0.1');await once(server,'listening');const origin='http://127.0.0.1:'+server.address().port;
 browser=spawn(chrome,['--headless=new','--remote-debugging-pipe','--disable-background-networking','--disable-extensions','--no-first-run','--disable-sync','--disable-component-update','--autoplay-policy=no-user-gesture-required','--user-data-dir='+join(temporary,'profile'),'about:blank'],{stdio:['ignore','ignore','pipe','pipe','pipe']});
 const pending=new Map();let buffer='',sequence=0;
 browser.stderr.on('data',chunk=>{if(/ERROR|FATAL/.test(String(chunk)))diagnostic=String(chunk).slice(0,500);});
 browser.stdio[4].on('data',chunk=>{
  buffer+=chunk;let end;while((end=buffer.indexOf('\0'))>=0){const data=JSON.parse(buffer.slice(0,end));buffer=buffer.slice(end+1);const waiter=pending.get(data.id);if(waiter){pending.delete(data.id);if(data.error)waiter.reject(Error(data.error.message));else waiter.resolve(data.result);}else if(data.method==='Runtime.exceptionThrown')notice.push(data.params.exceptionDetails.exception?.description??data.params.exceptionDetails.text);}
 });
 browser.on('exit',(code,signal)=>{for(const waiter of pending.values())waiter.reject(Error('Chrome stopped '+code+' '+signal+' '+diagnostic));pending.clear();});
 function call(method,params={},sessionId){return new Promise((resolve,reject)=>{const id=++sequence;pending.set(id,{resolve,reject});browser.stdio[3].write(JSON.stringify({id,method,params,sessionId})+'\0');});}
 const {targetId}=await call('Target.createTarget',{url:'about:blank'}),{sessionId}=await call('Target.attachToTarget',{targetId,flatten:true});
 await call('Runtime.enable',{},sessionId);await call('Page.enable',{},sessionId);await call('Page.bringToFront',{},sessionId);
 async function run(expression){const r=await call('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true},sessionId);if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description??r.exceptionDetails.text);return r.result.value;}
 for(const [a,b,caseName] of [['image','image'],['video','image'],['image','video'],['video','video'],['image','image','insufficient'],['video','image','small-scene']]){
  insufficient=caseName==='insufficient';
  const smallScene=caseName==='small-scene';
  historyJob=!smallScene&&a==='video'&&b==='image'?jobs[0]:null;
  const assetCount=assets.length,quoteCount=quotes.length,jobCount=jobs.length,trial=a==='image'&&b==='image',twoClips=a==='video'&&b==='video',placingAtWindow=a!==b,outputSeconds=placingAtWindow?13:twoClips?30:8;
  const photo=a==='image'?'A':'B',clip=a==='video'?'A':'B';
  const prompt=placingAtWindow?`Plaats de persoon van foto ${photo} buiten het raam in video ${clip}. Laat die persoon beide handen tegen het glas leggen.`:'Maak bron B het onderwerp en gebruik de kleuren van bron A.';
  // Exercise the mixed-media inputs in a narrow phone viewport as well as on desktop.
  if(a==='image'&&b==='video')await call('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true},sessionId);
  else await call('Emulation.clearDeviceMetricsOverride',{},sessionId);
  await call('Page.navigate',{url:origin+'/?case='+a+b},sessionId);
  for(let i=0;i<120&&!await run('window.fixtureReady===true');i++)await new Promise(r=>setTimeout(r,40));
  assert.equal(await run('window.fixtureReady===true'),true,notice.join('\n'));
  const text=await run(`(async()=>{
   const el=id=>document.getElementById(id);
   const wait=async fn=>{for(let i=0;i<1600;i++){if(fn())return;const feedback=el('briefFeedback');if(feedback&&!feedback.hidden&&el('confirmBrief').textContent==='Bekijk de prijs'&&el('briefDialog').open&&feedback.textContent)throw Error(feedback.textContent);await new Promise(r=>setTimeout(r,50));}throw Error('Timeout: '+document.body.dataset.flowView+' '+[...document.querySelectorAll('dialog[open]')].map(d=>d.textContent.slice(-580)).join(' ')+' '+el('pairIssue').textContent+' '+el('status').textContent);};
   if(window.rigGenerationQuality()!=='reference-pair'||el('prepare').textContent!=='Kies je bestanden')throw Error('Normal new project did not choose the two-source editor');
   el('prepare').click();
   const usePhoto=async(mode,description)=>{
    await wait(()=>!el('startPhoto'+mode).hidden&&el('startPhoto'+mode).getClientRects().length>0);
    el('startPhoto'+mode).click();if(!el('startPhotoDialog').open)throw Error('Photo editor did not open under source A');
    el('startPhotoDescription').value=description;el('startPhotoMake').click();await wait(()=>!el('startPhotoUse').hidden);
    el('startPhotoUse').click();await wait(()=>el('pairNameA').textContent==='rig-startfoto.jpg'&&el('pairImageA').naturalWidth>0);
   };
   const sources=[['A',${JSON.stringify(a)}],['B',${JSON.stringify(b)}]];
   const advanced=el('flowAdvanced'),summary=advanced.querySelector('summary');
   if(advanced.open||summary.checkVisibility())throw Error('Empty advanced options are visible');
   if(${insufficient}){
    const dt=new DataTransfer(),blob=await (await fetch('/small.jpg')).blob();
    dt.items.add(new File([blob],'small.jpg',{type:blob.type}));
    const input=el('pairFileA');input.files=dt.files;input.dispatchEvent(new Event('change',{bubbles:true}));
    await wait(()=>[el('pairIssue'),el('pairNameA')].some(node=>node.checkVisibility()&&/klein|groter|minimaal|minstens|groot genoeg/i.test(node.textContent)));
    if(!el('prepare').disabled)throw Error('An unusably small photo enabled navigation');
   }
   for(const [label,kind] of sources){
    if(label==='A'&&${trial&&!insufficient}){await usePhoto('Create','Een rood personage');continue;}
    const path=kind==='video'&&${smallScene}?'small-scene.mp4':label+(kind==='video'?'.mp4':'.jpg'),blob=await (await fetch('/'+path)).blob(),input=el('pairFile'+label),dt=new DataTransfer();
    dt.items.add(new File([blob],path,{type:blob.type}));input.files=dt.files;input.dispatchEvent(new Event('change',{bubbles:true}));
    await wait(()=>kind==='video'?!el('pairClip'+label).hidden:el('pairImage'+label).complete&&el('pairImage'+label).naturalWidth>0);
   }
   if(advanced.open||!summary.checkVisibility()||summary.textContent.trim()!=='Meer opties')throw Error('More options must start collapsed');
   for(const [label] of sources){
    for(const prefix of ['pairCrop','pairStart','pairLength']){
     const control=el(prefix+label);
     control.focus();
     if(control.closest('details')!==advanced||document.activeElement===control)throw Error(control.id+' escaped the closed disclosure');
    }
   }
   summary.click();
   if(!advanced.open||advanced.querySelector('.legacy-source-options').checkVisibility())throw Error('Incorrect advanced options for the two sources');
   if(summary.getBoundingClientRect().height<44||advanced.getBoundingClientRect().right>document.documentElement.clientWidth+1)throw Error('More options does not fit the viewport');
   for(const [label,kind] of sources){
    const group=el('pairOptions'+label),crop=el('pairCrop'+label);
    if(group.querySelector('legend').textContent!=='Bron '+label||!crop.checkVisibility())throw Error('Missing crop for source '+label);
    if(el('pairLength'+label).checkVisibility()!==(kind==='video')||el('pairStart'+label).checkVisibility()!==(kind==='video'))throw Error('Incorrect clip options for source '+label);
    if(kind==='video'){
     el('pairLength'+label).value=${twoClips?"label==='A'?'27':'3'":placingAtWindow?"'13'":"'4'"};el('pairLength'+label).dispatchEvent(new Event('input',{bubbles:true}));
     el('pairStart'+label).value='0.5';el('pairStart'+label).dispatchEvent(new Event('input',{bubbles:true}));
    }
    crop.click();
    if(!el('cropDialog').open||el('cropTitle').textContent!=='Bron '+label+' bijsnijden')throw Error('Wrong crop target for source '+label);
    if(${trial}&&label==='A'){
     el('cropW').value='90';el('cropW').dispatchEvent(new Event('input',{bubbles:true}));el('applyCrop').click();
    }else el('cropDialog').querySelector('.close').click();
    if(el('cropDialog').open)throw Error('Crop dialog still open for source '+label);
   }
   if(${trial&&!insufficient}){
    const b=el('pairImageB').src;await usePhoto('Edit','Maak het personage groen');if(el('pairImageB').src!==b)throw Error('Source B changed after editing A');
   }
   if(${!!historyJob}){
    const before=[el('pairVideoA').src,el('pairImageB').src];
    await wait(()=>!el('recentVideo').hidden);let completion=null;document.addEventListener('rig-generation-completed',e=>completion=e.detail,{once:true});
    el('recentVideo').click();await wait(()=>completion&&!window.rigGenerationBusy());
    if(!completion.keepDraftView||document.body.dataset.flowView!=='files'||el('pairVideoA').src!==before[0]||el('pairImageB').src!==before[1]||el('prepare').textContent!=='Verder')throw Error('History replaced the new pair draft');
   }
   if(${twoClips}){
    el('pairLengthB').value='4';el('pairLengthB').dispatchEvent(new Event('input',{bubbles:true}));if(!el('prepare').disabled||!el('pairIssue').textContent.includes('30'))throw Error('Overlong source pair accepted');
    el('pairLengthB').value='3';el('pairLengthB').dispatchEvent(new Event('input',{bubbles:true}));
   }
   summary.click();if(advanced.open)throw Error('More options failed to close');
   await wait(()=>!el('prepare').disabled);el('prepare').click();if(document.body.dataset.flowView!=='where'||el('pairThumbA').hidden||el('pairThumbB').hidden)throw Error('Source previews missing from review');
   el('pairOutput').value='${outputSeconds}';el('pairOutput').dispatchEvent(new Event('input',{bubbles:true}));el('prepare').click();
   el('editPrompt').value=${JSON.stringify(prompt)};el('editPrompt').dispatchEvent(new Event('input',{bubbles:true}));
   el(${trial?"'tryShortVideo'":"'chooseFullVideo'"}).click();el('confirmBrief').click();
   await wait(()=>el('uploadDialog').open);el('confirmUpload').click();
   await wait(()=>el('quoteDialog').open&&(${smallScene}?el('quoteMessage').textContent.includes('Geen beschikbaar model'):${insufficient}?el('quoteMessage').textContent.includes('onvoldoende RIG-tegoed'):!el('confirmGeneration').hidden));
   return el('quoteMessage').textContent;
  })()`);
  if(smallScene){
   const media=savedMedia.get(assets.slice(assetCount).find(s=>s.kind==='video').id);
   assert.deepEqual([media.width,media.height,media.durationSeconds],[640,360,13]);
   assert.match(text,/Geen beschikbaar model/);assert.doesNotMatch(text,/€|EUR|Gekozen model/);
   assert.equal(await run("document.querySelector('#confirmGeneration').hidden"),true);
   assert.equal(quotes.length,quoteCount);assert.equal(jobs.length,jobCount);
   console.log('PASS 640×360 window scene visibly declined before price, confirmation or generation');continue;
  }
  if(insufficient){
   assert.match(text,/6,99/);assert.equal(await run("document.getElementById('confirmGeneration').hidden"),true);assert.equal(jobs.length,jobCount);assert.equal(quotes.length,quoteCount);
   console.log('PASS insufficient balance → actual refused price shown, confirmation unavailable, zero jobs');continue;
  }
  if(trial){assert.deepEqual(photoOperations,['create','edit']);console.log('PASS optional character creation and photo editing → chosen cropped A to editor, accepted edited image to quoted A, B and video prompt retained');}
  if(trial&&process.env.RIG_PAIR_SCREENSHOTS){
   await mkdir(process.env.RIG_PAIR_SCREENSHOTS,{recursive:true});
   const capture=await call('Page.captureScreenshot',{format:'png'},sessionId);
   await writeFile(join(process.env.RIG_PAIR_SCREENSHOTS,'website-prijs-lokale-simulatie.png'),Buffer.from(capture.data,'base64'));
  }
  assert.match(text,/1,51/);assert.ok(text.includes('Gekozen model: '+quotes[quoteCount].modelLabel));
  assert.match(text,/beide bestanden en je opdracht/i);assert.match(text,/24 uur.*iedereen met de link/i);assert.doesNotMatch(text,/fal|USD|US\$|providerEstimate/i);
  assert.equal(await run("document.querySelector('#quoteDialog .quote-privacy').checkVisibility()"),true);
  assert.equal(await run("document.querySelector('#quoteDialog').getBoundingClientRect().right<=document.documentElement.clientWidth+1"),true,'quote fits the viewport');
  if(placingAtWindow){
   const quoted=quotes[quoteCount],source=savedMedia.get(quoted.request.sources.find(s=>s.kind==='video').id);
   assert.equal(source.durationSeconds,13);assert.equal(quoted.request.durationSeconds,13);
   assert.equal(source.height,720);assert.ok(source.fps>=23.9&&source.fps<=60.05);
   assert.equal(quoted.modelLabel,'Kling 4 Edit');assert.equal(quoted.selectionReason,'scene-replacement');assert.match(text,/onderwerp.*scène/);
   console.log(`PASS 13 s through the price screen, window and new action, ${source.width}×${source.height} → ${quoted.modelLabel} (${quoted.selectionReason})`);
  }
  assert.equal(jobs.length,jobCount,'zero generations until explicit consent');assert.deepEqual(assets.slice(assetCount).map(s=>s.kind),[a,b]);
  if(historyJob)console.log('PASS opening an unrelated completed trial preserves both newly selected files and the current project');
  const quoted=quotes[quoteCount].request;assert.deepEqual(quoted.sources,assets.slice(assetCount));assert.equal(quoted.durationSeconds,trial?5:outputSeconds);assert.equal(quoted.prompt,prompt);
  await run("document.querySelector('#confirmGeneration').click()");
  for(let i=0;i<150&&jobs.length===jobCount;i++)await new Promise(r=>setTimeout(r,20));assert.equal(jobs.length,jobCount+1);
  await run(`(async()=>{for(let i=0;i<220;i++){if(document.body.dataset.flowView==='result'&&!document.querySelector('#resultVideo').hidden&&!window.rigGenerationBusy()&&!sessionStorage.getItem('rig-generation-job')&&!sessionStorage.getItem('rig-generation-pending'))return;await new Promise(r=>setTimeout(r,25));}throw Error('Result delivery: '+document.querySelector('#quoteMessage').textContent+' '+document.querySelector('#status').textContent);})()`);
  if(trial){
   await run(`(async()=>{const wait=async fn=>{for(let i=0;i<180;i++){if(fn())return;await new Promise(r=>setTimeout(r,25));}throw Error('Vervolg ontbreekt: '+document.querySelector('#status').textContent);};
   const el=id=>document.getElementById(id);await wait(()=>document.body.dataset.flowView==='result'&&!el('prepare').hidden&&!el('prepare').disabled);el('prepare').click();
   await wait(()=>el('briefDialog').open);el('confirmBrief').click();await wait(()=>el('uploadDialog').open);el('confirmUpload').click();await wait(()=>el('quoteDialog').open&&!el('confirmGeneration').hidden);})()`);
   assert.equal(quotes.at(-1).request.durationSeconds,8);assert.deepEqual(quotes.at(-1).request.sources,quoted.sources);assert.equal(assets.length,assetCount+2);assert.equal(jobs.length,jobCount+1);
  }
  assert.deepEqual(notice,[]);console.log('PASS '+a+' + '+b+' → ordered files, requested duration and prompt, quoted price, confirmed mock job'+(trial?', full trial continuation':''));
 }
 // Reopen a completed trial with a server-saved 20s video. Replacing its
 // companion with a new 15s clip must be blocked before another upload.
 const savedId=crypto.randomUUID(),saved=[{id:crypto.randomUUID(),kind:'video'},{id:crypto.randomUUID(),kind:'image'}];
 savedMedia.set(saved[0].id,{...saved[0],durationSeconds:20});savedMedia.set(saved[1].id,saved[1]);
 quotes.push({id:savedId,request:{quality:'reference-pair',sources:saved,prompt:'Behoud mijn kleuren.',durationSeconds:5,transferPolicy:'fal-temporary-links-v1'}});
 drafts.set(savedId,10);historyJob=savedId;insufficient=false;
 async function openScenario(name){
  await call('Page.navigate',{url:origin+'/?case='+name},sessionId);
  for(let i=0;i<120&&!await run('window.fixtureReady===true');i++)await new Promise(r=>setTimeout(r,40));
  assert.equal(await run('window.fixtureReady===true'),true);
 }
 const helpers=`
  const el=id=>document.getElementById(id);
  const wait=async fn=>{for(let i=0;i<200;i++){if(fn())return;await new Promise(r=>setTimeout(r,25));}throw Error('Timed out: '+el('status').textContent+' / '+el('pairIssue').textContent);};
  const select=async(id,name)=>{
   const media=await (await fetch('/'+name)).blob(),dt=new DataTransfer();
   dt.items.add(new File([media],name,{type:media.type}));const input=el(id);
   input.files=dt.files;input.dispatchEvent(new Event('change',{bubbles:true}));
  };`;
 await openScenario('restore');
 const uploadsBefore=assets.length;
 await run(`(async()=>{${helpers}
  await wait(()=>!el('recentVideo').hidden);
  el('recentVideo').click();
  await wait(()=>document.body.dataset.flowView==='result'&&!el('prepare').disabled&&el('prepare').textContent.includes('Volledige'));
  el('prepare').click();await wait(()=>el('briefDialog').open);
  el('closeBrief').click();window.rigFlow.revealFiles();
  await select('pairFileB','B.mp4');await wait(()=>!el('pairClipB').hidden);
  el('pairLengthB').value='15';el('pairLengthB').dispatchEvent(new Event('input',{bubbles:true}));
  await wait(()=>el('prepare').disabled&&el('pairIssue').checkVisibility()&&el('pairIssue').textContent.includes('30'));
  el('pairLengthB').value='9';el('pairLengthB').dispatchEvent(new Event('input',{bubbles:true}));
  await wait(()=>!el('prepare').disabled&&!el('pairIssue').textContent);
 })()`);
 assert.equal(assets.length,uploadsBefore);
 console.log('PASS restored video counts toward the limit before uploading a replacement');
 // A legacy draft may receive its capability update after its first selection.
 legacyConfig=true;historyJob=null;await openScenario('late-capability');
 await run(`(async()=>{${helpers}
  const prompt=el('editPrompt');prompt.value='Bewaar mijn bestaande keuze';prompt.dispatchEvent(new Event('input',{bubbles:true}));
 })()`);
 legacyConfig=false;
 await run(`(async()=>{${helpers}
  await window.rigRefreshVideoCapabilities();
  if(window.rigGenerationQuality()==='reference-pair')throw Error('Legacy draft unexpectedly switched early');
  el('newVideo').click();el('prepare').click();
  await select('pairFileA','A.jpg');await select('pairFileB','B.jpg');
  await wait(()=>el('pairImageA').naturalWidth&&el('pairImageB').naturalWidth&&!el('prepare').disabled);
 })()`);
 assert.deepEqual(notice,[]);
 console.log('PASS starting a new project after a capability change accepts both files');
 const portrait=await run(`(async()=>{
  const file=new File([await (await fetch('/portrait-display.mp4')).blob()],'portrait.mp4',{type:'video/mp4'});
  async function load(blob){
   const video=document.createElement('video');video.muted=true;video.preload='auto';
   const ready=new Promise((resolve,reject)=>{video.onloadeddata=resolve;video.onerror=reject;});
   video.src=URL.createObjectURL(blob);await ready;return video;
  }
  const source=await load(file),samples=[],{prepareReferenceClip}=await import('/multiuser/cleanup-client.js');
  const snapshot=(video,crop)=>{
   const canvas=document.createElement('canvas');canvas.width=19;canvas.height=23;
   const ctx=canvas.getContext('2d',{willReadFrequently:true});ctx.imageSmoothingEnabled=false;
   const w=video.videoWidth/100,h=video.videoHeight/100;
   ctx.drawImage(video,w*crop.x,h*crop.y,w*crop.w,h*crop.h,0,0,canvas.width,canvas.height);
   return ctx.getImageData(0,0,canvas.width,canvas.height).data;
  };
  const full={x:0,y:0,w:100,h:100};
  for(const crop of [full,{x:10,y:5,w:74,h:86}]){
   const expected=snapshot(source,crop);
   const {blob}=await prepareReferenceClip({file,video:source,crop,start:0,duration:4,onProgress:()=>{},check:()=>{}});
   const result=await load(blob),got=snapshot(result,full);
   // Decoding AVC can apply a different YUV range/matrix than the initial
   // preview. Compare the same pixels and reject flipped/uncropped alternatives.
   const pixelError=(reference,flipX=false,flipY=false)=>{
    let total=0;
    for(let y=0;y<23;y++)for(let x=0;x<19;x++){
     const i=4*(19*y+x),j=4*(19*(flipY?22-y:y)+(flipX?18-x:x));
     for(let channel=0;channel<3;channel++)total+=Math.abs(got[i+channel]-reference[j+channel]);
    }
    return total/(19*23*3);
   };
   const correct=pixelError(expected),wrong=[pixelError(expected,true),pixelError(expected,false,true),pixelError(expected,true,true)];
   if(crop!==full)wrong.push(pixelError(snapshot(source,full)));
   samples.push({source:[source.videoWidth,source.videoHeight],size:[result.videoWidth,result.videoHeight],correct,closestWrong:Math.min(...wrong)});
   URL.revokeObjectURL(result.src);result.removeAttribute('src');result.load();
  }
  URL.revokeObjectURL(source.src);source.removeAttribute('src');source.load();return samples;
 })()`);
 for(const check of portrait){
  assert.deepEqual(check.source,[1080,2400]);assert.ok(check.size[0]<check.size[1]);
  // An upside-down, mirrored or ignored crop must be substantially further
  // from the preview, regardless of color range chosen by the H.264 decoder.
  assert.ok(check.correct<12&&check.closestWrong>check.correct*2,'crop and orientation match preview: '+JSON.stringify(check));
  console.log('PASS rotated portrait preview and exported crop agree ('+check.source.join('×')+' → '+check.size.join('×')+')');
 }
}finally{
 if(browser&&browser.exitCode===null&&browser.signalCode===null){const stopped=once(browser,'exit');browser.kill();await stopped;}
 if(server?.listening){const closed=once(server,'close');server.close();server.closeAllConnections();await closed;}
 await rm(temporary,{recursive:true,force:true,maxRetries:3});
}
