// Local click-through preview of the customer UI. Fake in-memory backend only:
// no sign-in, no Mollie, no fal.ai, no stored user media. Only the optional
// public filter catalog/media are fetched through the production read-only proxy.
// Run: npm run preview:ui  ->  http://localhost:8788
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {join,extname} from 'node:path';
import {FIXED_PRODUCTS,isFixedQuality} from '../fixed-products.mjs';
import {handleFilterCatalogRequest} from '../filter-catalog-proxy.mjs';
import {FACE_STATIC_ASSETS} from '../face-static-assets.mjs';
import {build} from 'esbuild';
import {parseArgs} from 'node:util';

const root=fileURLToPath(new URL('../',import.meta.url)),frontend=join(root,'frontend/multiuser');
const {values:previewOptions}=parseArgs({options:{port:{type:'string'},host:{type:'string'},strictPort:{type:'boolean'}}});
const port=Number(previewOptions.port??process.env.PORT)||8788,host=previewOptions.host??(process.env.SITES_MANAGED_LINUX_CONTAINER==='1'?'0.0.0.0':'127.0.0.1');
if(!Number.isInteger(port)||port<1||port>65535||!['127.0.0.1','0.0.0.0','localhost'].includes(host))throw Error('Invalid local preview address.');
const START_BALANCE=1250,VIDEO_SECONDS_TO_FINISH=Number(process.env.RIG_PREVIEW_RENDER_SECONDS)||8;
const PACKAGES=[{id:'videos-2',amountCents:500,credits:500},{id:'videos-4',amountCents:1000,credits:1000},{id:'videos-10',amountCents:2500,credits:2500}];
const TYPES={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.mjs':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.png':'image/png','.svg':'image/svg+xml','.ico':'image/x-icon','.mp4':'video/mp4','.jpg':'image/jpeg'};
// Only the files the browser UI needs; never the server modules beside them.
const SERVED=new Set(['style.css','media.js','app.js','flow.js','payments.js','generation-ui.js','video-capability.mjs','screen-recording-crop.mjs','cleanup-contract.mjs','rig-filters.mjs','rig-filter-gallery.mjs']);
const browserBundles=new Map();
for(const [url,name,format]of [['/multiuser/swap-face-check.mjs','swap-face-check.mjs','esm'],['/multiuser/swap-face-worker.js','swap-face-worker.mjs','iife']]){
 const result=await build({entryPoints:[join(frontend,name)],bundle:true,format,platform:'browser',target:'es2022',write:false,logLevel:'silent'});
 browserBundles.set(url,result.outputFiles[0].text);
}

const sample=['test/fixtures/reference-720.mp4','test/fixtures/input.mp4','test/fixtures/silent-6.mp4'].map(path=>join(root,path)).find(existsSync)??null;
const state={balance:START_BALANCE,assets:new Map(),quotes:new Map(),jobs:new Map(),orders:new Map(),latestJob:null};

const BOOT=`
import {enableVideoIfAvailable} from '/multiuser/video-capability.mjs';
const prefix='rig-preview:';
window.rigScopedStorage={getItem:k=>sessionStorage.getItem(prefix+k),setItem:(k,v)=>sessionStorage.setItem(prefix+k,v),removeItem:k=>sessionStorage.removeItem(prefix+k)};
window.rigRequest=(path,options={})=>fetch(path,options);
window.rigSessionActive=()=>true;
window.rigOpenVideo=async path=>{const response=await fetch(path);if(!response.ok)throw Error('Geen video.');return URL.createObjectURL(await response.blob());};
// Preview: no Mollie page. Pretend the payment succeeded and return like Mollie would.
window.rigCheckout=async()=>{await fetch('/api/preview/pay',{method:'POST'});location.assign('/?payment=return');};
// Preview: the passkey step is skipped.
window.rigCustomerVerification={prepare:async()=>({preview:true}),mount(){},hide(){},cancel(){},dispose(){}};
const el=id=>document.getElementById(id);
el('authGate').hidden=true;el('rigStudio').hidden=false;
const loadScript=name=>new Promise((resolve,reject)=>{const script=document.createElement('script');script.src='/multiuser/'+name;script.onload=resolve;script.onerror=reject;document.body.appendChild(script);});
for(const name of ['media.js','app.js','flow.js','payments.js'])await loadScript(name);
// Embedded/background browser panes can refuse local MP4 recording. The preview
// then uploads the chosen file unchanged so the rest of the flow stays clickable.
const realPrepareVideo=window.rigMedia.prepareVideo;
window.rigMedia.prepareVideo=async(video,...args)=>{try{return await realPrepareVideo(video,...args);}catch(error){console.warn('Preview: lokale voorbereiding mislukt, origineel bestand gebruikt.',error);return {blob:await (await fetch(video.src)).blob()};}};
await enableVideoIfAvailable({binding:{request:window.rigRequest,isActive:()=>true},window,document,loadScript});
const reset=document.createElement('button');reset.type='button';reset.className='account';reset.textContent='Preview resetten';
reset.addEventListener('click',async()=>{await fetch('/api/preview/reset',{method:'POST'});sessionStorage.clear();location.assign('/');});
el('authLogout').after(reset);
`;

const json=(res,value,status=200)=>{res.writeHead(status,{'content-type':'application/json; charset=utf-8','cache-control':'no-store'});res.end(JSON.stringify(value));};
async function body(req){const chunks=[];let size=0;for await(const chunk of req){size+=chunk.length;if(size>40*1024*1024)throw Error('too large');chunks.push(chunk);}return Buffer.concat(chunks);}
const jobView=job=>{
 if(job.state!=='completed'&&Date.now()>=job.readyAt)job.state=sample?'completed':'failed';
 if(job.state==='failed'&&!job.refunded){state.balance+=job.priceCents;job.refunded=true;}
 return job.state==='completed'?{id:job.id,state:'completed',videoPath:`/api/generations/${job.id}/video`}:job.state==='failed'?{id:job.id,state:'failed',refundConfirmed:true,failureReason:{nl:'Er is geen voorbeeldvideo gevonden.'}}:{id:job.id,state:'processing'};
};

async function api(req,res,url){
 const path=url.pathname,method=req.method;
 if(path==='/api/preview/reset'&&method==='POST'){Object.assign(state,{balance:START_BALANCE,assets:new Map(),quotes:new Map(),jobs:new Map(),orders:new Map(),latestJob:null});return json(res,{ok:true});}
 if(path==='/api/preview/pay'&&method==='POST'){for(const order of state.orders.values())if(order.state==='open')order.state='paid-pending';return json(res,{ok:true});}
 if(path==='/api/video-config'&&['?referencePair=1','?promptEdit=1'].includes(url.search)&&method==='GET')return json(res,{enabled:true,funding:'credits',mode:'live',currency:'EUR',qualities:Object.keys(FIXED_PRODUCTS)});
 if(path==='/api/start-photo'&&method==='GET')return json(res,{available:false});
 if(path==='/api/payments/balance'&&method==='GET')return json(res,{balance:state.balance,mode:'live',currency:'EUR',purchasesEnabled:true});
 if(path==='/api/payments/packages'&&method==='GET')return json(res,{mode:'live',currency:'EUR',purchasesEnabled:true,packages:PACKAGES});
 if(path==='/api/payments/orders'&&method==='GET')return json(res,{orders:[...state.orders.entries()].map(([requestId,o])=>({requestId,amountCents:o.amountCents,state:o.state==='paid'?'paid':'open'}))});
 if(path==='/api/payments/create'&&method==='POST'){
  const data=JSON.parse((await body(req)).toString()||'{}'),pack=PACKAGES.find(p=>p.id===data.packageId);
  if(!pack||!/^[A-Za-z0-9_-]{12,80}$/.test(data.requestId||''))return json(res,{error:'Ongeldig pakket.'},400);
  state.orders.set(data.requestId,{state:'open',amountCents:pack.amountCents,credits:pack.credits});
  return json(res,{checkoutUrl:'https://www.mollie.com/checkout/preview-only'});
 }
 const order=path.match(/^\/api\/payments\/orders\/([A-Za-z0-9_-]{12,80})\/reconcile$/);
 if(order&&method==='POST'){
  const item=state.orders.get(order[1]);if(!item)return json(res,{error:'Niet gevonden.'},404);
  if(item.state==='paid-pending'){item.state='paid';state.balance+=item.credits;}
  return json(res,{state:item.state==='paid'?'paid':'canceled'});
 }
 if(path==='/api/generations/recent'&&method==='GET'){const job=state.latestJob&&state.jobs.get(state.latestJob);return json(res,{job:job?jobView(job):null});}
 if(path==='/api/assets'&&method==='POST'){
  const kind=req.headers['x-rig-asset-kind'],bytes=await body(req);
  if(!['image','video'].includes(kind)||!bytes.length)return json(res,{error:'Ongeldig bestand.'},400);
  const id=randomUUID(),duration=Number(req.headers['x-rig-duration-seconds']);
  state.assets.set(id,{kind,duration:kind==='video'?duration:null});
  return json(res,{id,kind,status:'ready'});
 }
 if(path==='/api/generation-quotes'&&method==='POST'){
  const data=JSON.parse((await body(req)).toString()||'{}'),video=state.assets.get(data.videoId),image=state.assets.get(data.imageId);
  if(!isFixedQuality(data.quality))return json(res,{error:'Kies Op je foto of In de video.'},400);
  const product=FIXED_PRODUCTS[data.quality],swap=data.quality==='video-swap';
  if(image?.kind!=='image'||video?.kind!=='video')return json(res,{error:'Niet gevonden.'},404);
  if(!(video.duration>=3&&video.duration<=product.maxSeconds))return json(res,{code:'fixed_duration',error:`Kies een fragment van 3 tot ${product.maxSeconds} seconden.`},400);
  if(swap&&(data.prompt!==''||data.transferPolicy!=='fal-temporary-links-v1'))return json(res,{error:'Ongeldige aanvraag.'},400);
  const id=randomUUID();state.quotes.set(id,{quality:data.quality,priceCents:product.priceCents});
  return json(res,{id,quality:data.quality,durationSeconds:video.duration,billedSeconds:Math.ceil(video.duration),priceCents:product.priceCents,currency:'EUR',...(swap?{transferPolicy:'fal-temporary-links-v1'}:{})});
 }
 if(path==='/api/generations'&&method==='POST'){
  const data=JSON.parse((await body(req)).toString()||'{}'),quote=state.quotes.get(data.quoteId);
  if(!quote)return json(res,{error:'Niet gevonden.'},404);
  if(state.balance<quote.priceCents)return json(res,{code:'insufficient_credits',error:'Je hebt niet genoeg video\'s.'},402);
  state.balance-=quote.priceCents;state.quotes.delete(data.quoteId);
  const id=randomUUID();state.jobs.set(id,{id,state:'processing',priceCents:quote.priceCents,readyAt:Date.now()+VIDEO_SECONDS_TO_FINISH*1000});state.latestJob=id;
  return json(res,{id,state:'queued'},202);
 }
 const job=path.match(/^\/api\/generations\/([A-Za-z0-9-]+)(\/video|\/draft)?$/);
 if(job&&method==='GET'){
  const item=state.jobs.get(job[1]);if(!item)return json(res,{error:'Niet gevonden.'},404);
  if(job[2]==='/draft')return json(res,{available:false,reason:'missing'});
  const view=jobView(item);
  if(job[2]==='/video'){if(view.state!=='completed'||!sample)return json(res,{error:'Video is nog niet beschikbaar.'},404);res.writeHead(200,{'content-type':'video/mp4','cache-control':'no-store'});return res.end(await readFile(sample));}
  return json(res,view);
 }
 return json(res,{error:'Niet beschikbaar in de preview.'},404);
}

const server=createServer(async(req,res)=>{
 try{
  const url=new URL(req.url,`http://${req.headers.host||'localhost'}`);
  if(url.pathname.startsWith('/rig-filters/')){
   const response=await handleFilterCatalogRequest(new Request(url,{method:req.method}));
   res.writeHead(response.status,Object.fromEntries(response.headers));return res.end(Buffer.from(await response.arrayBuffer()));
  }
  if(url.pathname.startsWith('/api/'))return await api(req,res,url);
  if(req.method!=='GET')return json(res,{error:'Niet gevonden.'},404);
  if(url.pathname==='/preview/phone'){
   res.writeHead(200,{'content-type':TYPES['.html'],'cache-control':'no-store'});
   return res.end('<!doctype html><html lang="nl"><meta name="viewport" content="width=device-width,initial-scale=1"><title>RIG telefoonpreview</title><style>body{margin:0;background:#252b2c;display:grid;place-items:center;min-height:100vh}iframe{width:390px;height:844px;max-width:100vw;border:0;background:#0f1517}</style><iframe src="/" title="RIG telefoonweergave — 390 × 844"></iframe></html>');
  }
  if(!url.search&&browserBundles.has(url.pathname)){res.writeHead(200,{'content-type':TYPES['.mjs'],'cache-control':'no-store'});return res.end(browserBundles.get(url.pathname));}
  if(!url.search&&Object.hasOwn(FACE_STATIC_ASSETS,url.pathname)){
   const config=FACE_STATIC_ASSETS[url.pathname];res.writeHead(200,{'content-type':config.type,'cache-control':'no-store'});return res.end(await readFile(join(root,'vendor/face/v1',config.name)));
  }
  if(url.pathname==='/'||url.pathname==='/index.html'){
   const html=(await readFile(join(frontend,'index.html'),'utf8')).replace(/<script src="\/multiuser\/auth-bundle\.js"[^>]*><\/script>/,'<script type="module" src="/preview/boot.mjs"></script>');
   res.writeHead(200,{'content-type':TYPES['.html'],'cache-control':'no-store'});return res.end(html);
  }
  // Synthetic test clip, handy when no own video is at hand.
  if(url.pathname==='/preview/sample.mp4'&&sample){res.writeHead(200,{'content-type':TYPES['.mp4'],'cache-control':'no-store'});return res.end(await readFile(sample));}
  if(url.pathname==='/preview/boot.mjs'){res.writeHead(200,{'content-type':TYPES['.mjs'],'cache-control':'no-store'});return res.end(BOOT);}
  const name=url.pathname.startsWith('/multiuser/')?url.pathname.slice('/multiuser/'.length):null;
  const branding={'/favicon.ico':'favicon.ico','/favicon.svg':'favicon.svg','/apple-touch-icon.png':'apple-touch-icon.png'}[url.pathname];
  const example=/^\/examples\/(rig-voorbeeld-[a-z-]+-v1\.(mp4|jpg))$/.exec(url.pathname)?.[1];
  const file=name&&SERVED.has(name)?join(frontend,name):branding?join(root,'branding',branding):example?join(root,'examples',example):null;
  if(!file)return json(res,{error:'Niet gevonden.'},404);
  res.writeHead(200,{'content-type':TYPES[extname(file)]??'application/octet-stream','cache-control':'no-store'});res.end(await readFile(file));
 }catch(error){if(!res.headersSent)json(res,{error:'Preview-fout.'},500);else res.end();console.error(error);}
});
server.listen(port,host,()=>{
 console.log(`RIG UI preview: http://localhost:${port}  (fake backend, ${START_BALANCE/250} video's, no payments, no fal.ai)`);
 if(!sample)console.log('No sample result video found; run `npm run fixtures` (needs ffmpeg) to finish fake videos.');
});
