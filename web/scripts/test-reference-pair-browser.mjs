// Run with a local Chrome/Chromium, ffmpeg and ffprobe. The mock transport and
// browser network policy confine this release check to the loopback interface.
import assert from 'node:assert/strict';
import {mkdtemp,readFile,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createServer} from 'node:http';
import {spawn,execFileSync} from 'node:child_process';
import {once} from 'node:events';

const temporary=await mkdtemp(join(tmpdir(),'rig-pair-browser-'));
const frontend=new URL('../frontend/multiuser/',import.meta.url);
const chrome=process.env.CHROME_BIN??(process.platform==='darwin'?'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome':'chromium');
let browser,server,diagnostic='';
try{
 for(const [id,frequency] of [['A',440],['B',880]]){
  execFileSync('ffmpeg',['-hide_banner','-loglevel','error','-f','lavfi','-i','testsrc2=size=640x360:rate=30:duration=17','-f','lavfi','-i','sine=frequency='+frequency+':duration=17','-c:v','libx264','-c:a','aac','-movflags','faststart',join(temporary,id+'.mp4')]);
  execFileSync('ffmpeg',['-hide_banner','-loglevel','error','-f','lavfi','-i','color='+ (id==='A'?'red':'blue')+':s=640x360','-frames:v','1',join(temporary,id+'.jpg')]);
 }
 const fixtureVideo=await readFile(join(temporary,'A.mp4'));
 const appBoot= `
 window.rigRequirePromptEdit=true;window.rigNativeSite=true;
 window.rigScopedStorage=sessionStorage;window.rigSessionActive=()=>true;
 window.rigRequest=(path,options)=>{if(!path.startsWith('/api/'))throw Error('Unexpected route');return fetch(path,options);};
 window.rigOpenVideo=async()=>URL.createObjectURL(await (await fetch('/A.mp4')).blob());
 window.rigCustomerVerification={mount(){},hide(){},async prepare(){return {challengeId:'fixture',credential:{id:'fixture'}};}};
 document.querySelector('#authGate').hidden=true;document.querySelector('#rigStudio').hidden=false;
 const script=name=>new Promise((resolve,reject)=>{const s=document.createElement('script');s.src='/'+name;s.onload=resolve;s.onerror=reject;document.body.append(s);});
 for(const name of ['media.js','app.js','flow.js'])await script(name);
 const {enableVideoIfAvailable}=await import('/video-capability.mjs');
 await enableVideoIfAvailable({binding:{request:window.rigRequest,isActive:window.rigSessionActive},window,document,loadScript:script});
 window.fixtureReady=true;`;
 const html=(await readFile(new URL('index.html',frontend),'utf8')).replace(/<script[^>]+auth-bundle.js[^>]*><\/script>/,'<script type="module" src="/boot.js"></script>');
 const assets=[],quotes=[],jobs=[],drafts=new Map(),notice=[];
 server=createServer(async(req,res)=>{
  try{
   if(req.url.startsWith('/api/')){
    const raw=Buffer.concat(await Array.fromAsync(req)),body=raw.length&&req.url!=='/api/assets'?JSON.parse(raw):{};
    let data;
    if(req.url==='/api/video-config?referencePair=1')data={enabled:true,qualities:['reference-pair'],funding:'credits',mode:'live',currency:'EUR'};
    else if(req.url==='/api/generations/recent')data={job:null};
    else if(req.url==='/api/payments/balance')data={balance:500,mode:'live',currency:'EUR'};
    else if(req.url==='/api/assets'){
     const id=crypto.randomUUID(),kind=req.headers['x-rig-asset-kind'];
     const path=join(temporary,id+(kind==='video'?'.mp4':'.jpg'));await writeFile(path,raw);
     const meta=JSON.parse(execFileSync('ffprobe',['-v','error','-show_streams','-show_format','-of','json',path]));
     if(kind==='video'){
      assert.equal(req.headers['x-rig-keep-sound'],'true');const selected=Number(req.headers['x-rig-duration-seconds']);assert.ok([4,15].includes(selected));
      assert.ok(Math.abs(Number(meta.format.duration)-selected)<.51,'chosen interval');
      assert.ok(meta.streams.some(s=>s.codec_type==='audio'),'audio stream retained');
      const hashes=execFileSync('ffmpeg',['-v','error','-i',path,'-an','-vf','fps=2','-f','framemd5','-']).toString().split('\n').filter(l=>l&&!l.startsWith('#')).map(l=>l.split(',').at(-1).trim());
      assert.ok(new Set(hashes).size>4,'clip retains distinct frames');
     }else assert.equal(meta.streams[0].codec_name,'mjpeg');
     assets.push({id,kind});data={id,kind,status:'ready'};
    }else if(req.url==='/api/generation-quotes'){
     const id=crypto.randomUUID();assert.equal(body.quality,'reference-pair');assert.equal(body.transferPolicy,'fal-temporary-links-v1');
     assert.deepEqual(Object.keys(body).sort(),['quality','sources','durationSeconds','prompt','transferPolicy'].sort());
     assert.ok(body.sources.every(s=>assets.some(a=>a.id===s.id&&a.kind===s.kind)));
     quotes.push({id,request:body});data={id,quality:body.quality,durationSeconds:body.durationSeconds,billedSeconds:body.durationSeconds,transferPolicy:body.transferPolicy,currency:'EUR',priceCents:151,approvalToken:'a'.repeat(43),idempotencyKey:crypto.randomUUID()};
    }else if(req.url==='/api/video-drafts'){
     assert.ok(quotes.some(q=>q.id===body.trialQuoteId));drafts.set(body.trialQuoteId,body.fullDurationSeconds);data={saved:true,expiresAt:Date.now()+60000};
    }else if(req.url==='/api/generations'){
     assert.equal(body.transferConsent,'fal-temporary-links-v1');assert.ok(body.verification);jobs.push(body.quoteId);data={id:body.quoteId,state:'completed'};
    }else if(req.url.endsWith('/draft')){
     const id=req.url.split('/').at(-2),q=quotes.find(q=>q.id===id),seconds=drafts.get(id);
     data=seconds?{available:true,quality:'reference-pair',selectedSeconds:seconds,durationSeconds:seconds,expiresAt:Date.now()+60000,request:{...q.request,durationSeconds:seconds}}:{available:false,reason:'missing'};
    }else if(req.url.startsWith('/api/generations/'))data={id:req.url.split('/').at(-1),state:'completed',videoPath:req.url+'/video'};
    else throw Error('Unexpected mock API '+req.url);
    res.setHeader('content-type','application/json');res.end(JSON.stringify(data));return;
   }
   const route=req.url.split('?')[0].split('/').pop();
   let content,mime;
   if(!route){content=html;mime='text/html';}
   else if(route==='boot.js'){content=appBoot;mime='text/javascript';}
   else if(['app.js','flow.js','generation-ui.js','media.js','video-capability.mjs','style.css'].includes(route)){content=await readFile(new URL(route,frontend));mime=route.endsWith('.css')?'text/css':'text/javascript';}
   else if(/^[AB]\.(mp4|jpg)$/.test(route)){content=route==='A.mp4'?fixtureVideo:await readFile(join(temporary,route));mime=route.endsWith('jpg')?'image/jpeg':'video/mp4';}
   else{res.writeHead(404).end();return;}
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
 for(const [a,b] of [['image','image'],['video','image'],['image','video'],['video','video']]){
  const assetCount=assets.length,quoteCount=quotes.length,jobCount=jobs.length,trial=a==='image'&&b==='image',twoClips=a==='video'&&b==='video',outputSeconds=twoClips?30:8;
  await call('Page.navigate',{url:origin+'/?case='+a+b},sessionId);
  for(let i=0;i<120&&!await run('window.fixtureReady===true');i++)await new Promise(r=>setTimeout(r,40));
  assert.equal(await run('window.fixtureReady===true'),true,notice.join('\n'));
  const text=await run(`(async()=>{
   const el=id=>document.getElementById(id);
   const wait=async fn=>{for(let i=0;i<600;i++){if(fn())return;await new Promise(r=>setTimeout(r,50));}throw Error('Timeout: '+document.body.dataset.flowView+' '+[...document.querySelectorAll('dialog[open]')].map(d=>d.textContent.slice(-580)).join(' ')+' '+el('pairIssue').textContent+' '+el('status').textContent);};
   el('prepare').click();
   for(const [label,kind] of [['A',${JSON.stringify(a)}],['B',${JSON.stringify(b)}]]){
    const path=label+(kind==='video'?'.mp4':'.jpg'),blob=await (await fetch('/'+path)).blob(),input=el('pairFile'+label),dt=new DataTransfer();
    dt.items.add(new File([blob],path,{type:blob.type}));input.files=dt.files;input.dispatchEvent(new Event('change',{bubbles:true}));
    await wait(()=>kind==='video'?!el('pairClip'+label).hidden:el('pairImage'+label).complete&&el('pairImage'+label).naturalWidth>0);
    if(kind==='video'){el('pairLength'+label).value='${twoClips?15:4}';el('pairLength'+label).dispatchEvent(new Event('input',{bubbles:true}));el('pairStart'+label).value='0.5';el('pairStart'+label).dispatchEvent(new Event('input',{bubbles:true}));}
   }
   if(${twoClips}){
    el('pairLengthB').value='16';el('pairLengthB').dispatchEvent(new Event('input',{bubbles:true}));if(!el('prepare').disabled||!el('pairIssue').textContent.includes('30'))throw Error('Overlong source pair accepted');
    el('pairLengthB').value='15';el('pairLengthB').dispatchEvent(new Event('input',{bubbles:true}));
   }
   await wait(()=>!el('prepare').disabled);el('prepare').click();if(document.body.dataset.flowView!=='where')throw Error('Sources did not open review');
   el('pairOutput').value='${outputSeconds}';el('pairOutput').dispatchEvent(new Event('input',{bubbles:true}));el('prepare').click();
   el('editPrompt').value='Maak bron B het onderwerp en gebruik de kleuren van bron A.';el('editPrompt').dispatchEvent(new Event('input',{bubbles:true}));
   el(${trial?"'tryShortVideo'":"'chooseFullVideo'"}).click();el('confirmBrief').click();
   await wait(()=>el('uploadDialog').open);el('confirmUpload').click();
   await wait(()=>el('quoteDialog').open&&!el('confirmGeneration').hidden);
   return el('quoteMessage').textContent;
  })()`);
  assert.match(text,/1,51/);assert.equal(jobs.length,jobCount,'zero generations until explicit consent');assert.deepEqual(assets.slice(assetCount).map(s=>s.kind),[a,b]);
  const quoted=quotes[quoteCount].request;assert.deepEqual(quoted.sources,assets.slice(assetCount));assert.equal(quoted.durationSeconds,trial?5:outputSeconds);assert.equal(quoted.prompt,'Maak bron B het onderwerp en gebruik de kleuren van bron A.');
  await run("document.querySelector('#confirmGeneration').click()");
  for(let i=0;i<150&&jobs.length===jobCount;i++)await new Promise(r=>setTimeout(r,20));assert.equal(jobs.length,jobCount+1);
  if(trial){
   await run(`(async()=>{const wait=async fn=>{for(let i=0;i<180;i++){if(fn())return;await new Promise(r=>setTimeout(r,25));}throw Error('Vervolg ontbreekt: '+document.querySelector('#status').textContent);};
   const el=id=>document.getElementById(id);await wait(()=>document.body.dataset.flowView==='result'&&!el('prepare').hidden&&!el('prepare').disabled);el('prepare').click();
   await wait(()=>el('briefDialog').open);el('confirmBrief').click();await wait(()=>el('uploadDialog').open);el('confirmUpload').click();await wait(()=>el('quoteDialog').open&&!el('confirmGeneration').hidden);})()`);
   assert.equal(quotes.at(-1).request.durationSeconds,8);assert.deepEqual(quotes.at(-1).request.sources,quoted.sources);assert.equal(assets.length,assetCount+2);assert.equal(jobs.length,jobCount+1);
  }
  assert.deepEqual(notice,[]);console.log('PASS '+a+' + '+b+' → ordered files, requested duration and prompt, quoted price, confirmed mock job'+(trial?', full trial continuation':''));
 }
}finally{
 if(browser&&browser.exitCode===null&&browser.signalCode===null){const stopped=once(browser,'exit');browser.kill();await stopped;}
 if(server?.listening){const closed=once(server,'close');server.close();server.closeAllConnections();await closed;}
 await rm(temporary,{recursive:true,force:true,maxRetries:3});
}
