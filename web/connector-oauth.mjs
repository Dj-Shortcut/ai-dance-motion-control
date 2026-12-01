// Assistant connector login. A remote MCP client (Claude) obtains a read-only
// delegation for an existing signed Sites account through the authorization
// code flow with PKCE. Nothing here creates an account, wallet or role, and a
// connector token is never accepted by the native API or a spending route.
import {sitesDigest} from './sites-bridge-protocol.mjs';
import {playReviewSubject} from './native-play-review.mjs';

export const CONNECTOR_CODE_TTL=300000;
export const CONNECTOR_ACCESS_TTL=60*60*1000;
export const CONNECTOR_REFRESH_TTL=30*24*60*60*1000;
// Shared across a customer's clients and families. This also bounds the
// largest possible family traversal while old pairs are kept for replay.
const MAX_RETAINED_GRANTS=2048;
const MAX_GRANTS_PER_HOUR=60;
export const CONNECTOR_SCOPE='rig.read';
export const CONNECTOR_CLIENTS=Object.freeze({hosted:'rig-connector-hosted',local:'rig-connector-local'});
// The hosted Claude apps use one fixed callback. No other web origin can
// receive an authorization code, whatever a registration request asks for.
const HOSTED_CALLBACKS=Object.freeze(['https://claude.ai/api/mcp/auth_callback','https://claude.com/api/mcp/auth_callback']);
const SITE='appgprj_6aeec13b50448191b88da670dac8aa98';
const USER=/^u-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const HASH=/^[a-f0-9]{64}$/;
const B64=/^[A-Za-z0-9_-]{43}$/;
const VERIFIER=/^[A-Za-z0-9._~-]{43,128}$/;
const ACCESS=/^rig_connector_[A-Za-z0-9_-]{43}$/;
const REFRESH=/^rig_connector_refresh_[A-Za-z0-9_-]{43}$/;
const encode=value=>new TextEncoder().encode(value);
const b64=value=>btoa(String.fromCharCode(...value)).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
const random=()=>b64(crypto.getRandomValues(new Uint8Array(32)));
const hash=async value=>sitesDigest(encode(value));
const equal=(a,b)=>{if(a.length!==b.length)return false;let d=0;for(let i=0;i<a.length;i++)d|=a.charCodeAt(i)^b.charCodeAt(i);return d===0;};
const time=now=>Number.isSafeInteger(now)&&now>=0;
export const validConnectorChallenge=value=>typeof value==='string'&&B64.test(value);
export const connectorPkceChallenge=async verifier=>b64(new Uint8Array(await crypto.subtle.digest('SHA-256',encode(verifier))));
export const connectorAccessToken=value=>typeof value==='string'&&ACCESS.test(value);

// RFC 8252 loopback redirect for Claude Code: any port, fixed path, no query.
function loopback(value){
 let u;try{u=new URL(value);}catch{return false;}
 return u.protocol==='http:'&&['localhost','127.0.0.1'].includes(u.hostname)&&u.pathname==='/callback'&&!u.search&&!u.hash&&!u.username&&!u.password
  &&value===u.protocol+'//'+u.hostname+(u.port?':'+u.port:'')+'/callback';
}
export function connectorRedirectKind(value){
 if(typeof value!=='string'||value.length<16||value.length>200)return null;
 if(HOSTED_CALLBACKS.includes(value))return 'hosted';
 return loopback(value)?'local':null;
}
export function connectorClientRedirect(clientId,redirectUri){
 const kind=connectorRedirectKind(redirectUri);
 return kind!==null&&CONNECTOR_CLIENTS[kind]===clientId;
}
export const CONNECTOR_CONSENT_FIELDS=Object.freeze(['client_id','redirect_uri','code_challenge','state']);
// Returns the validated transaction, or null. Unknown parameters are ignored;
// a repeated or malformed known parameter rejects the whole request.
export function connectorAuthorizationRequest(params,{bridgeOrigin,requireResponseType=true}={}){
 for(const key of [...CONNECTOR_CONSENT_FIELDS,'response_type','code_challenge_method','scope','resource'])if(params.getAll(key).length>1)return null;
 if(requireResponseType&&(params.get('response_type')!=='code'||params.get('code_challenge_method')!=='S256'))return null;
 const clientId=params.get('client_id'),redirectUri=params.get('redirect_uri'),challenge=params.get('code_challenge'),state=params.get('state')??'';
 if(typeof clientId!=='string'||!connectorClientRedirect(clientId,redirectUri)||!validConnectorChallenge(challenge)||state.length>512||/[\u0000-\u001f\u007f]/.test(state))return null;
 const scope=params.get('scope');if(scope!==null&&(scope.length>200||!/^[\x21\x23-\x5b\x5d-\x7e ]*$/.test(scope)))return null;
 const resource=params.get('resource');if(resource!==null&&resource!==bridgeOrigin+'/mcp')return null;
 return {clientId,redirectUri,challenge,state};
}
// Registration is stateless: the redirect allow-list above is the control, so
// a registration can never widen where a code may be sent.
export function registerConnectorClient(data,{now=Date.now()}={}){
 if(!data||typeof data!=='object'||Array.isArray(data)||!Array.isArray(data.redirect_uris)||!data.redirect_uris.length||data.redirect_uris.length>8)return null;
 const kinds=new Set(data.redirect_uris.map(connectorRedirectKind));
 if(kinds.size!==1||kinds.has(null))return null;
 if(data.token_endpoint_auth_method!==undefined&&data.token_endpoint_auth_method!=='none')return null;
 const name=typeof data.client_name==='string'&&data.client_name.length<=100&&!/[\u0000-\u001f\u007f<>]/.test(data.client_name)?data.client_name:undefined;
 return {client_id:CONNECTOR_CLIENTS[[...kinds][0]],client_id_issued_at:Math.floor(now/1000),redirect_uris:[...data.redirect_uris],token_endpoint_auth_method:'none',grant_types:['authorization_code','refresh_token'],response_types:['code'],scope:CONNECTOR_SCOPE,...(name?{client_name:name}:{})};
}
export function connectorMetadata({bridgeOrigin,siteOrigin}){
 const resource=bridgeOrigin+'/mcp';
 return {
  resource:{resource,authorization_servers:[bridgeOrigin],scopes_supported:[CONNECTOR_SCOPE],bearer_methods_supported:['header'],resource_name:'RIG'},
  server:{issuer:bridgeOrigin,authorization_endpoint:siteOrigin+'/connect/authorize',token_endpoint:bridgeOrigin+'/oauth/token',registration_endpoint:bridgeOrigin+'/oauth/register',revocation_endpoint:bridgeOrigin+'/oauth/revoke',response_types_supported:['code'],grant_types_supported:['authorization_code','refresh_token'],code_challenge_methods_supported:['S256'],token_endpoint_auth_methods_supported:['none'],revocation_endpoint_auth_methods_supported:['none'],scopes_supported:[CONNECTOR_SCOPE]}
 };
}
export const connectorChallengeHeader=bridgeOrigin=>'Bearer resource_metadata="'+bridgeOrigin+'/.well-known/oauth-protected-resource", scope="'+CONNECTOR_SCOPE+'"';

const identity=table=>`EXISTS(SELECT 1 FROM rig_sites_identities i WHERE i.site_id=${table}.site_id AND i.subject_hash=${table}.subject_hash AND i.user_id=${table}.user_id)`;
const live="EXISTS(SELECT 1 FROM rig_payment_environment WHERE id=1 AND mode='live')";
const grantCapacity=table=>`(SELECT COUNT(*) FROM rig_connector_grants g WHERE g.user_id=${table}.user_id AND g.refresh_expires_at>?)<${MAX_RETAINED_GRANTS}
 AND (SELECT COUNT(*) FROM rig_connector_grants g WHERE g.user_id=${table}.user_id AND g.created_at>?)<${MAX_GRANTS_PER_HOUR}`;

function collectExpiredConnectorRows(db,now){
 return [
  db.prepare('DELETE FROM rig_connector_codes WHERE code_hash IN(SELECT code_hash FROM rig_connector_codes WHERE expires_at<=? ORDER BY expires_at LIMIT 128)').bind(now),
  db.prepare('DELETE FROM rig_connector_grants WHERE token_hash IN(SELECT token_hash FROM rig_connector_grants WHERE refresh_expires_at<=? ORDER BY refresh_expires_at LIMIT 128)').bind(now)
 ];
}

export async function issueConnectorAuthorization(db,{siteId,subjectHash,userId,challenge,clientId,redirectUri,now=Date.now()}={}){
 if(siteId!==SITE||!HASH.test(subjectHash||'')||!USER.test(userId||'')||!validConnectorChallenge(challenge)||!connectorClientRedirect(clientId,redirectUri)||!time(now))return null;
 // The store-review identity exists only for the Android review; it never
 // delegates to an assistant.
 if(subjectHash===await playReviewSubject(userId))return null;
 const code=random(),codeHash=await hash(code),expiresAt=now+CONNECTOR_CODE_TTL;
 const insert=db.prepare(`INSERT INTO rig_connector_codes(code_hash,client_id,redirect_uri,site_id,subject_hash,user_id,challenge,created_at,expires_at)
  SELECT ?,?,?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM rig_sites_identities WHERE site_id=? AND subject_hash=? AND user_id=?) AND ${live}
  AND (SELECT COUNT(*) FROM rig_connector_codes WHERE user_id=? AND expires_at>? AND consumed_at IS NULL)<5
  AND (SELECT COUNT(*) FROM rig_connector_codes WHERE user_id=? AND expires_at>?)<20`)
  .bind(codeHash,clientId,redirectUri,siteId,subjectHash,userId,challenge,now,expiresAt,siteId,subjectHash,userId,userId,now,userId,now);
 const results=await db.batch([...collectExpiredConnectorRows(db,now),insert]);
 const result=results.at(-1);
 return result.meta?.changes===1?{code,expiresAt}:null;
}

function tokens(now,refreshExpiresAt=now+CONNECTOR_REFRESH_TTL){
 return {accessToken:'rig_connector_'+random(),refreshToken:'rig_connector_refresh_'+random(),expiresAt:Math.min(now+CONNECTOR_ACCESS_TTL,refreshExpiresAt),refreshExpiresAt};
}
const response=(value,now)=>({access_token:value.accessToken,token_type:'Bearer',expires_in:Math.floor((value.expiresAt-now)/1000),refresh_token:value.refreshToken,scope:CONNECTOR_SCOPE});

function pilotAllows(pilotUserId,row) {
 return !pilotUserId || (row?.user_id===pilotUserId && row.client_id===CONNECTOR_CLIENTS.hosted);
}

export async function exchangeConnectorCode(db,{code,codeVerifier,clientId,redirectUri}={},{now=Date.now(),pilotUserId}={}){
 if(typeof code!=='string'||!B64.test(code)||typeof codeVerifier!=='string'||!VERIFIER.test(codeVerifier)||!connectorClientRedirect(clientId,redirectUri)||!time(now))return null;
 const codeHash=await hash(code),row=await db.prepare(`SELECT c.* FROM rig_connector_codes c WHERE c.code_hash=? AND c.consumed_at IS NULL AND c.expires_at>? AND c.client_id=? AND c.redirect_uri=? AND ${identity('c')}`).bind(codeHash,now,clientId,redirectUri).first();
 if(!row||!pilotAllows(pilotUserId,row)||row.site_id!==SITE||!USER.test(row.user_id)||!equal(await connectorPkceChallenge(codeVerifier),row.challenge))return null;
 const value=tokens(now),tokenHash=await hash(value.accessToken),refreshHash=await hash(value.refreshToken);
 // The unique token hash owns the claim; a timestamp alone is not a race fence.
 const claim=db.prepare(`UPDATE rig_connector_codes SET consumed_at=?,consumed_token_hash=? WHERE code_hash=? AND consumed_at IS NULL AND expires_at>? AND challenge=? AND ${identity('rig_connector_codes')}`).bind(now,tokenHash,codeHash,now,row.challenge);
 const install=db.prepare(`INSERT INTO rig_connector_grants(token_hash,refresh_hash,client_id,site_id,subject_hash,user_id,created_at,expires_at,refresh_expires_at)
  SELECT ?,?,client_id,site_id,subject_hash,user_id,?,?,? FROM rig_connector_codes WHERE code_hash=? AND consumed_token_hash=? AND consumed_at=? AND ${live}
  AND (SELECT COUNT(*) FROM rig_connector_grants g WHERE g.user_id=rig_connector_codes.user_id AND g.revoked_at IS NULL AND g.refresh_expires_at>?)<20
  AND ${grantCapacity('rig_connector_codes')}`).bind(tokenHash,refreshHash,now,value.expiresAt,value.refreshExpiresAt,codeHash,tokenHash,now,now,now,now-CONNECTOR_ACCESS_TTL);
 const assert=db.prepare('INSERT INTO rig_connector_assertions(value) SELECT 0 WHERE NOT EXISTS(SELECT 1 FROM rig_connector_grants WHERE token_hash=? AND user_id=?)').bind(tokenHash,row.user_id);
 try{const result=await db.batch([claim,install,assert]);if(result[1].meta?.changes!==1)return null;}catch{return null;}
 return response(value,now);
}

// A rotation links the old pair to its successor. Follow only that delegation,
// including pairs created before family-wide revocation was introduced.
function revokeConnectorFamily(db,tokenHash,now,replayClient){
 const seed=replayClient
  ? 'refresh_hash=? AND client_id=? AND replaced_by IS NOT NULL'
  : '(token_hash=? OR refresh_hash=?)';
 return db.prepare(`WITH RECURSIVE family(token_hash,replaced_by,site_id,subject_hash,user_id,client_id) AS (
  SELECT token_hash,replaced_by,site_id,subject_hash,user_id,client_id FROM rig_connector_grants WHERE ${seed}
  UNION
  SELECT child.token_hash,child.replaced_by,child.site_id,child.subject_hash,child.user_id,child.client_id
   FROM family JOIN rig_connector_grants child ON child.token_hash=family.replaced_by
   AND child.site_id=family.site_id AND child.subject_hash=family.subject_hash
   AND child.user_id=family.user_id AND child.client_id=family.client_id
 ) UPDATE rig_connector_grants SET revoked_at=? WHERE revoked_at IS NULL AND token_hash IN(SELECT token_hash FROM family)`)
  .bind(tokenHash,replayClient??tokenHash,now);
}

// The replay check and rotation share a transaction. Two simultaneous uses of
// the same refresh token leave neither caller with an active successor.
export async function refreshConnectorGrant(db,{refreshToken,clientId}={},{now=Date.now(),pilotUserId}={}){
 if(typeof refreshToken!=='string'||!REFRESH.test(refreshToken)||!Object.values(CONNECTOR_CLIENTS).includes(clientId)||!time(now))return null;
 const oldHash=await hash(refreshToken);
 const parent=await db.prepare('SELECT refresh_expires_at,user_id,client_id FROM rig_connector_grants WHERE refresh_hash=? AND client_id=?').bind(oldHash,clientId).first();
 if(!parent||!pilotAllows(pilotUserId,parent)||parent.refresh_expires_at<now+1000)return null;
 // A rotation never extends the original consent. Keep the old pairs until
 // this family's fixed deadline so that reuse still disconnects its successor.
 const value=tokens(now,parent.refresh_expires_at),tokenHash=await hash(value.accessToken),refreshHash=await hash(value.refreshToken);
 const current=`refresh_hash=? AND client_id=? AND revoked_at IS NULL AND refresh_expires_at=? AND ${identity('rig_connector_grants')} AND ${live}`;
 const capacity=grantCapacity('rig_connector_grants');
 const currentArgs=[oldHash,clientId,parent.refresh_expires_at,now,now-CONNECTOR_ACCESS_TTL];
 const retire=db.prepare(`UPDATE rig_connector_grants SET revoked_at=?,replaced_by=? WHERE ${current} AND ${capacity}`).bind(now,tokenHash,...currentArgs);
 const install=db.prepare(`INSERT INTO rig_connector_grants(token_hash,refresh_hash,client_id,site_id,subject_hash,user_id,created_at,expires_at,refresh_expires_at)
  SELECT ?,?,client_id,site_id,subject_hash,user_id,?,?,? FROM rig_connector_grants WHERE refresh_hash=? AND replaced_by=? AND revoked_at=?`).bind(tokenHash,refreshHash,now,value.expiresAt,value.refreshExpiresAt,oldHash,tokenHash,now);
 // Roll back a claimed rotation if its new grant was not installed. A rejected
 // replay claims no rotation, so its family revocation must still commit.
 const assert=db.prepare(`INSERT INTO rig_connector_assertions(value) SELECT 0 FROM rig_connector_grants
  WHERE refresh_hash=? AND replaced_by=? AND NOT EXISTS(SELECT 1 FROM rig_connector_grants WHERE token_hash=? AND revoked_at IS NULL)`).bind(oldHash,tokenHash,tokenHash);
 try{
  const limited=db.prepare(`SELECT 1 FROM rig_connector_grants WHERE ${current} AND NOT (${capacity})`).bind(...currentArgs);
  const result=await db.batch([revokeConnectorFamily(db,oldHash,now,clientId),retire,install,assert,limited,...collectExpiredConnectorRows(db,now)]);
  if(result[2].meta?.changes!==1)return result[4].results?.length?{error:'temporarily_unavailable'}:null;
 }catch{return null;}
 return response(value,now);
}

export async function authenticateConnectorGrant(db,authorization,{now=Date.now(),pilotUserId}={}){
 if(typeof authorization!=='string'||!authorization.startsWith('Bearer ')||!ACCESS.test(authorization.slice(7))||!time(now))return null;
 const tokenHash=await hash(authorization.slice(7)),row=await db.prepare(`SELECT g.* FROM rig_connector_grants g WHERE g.token_hash=? AND g.revoked_at IS NULL AND g.expires_at>? AND ${identity('g')} AND ${live}`).bind(tokenHash,now).first();
 if(!pilotAllows(pilotUserId,row)||row?.site_id!==SITE||!USER.test(row.user_id)||!HASH.test(row.subject_hash))return null;
 if(row.subject_hash===await playReviewSubject(row.user_id))return null;
 return {userId:row.user_id,siteId:row.site_id,subjectHash:row.subject_hash,tokenHash,clientId:row.client_id,expiresAt:row.expires_at};
}

// Either half, including a pair already rotated, can disconnect this grant.
export async function revokeConnectorToken(db,token,{now=Date.now()}={}){
 if(typeof token!=='string'||!(ACCESS.test(token)||REFRESH.test(token))||!time(now))return false;
 const value=await hash(token);
 return (await revokeConnectorFamily(db,value,now).run()).meta?.changes>0;
}
