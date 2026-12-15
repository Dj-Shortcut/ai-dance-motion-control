// Prepare a fixed-price RIG video inside Claude.
//
// The user picks a photo and a motion clip in an MCP App panel. Each file goes
// from their device straight to their own RIG account with a single-use upload
// ticket that is bound to the file's size and SHA-256. RIG then quotes the
// price. Starting and paying never happen here: the panel only opens RIG
// Studio, where the existing passkey confirmation starts the video.
import {FIXED_PRODUCTS,FIXED_MIN_SECONDS,PHOTO_STANDARD,PHOTO_PRO} from './fixed-products.mjs';
import {REFERENCE_PAIR_CONFIG_PATH} from './reference-pair-contract.mjs';
import {PROMPT_EDIT_CONFIG_PATH} from './prompt-edit-contract.mjs';
import {SITES_BODY_MAX,sitesDigest} from './sites-bridge-protocol.mjs';
import {signedRequest} from './native-api.mjs';
import {claudeVideoWidget} from './claude-video-widget.mjs';

export const CLAUDE_VIDEO_RESOURCE='ui://rig/make-video.html';
export const CLAUDE_UPLOAD_TTL=10*60*1000;
export const CLAUDE_UPLOADS_PER_HOUR=30;
export const CLAUDE_OPEN_UPLOADS=4;
export const CLAUDE_QUOTE_PARAM='rig-claude-quote';
// Identical to RIG Studio's fixed instruction for "Op je foto".
export const CLAUDE_PHOTO_PROMPT='Laat de persoon op mijn foto de bewegingen uit de video natuurlijk nadoen. Behoud het uiterlijk van mijn foto.';
export const CLAUDE_VIDEO_PRODUCTS=Object.freeze([PHOTO_STANDARD,PHOTO_PRO]);
const LABELS={[PHOTO_STANDARD]:'Op je foto · Standaard',[PHOTO_PRO]:'Op je foto · Pro'};
const UNIT_CENTS=FIXED_PRODUCTS[PHOTO_STANDARD].priceCents;
const MAX_SECONDS=Math.max(...CLAUDE_VIDEO_PRODUCTS.map(id=>FIXED_PRODUCTS[id].maxSeconds));
const IMAGE_TYPES=['image/jpeg','image/png','image/webp'],VIDEO_TYPES=['video/mp4','video/webm','video/quicktime'];
const TICKET=/^[A-Za-z0-9_-]{43}$/,UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,HASH=/^[a-f0-9]{64}$/,ID=/^[A-Za-z0-9_-]{1,100}$/;
const PATH=/^\/connector\/uploads\/([A-Za-z0-9_-]{43})$/;

export const claudeUploadPath=path=>typeof path==='string'&&PATH.test(path);
const object=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const exact=(o,required,optional=[])=>object(o)&&required.every(k=>Object.hasOwn(o,k))&&Object.keys(o).every(k=>required.includes(k)||optional.includes(k));
const schema=(properties={},required=[])=>({type:'object',properties,required,additionalProperties:false});
const base64url=bytes=>btoa(String.fromCharCode(...bytes)).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
const hashText=value=>sitesDigest(new TextEncoder().encode(value));

class PanelError extends Error{}
const refuse=message=>{throw new PanelError(message);};

const productSchema=schema({id:{enum:[...CLAUDE_VIDEO_PRODUCTS]},label:{type:'string'},minSeconds:{const:FIXED_MIN_SECONDS},maxSeconds:{type:'integer'},costVideos:{type:'integer'}},['id','label','minSeconds','maxSeconds']);
export const CLAUDE_VIDEO_TOOLS=Object.freeze([
 {name:'rig_make_video',title:'Maak een RIG-video',
  description:'Open in dit gesprek een RIG-paneel waarin de gebruiker zelf één foto en één bewegingsvideo kiest voor "Op je foto". De bestanden gaan rechtstreeks van het toestel naar het eigen RIG-account en RIG toont daarna de prijs. Bestanden uit het gesprek kun je niet doorgeven. Deze tool start en betaalt niets: de gebruiker start de video pas in RIG Studio, na bevestiging met de eigen passkey.',
  inputSchema:schema(),
  outputSchema:schema({available:{type:'boolean'},funding:{enum:['credits','owner-provider',null]},products:{type:'array',items:productSchema},balanceVideos:{type:['integer','null']},studioUrl:{type:'string'}},['available','funding','products','balanceVideos','studioUrl']),
  annotations:{readOnlyHint:true,destructiveHint:false,idempotentHint:true,openWorldHint:false},
  _meta:{ui:{resourceUri:CLAUDE_VIDEO_RESOURCE,visibility:['model','app']}}},
 {name:'rig_prepare_upload',title:'Maak een eenmalige uploadlink',
  description:'Alleen voor het RIG-paneel: maakt een eenmalige link van tien minuten om één gekozen bestand met deze grootte en SHA-256 naar het eigen RIG-account te sturen.',
  inputSchema:schema({kind:{enum:['image','video']},contentType:{enum:[...IMAGE_TYPES,...VIDEO_TYPES]},size:{type:'integer',minimum:1,maximum:SITES_BODY_MAX},sha256:{type:'string',pattern:'^[a-f0-9]{64}$'},seconds:{type:'integer',minimum:FIXED_MIN_SECONDS,maximum:MAX_SECONDS},startSeconds:{type:'number',minimum:0,maximum:3600},keepSound:{type:'boolean'}},['kind','contentType','size','sha256']),
  outputSchema:schema({uploadUrl:{type:'string'},expiresAt:{type:'integer'}},['uploadUrl','expiresAt']),
  annotations:{readOnlyHint:false,destructiveHint:false,idempotentHint:false,openWorldHint:false},
  _meta:{ui:{resourceUri:CLAUDE_VIDEO_RESOURCE,visibility:['app']}}},
 {name:'rig_quote_video',title:'Vraag de videoprijs op',
  description:'Alleen voor het RIG-paneel: vraagt de prijs op voor de net geüploade foto en video. Start en betaalt niets; geeft de link naar RIG Studio om te bevestigen.',
  inputSchema:schema({product:{enum:[...CLAUDE_VIDEO_PRODUCTS]},imageId:{type:'string',pattern:UUID.source},videoId:{type:'string',pattern:UUID.source},keepSound:{type:'boolean'}},['product','imageId','videoId','keepSound']),
  outputSchema:schema({quoteId:{type:'string'},product:{enum:[...CLAUDE_VIDEO_PRODUCTS]},durationSeconds:{type:'number'},funding:{enum:['credits','owner-provider']},costVideos:{type:['integer','null']},balanceVideos:{type:['integer','null']},enough:{type:'boolean'},providerEstimateUsdMicros:{type:['integer','null']},expiresAt:{type:'integer'},confirmUrl:{type:'string'}},['quoteId','product','durationSeconds','funding','costVideos','balanceVideos','enough','providerEstimateUsdMicros','expiresAt','confirmUrl']),
  annotations:{readOnlyHint:false,destructiveHint:false,idempotentHint:false,openWorldHint:false},
  _meta:{ui:{resourceUri:CLAUDE_VIDEO_RESOURCE,visibility:['app']}}}
]);
export const CLAUDE_VIDEO_TOOL_NAMES=Object.freeze(CLAUDE_VIDEO_TOOLS.map(t=>t.name));

export function claudeVideoResource({bridge,site}){
 return {uri:CLAUDE_VIDEO_RESOURCE,name:'RIG-video maken',mimeType:'text/html;profile=mcp-app',description:'Kies een foto en een video, bekijk de prijs en bevestig in RIG Studio.',
  text:claudeVideoWidget({bridge,site}),
  _meta:{ui:{csp:{connectDomains:[bridge],resourceDomains:[]},prefersBorder:true}}};
}

// Only these signed routes are reachable from the panel tools.
const ROUTES=new Set(['GET '+REFERENCE_PAIR_CONFIG_PATH,'GET '+PROMPT_EDIT_CONFIG_PATH,'GET /api/session','POST /api/generation-quotes']);

export function createClaudeVideo({db,env,grant,dispatch,bridge,site,now=Date.now}){
 async function api(path,{method='GET',json,fallback}={}){
  if(!ROUTES.has(method+' '+path))throw Error('Route not allowed');
  const req=new Request(bridge+path,{method,...(json!==undefined?{headers:{'content-type':'application/json'},body:JSON.stringify(json)}:{})});
  const res=await dispatch(await signedRequest(req,env,grant,path),env);
  if(!(res instanceof Response))throw Error('Invalid response');
  if(fallback&&[400,404].includes(res.status)){if(res.body)void res.body.cancel().catch(()=>{});return api(fallback);}
  let data=null;try{data=await res.json();}catch{}
  if(!res.ok){
   if(res.status===402||data?.code==='insufficient_credits')refuse('Je hebt niet genoeg video’s voor deze video. Koop video’s in RIG Studio.');
   if(res.status===429)refuse('Er zijn te veel aanvragen. Wacht even en probeer opnieuw.');
   if([400,409].includes(res.status)&&typeof data?.error==='string'&&data.error.length<=300)refuse(data.error);
   refuse('RIG is tijdelijk niet beschikbaar. Er is niets gestart of betaald.');
  }
  return data;
 }
 async function offer(){
  const config=await api(REFERENCE_PAIR_CONFIG_PATH,{fallback:PROMPT_EDIT_CONFIG_PATH});
  if(!object(config)||typeof config.enabled!=='boolean')throw Error('Invalid config');
  const funding=['credits','owner-provider'].includes(config.funding)?config.funding:null;
  if(!config.enabled||!funding||config.invitationLimits!=null||!Array.isArray(config.qualities)||!object(config.fixedProducts))return {funding:null,products:[]};
  if(funding==='credits'&&(config.mode!=='live'||config.currency!=='EUR'))return {funding:null,products:[]};
  const products=CLAUDE_VIDEO_PRODUCTS.flatMap(id=>{
   const item=config.fixedProducts[id],product=FIXED_PRODUCTS[id];
   if(!config.qualities.includes(id)||item?.maxDurationSeconds!==product.maxSeconds)return [];
   if(funding==='credits'&&(item.currency!=='EUR'||item.priceCents!==product.priceCents))return [];
   return [{id,label:LABELS[id],minSeconds:FIXED_MIN_SECONDS,maxSeconds:product.maxSeconds,...(funding==='credits'?{costVideos:product.priceCents/UNIT_CENTS}:{})}];
  });
  return {funding:products.length?funding:null,products};
 }
 async function balanceVideos(funding){
  if(funding!=='credits')return null;
  // The same wallet read as the connector's rig_get_account.
  const session=await api('/api/session');
  if(session?.userId!==grant.userId||!Number.isSafeInteger(session.balanceCents)||session.balanceCents<0||typeof session.frozen!=='boolean'||session.currency!==undefined&&session.currency!=='EUR')throw Error('Invalid balance');
  return session.frozen?0:Math.floor(session.balanceCents/UNIT_CENTS);
 }
 async function makeVideo(){
  const {funding,products}=await offer(),balance=await balanceVideos(funding);
  const data={available:products.length>0,funding,products,balanceVideos:balance,studioUrl:site+'/'};
  const text=products.length
   ?'Het RIG-paneel staat klaar. Kies daar je foto en je video en bekijk de prijs. Je start en betaalt de video daarna in RIG Studio, met je passkey.'
   :'Voor dit account zijn nu geen video’s beschikbaar in Claude. Gebruik RIG Studio: '+site+'/';
  return {structuredContent:data,content:[{type:'text',text}]};
 }
 async function prepareUpload(a){
  if(!exact(a,['kind','contentType','size','sha256'],['seconds','startSeconds','keepSound']))refuse('Controleer het bestand.');
  const video=a.kind==='video';
  if(!['image','video'].includes(a.kind)||!(video?VIDEO_TYPES:IMAGE_TYPES).includes(a.contentType))refuse('Dit bestandstype wordt niet ondersteund.');
  if(!Number.isSafeInteger(a.size)||a.size<1||a.size>SITES_BODY_MAX)refuse('Een bestand mag hoogstens 16 MB zijn.');
  if(!HASH.test(a.sha256||''))refuse('Controleer het bestand.');
  let seconds=null,startMillis=null,keep=null;
  if(video){
   if(!Number.isInteger(a.seconds)||a.seconds<FIXED_MIN_SECONDS||a.seconds>MAX_SECONDS)refuse(`Kies een fragment van ${FIXED_MIN_SECONDS} tot ${MAX_SECONDS} seconden.`);
   const start=a.startSeconds??0;startMillis=Math.round(start*1000);
   if(typeof start!=='number'||!Number.isFinite(start)||start<0||start>3600||Math.abs(startMillis-start*1000)>1e-6)refuse('Kies een geldig beginpunt.');
   if(typeof a.keepSound!=='boolean')refuse('Kies of het geluid blijft.');
   seconds=a.seconds;keep=a.keepSound?1:0;
  }else if(a.seconds!==undefined||a.startSeconds!==undefined||a.keepSound!==undefined)refuse('Controleer het bestand.');
  const t=now(),ticket=base64url(crypto.getRandomValues(new Uint8Array(32))),expiresAt=t+CLAUDE_UPLOAD_TTL;
  const ticketHash=await hashText(ticket);
  await db.prepare('DELETE FROM rig_connector_uploads WHERE expires_at<?').bind(t-86400000).run();
  // One SQLite write statement checks both quotas and records the ticket. D1
  // serializes these writes, so parallel panel calls cannot overrun either cap.
  const admitted=await db.prepare(`INSERT INTO rig_connector_uploads(ticket_hash,site_id,subject_hash,user_id,grant_hash,kind,content_type,size,sha256,duration_seconds,start_millis,keep_sound,created_at,expires_at)
   SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?,? WHERE
    (SELECT COUNT(*) FROM rig_connector_uploads WHERE user_id=? AND created_at>?)<?
    AND (SELECT COUNT(*) FROM rig_connector_uploads WHERE user_id=? AND used_at IS NULL AND expires_at>?)<?
   RETURNING ticket_hash`).bind(ticketHash,grant.siteId,grant.subjectHash,grant.userId,grant.tokenHash,a.kind,a.contentType,a.size,a.sha256,seconds,startMillis,keep,t,expiresAt,grant.userId,t-3600000,CLAUDE_UPLOADS_PER_HOUR,grant.userId,t,CLAUDE_OPEN_UPLOADS).first();
  if(admitted?.ticket_hash!==ticketHash)refuse('Er zijn te veel uploads gestart. Wacht even en probeer opnieuw.');
  return {structuredContent:{uploadUrl:bridge+'/connector/uploads/'+ticket,expiresAt},content:[{type:'text',text:'De uploadlink is klaar.'}]};
 }
 async function quoteVideo(a){
  if(!exact(a,['product','imageId','videoId','keepSound'])||!CLAUDE_VIDEO_PRODUCTS.includes(a.product)||!UUID.test(a.imageId||'')||!UUID.test(a.videoId||'')||a.imageId===a.videoId||typeof a.keepSound!=='boolean')refuse('Kies opnieuw je foto en video.');
  const {funding,products}=await offer();
  if(!funding||!products.some(p=>p.id===a.product))refuse('Deze video is nu niet beschikbaar. Gebruik RIG Studio.');
  const quote=await api('/api/generation-quotes',{method:'POST',json:{imageId:a.imageId,videoId:a.videoId,faceId:null,angleIds:[],quality:a.product,keepSound:a.keepSound,prompt:CLAUDE_PHOTO_PROMPT,steadyCamera:false}});
  const product=FIXED_PRODUCTS[a.product];
  if(!UUID.test(quote?.id||'')||quote.quality!==a.product||!Number.isFinite(quote.durationSeconds)||quote.durationSeconds<=0||quote.durationSeconds>product.maxSeconds+0.5||!Number.isSafeInteger(quote.expiresAt))throw Error('Invalid quote');
  let costVideos=null,estimate=null;
  if(funding==='owner-provider'){
   if(quote.funding!=='owner-provider'||quote.providerCurrency!=='USD'||!Number.isSafeInteger(quote.providerEstimateUsdMicros)||quote.providerEstimateUsdMicros<1)throw Error('Invalid estimate');
   estimate=quote.providerEstimateUsdMicros;
  }else{
   if(quote.currency!=='EUR'||quote.priceCents!==product.priceCents)throw Error('Invalid price');
   costVideos=quote.priceCents/UNIT_CENTS;
  }
  const balance=await balanceVideos(funding),enough=funding!=='credits'||balance>=costVideos;
  const data={quoteId:quote.id,product:a.product,durationSeconds:quote.durationSeconds,funding,costVideos,balanceVideos:balance,enough,providerEstimateUsdMicros:estimate,expiresAt:quote.expiresAt,confirmUrl:site+'/#'+CLAUDE_QUOTE_PARAM+'='+quote.id};
  const text=funding==='owner-provider'?'De raming staat in het RIG-paneel. Bevestig de video in RIG Studio.':enough?'De prijs staat in het RIG-paneel. De gebruiker start de video in RIG Studio, met de eigen passkey.':'Er zijn niet genoeg video’s op dit account. Koop video’s in RIG Studio.';
  return {structuredContent:data,content:[{type:'text',text}]};
 }
 return {
  async call(name,args){
   try{
    if(name==='rig_make_video')return await makeVideo();
    if(name==='rig_prepare_upload')return await prepareUpload(args);
    if(name==='rig_quote_video')return await quoteVideo(args);
    refuse('Deze RIG-handeling is niet beschikbaar.');
   }catch(error){
    return {isError:true,content:[{type:'text',text:error instanceof PanelError?error.message:'RIG is tijdelijk niet beschikbaar. Er is niets gestart of betaald.'}]};
   }
  }
 };
}

// CORS: the panel runs in Claude's sandbox origin. The ticket in the path is the
// only credential; no cookie or identity header is accepted or returned.
export const CLAUDE_UPLOAD_CORS=Object.freeze({'access-control-allow-origin':'*','access-control-allow-methods':'POST','access-control-allow-headers':'content-type','access-control-max-age':'600','vary':'origin'});
const uploadReply=(value,status)=>Response.json(value,{status,headers:{'cache-control':'no-store','x-content-type-options':'nosniff',...CLAUDE_UPLOAD_CORS}});

const familyLive=`WITH RECURSIVE family(token_hash,replaced_by,revoked_at,refresh_expires_at) AS (
 SELECT token_hash,replaced_by,revoked_at,refresh_expires_at FROM rig_connector_grants WHERE token_hash=?
 UNION ALL SELECT g.token_hash,g.replaced_by,g.revoked_at,g.refresh_expires_at FROM family JOIN rig_connector_grants g ON g.token_hash=family.replaced_by
) SELECT 1 AS live FROM family WHERE revoked_at IS NULL AND refresh_expires_at>? LIMIT 1`;

export async function handleClaudeUpload(req,env,{db,dispatch,now=Date.now()}){
 const url=new URL(req.url),match=PATH.exec(url.pathname);
 if(!match||url.search||req.method!=='POST')return uploadReply({error:'Niet gevonden.'},404);
 const expired=()=>uploadReply({error:'Deze uploadlink is verlopen. Kies het bestand opnieuw.'},410);
 const ticketHash=await hashText(match[1]);
 const row=await db.prepare(`SELECT u.* FROM rig_connector_uploads u WHERE u.ticket_hash=? AND u.used_at IS NULL AND u.expires_at>?
  AND EXISTS(SELECT 1 FROM rig_sites_identities i WHERE i.site_id=u.site_id AND i.subject_hash=u.subject_hash AND i.user_id=u.user_id)
  AND EXISTS(SELECT 1 FROM rig_payment_environment WHERE id=1 AND mode='live')`).bind(ticketHash,now).first();
 if(!row)return expired();
 if(!(await db.prepare(familyLive).bind(row.grant_hash,now).first())?.live)return expired();
 // Single use: a second request with the same ticket finds no unused row.
 if((await db.prepare('UPDATE rig_connector_uploads SET used_at=? WHERE ticket_hash=? AND used_at IS NULL').bind(now,ticketHash).run()).meta?.changes!==1)return expired();
 const type=(req.headers.get('content-type')||'').split(';')[0].trim().toLowerCase(),length=req.headers.get('content-length');
 if(type!==row.content_type||length!==String(row.size)||!req.body)return uploadReply({error:'Het bestand komt niet overeen met de uploadlink.'},400);
 const headers={'content-type':row.content_type,'content-length':String(row.size),'x-rig-asset-kind':row.kind,'x-rig-native-body-sha256':row.sha256};
 if(row.kind==='video')Object.assign(headers,{'x-rig-duration-seconds':String(row.duration_seconds),'x-rig-start-seconds':String(row.start_millis/1000),'x-rig-keep-sound':String(row.keep_sound===1)});
 let signed;try{signed=await signedRequest(new Request(env.RIG_PRODUCTION_BRIDGE_ORIGIN+'/api/assets',{method:'POST',headers,body:req.body,duplex:'half'}),env,{siteId:row.site_id,subjectHash:row.subject_hash},'/api/assets');}
 catch{return uploadReply({error:'Het bestand kon niet worden verstuurd.'},400);}
 const res=await dispatch(signed,env);
 let data=null;try{data=await res.json();}catch{}
 if(res.status===201&&data?.status==='ready'&&UUID.test(data.id||'')&&data.kind===row.kind)
  return uploadReply({id:data.id,kind:data.kind,...(row.kind==='video'&&Number.isFinite(data.durationSeconds)?{durationSeconds:data.durationSeconds}:{})},201);
 // RIG's own refusal (no credit yet, credit under review, upload limits) is
 // shown as is, so the panel never hides why the file was not prepared.
 if([400,402,403,429].includes(res.status)&&typeof data?.error==='string'&&data.error.length<=300)return uploadReply({error:data.error},res.status);
 if(res.status===429)return uploadReply({error:'Er zijn te veel uploads. Probeer later opnieuw.'},429);
 return uploadReply({error:'Het bestand kon niet worden voorbereid. Probeer opnieuw.'},res.status>=500?503:400);
}
export const claudeVideoTesting={ID,familyLive};
