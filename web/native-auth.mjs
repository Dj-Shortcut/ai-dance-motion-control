// Native access is issued from a signed Sites account or the separately
// provisioned, explicitly enabled RIG store-review identity.
// PKCE protects interception of the fixed app callback. No refresh token, role,
// bridge secret, provider credential or raw platform subject reaches the app.
import {sitesDigest} from './sites-bridge-protocol.mjs';
import {enabledPlayReviewer,playReviewSubject} from './native-play-review.mjs';
export const NATIVE_CODE_TTL=300000;
export const NATIVE_SESSION_TTL=30*24*60*60*1000;
export const NATIVE_CALLBACK='https://rig-motion-studio.shortcutcomputerguy.chatgpt.site/native/callback';
const SITE='appgprj_6aeec13b50448191b88da670dac8aa98';
const USER=/^u-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const HASH=/^[a-f0-9]{64}$/;
const B64=/^[A-Za-z0-9_-]{43}$/;
const TOKEN=/^rig_native_[A-Za-z0-9_-]{43}$/;
const VERIFIER=/^[A-Za-z0-9._~-]{43,128}$/;
const encode=value=>new TextEncoder().encode(value);
const b64=value=>btoa(String.fromCharCode(...value)).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
const random=()=>b64(crypto.getRandomValues(new Uint8Array(32)));
const exact=(data,keys)=>data&&typeof data==='object'&&!Array.isArray(data)&&Object.keys(data).length===keys.length&&keys.every(key=>Object.hasOwn(data,key));
const equal=(a,b)=>{if(a.length!==b.length)return false;let d=0;for(let i=0;i<a.length;i++)d|=a.charCodeAt(i)^b.charCodeAt(i);return d===0;};
export const validNativeChallenge=value=>typeof value==='string'&&B64.test(value);
export const nativePkceChallenge=async verifier=>b64(new Uint8Array(await crypto.subtle.digest('SHA-256',encode(verifier))));
const hash=async value=>sitesDigest(encode(value));
const identity=`EXISTS(SELECT 1 FROM rig_sites_identities i WHERE i.site_id=n.site_id AND i.subject_hash=n.subject_hash AND i.user_id=n.user_id)`;

export async function issueNativeAuthorization(db,{siteId,subjectHash,userId,challenge,reviewer,now=Date.now()}={}){
 if(siteId!==SITE||!HASH.test(subjectHash||'')||!USER.test(userId||'')||!validNativeChallenge(challenge)||!Number.isSafeInteger(now)||now<0)return null;
 const reserved=subjectHash===await playReviewSubject(userId);
 if(reserved!==Boolean(reviewer)||reviewer&&(reviewer.userId!==userId||reviewer.subjectHash!==subjectHash||!Number.isSafeInteger(reviewer.version)||reviewer.version<1||!HASH.test(reviewer.credentialHash||'')||!/^[A-Za-z0-9._-]{3,80}$/.test(reviewer.username||'')))return null;
 const code=random(),codeHash=await hash(code),expiresAt=now+NATIVE_CODE_TTL;
 if(reviewer){
  // Only stale reviewer records are collected; normal customer history is untouched.
  // Cascades also remove the session's passkeys and challenges.
  await db.batch([
   db.prepare('DELETE FROM rig_native_login_codes WHERE code_hash IN(SELECT code_hash FROM rig_play_review_login_codes) AND expires_at<=?').bind(now),
   db.prepare('DELETE FROM rig_native_sessions WHERE token_hash IN(SELECT token_hash FROM rig_play_review_sessions) AND (expires_at<=? OR revoked_at IS NOT NULL)').bind(now)
  ]);
 }
 // Limit active authorizations even if the upstream rate limiter is unavailable.
 const insert=db.prepare(`INSERT INTO rig_native_login_codes(code_hash,site_id,subject_hash,user_id,challenge,created_at,expires_at)
  SELECT ?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM rig_sites_identities WHERE site_id=? AND subject_hash=? AND user_id=?)
  AND EXISTS(SELECT 1 FROM rig_payment_environment WHERE id=1 AND mode='live')
  AND (SELECT COUNT(*) FROM rig_native_login_codes WHERE user_id=? AND expires_at>? AND consumed_at IS NULL)<5${reviewer?" AND EXISTS(SELECT 1 FROM rig_play_review_account WHERE id=1 AND enabled=1 AND user_id='"+userId+"' AND credential_version="+reviewer.version+" AND credential_sha256='"+reviewer.credentialHash+"' AND username='"+reviewer.username+"' AND subject_hash='"+subjectHash+"')":''}`)
  .bind(codeHash,siteId,subjectHash,userId,challenge,now,expiresAt,siteId,subjectHash,userId,userId,now);
 let result;
 if(reviewer){
  const marker=db.prepare('INSERT INTO rig_play_review_login_codes(code_hash,credential_version,credential_sha256) SELECT ?,?,? WHERE EXISTS(SELECT 1 FROM rig_native_login_codes WHERE code_hash=?)').bind(codeHash,reviewer.version,reviewer.credentialHash,codeHash);
  const results=await db.batch([insert,marker]);result=results[0];
 }else result=await insert.run();
 return result.meta?.changes===1?{code,expiresAt}:null;
}

export async function exchangeNativeAuthorization(db,data,{env,now=Date.now()}={}){
 if(!exact(data,['code','codeVerifier'])||typeof data.code!=='string'||typeof data.codeVerifier!=='string'||!B64.test(data.code)||!VERIFIER.test(data.codeVerifier)||!Number.isSafeInteger(now)||now<0)return null;
 const codeHash=await hash(data.code),row=await db.prepare(`SELECT n.* FROM rig_native_login_codes n WHERE n.code_hash=? AND n.consumed_at IS NULL AND n.expires_at>? AND ${identity}`).bind(codeHash,now).first();
 if(!row||row.site_id!==SITE||!USER.test(row.user_id)||!equal(await nativePkceChallenge(data.codeVerifier),row.challenge))return null;
 let reviewer=null;
 if(row.subject_hash===await playReviewSubject(row.user_id)){
  reviewer=await enabledPlayReviewer(db,env);if(!reviewer||reviewer.userId!==row.user_id)return null;
  const marker=await db.prepare('SELECT 1 AS found FROM rig_play_review_login_codes WHERE code_hash=? AND credential_version=? AND credential_sha256=?').bind(codeHash,reviewer.version,reviewer.credentialHash).first();if(!marker?.found)return null;
 }
 const accessToken='rig_native_'+random(),tokenHash=await hash(accessToken),expiresAt=now+NATIVE_SESSION_TTL;
 // The unique token hash owns the claim; a timestamp alone is not a race fence.
 const claim=db.prepare(`UPDATE rig_native_login_codes SET consumed_at=?,consumed_token_hash=? WHERE code_hash=? AND consumed_at IS NULL AND expires_at>? AND challenge=?
  AND EXISTS(SELECT 1 FROM rig_sites_identities i WHERE i.site_id=rig_native_login_codes.site_id AND i.subject_hash=rig_native_login_codes.subject_hash AND i.user_id=rig_native_login_codes.user_id)`)
  .bind(now,tokenHash,codeHash,now,row.challenge);
 const install=db.prepare(`INSERT INTO rig_native_sessions(token_hash,site_id,subject_hash,user_id,created_at,expires_at)
  SELECT ?,site_id,subject_hash,user_id,?,? FROM rig_native_login_codes WHERE code_hash=? AND consumed_token_hash=? AND consumed_at=?
  AND EXISTS(SELECT 1 FROM rig_payment_environment WHERE id=1 AND mode='live')${reviewer?" AND EXISTS(SELECT 1 FROM rig_play_review_account WHERE id=1 AND enabled=1 AND credential_version="+reviewer.version+" AND credential_sha256='"+reviewer.credentialHash+"' AND username='"+reviewer.username+"' AND user_id='"+row.user_id+"' AND subject_hash='"+row.subject_hash+"') AND (SELECT COUNT(*) FROM rig_native_sessions WHERE user_id='"+row.user_id+"' AND revoked_at IS NULL AND expires_at>"+now+")<12":''}`).bind(tokenHash,now,expiresAt,codeHash,tokenHash,now);
 const assert=db.prepare('INSERT INTO rig_native_auth_assertions(value) SELECT CASE WHEN EXISTS(SELECT 1 FROM rig_native_sessions WHERE token_hash=? AND user_id=?) THEN 1 ELSE 0 END').bind(tokenHash,row.user_id);
 const mark=reviewer?db.prepare('INSERT INTO rig_play_review_sessions(token_hash,credential_version,credential_sha256) SELECT ?,?,? WHERE EXISTS(SELECT 1 FROM rig_native_sessions WHERE token_hash=?)').bind(tokenHash,reviewer.version,reviewer.credentialHash,tokenHash):null;
 try{const result=await db.batch([claim,install,...(mark?[mark]:[]),assert]);if(result[1].meta?.changes!==1)return null;}catch{return null;}
 return {accessToken,tokenType:'Bearer',expiresAt,userId:row.user_id,currency:'EUR',mode:'live'};
}

export async function authenticateNativeSession(db,authorization,{env,now=Date.now()}={}){
 if(typeof authorization!=='string'||!authorization.startsWith('Bearer ')||!TOKEN.test(authorization.slice(7))||!Number.isSafeInteger(now)||now<0)return null;
 const tokenHash=await hash(authorization.slice(7)),row=await db.prepare(`SELECT n.* FROM rig_native_sessions n WHERE n.token_hash=? AND n.revoked_at IS NULL AND n.expires_at>? AND ${identity}
  AND EXISTS(SELECT 1 FROM rig_payment_environment WHERE id=1 AND mode='live')`).bind(tokenHash,now).first();
 if(row?.site_id!==SITE||!USER.test(row.user_id)||!HASH.test(row.subject_hash))return null;
 let reviewerVersion;
 if(row.subject_hash===await playReviewSubject(row.user_id)){
  const config=await enabledPlayReviewer(db,env);if(!config||config.userId!==row.user_id)return null;
  const marker=await db.prepare('SELECT 1 AS found FROM rig_play_review_sessions WHERE token_hash=? AND credential_version=? AND credential_sha256=?').bind(tokenHash,config.version,config.credentialHash).first();if(!marker?.found)return null;
  reviewerVersion=config.version;
 }
 return {userId:row.user_id,siteId:row.site_id,subjectHash:row.subject_hash,tokenHash,expiresAt:row.expires_at,...(reviewerVersion?{reviewerVersion}:{})};
}
export async function revokeNativeSession(db,session,{now=Date.now()}={}){
 if(!HASH.test(session?.tokenHash||'')||!USER.test(session?.userId||''))return false;
 return (await db.prepare('UPDATE rig_native_sessions SET revoked_at=? WHERE token_hash=? AND user_id=? AND revoked_at IS NULL').bind(now,session.tokenHash,session.userId).run()).meta?.changes===1;
}
