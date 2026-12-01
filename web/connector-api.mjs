import {connectorPolicy} from './social-policy.mjs';
import {isChatgptJobStatus} from './chatgpt-job-status.mjs';
// Public surface of the assistant connector, served by the private worker
// behind the credential-free relay: OAuth discovery, registration, token and
// revocation endpoints, and a read-only MCP endpoint that requires a bearer.
// Price confirmation, payment and starting a generation stay in RIG Studio.
import {createRigMcp} from './rig-mcp.mjs';
import {signedRequest} from './native-api.mjs';
import {connectorMetadata,connectorChallengeHeader,registerConnectorClient,exchangeConnectorCode,refreshConnectorGrant,authenticateConnectorGrant,revokeConnectorToken,connectorAccessToken} from './connector-oauth.mjs';

// Read-only: an account overview, connected capabilities, a link to Studio and
// the status of the customer's own jobs. No quote, upload, invitation or
// confirmation tool is offered to a connector token.
export const CONNECTOR_TOOLS=Object.freeze(['rig_get_account','rig_get_capabilities','rig_open_studio','rig_get_generation','rig_get_recent_generation']);
export const CONNECTOR_PROTOCOL_VERSIONS=Object.freeze(['2025-11-25','2025-06-18','2025-03-26']);
// Sent once at initialize. It mirrors the ChatGPT plugin's skill for the two
// tasks a connector supports: preparing a brief and following an own video.
export const CONNECTOR_INSTRUCTIONS=[
 "RIG makes a new video from the user's photo (or a frame they select from a video) and a motion reference clip. Answer in the user's language.",
 "Creative brief: establish who should appear, which clip supplies the movement and timing, and whose surroundings and camera to keep. Use what the user already told you and give them a short description they can paste into RIG, including their chosen start, duration, camera and sound preferences. Then call rig_open_studio and give them the returned Studio link. Files shared in this chat do not transfer to RIG; they select their files in RIG Studio or the Android app.",
 "This connection is read-only. It cannot upload files, quote or confirm a price, buy credit or start a video. The user sees the actual price and confirms it in RIG Studio. Never present an amount as a price unless a tool returned it, with its currency.",
 "Account questions: use rig_get_account and rig_get_capabilities and report only what they return.",
 "Following a video: use rig_get_generation for a known job, or rig_get_recent_generation for the latest job on the account. If the user may have started another video since, have them check My videos in RIG. Give the authenticated result link when a job is completed, and on failure report only what the server returned. A new paid attempt is the user's decision, made in RIG Studio."
].join(' ');
export const connectorReadPath=(path,method)=>method==='GET'&&
 (path==='/api/session'||path==='/api/video-config'||isChatgptJobStatus(path,method));
const WELL_KNOWN=['/.well-known/oauth-protected-resource','/.well-known/oauth-protected-resource/mcp','/.well-known/oauth-authorization-server'];
const FORMS=['/oauth/token','/oauth/revoke'];
// Used by the public relay and the private handler, so both agree exactly.
export function connectorPath(path,method){
 if(typeof path!=='string'||/[?#]/.test(path))return null;
 if(WELL_KNOWN.includes(path))return method==='GET'?'metadata':null;
 if(path==='/oauth/register')return method==='POST'?'register':null;
 if(FORMS.includes(path))return method==='POST'?'form':null;
 if(path==='/mcp')return ['GET','POST','DELETE'].includes(method)?'mcp':null;
 return null;
}
export const connectorBodyLimit=kind=>kind==='mcp'?32768:kind==='metadata'?0:4096;

const headers={'cache-control':'no-store','x-content-type-options':'nosniff'};
const json=(value,status=200,extra={})=>Response.json(value,{status,headers:{...headers,...extra}});
const protocolError=(error,status=400)=>json({error},status,{pragma:'no-cache'});
async function bytes(req,max){
 const length=req.headers.get('content-length');if(length!==null&&(!/^\d+$/.test(length)||Number(length)>max))throw Error('size');
 if(!req.body)return new Uint8Array();
 const reader=req.body.getReader(),parts=[];let size=0,timer;
 const deadline=new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('timeout')),8000);});
 try{for(;;){const r=await Promise.race([reader.read(),deadline]);if(r.done)break;size+=r.value.length;if(size>max)throw Error('size');parts.push(r.value);}const out=new Uint8Array(size);let at=0;for(const part of parts){out.set(part,at);at+=part.length;}return out;}
 finally{clearTimeout(timer);void reader.cancel().catch(()=>{});}
}
const text=async(req,max)=>new TextDecoder('utf-8',{fatal:true}).decode(await bytes(req,max));
async function form(req){
 if(!/^application\/x-www-form-urlencoded(?:\s*;|$)/i.test(req.headers.get('content-type')||''))return null;
 let params;try{params=new URLSearchParams(await text(req,4096));}catch{return null;}
 const value={};for(const [key,item]of params){if(Object.hasOwn(value,key)||key.length>40)return null;value[key]=item;}
 return value;
}
export const connectorEnabled=env=>connectorPolicy(env).mode!=='off';

export async function handleConnectorApi(req,env,{db,dispatch,now=Date.now()}={}){
 const url=new URL(req.url),bridge=env.RIG_PRODUCTION_BRIDGE_ORIGIN,site=env.RIG_PRODUCTION_SITE_ORIGIN,kind=connectorPath(url.pathname+url.search,req.method);
 if(!connectorEnabled(env)||url.origin!==bridge||url.hash||url.username||url.password||!kind||typeof site!=='string')return json({error:'Niet gevonden.'},404);
 const {pilotUserId}=connectorPolicy(env);
 const metadata=connectorMetadata({bridgeOrigin:bridge,siteOrigin:site});
 if(req.headers.has('origin')&&req.headers.get('origin')!==bridge)return json({error:'Aanvraag geweigerd.'},403);
 if(kind==='metadata')return json(url.pathname.endsWith('/oauth-authorization-server')?metadata.server:metadata.resource);
 if(kind==='register'){
  if(!/^application\/json(?:\s*;|$)/i.test(req.headers.get('content-type')||''))return protocolError('invalid_client_metadata');
  let data;try{data=JSON.parse(await text(req,4096));}catch{return protocolError('invalid_client_metadata');}
  const client=registerConnectorClient(data,{now});
  return (client && (!pilotUserId || client.client_id==='rig-connector-hosted'))?json(client,201):protocolError('invalid_redirect_uri');
 }
 if(kind==='form'){
  const data=await form(req);if(!data)return protocolError('invalid_request');
  if(url.pathname==='/oauth/revoke'){await revokeConnectorToken(db,data.token,{now});return json({});}
  // An optional resource indicator may only name this exact MCP endpoint.
  if(data.resource!==undefined&&data.resource!==metadata.resource.resource)return protocolError('invalid_target');
  let result=null;
  if(data.grant_type==='authorization_code')result=await exchangeConnectorCode(db,{code:data.code,codeVerifier:data.code_verifier,clientId:data.client_id,redirectUri:data.redirect_uri},{now,pilotUserId});
  else if(data.grant_type==='refresh_token')result=await refreshConnectorGrant(db,{refreshToken:data.refresh_token,clientId:data.client_id},{now,pilotUserId});
  else return protocolError('unsupported_grant_type');
  if(result?.error==='temporarily_unavailable')return json(result,429,{pragma:'no-cache','retry-after':'3600'});
  return result?json(result,200,{pragma:'no-cache'}):protocolError('invalid_grant');
 }
 const challenge=()=>json({error:'Meld je aan bij RIG om verder te gaan.'},401,{'www-authenticate':connectorChallengeHeader(bridge)});
 const authorization=req.headers.get('authorization');
 if(typeof authorization!=='string'||!connectorAccessToken(authorization.slice(7)))return challenge();
 const grant=await authenticateConnectorGrant(db,authorization,{now,pilotUserId});if(!grant)return challenge();
 if(req.method!=='POST')return json({error:'Gebruik POST voor deze RIG-verbinding.'},405,{allow:'POST'});
 const context={userId:grant.userId,async request(path,options={}){
  const method=options.method??'GET';
  if(!connectorReadPath(path,method))return json({error:'Deze handeling is niet beschikbaar via een gekoppelde assistent.'},403);
  return dispatch(await signedRequest(new Request(bridge+path,{method}),env,grant,path),env);
 }};
 const handler=createRigMcp({authenticate:async()=>context,appOrigin:bridge,studioOrigin:site,assistantName:'Claude',toolNames:[...CONNECTOR_TOOLS],protocolVersions:[...CONNECTOR_PROTOCOL_VERSIONS],instructions:CONNECTOR_INSTRUCTIONS,
  qualities:env.RIG_EDIT_ENABLED==='yes'?['standard','pro','edit-standard']:['standard','pro']});
 const headersIn=new Headers({'content-type':req.headers.get('content-type')||''});
 return handler(new Request(req.url,{method:'POST',headers:headersIn,body:req.body,duplex:'half'}));
}
