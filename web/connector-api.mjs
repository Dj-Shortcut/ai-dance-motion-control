import {connectorPolicy} from './social-policy.mjs';
import {isChatgptJobStatus} from './chatgpt-job-status.mjs';
// Public surface of the assistant connector, served by the private worker
// behind the credential-free relay: OAuth discovery, registration, token and
// revocation endpoints, and a read-only MCP endpoint that requires a bearer.
// Price confirmation, payment and starting a generation stay in RIG Studio.
import {createRigMcp} from './rig-mcp.mjs';
import {CLAUDE_VIDEO_TOOLS,CLAUDE_VIDEO_TOOL_NAMES,CLAUDE_VIDEO_RESOURCE,claudeVideoResource,createClaudeVideo,claudeUploadPath,handleClaudeUpload,CLAUDE_UPLOAD_CORS} from './claude-video.mjs';
import {signedRequest} from './native-api.mjs';
import {connectorMetadata,connectorChallengeHeader,registerConnectorClient,exchangeConnectorCode,refreshConnectorGrant,authenticateConnectorGrant,revokeConnectorToken,connectorAccessToken} from './connector-oauth.mjs';

// Read-only: an account overview, connected capabilities, a link to Studio and
// the status of the customer's own jobs. No quote, upload, invitation or
// confirmation tool is offered to a connector token.
export const CONNECTOR_TOOLS=Object.freeze(['rig_get_account','rig_get_capabilities','rig_open_studio','rig_get_generation','rig_get_recent_generation']);
export const CONNECTOR_PROTOCOL_VERSIONS=Object.freeze(['2025-11-25','2025-06-18','2025-03-26']);
// Sent once at initialize. It mirrors the ChatGPT plugin's skill for the two
// tasks a connector supports: preparing a brief and following an own video.
const READ_ONLY_INSTRUCTION="This connection is read-only. It cannot upload files, quote or confirm a price, buy credit or start a video. The user sees the actual price and confirms it in RIG Studio. Never present an amount as a price unless a tool returned it, with its currency.";
export const CONNECTOR_INSTRUCTIONS=[
 "RIG makes a new video from the user's photo (or a frame they select from a video) and a motion reference clip. Answer in the user's language.",
 "Creative brief: establish who should appear, which clip supplies the movement and timing, and whose surroundings and camera to keep. Use what the user already told you and give them a short description they can paste into RIG, including their chosen start, duration, camera and sound preferences. Then call rig_open_studio and give them the returned Studio link. Files shared in this chat do not transfer to RIG; they select their files in RIG Studio or the Android app.",
 READ_ONLY_INSTRUCTION,
 "Account questions: use rig_get_account and rig_get_capabilities and report only what they return.",
 "Following a video: use rig_get_generation for a known job, or rig_get_recent_generation for the latest job on the account. If the user may have started another video since, have them check My videos in RIG. Give the authenticated result link when a job is completed, and on failure report only what the server returned. A new paid attempt is the user's decision, made in RIG Studio."
].join(' ');
// Off unless set: then Claude may also prepare (never start or pay for) a video.
export const claudeVideoEnabled=env=>env?.RIG_CLAUDE_VIDEO_ENABLED==='yes';
export const CLAUDE_VIDEO_INSTRUCTIONS="Making a video in Claude: call rig_make_video. It opens a RIG panel where the user picks their own photo and motion clip; the files go straight to their RIG account and the panel shows the price in videos. You cannot pass chat files to it. Nothing is started, bought or paid in Claude: the user starts the video in RIG Studio and confirms it with their own passkey. Never present an amount as a price unless a tool returned it. Afterwards follow the video with rig_get_recent_generation.";
export const connectorReadPath=(path,method)=>method==='GET'&&
 (path==='/api/session'||path==='/api/video-config'||isChatgptJobStatus(path,method));
const WELL_KNOWN=['/.well-known/oauth-protected-resource','/.well-known/oauth-protected-resource/mcp','/.well-known/oauth-authorization-server'];
const FORMS=['/oauth/token','/oauth/revoke'];
// Used by the public relay and the private handler, so both agree exactly.
export function connectorPath(path,method){
 if(typeof path!=='string'||/[?#]/.test(path))return null;
 if(claudeUploadPath(path))return ['POST','OPTIONS'].includes(method)?'upload':null;
 if(WELL_KNOWN.includes(path))return method==='GET'?'metadata':null;
 if(path==='/oauth/register')return method==='POST'?'register':null;
 if(FORMS.includes(path))return method==='POST'?'form':null;
 if(path==='/mcp')return ['GET','POST','DELETE'].includes(method)?'mcp':null;
 return null;
}
export const CONNECTOR_UPLOAD_MAX=16*1024*1024;
export const connectorBodyLimit=kind=>kind==='upload'?CONNECTOR_UPLOAD_MAX:kind==='mcp'?32768:kind==='metadata'?0:4096;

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
 if(kind==='upload'){
  // Panel uploads come from Claude's sandbox origin; the single-use ticket in
  // the path is the only credential. Off unless the feature flag is set.
  if(!claudeVideoEnabled(env))return json({error:'Niet gevonden.'},404);
  if(req.method==='OPTIONS')return new Response(null,{status:204,headers:{...CLAUDE_UPLOAD_CORS,'cache-control':'no-store'}});
  return handleClaudeUpload(req,env,{db,dispatch,now});
 }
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
 const video=claudeVideoEnabled(env);
 const handler=createRigMcp({authenticate:async()=>context,appOrigin:bridge,studioOrigin:site,assistantName:'Claude',toolNames:[...CONNECTOR_TOOLS],protocolVersions:[...CONNECTOR_PROTOCOL_VERSIONS],instructions:video?CONNECTOR_INSTRUCTIONS.replace(READ_ONLY_INSTRUCTION,CLAUDE_VIDEO_INSTRUCTIONS):CONNECTOR_INSTRUCTIONS,
  qualities:env.RIG_EDIT_ENABLED==='yes'?['standard','pro','edit-standard']:['standard','pro']});
 const headersIn=new Headers({'content-type':req.headers.get('content-type')||''});
 if(!video)return handler(new Request(req.url,{method:'POST',headers:headersIn,body:req.body,duplex:'half'}));
 // Claude video tools sit beside the read-only tools. Anything else goes to
 // the shared MCP handler unchanged.
 let raw;try{raw=await text(req,32768);}catch{return json({jsonrpc:'2.0',id:null,error:{code:-32700,message:'Ongeldige JSON.'}},400);}
 let message=null;try{message=JSON.parse(raw);}catch{}
 const forward=()=>handler(new Request(req.url,{method:'POST',headers:headersIn,body:raw}));
 const id=typeof message?.id==='string'&&message.id.length<=100||Number.isSafeInteger(message?.id)?message.id:null;
 if(!/^application\/json(?:\s*;|$)/i.test(req.headers.get('content-type')||'')||message?.jsonrpc!=='2.0'||id===null)return forward();
 const rpc=result=>json({jsonrpc:'2.0',id,result});
 const params=message.params&&typeof message.params==='object'&&!Array.isArray(message.params)?message.params:{};
 if(message.method==='initialize'||message.method==='tools/list'){
  const answer=await forward();if(!answer.ok)return answer;const body=await answer.json();
  if(message.method==='initialize'&&body?.result?.capabilities)body.result.capabilities.extensions={'io.modelcontextprotocol/ui':{mimeTypes:['text/html;profile=mcp-app']}};
  if(message.method==='tools/list'&&Array.isArray(body?.result?.tools))body.result.tools.push(...structuredClone(CLAUDE_VIDEO_TOOLS));
  return json(body);
 }
 const resource=claudeVideoResource({bridge,site});
 if(message.method==='resources/list'){const {text:_html,...entry}=resource;return rpc({resources:[entry]});}
 if(message.method==='resources/read'){
  if(params.uri!==CLAUDE_VIDEO_RESOURCE||Object.keys(params).some(k=>!['uri','_meta'].includes(k)))return json({jsonrpc:'2.0',id,error:{code:-32602,message:'Onbekende resource.'}});
  return rpc({contents:[resource]});
 }
 if(message.method==='tools/call'&&CLAUDE_VIDEO_TOOL_NAMES.includes(params.name)){
  if(Object.keys(params).some(k=>!['name','arguments','_meta'].includes(k)))return json({jsonrpc:'2.0',id,error:{code:-32602,message:'Onbekende RIG-tool.'}});
  return rpc(await createClaudeVideo({db,env,grant,dispatch,bridge,site,now:()=>now}).call(params.name,params.arguments??{}));
 }
 return forward();
}
