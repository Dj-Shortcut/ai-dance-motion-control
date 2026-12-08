import ui from './rig-sites-ui-bundle.mjs';
import {createRigMcp,DIRECTORY_MCP_QUERY} from './rig-mcp.mjs';
import {createChatgptFilePreparer} from './rig-chatgpt-files.mjs';
import {commerceDocument} from './commerce-documents.mjs';
import {CLEANUP_STATIC_ASSETS,OCR_WORKER_POLICY} from './cleanup-static-assets.mjs';
import {handleNativeSiteLogin,preferredLanguage} from './native-sites-login.mjs';
import {handleConnectorSiteLogin} from './connector-sites-login.mjs';
import {connectorPolicy,socialPolicy} from './social-policy.mjs';
import {enabledSocialProviders,handleSocialLogin} from './social-login.mjs';
import {renderStudioSocialLogin} from './social-login-ui.mjs';
import {readSocialSessionCookie} from './social-transaction.mjs';
import {SOCIAL_SERVICE_SUBJECT,sitesDigest,signSitesBridgeRequest,sitesPath,sitesPaymentPath,sitesFinancePath,sitesAdministrationPath,sitesOwnerSecurityPath,sitesCustomerSecurityPath,sitesAccountServicePath,sitesStartPhotoPath,sitesTesterCodePath,sitesRequestBodyLimit,sitesPreparationWrite,sitesProtocolConfig} from './sites-bridge-protocol.mjs';

const USER=/^u-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const json=(value,status=200)=>Response.json(value,{status,headers:{'cache-control':'no-store','x-content-type-options':'nosniff','referrer-policy':'no-referrer'}});
const reject=(status=403)=>json({error:status===401?'Meld je aan bij RIG.':'Deze aanvraag is niet toegestaan.'},status);
const subject=req=>{const id=req.headers.get('oai-authenticated-user-id');return id&&id!==SOCIAL_SERVICE_SUBJECT&&id.length<=512&&!/[\u0000-\u001f\u007f]/.test(id)?id:null};
// Display fields supplied by Sites dispatch, never by a browser body or a tool.
// They are not used for account identity, permissions, payments or merging users.
function accountProfile(req){
 let displayName=null,email=null;
 const forbidden=/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/;
 const raw=req.headers.get('oai-authenticated-user-full-name');
 if(raw&&raw.length<=2048&&req.headers.get('oai-authenticated-user-full-name-encoding')==='percent-encoded-utf-8'){
  try{const value=decodeURIComponent(raw).normalize('NFC').trim();if(value.length>0&&value.length<=120&&!forbidden.test(value))displayName=value}catch{}
 }
 const address=req.headers.get('oai-authenticated-user-email')?.trim();
 if(address&&address.length<=254&&!forbidden.test(address)&&/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(address))email=address;
 return {displayName,email};
}
const PUBLIC_BRAND_ASSETS=Object.freeze({
 '/favicon.ico':{type:'image/x-icon',cache:'public, max-age=3600'},
 '/favicon.svg':{type:'image/svg+xml',cache:'public, max-age=3600'},
 '/apple-touch-icon.png':{type:'image/png',cache:'public, max-age=3600'},
 '/social/rig-share-v1.png':{type:'image/png',cache:'public, max-age=31536000, immutable'},
 // Two fixed example videos for the start screen. Versioned names, so immutable.
 '/examples/rig-voorbeeld-op-je-foto-v1.mp4':{type:'video/mp4',cache:'public, max-age=31536000, immutable',range:true},
 '/examples/rig-voorbeeld-op-je-foto-v1.jpg':{type:'image/jpeg',cache:'public, max-age=31536000, immutable'},
 '/examples/rig-voorbeeld-in-de-video-v1.mp4':{type:'video/mp4',cache:'public, max-age=31536000, immutable',range:true},
 '/examples/rig-voorbeeld-in-de-video-v1.jpg':{type:'image/jpeg',cache:'public, max-age=31536000, immutable'}
});
// Safari only plays video that answers single byte-range requests.
function byteRange(header,size){
 const match=/^bytes=(\d*)-(\d*)$/.exec(header??'');if(!match||(match[1]===''&&match[2]===''))return null;
 let start,end;
 if(match[1]===''){const suffix=Number(match[2]);if(!suffix)return false;start=Math.max(0,size-suffix);end=size-1}
 else{start=Number(match[1]);end=match[2]===''?size-1:Math.min(Number(match[2]),size-1)}
 return start<=end&&start<size?{start,end}:false;
}
function androidPublicDocument(path,env){
 if(path==='/android/manifest.webmanifest')return {type:'application/manifest+json',body:{id:'/android/',name:'RIG',short_name:'RIG',lang:'nl',start_url:'/android/',scope:'/android/',display:'standalone',background_color:'#111416',theme_color:'#111416',icons:[{src:'/favicon.svg',sizes:'any',type:'image/svg+xml',purpose:'any'}]}};
 if(path==='/.well-known/assetlinks.json'){
  // Only operator-pinned public signing certificates can associate this exact
  // package. Native login and passkeys share the native certificate binding.
  const valid=value=>typeof value==='string'&&value.length===95&&/^([0-9A-Fa-f]{2}:){31}[0-9A-Fa-f]{2}$/.test(value);
  const entries=[];
  const add=(fingerprint,relation)=>{if(!valid(fingerprint))return;const cert=fingerprint.toUpperCase();let entry=entries.find(e=>e.target.sha256_cert_fingerprints[0]===cert);if(!entry){entry={relation:[],target:{namespace:'android_app',package_name:'dev.andyarijs.rig',sha256_cert_fingerprints:[cert]}};entries.push(entry);}if(!entry.relation.includes(relation))entry.relation.push(relation);};
  add(env.RIG_ANDROID_APP_SIGNING_SHA256,'delegate_permission/common.handle_all_urls');
  add(env.RIG_NATIVE_ANDROID_SIGNING_SHA256,'delegate_permission/common.handle_all_urls');
  add(env.RIG_NATIVE_ANDROID_SIGNING_SHA256,'delegate_permission/common.get_login_creds');
  return {type:'application/json',body:entries};
 }
 return null;
}
// Secondary action for the assistant connector. It is added to the served
// Studio page only while the operator switch is on, both on the sign-in card
// (visible before signing in) and under the Start screen intro. A build without
// these exact anchors is served unchanged.
const STUDIO_TRACKING_PARAMS=new Set(['fbclid','utm_source','utm_medium','utm_campaign','utm_term','utm_content']);
function studioQueryAllowed(url){
 if(!url.search)return true;
 if(!['/','/multiuser/','/android/'].includes(url.pathname))return false;
 let count=0,payment=false;
 for(const [name,value]of url.searchParams){
  if(++count>16||value.length>4096)return false;
  if(STUDIO_TRACKING_PARAMS.has(name))continue;
  if(name!=='payment'||payment||url.pathname!=='/'||value!=='return')return false;
  payment=true;
 }
 return true;
}
function selectedBridge(env){
 if(env.RIG_PRODUCTION_PAYMENTS_ENABLED!=='yes')return env;
 const production={...env,RIG_SITES_BRIDGE_ORIGIN:env.RIG_PRODUCTION_BRIDGE_ORIGIN,RIG_SITES_BRIDGE_KEY:env.RIG_PRODUCTION_SITES_BRIDGE_KEY};
 // The live realm has its own identity and ledger. An incomplete deployment
 // cannot silently show fictitious test money as a customer's paid balance.
 if(production.RIG_SITES_BRIDGE_ORIGIN!=='https://rig-api.shortcut-computerguy.workers.dev'||!sitesProtocolConfig(production))throw Error('Production bridge unavailable');
 return production;
}
async function readBytes(stream,max,timeout=30000){
 if(!stream)return new Uint8Array();
 const reader=stream.getReader(),chunks=[];let size=0,timer;
 const deadline=new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Read timeout')),timeout)});
 try{for(;;){const {done,value}=await Promise.race([reader.read(),deadline]);if(done)break;size+=value.byteLength;if(size>max)throw Error('Body too large');chunks.push(value)}const output=new Uint8Array(size);let p=0;for(const chunk of chunks){output.set(chunk,p);p+=chunk.byteLength}return output}
 finally{clearTimeout(timer);try{void reader.cancel().catch(()=>{})}catch{}}
}
async function readJson(res,max=32768){if(!res.ok)throw Error('Backend unavailable');return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(await readBytes(res.body,max)))}
function safeResponse(response){
 const headers=new Headers({'cache-control':'private, no-store','x-content-type-options':'nosniff','referrer-policy':'no-referrer'});
 for(const key of ['content-type','content-length','content-disposition','content-security-policy','x-frame-options','accept-ranges','content-range']){const value=response.headers.get(key);if(value!==null)headers.set(key,value)}
 return new Response(response.body,{status:response.status,headers});
}

// Add RIG's exact public install URL here once verified outside the publisher account.
const verifiedRigPluginListings=Object.freeze([]);
const connectLabels=Object.freeze({nl:'Koppel met ChatGPT',en:'Connect to ChatGPT',fr:'Connecter à ChatGPT'});
function publicPluginListing(listings){
 if(!Array.isArray(listings)||listings.length!==1||typeof listings[0]!=='string')return null;
 const url=listings[0];
 const match=/^https:\/\/chatgpt\.com\/(?:apps|plugins)\/([A-Za-z0-9][A-Za-z0-9_-]{0,127})(?:\/([A-Za-z0-9][A-Za-z0-9_-]{0,127}))?\/?$/.exec(url);
 if(!match)return null;
 const segments=match.slice(1).filter(Boolean);
 if(segments.some(part=>/^(?:search|directory|docs|documentation|install|add|manage|settings|connect|categories|category|discover|featured)$/i.test(part)||/^(?:(?:plugin_)?asdk_app_sites_|appgprj_)/i.test(part)))return null;
 if(segments.length===1&&segments[0].toLowerCase()==='app')return null;
 return url;
}

// This Worker is deployed only through Sites. Its authenticated identity
// header is supplied by Sites dispatch; the public Cloudflare relay accepts
// only the HMAC signed requests constructed here, never this plain header.
export function createRigSitesApp({fetchImpl=fetch,uiFiles=ui,prepareFiles=createChatgptFilePreparer({fetchImpl}),verifiedPluginListings=verifiedRigPluginListings,socialProviderTransport}={}){
 const pluginListing=publicPluginListing(verifiedPluginListings);
 async function socialStore(env,action,data,ctx){
  if(env.RIG_PRODUCTION_PAYMENTS_ENABLED!=='yes')throw Error('Live session service unavailable');
  const selected=selectedBridge(env);
  const identity=ctx?{verifiedSubjectHash:ctx.subjectHash}:{subject:SOCIAL_SERVICE_SUBJECT};
  const {pilotUserId}=socialPolicy(env);
  if(pilotUserId && action!=='revoke')data={...data,pilotUserId};
  const signed=await signSitesBridgeRequest({env:selected,...identity,path:'/api/internal/social/'+action,method:'POST',
   headers:{'content-type':'application/json'},body:new TextEncoder().encode(JSON.stringify(data))});
  const response=await fetchImpl(new Request(signed,{signal:AbortSignal.timeout(15000)}));
  if(!response.ok){
   // A missing or disabled service must never sign someone out or create another wallet.
   const failure=await response.json().catch(()=>null);
   throw Object.assign(Error('Direct sign-in unavailable'),{status:response.status,code:failure?.error});
  }
  return readJson(response,8192);
 }
 async function context(req,env,{allowSocial=true,signal,pilotAdmission=false,requirePilotAccount=false}={}){
  const identity=subject(req);
  const token=allowSocial&&enabledSocialProviders(env,{allowPilot:true}).length?readSocialSessionCookie(req.headers.get('cookie')):null;
  if(!identity&&!token)return null;
  const selected=selectedBridge(env);if(!sitesProtocolConfig(selected))return null;
  const hostedHash=identity?await sitesDigest(new TextEncoder().encode(selected.RIG_SITES_PROJECT_ID+'\0'+identity)):null;
  const {pilotUserId}=socialPolicy(env);
  let grant;
  if(token){
   try{grant=await socialStore(env,'resolve',{token},null)}catch(error){
    if(error.status!==401||error.code!=='invalid_session')throw error;
   }
   if(grant&&(!/^[a-f0-9]{64}$/.test(grant.subjectHash)||!USER.test(grant.userId)))throw Error('Invalid social grant');
   if(grant&&pilotUserId && grant.userId!==pilotUserId)throw Error('Invalid pilot grant');
   if(grant&&hostedHash&&hostedHash!==grant.subjectHash)throw Object.assign(Error('Conflicting sessions'),{code:'session_conflict'});
  }
  if(!identity&&!grant)return null;
  const subjectHash=hostedHash??grant.subjectHash;
  if(pilotAdmission||requirePilotAccount){
   // /api/session can initialize a first-time hosted account. A rollout check
   // must only read an existing mapping, even if another visitor opens the URL.
   const known=identity?await socialStore(env,'pilot-account',{},{subjectHash}):grant;
   if(!pilotUserId||known?.userId!==pilotUserId)throw Object.assign(Error('Pilot account unavailable'),{status:403});
   if(pilotAdmission)return {userId:pilotUserId,subjectHash,authSource:identity?'sites':'social'};
  }
  const signer=identity?{subject:identity}:{verifiedSubjectHash:subjectHash};
  const request=async(path,options={})=>{
   const method=options.method??'GET';if(!sitesPath(path,method))return reject();
   let body=new Uint8Array();
   if(options.body!==undefined&&options.body!==null){
    if(typeof options.body==='string')body=new TextEncoder().encode(options.body);
    else if(options.body instanceof Uint8Array)body=options.body;
    else if(options.body instanceof ArrayBuffer)body=new Uint8Array(options.body);
    else if(options.body instanceof Blob)body=new Uint8Array(await options.body.arrayBuffer());
    else throw Error('Unsupported server body');
   }
   const signed=await signSitesBridgeRequest({env:selected,...signer,path,method,headers:options.headers??{},body});
   const longWrite=sitesPreparationWrite(path,method)||method==='POST'&&sitesStartPhotoPath(path,method);
   return fetchImpl(new Request(signed,{signal:signal??AbortSignal.timeout(longWrite?120000:45000)}));
  };
  const session=await readJson(await request('/api/session'),2048);
  if(!USER.test(session?.userId??'')||(grant&&grant.userId!==session.userId))throw Error('Invalid backend identity');
  if(env.RIG_PRODUCTION_PAYMENTS_ENABLED==='yes'&&(session.mode!=='live'||session.currency!=='EUR'||typeof session.purchasesEnabled!=='boolean'||!Number.isSafeInteger(session.balanceCents)))throw Error('Invalid production session');
  return {userId:session.userId,subjectHash,authSource:identity?'sites':'social',request,session};
 }
 async function recordAccountActivity(req,env,ctx,execution){
  if(env.RIG_PRODUCTION_PAYMENTS_ENABLED!=='yes'||!ctx)return;
  // Display metadata comes only from this platform-authenticated request.
  // Keep it separate from identity, login-code issuance and wallet authority.
  const activity=(async()=>{try{
   const response=await ctx.request('/api/internal/account-activity',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(ctx.authSource==='sites'?accountProfile(req):{displayName:null,email:null})});
   if(response.body)void response.body.cancel().catch(()=>{});
  }catch{}})();
  // Profile reporting is optional. A missing store or background-task hook
  // must never break an otherwise verified web/native sign-in.
  try{if(typeof execution?.waitUntil==='function')execution.waitUntil(activity);else await activity}catch{}
 }
 return {async fetch(req,env,execution){
  let url;try{url=new URL(req.url)}catch{return reject()}
  if(url.origin!==env.RIG_SITES_PRODUCER_ORIGIN)return reject();
  if(url.pathname==='/.well-known/openai-apps-challenge'){
   const token=env.RIG_OPENAI_APPS_CHALLENGE;
   if(!['GET','HEAD'].includes(req.method)||url.search||typeof token!=='string'||token.length===0||token.length>512||/[^!-~]/.test(token))return reject(404);
   return new Response(req.method==='HEAD'?null:token,{headers:{'content-type':'text/plain; charset=utf-8','cache-control':'no-store','x-content-type-options':'nosniff'}});
  }
  if(['/auth/link-proof.js','/auth/signout-cleanup.js'].includes(url.pathname)){
   const script=uiFiles[url.pathname];
   if(req.method!=='GET'||url.search||(url.pathname==='/auth/link-proof.js'&&!enabledSocialProviders(env,{allowPilot:true}).length)||typeof script!=='string')return reject(404);
   return new Response(script,{headers:{'Content-Type':'text/javascript; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
  }
  if(url.pathname.startsWith('/auth/')){
   try{return await handleSocialLogin(req,env,{context,hasHostedLogin:request=>Boolean(subject(request)),store:(action,data,ctx)=>socialStore(env,action,data,ctx),...socialProviderTransport})??reject(404)}
   catch{return json({error:'Sign-in unavailable.'},503)}
  }
  if(url.pathname.startsWith('/native/'))return await handleNativeSiteLogin(req,env,{context:async(request,environment)=>{
   const ctx=await context(request,environment);await recordAccountActivity(request,environment,ctx,execution);return ctx;
  },readBytes,fetchImpl})??reject(404);
  if(url.pathname.startsWith('/connect/'))return await handleConnectorSiteLogin(req,env,{context,readBytes})??reject(404);
  const androidDocument=androidPublicDocument(url.pathname,env);
  if(androidDocument){
   if(!['GET','HEAD'].includes(req.method)||url.search)return reject(404);
   return new Response(req.method==='HEAD'?null:JSON.stringify(androidDocument.body),{headers:{'content-type':androidDocument.type,'cache-control':'public, max-age=300','x-content-type-options':'nosniff','referrer-policy':'no-referrer','content-security-policy':"default-src 'none'; frame-ancestors 'none'"}});
  }
  // Only these fixed, account-independent assets may be publicly cached.
  // Typed build entries preserve binary bytes; their content type is not input.
  if(Object.hasOwn(PUBLIC_BRAND_ASSETS,url.pathname)){
   if(!['GET','HEAD'].includes(req.method)||url.search)return reject(404);
   const asset=uiFiles[url.pathname],config=PUBLIC_BRAND_ASSETS[url.pathname];
   if(asset?.kind!=='public-brand-asset'||typeof asset.base64!=='string')return reject(404);
   let bytes;try{bytes=Uint8Array.from(atob(asset.base64),char=>char.charCodeAt(0))}catch{return reject(404)}
   if(!bytes.byteLength)return reject(404);
   const headers={'content-type':config.type,'content-length':String(bytes.byteLength),'cache-control':config.cache,'x-content-type-options':'nosniff','referrer-policy':'no-referrer','content-security-policy':"default-src 'none'; style-src 'unsafe-inline'; sandbox"};
   if(config.range){
    headers['accept-ranges']='bytes';
    const range=byteRange(req.headers.get('range'),bytes.byteLength);
    if(range===false)return new Response(null,{status:416,headers:{...headers,'content-length':'0','content-range':`bytes */${bytes.byteLength}`}});
    if(range){
     const part=bytes.subarray(range.start,range.end+1);
     return new Response(req.method==='HEAD'?null:part,{status:206,headers:{...headers,'content-length':String(part.byteLength),'content-range':`bytes ${range.start}-${range.end}/${bytes.byteLength}`}});
    }
   }
   return new Response(req.method==='HEAD'?null:bytes,{headers});
  }
  if(Object.hasOwn(CLEANUP_STATIC_ASSETS,url.pathname)){
   if(!['GET','HEAD'].includes(req.method)||url.search)return reject(404);
   const config=CLEANUP_STATIC_ASSETS[url.pathname],asset=uiFiles[url.pathname];
   if(asset?.kind!=='public-cleanup-asset'||typeof asset.base64!=='string'||asset.base64.length>Math.ceil(config.max/3)*4)return reject(404);
   let bytes;try{bytes=Uint8Array.from(atob(asset.base64),char=>char.charCodeAt(0))}catch{return reject(404)}
   if(!bytes.byteLength||bytes.byteLength>config.max)return reject(404);
   return new Response(req.method==='HEAD'?null:bytes,{headers:{'content-type':config.type,'content-length':String(bytes.byteLength),'cache-control':'public, max-age=3600','x-content-type-options':'nosniff','referrer-policy':'no-referrer','cross-origin-resource-policy':'same-origin','content-security-policy':config.worker?OCR_WORKER_POLICY:"default-src 'none'; sandbox"}});
  }
  if(req.method==='GET'){
   const language=url.search===''?'nl':/^\?lang=(nl|en|fr)$/.exec(url.search)?.[1];
   if(language){const document=commerceDocument(url.pathname,language);if(document)return document;}
  }
  if(url.pathname==='/mcp'){
   const studioOnly=url.search===DIRECTORY_MCP_QUERY;
   if(url.search&&!studioOnly)return reject(404);
   const handler=createRigMcp({authenticate:r=>context(r,env,{allowSocial:false}),appOrigin:url.origin,studioOnly,
    qualities:env.RIG_EDIT_ENABLED==='yes'?['standard','pro','edit-standard']:['standard','pro'],
    workflows:[{id:'motion_control',maxDurationSeconds:30,animalSingingVerified:false},...(env.RIG_EDIT_ENABLED==='yes'?[{id:'orchestra_edit',maxDurationSeconds:15,animalSingingVerified:false}]:[])],
    ...(studioOnly?{}:{
     prepareFiles,
     issueApproval:async(ctx,quote)=>readJson(await ctx.request('/api/chatgpt/quote-approvals',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({quoteId:quote.quoteId})})),
     consumeApproval:async(ctx,value)=>readJson(await ctx.request('/api/chatgpt/quote-approvals/consume',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(value)}))
    })});
   try{return await handler(req)}catch{return json({error:'RIG is tijdelijk niet beschikbaar.'},503)}
  }
  if(url.pathname.startsWith('/api/')){
   if(!['GET','POST'].includes(req.method))return reject(405);
   if(req.method==='POST'&&(req.headers.get('origin')!==url.origin||!['same-origin','none',null].includes(req.headers.get('sec-fetch-site'))))return reject();
   // The approval issuance API is a server-only adapter. Browsers obtain it
   // only as part of their owned, validated quote response.
   if(url.pathname.startsWith('/api/chatgpt/')||url.pathname.startsWith('/api/internal/'))return reject(404);
   const paymentRead=req.method==='GET'&&['/api/payments/balance','/api/payments/packages','/api/payments/orders'].includes(url.pathname)&&!url.search;
   const googleConfig=req.method==='GET'&&url.pathname==='/api/payments/google-play/config'&&!url.search;
   const googleConfirm=req.method==='POST'&&url.pathname==='/api/payments/google-play/confirm'&&!url.search;
   const production=env.RIG_PRODUCTION_PAYMENTS_ENABLED==='yes';
   if(!production&&(sitesFinancePath(url.pathname+url.search,req.method)||sitesAdministrationPath(url.pathname+url.search,req.method)||sitesOwnerSecurityPath(url.pathname+url.search,req.method)||sitesCustomerSecurityPath(url.pathname+url.search,req.method)))return reject(404);
   if(!production&&(sitesAccountServicePath(url.pathname+url.search,req.method)||sitesStartPhotoPath(url.pathname+url.search,req.method)||sitesTesterCodePath(url.pathname+url.search,req.method)))return reject(404);
   if(!production&&sitesPaymentPath(url.pathname+url.search,req.method)&&!paymentRead&&!googleConfig&&!googleConfirm)return reject(404);
   if(!paymentRead&&!googleConfig&&!googleConfirm&&!sitesPath(url.pathname+url.search,req.method))return reject(404);
   let ctx;try{ctx=await context(req,env)}catch(error){
    if(error.code==='session_conflict')return json({code:'session_conflict',error:'Meld je eerst af en kies daarna één RIG-account.'},409);
    return json({error:'RIG is tijdelijk niet beschikbaar.'},503);
   }
   if(!ctx)return reject(401);
   const expected=req.headers.get('x-rig-expected-user');
   if(expected!==null&&expected!==ctx.userId||req.method==='POST'&&expected!==ctx.userId)return reject();
   // The signed private service owns Google's purchase verification and wallet
   // writes. A browser flag, credit amount or token can never enable them here.
   if(!production&&googleConfig)return json({enabled:false});
   if(!production&&googleConfirm)return json({code:'google_play_not_configured',error:'Aankopen via Google Play zijn nog niet beschikbaar.'},503);
   if(req.method==='GET'&&url.pathname==='/api/session'&&!url.search){
    await recordAccountActivity(req,env,ctx,execution);
    return json(ctx.session);
   }
   if(paymentRead&&!production){
    const state={currency:'EUR',mode:'test',purchasesEnabled:false};
    if(url.pathname.endsWith('/balance'))return Number.isSafeInteger(ctx.session.balanceCents)?json({balance:ctx.session.balanceCents,frozen:ctx.session.frozen===true,...state}):json({error:'Tegoed is tijdelijk niet beschikbaar.'},503);
    return json(url.pathname.endsWith('/packages')?{packages:[],...state}:{orders:[]});
   }
   try{
    const max=sitesRequestBodyLimit(url.pathname,req.method),length=req.headers.get('content-length');
    if(length&&(!/^\d+$/.test(length)||Number(length)>max))return reject(413);
    const body=req.method==='POST'?await readBytes(req.body,max):undefined;
    const response=await ctx.request(url.pathname+url.search,{method:req.method,headers:req.headers,body});
    if(url.pathname==='/api/generation-quotes'&&req.method==='POST'&&response.ok){
     const quote=await readJson(response),approvalResponse=await ctx.request('/api/chatgpt/quote-approvals',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({quoteId:quote.id})});
     if(approvalResponse.status===409){if(approvalResponse.body)void approvalResponse.body.cancel();return json(quote,201)}
     const approval=await readJson(approvalResponse);
     return json({...quote,approvalToken:approval.approvalToken,idempotencyKey:approval.idempotencyKey},201);
    }
    return safeResponse(response);
   }catch{return json({error:'De aanvraag kon niet worden afgerond. Controleer eerst je bestaande opdracht.'},503)}
  }
  // Share tracking is ignored only on studio HTML entries, never forwarded or
  // reflected. A Mollie return remains a hint; payment is verified separately.
  if(req.method!=='GET'||!studioQueryAllowed(url))return reject(404);
  // The store marker belongs only to this explicit entry. Direct access to
  // its internal build asset must not select another checkout context.
  if(url.pathname==='/android/index.html')return reject(404);
  const android=url.pathname==='/android/';
  const path=android?'/android/index.html':url.pathname==='/'||url.pathname==='/multiuser/'?'/multiuser/index.html':url.pathname;
  let asset=uiFiles[path];if(typeof asset!=='string')return reject(404);
  const type=path.endsWith('.html')?'text/html; charset=utf-8':path.endsWith('.css')?'text/css; charset=utf-8':'text/javascript; charset=utf-8';
  let body=asset;
  const showClaude=connectorPolicy(env).mode==='public'&&env.RIG_PRODUCTION_PAYMENTS_ENABLED==='yes';
  if(path==='/multiuser/index.html'&&(pluginListing||showClaude)){
   const lang=preferredLanguage(req.headers.get('accept-language'))??'nl';
   const links=[];
   if(pluginListing)links.push(`<a class="rig-connect-link" href="${pluginListing}" target="_blank" rel="noopener noreferrer" lang="${lang}">${connectLabels[lang]}</a>`);
   if(showClaude){
    const label={nl:'Koppel met Claude',en:'Connect to Claude',fr:'Connecter à Claude'}[lang];
    links.push(`<a class="rig-connect-link" href="/connect/claude" lang="${lang}">${label}</a>`);
   }
   body=asset.replace('<!--rig-connect-signin-->',links.join('')).replace('<!--rig-connect-home-->',links.join(''));
  }
  const direct=(path==='/multiuser/index.html'||android)?enabledSocialProviders(env):[];
  if((path==='/multiuser/index.html'||android) && socialPolicy(env).pilotUserId && readSocialSessionCookie(req.headers.get('cookie'))) {
   body=body.replace('<!--rig-direct-signin-->','<span id="rigPilotSignout" hidden></span>');
  }
  if(direct.length)body=renderStudioSocialLogin(body,{providers:direct,language:preferredLanguage(req.headers.get('accept-language')),android});
  const formSources=direct.map(id=>id==='google'?'https://accounts.google.com':'https://appleid.apple.com').join(' ');
  return new Response(body,{headers:{'content-type':type,'cache-control':'no-store','x-content-type-options':'nosniff','referrer-policy':direct.length?'same-origin':'no-referrer','x-frame-options':'DENY','permissions-policy':(android?'payment=(self), ':'')+'publickey-credentials-create=(self), publickey-credentials-get=(self)','content-security-policy':"default-src 'self'; script-src 'self'; worker-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; media-src 'self' blob:; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'"+(formSources?' '+formSources:'')+"; frame-ancestors 'none'"}});
 }};
}
export default createRigSitesApp();
export const rigSitesTesting={readBytes,subject,safeResponse,accountProfile};
