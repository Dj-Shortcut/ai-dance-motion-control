// Real-Chrome release check of the fixed-product flow (photo-standard,
// photo-pro, video-swap). Needs a local Chrome/Chromium, ffmpeg and ffprobe.
// Loopback mock API only: no sign-in, payment, provider or paid generation.
import assert from 'node:assert/strict';
import {mkdtemp,readFile,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createServer} from 'node:http';
import {spawn,execFileSync} from 'node:child_process';
import {once} from 'node:events';
import {randomUUID} from 'node:crypto';
import {FIXED_PRODUCTS,isFixedQuality} from '../fixed-products.mjs';

const temporary=await mkdtemp(join(tmpdir(),'rig-fixed-browser-'));
const frontend=new URL('../frontend/multiuser/',import.meta.url),examples=new URL('../examples/',import.meta.url);
const chrome=process.env.CHROME_BIN??(process.platform==='darwin'?'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome':'chromium');
let browser,server,diagnostic='';
const probe=path=>JSON.parse(execFileSync('ffprobe',['-v','error','-show_streams','-show_format','-of','json',path]));
try{
 const ff=args=>execFileSync('ffmpeg',['-hide_banner','-loglevel','error',...args]);
 // Synthetic portrait inputs: a 12 s 720×1280 30 fps clip with sound, and one photo.
 ff(['-f','lavfi','-i','testsrc2=size=720x1280:rate=30:duration=12','-f','lavfi','-i','sine=frequency=440:duration=12','-c:v','libx264','-pix_fmt','yuv420p','-c:a','aac','-movflags','faststart','-shortest',join(temporary,'dance.mp4')]);
 ff(['-f','lavfi','-i','color=red:s=720x1280','-frames:v','1',join(temporary,'person.jpg')]);

 const boot=`
 window.rigScopedStorage=sessionStorage;window.rigSessionActive=()=>true;
 // This loopback-only encoder fixture uses a solid red image. The detector is
 // covered separately with real faces; only this known synthetic input is accepted.
 window.fixtureFaceChecks=0;window.rigCheckSwapFace=async({file})=>{
  if(file?.name!=='person.jpg')throw Error('Unexpected face fixture');window.fixtureFaceChecks++;
  return {status:'usable',sharpness:400,closeUp:{x:10,y:10,w:60,h:80},width:720,height:1280};
 };
 window.rigCreateFilterGallery=()=>({render(){},dispose(){}});
 window.rigRequest=(path,options)=>{if(!path.startsWith('/api/'))throw Error('Unexpected route');return fetch(path,options);};
 window.rigOpenVideo=async path=>URL.createObjectURL(await (await fetch(path)).blob());
 window.rigCustomerVerification={mount(){},hide(){},cancel(){},dispose(){},async prepare(){return {challengeId:'fixture',credential:{id:'fixture'}};}};
 document.querySelector('#authGate').hidden=true;document.querySelector('#rigStudio').hidden=false;
 const script=name=>new Promise((resolve,reject)=>{const s=document.createElement('script');s.src='/multiuser/'+name;s.onload=resolve;s.onerror=reject;document.body.append(s);});
 for(const name of ['media.js','app.js','flow.js','payments.js'])await script(name);
 const {enableVideoIfAvailable}=await import('/multiuser/video-capability.mjs');
 await enableVideoIfAvailable({binding:{request:window.rigRequest,isActive:window.rigSessionActive},window,document,loadScript:script});
 window.fixtureReady=true;`;
 const html=(await readFile(new URL('index.html',frontend),'utf8')).replace(/<script[^>]+auth-bundle.js[^>]*><\/script>/,'<script type="module" src="/boot.js"></script>');
 const resources=new Map([['/',[html,'text/html']],['/boot.js',[boot,'text/javascript']]]);
 for(const name of ['app.js','flow.js','payments.js','generation-ui.js','media.js','video-capability.mjs','screen-recording-crop.mjs','cleanup-contract.mjs','style.css'])
  resources.set('/multiuser/'+name,[await readFile(new URL(name,frontend)),name.endsWith('.css')?'text/css':'text/javascript']);
 for(const name of ['rig-voorbeeld-op-je-foto-v1.mp4','rig-voorbeeld-in-de-video-v1.mp4','rig-voorbeeld-op-je-foto-v1.jpg','rig-voorbeeld-in-de-video-v1.jpg'])
  resources.set('/examples/'+name,[await readFile(new URL(name,examples)),name.endsWith('.jpg')?'image/jpeg':'video/mp4']);
 for(const name of ['dance.mp4','person.jpg'])resources.set('/fixture/'+name,[await readFile(join(temporary,name)),name.endsWith('.jpg')?'image/jpeg':'video/mp4']);

 const assets=new Map(),quotes=[],jobs=[],notice=[];
 server=createServer(async(req,res)=>{
  try{
   const url=new URL(req.url,'http://127.0.0.1');
   if(url.pathname.startsWith('/api/')){
    const raw=Buffer.concat(await Array.fromAsync(req)),json=(data,status=200)=>{res.writeHead(status,{'content-type':'application/json'});res.end(JSON.stringify(data));};
    if(url.pathname==='/api/video-config'&&['?referencePair=1','?promptEdit=1'].includes(url.search))return json({enabled:true,funding:'credits',mode:'live',currency:'EUR',qualities:Object.keys(FIXED_PRODUCTS)});
    if(url.pathname==='/api/start-photo')return json({available:false});
    if(url.pathname==='/api/payments/balance')return json({balance:1000,mode:'live',currency:'EUR',purchasesEnabled:true});
    if(url.pathname==='/api/payments/packages')return json({mode:'live',currency:'EUR',purchasesEnabled:true,packages:[]});
    if(url.pathname==='/api/payments/orders')return json({orders:[]});
    if(url.pathname==='/api/generations/recent')return json({job:null});
    if(url.pathname==='/api/assets'&&req.method==='POST'){
     const kind=req.headers['x-rig-asset-kind'],id=randomUUID(),path=join(temporary,id+(kind==='video'?'.mp4':'.img'));
     assert.ok(['image','video'].includes(kind),'asset kind');await writeFile(path,raw);
     const meta=probe(path),selected=Number(req.headers['x-rig-duration-seconds']);
     assets.set(id,{id,kind,meta,selected,keepSound:req.headers['x-rig-keep-sound']});
     return json({id,kind,status:'ready'});
    }
    if(url.pathname==='/api/generation-quotes'&&req.method==='POST'){
     const body=JSON.parse(raw),video=assets.get(body.videoId),image=assets.get(body.imageId),face=assets.get(body.faceId);
     assert.ok(isFixedQuality(body.quality),'fixed quality '+body.quality);assert.equal(image?.kind,'image');assert.equal(video?.kind,'video');
     if(body.quality==='video-swap'){assert.equal(face?.kind,'image');assert.notEqual(body.faceId,body.imageId);}else assert.equal(body.faceId,null);
     const product=FIXED_PRODUCTS[body.quality],id=randomUUID();quotes.push({id,body,video,image,face});
     return json({id,quality:body.quality,durationSeconds:video.selected,billedSeconds:Math.ceil(video.selected),priceCents:product.priceCents,currency:'EUR',approvalToken:'a'.repeat(43),idempotencyKey:randomUUID(),...(body.quality==='video-swap'?{transferPolicy:'fal-temporary-links-v1'}:{})});
    }
    if(url.pathname==='/api/generations'&&req.method==='POST'){const body=JSON.parse(raw);assert.ok(quotes.some(q=>q.id===body.quoteId));jobs.push(body);return json({id:body.quoteId,state:'queued'},202);}
    if(url.pathname.startsWith('/api/generations/'))return json({id:url.pathname.split('/')[3],state:'processing'});
    throw Error('Unexpected mock API '+req.method+' '+req.url);
   }
   const item=resources.get(url.pathname);
   if(!item){res.writeHead(404).end();return;}
   res.setHeader('content-type',item[1]);res.setHeader('content-security-policy',"default-src 'self'; img-src 'self' blob: data:; media-src 'self' blob:; style-src 'self' 'unsafe-inline'; connect-src 'self'");res.end(item[0]);
  }catch(error){notice.push(error.stack);if(!res.headersSent)res.writeHead(500).end('{}');}
 });
 server.listen(0,'127.0.0.1');await once(server,'listening');const origin='http://127.0.0.1:'+server.address().port;

 browser=spawn(chrome,['--headless=new','--mute-audio','--remote-debugging-pipe','--disable-background-networking','--disable-extensions','--no-first-run','--disable-sync','--disable-component-update','--autoplay-policy=no-user-gesture-required','--user-data-dir='+join(temporary,'profile'),'about:blank'],{stdio:['ignore','ignore','pipe','pipe','pipe']});
 const pending=new Map();let buffer='',sequence=0;
 browser.stderr.on('data',chunk=>{if(/ERROR|FATAL/.test(String(chunk)))diagnostic=String(chunk).slice(0,500);});
 browser.stdio[4].on('data',chunk=>{
  buffer+=chunk;let end;while((end=buffer.indexOf('\0'))>=0){const data=JSON.parse(buffer.slice(0,end));buffer=buffer.slice(end+1);const waiter=pending.get(data.id);if(waiter){pending.delete(data.id);if(data.error)waiter.reject(Error(data.error.message));else waiter.resolve(data.result);}else if(data.method==='Runtime.exceptionThrown')notice.push(data.params.exceptionDetails.exception?.description??data.params.exceptionDetails.text);}
 });
 browser.on('exit',(code,signal)=>{for(const waiter of pending.values())waiter.reject(Error('Chrome stopped '+code+' '+signal+' '+diagnostic));pending.clear();});
 const call=(method,params={},sessionId)=>new Promise((resolve,reject)=>{const id=++sequence;pending.set(id,{resolve,reject});browser.stdio[3].write(JSON.stringify({id,method,params,sessionId})+'\0');});
 const {targetId}=await call('Target.createTarget',{url:'about:blank'}),{sessionId}=await call('Target.attachToTarget',{targetId,flatten:true});
 await call('Runtime.enable',{},sessionId);await call('Page.enable',{},sessionId);await call('Page.bringToFront',{},sessionId);
 const run=async expression=>{const r=await call('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true},sessionId);if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description??r.exceptionDetails.text);return r.result.value;};

 const cases=[
  {quality:'photo-standard',mode:'motion',pro:false,start:1,end:7,phone:true},
  {quality:'photo-pro',mode:'motion',pro:true,start:2,end:10,phone:false},
  {quality:'video-swap',mode:'edit',pro:false,start:0.5,end:8.5,phone:true},
 ];
 for(const c of cases){
  if(c.phone)await call('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true},sessionId);
  else await call('Emulation.clearDeviceMetricsOverride',{},sessionId);
  // Every case is a new customer visit: no saved job or draft from the previous case.
  await run("location.origin==='"+origin+"'&&(sessionStorage.clear(),localStorage.clear())").catch(()=>{});
  await call('Page.navigate',{url:origin+'/'},sessionId);
  for(let i=0;i<150&&!await run('window.fixtureReady===true').catch(()=>false);i++)await new Promise(r=>setTimeout(r,40));
  assert.equal(await run('window.fixtureReady===true'),true,notice.join('\n'));
  const before={quotes:quotes.length,jobs:jobs.length,assets:assets.size};
  await run(`(async()=>{
   const el=id=>document.getElementById(id);
   const wait=async(fn,what)=>{for(let i=0;i<1600;i++){if(fn())return;await new Promise(r=>setTimeout(r,25));}throw Error('Timeout: '+what+' on '+document.body.dataset.flowView+' / '+[el('status'),el('confirmStatus'),el('modeIssue'),el('flowClipLength')].map(n=>n?.textContent??'').join(' / ')+' / prepare '+(el('prepare').disabled?'disabled':'enabled'));};
   const input=(node,value)=>{node.value=String(value);node.dispatchEvent(new Event('input',{bubbles:true}));node.dispatchEvent(new Event('change',{bubbles:true}));};
   const pick=async(id,path,type)=>{const blob=await (await fetch(path)).blob(),dt=new DataTransfer();dt.items.add(new File([blob],path.split('/').pop(),{type}));el(id).files=dt.files;el(id).dispatchEvent(new Event('change',{bubbles:true}));};
   // The two start-screen examples must really decode and play in Chrome.
   await wait(()=>[...document.querySelectorAll('.example-card video')].every(v=>v.readyState>=2&&v.videoWidth===540),'examples decoded');
   if(document.querySelectorAll('.example-card video').length!==2)throw Error('Expected two examples');
   if(!el('filterGallery')||!el('filterDialog'))throw Error('Missing optional filter controls');
   await pick('personInput','/fixture/person.jpg','image/jpeg');
   await pick('motionInput','/fixture/dance.mp4','video/mp4');
   await wait(()=>!el('prepare').disabled,'start screen complete');el('prepare').click();
   await wait(()=>document.querySelector('[data-flow-screen="choose"]').hidden===false,'choose screen');
   if(el('flowTitle').textContent!=='Wat moet er gebeuren?')throw Error('Wrong step 2 title');
   el(${JSON.stringify(c.mode+'ModeButton')}).click();
   await wait(()=>el(${JSON.stringify(c.mode+'ModeButton')}).getAttribute('aria-checked')==='true','mode chosen');
   if(${c.mode==='motion'}){input(el('qualitySlider'),${c.pro?1:0});
    const cost=el('qualityCost').textContent;if(cost!==${JSON.stringify(c.pro?"Pro · kost 2 video's":'Standaard · kost 1 video')})throw Error('Wrong cost: '+cost);}
   else if(!el('qualityControl').hidden&&el('qualityControl').checkVisibility())throw Error('Swap must not show the quality slider');
   await wait(()=>!el('flowClipEnd').disabled,'fragment ready');
   input(el('flowClipStart'),${c.start});input(el('flowClipEnd'),${c.end});
   await wait(()=>el('flowClipLength').textContent.includes(${JSON.stringify(String(c.end-c.start).replace('.',','))}+' s'),'fragment '+el('flowClipLength').textContent);
   // In de video first checks the photo and frame rate; the main action waits.
   await wait(()=>!el('prepare').disabled,'choose screen complete');el('prepare').click();
   await wait(()=>document.querySelector('[data-flow-screen="confirm"]').hidden===false,'confirm screen');
   el('privacyConsent').click();await wait(()=>!el('prepare').disabled,'consent enables the main action');el('prepare').click();
   await wait(()=>el('quoteDialog').open&&!el('confirmGeneration').hidden,'quote dialog');
  })()`);
  assert.equal(quotes.length,before.quotes+1,'exactly one quote');assert.equal(jobs.length,before.jobs,'no job before Start mijn video');
  assert.equal(assets.size-before.assets,c.quality==='video-swap'?3:2,'only swap adds the checked close-up asset');
  assert.equal(await run('window.fixtureFaceChecks'),c.quality==='video-swap'?1:0,'photo products never run the face check');
  const quote=quotes.at(-1),seconds=c.end-c.start;
  assert.equal(quote.body.quality,c.quality);
  if(c.quality==='video-swap')assert.equal(quote.body.prompt,'');
  const media=quote.video.meta,duration=Number(media.format.duration);
  assert.ok(Math.abs(duration-seconds)<.51,`uploaded fragment ${duration}s for chosen ${seconds}s`);
  assert.equal(quote.video.selected,seconds);
  assert.ok(media.streams.some(s=>s.codec_type==='audio'),'fragment keeps its sound');
  const stream=media.streams.find(s=>s.codec_type==='video');assert.ok(Math.min(stream.width,stream.height)>=720,'swap needs at least 720 pixels');
  const quoteBox=await run("(()=>{const r=document.querySelector('#quoteDialog').getBoundingClientRect();return {right:r.right,width:document.documentElement.clientWidth,text:document.querySelector('#quoteMessage').textContent}})()");
  assert.ok(quoteBox.right<=quoteBox.width+1,'quote fits the viewport');assert.doesNotMatch(quoteBox.text,/€|EUR|USD|fal/i,'no euro or provider price in the flow');
  await run("document.querySelector('#confirmGeneration').click()");
  for(let i=0;i<200&&jobs.length===before.jobs;i++)await new Promise(r=>setTimeout(r,20));
  assert.equal(jobs.length,before.jobs+1,'Start mijn video creates exactly one job');
  // The page saves the accepted job after the server counts it; wait, or the
  // next case's storage reset is undone and that visit resumes this job.
  for(let i=0;i<200&&!await run("!!sessionStorage.getItem('rig-generation-job')");i++)await new Promise(r=>setTimeout(r,20));
  assert.deepEqual(notice,[],notice.join('\n'));
  console.log(`PASS ${c.quality}${c.phone?' (phone)':''}: ${seconds} s fragment with sound uploaded, one quote, one job after explicit start`);
 }
}finally{
 if(browser&&browser.exitCode===null){const exited=once(browser,'exit');browser.kill();await exited;}
 server?.close();await rm(temporary,{recursive:true,force:true,maxRetries:5,retryDelay:100});
}
