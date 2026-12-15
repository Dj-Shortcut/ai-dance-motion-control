// Offline jsdom fixture for the fixed-product customer flow
// (index.html + app.js + flow.js + generation-ui.js, optionally payments.js).
// No network, no provider and no real media encoding is used.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {webcrypto} from 'node:crypto';
import {installCustomerVerificationStub} from './customer-security-ui-test-helper.mjs';

export const FIXED_QUALITIES=['photo-standard','photo-pro','video-swap'];
export const source=name=>readFileSync(new URL(`./frontend/multiuser/${name}`,import.meta.url),'utf8');
export const settle=async(check,label='Fixed flow did not settle')=>{for(let i=0;i<300;i++){if(check())return;await new Promise(resolve=>setTimeout(resolve,5));}throw Error(label);};
const PRICES={'photo-standard':250,'photo-pro':500,'video-swap':500};

export async function fixedFlow({
 qualities=FIXED_QUALITIES,funding='credits',balance=1250,payments=false,generation=true,
 video={duration:20,width:1280,height:720},image={width:1280,height:960},
 storage=new Map(),fps=null,capability={supported:true},verification,
 quoteResponse,generationResponse,statusResponse,recentJob=null,packages,nativeSite=true,html,sponsorState='eligible',faceCheck,filterGallery,claudeQuote,beforeGeneration
}={}){
 const {JSDOM}=await import('jsdom');
 const dom=new JSDOM(html??source('index.html'),{url:'https://rig.example.chatgpt.site/',runScripts:'outside-only'});
 const w=dom.window,d=w.document,el=id=>d.getElementById(id);
 const calls=[],prepared=[],quotes=[],starts=[],uploads=[],checkouts=[],faceChecks=[],imagePreparations=[];
 let currentBalance=balance,jobs=0;
 w.Blob=Blob;Object.defineProperty(w,'crypto',{configurable:true,value:webcrypto});
 w.rigNativeSite=nativeSite;w.rigVideoEnabled=true;w.rigVideoFunding=funding;w.rigVideoMode='live';w.rigVideoQualities=[...qualities];w.rigSessionActive=()=>true;
 w.rigCheckSwapFace=async input=>{faceChecks.push(input);return faceCheck?faceCheck(input,faceChecks.length):{status:'usable',sharpness:400,closeUp:{x:10,y:10,w:60,h:80},width:1280,height:960};};
 w.rigCreateFilterGallery=options=>filterGallery?filterGallery(options,w):{render(){},dispose(){}};
 const security=installCustomerVerificationStub(w,verification?{prepare:verification}:undefined);
 w.rigScopedStorage={getItem:key=>storage.get(key)??null,setItem:(key,value)=>storage.set(key,String(value)),removeItem:key=>storage.delete(key)};
 w.rigCheckout=async url=>checkouts.push(url);
 w.URL.createObjectURL=()=>`blob:rig-local-${Math.random()}`;w.URL.revokeObjectURL=()=>{};
 w.requestAnimationFrame=()=>1;w.cancelAnimationFrame=()=>{};w.HTMLElement.prototype.scrollIntoView=function(){};w.scrollTo=()=>{};
 w.HTMLCanvasElement.prototype.getContext=()=>({drawImage(){}});
 if(fps!==null)w.rigMeasureFrameRate=async()=>fps;
 el('authGate').hidden=true;el('rigStudio').hidden=false;
 for(const dialog of d.querySelectorAll('dialog')){dialog.showModal=function(){this.open=true;};dialog.close=function(){if(!this.open)return;this.open=false;this.dispatchEvent(new w.Event('close'));};}
 for(const node of d.querySelectorAll('video')){
  for(const [key,value] of Object.entries({duration:video.duration,currentTime:0,paused:true,readyState:2,videoWidth:video.width,videoHeight:video.height}))Object.defineProperty(node,key,{configurable:true,writable:true,value});
  node.pause=()=>{};node.play=async()=>{};node.load=()=>{};
 }
 w.Image=class{constructor(){this.naturalWidth=image.width;this.naturalHeight=image.height;}set src(value){queueMicrotask(()=>this.onload?.());}};
 const dimensions=(source,crop={x:0,y:0,w:100,h:100})=>{const width=source?.videoWidth||source?.naturalWidth||0,height=source?.videoHeight||source?.naturalHeight||0;return {width:Math.round(width*crop.w/100),height:Math.round(height*crop.h/100)};};
 w.rigMedia={
  preparationCapability:options=>typeof capability==='function'?capability(options):capability,
  bounds:crop=>crop,dimensions,paint(){},
  videoDimensions:(node,crop,{minSide=0}={})=>{const size=dimensions(node,crop);if(Math.min(size.width,size.height)<minSide)throw Error('too small');return size;},
  prepareImage:async(source,crop)=>{imagePreparations.push({source,crop:{...crop}});return {blob:new Blob(['prepared-image'],{type:'image/jpeg'}),width:1280,height:960};},
  prepareImageFile:async()=>({blob:new Blob(['prepared-image'],{type:'image/jpeg'}),width:1280,height:960}),
  prepareVideo:async(node,crop,start,duration,keepSound,progress,options)=>{const output={blob:new Blob(['prepared-clip'],{type:'video/mp4'}),duration,width:1280,height:720};prepared.push({start,duration,keepSound,crop:{...crop},options});return output;}
 };
 w.rigOpenVideo=async path=>`blob:rig-private-${path.split('/').at(-2)}`;
 const json=(data,status=200)=>Response.json(data,{status});
 w.rigRequest=async(path,options={})=>{
  calls.push([path,options]);
  if(path==='/api/generations/recent')return json({job:recentJob});
  if(path==='/api/payments/balance')return json({mode:'live',currency:'EUR',purchasesEnabled:true,frozen:false,balance:currentBalance});
  if(path==='/api/sponsor-invitations/status')return json({state:sponsorState,remainingCents:currentBalance});
  if(path==='/api/payments/packages')return json({mode:'live',currency:'EUR',purchasesEnabled:true,frozen:false,packages:packages??[{id:'credits-5',amountCents:500,credits:500,available:true},{id:'credits-10',amountCents:1000,credits:1000,available:true},{id:'credits-25',amountCents:2500,credits:2500,available:true}]});
  if(path==='/api/payments/orders')return json({orders:[]});
  if(path==='/api/payments/create')return json({checkoutUrl:'https://www.mollie.com/checkout/test-fixture'});
  if(path==='/api/assets'){const kind=options.headers['X-Rig-Asset-Kind'];uploads.push({kind,headers:{...options.headers}});return json({id:`asset-${uploads.length}`,kind,status:'ready'});}
  if(/^\/api\/generation-quotes\/[0-9a-f-]{36}$/.test(path)){const value=await claudeQuote?.(path.split('/').at(-1));if(value instanceof Response)return value;if(value)return json(value);}
  if(path==='/api/generation-quotes'){
   const input=JSON.parse(options.body);quotes.push(input);
   const custom=await quoteResponse?.(input,quotes.length);if(custom instanceof Response)return custom;
   const id=`quote-${quotes.length}`,own=funding==='owner-provider';
   return json({id,quality:input.quality,...(own?{funding:'owner-provider',providerCurrency:'USD',providerEstimateUsdMicros:1400000}:{priceCents:PRICES[input.quality],currency:'EUR'}),durationSeconds:Number(uploads.at(-1)?.headers['X-Rig-Duration-Seconds']),approvalToken:'a'.repeat(43),idempotencyKey:`approval-${id}`,...(input.transferPolicy?{transferPolicy:input.transferPolicy}:{}),...(custom??{})});
  }
  if(path==='/api/generations'){
   const input=JSON.parse(options.body);starts.push(input);
   const custom=await generationResponse?.(input);if(custom instanceof Response)return custom;
   const quote=quotes[Number(input.quoteId.split('-')[1])-1];if(quote&&funding!=='owner-provider')currentBalance-=PRICES[quote.quality];
   return json({id:`job-${++jobs}`,state:'queued',...(custom??{})});
  }
  if(/^\/api\/generations\/job-\d+$/.test(path)){const id=path.split('/').at(-1);return json((await statusResponse?.(id))??{id,state:'completed',videoPath:`/api/generations/${id}/video`});}
  throw Error('Unexpected fixed-flow request: '+path);
 };
 w.eval(source('app.js'));w.eval(source('flow.js'));
 beforeGeneration?.(w);
 if(generation)w.eval(source('generation-ui.js'));
 if(payments)w.eval(source('payments.js'));
 const fire=(node,type)=>node.dispatchEvent(new w.Event(type,{bubbles:true}));
 const file=(id,name,type)=>{const value=new w.File(['original-file'],name,{type});Object.defineProperty(el(id),'files',{configurable:true,value:[value]});fire(el(id),'change');return value;};
 const view=name=>[...d.querySelectorAll('[data-flow-screen]')].find(node=>node.dataset.flowScreen===name);
 const showing=name=>!!view(name)&&!view(name).hidden;
 const f={dom,w,d,el,calls,prepared,quotes,starts,uploads,checkouts,faceChecks,imagePreparations,storage,security,fire,file,view,showing,
  get balance(){return currentBalance;},set balance(value){currentBalance=value;},
  async pick(){file('personInput','photo.jpg','image/jpeg');file('motionInput','dance.mp4','video/mp4');fire(el('motionVideo'),'loadedmetadata');await settle(()=>!el('prepare').disabled,'Files were not accepted: '+el('status').textContent);},
  next(){assert.equal(el('prepare').disabled,false,`primary disabled on ${d.body.dataset.flowView}: ${el('status').textContent} ${el('modeIssue').textContent}`);el('prepare').click();},
  slider(value){el('qualitySlider').value=String(value);fire(el('qualitySlider'),'input');},
  consent(checked=true){el('privacyConsent').checked=checked;fire(el('privacyConsent'),'change');},
  async toConfirm({mode='photo',tier='standard'}={}){await f.pick();f.next();if(mode==='video')el('editModeButton').click();if(tier==='pro')f.slider(1);await settle(()=>!el('prepare').disabled,'Choose screen stayed blocked: '+el('modeIssue').textContent);f.next();assert.ok(f.showing('confirm'));f.consent();},
  async quote(options){await f.toConfirm(options);f.next();await settle(()=>!el('confirmGeneration').hidden||/[a-z]/i.test(el('quoteMessage').textContent)&&!w.rigGenerationBusy(),'Quote did not settle: '+el('quoteMessage').textContent);},
  async complete(options){await f.quote(options);assert.equal(el('confirmGeneration').hidden,false,el('quoteMessage').textContent);el('confirmGeneration').click();await settle(()=>f.showing('result')&&!el('resultVideo').hidden&&!w.rigGenerationBusy(),'Result did not appear: '+el('quoteMessage').textContent);},
  flowText(){return [...d.querySelectorAll('[data-flow-screen]:not([hidden]), footer, #quoteDialog, #creditsDialog')].map(node=>node.textContent).join(' ');},
  close(){w.dispatchEvent(new w.PageTransitionEvent('pagehide',{persisted:false}));w.rigGenerationDispose?.();w.rigFlowDispose?.();w.rigPaymentsDispose?.();w.close();}
 };
 return f;
}
