// A separately provisioned RIG customer for store review. No upstream account,
// owner identity, credit grant or provider credential is accepted here.
import {sitesDigest} from './sites-bridge-protocol.mjs';
const USER=/^u-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const HASH=/^[a-f0-9]{64}$/;
const encode=value=>new TextEncoder().encode(value);
export const playReviewSubject=userId=>sitesDigest(encode('rig-play-review-identity-v1\0'+userId));
export function playReviewConfiguration(env){
 if(env?.RIG_PLAY_REVIEW_ENABLED!=='yes'||!USER.test(env.RIG_PLAY_REVIEW_USER_ID||'')||!USER.test(env.RIG_PRODUCTION_OWNER_USER_ID||'')||env.RIG_PLAY_REVIEW_USER_ID===env.RIG_PRODUCTION_OWNER_USER_ID||!/^[A-Za-z0-9._-]{3,80}$/.test(env.RIG_PLAY_REVIEW_USERNAME||'')||!HASH.test(env.RIG_PLAY_REVIEW_CREDENTIAL_SHA256||'')||!/^[1-9][0-9]{0,8}$/.test(env.RIG_PLAY_REVIEW_VERSION||''))return null;
 return {userId:env.RIG_PLAY_REVIEW_USER_ID,username:env.RIG_PLAY_REVIEW_USERNAME,credentialHash:env.RIG_PLAY_REVIEW_CREDENTIAL_SHA256,version:Number(env.RIG_PLAY_REVIEW_VERSION)};
}
export async function enabledPlayReviewer(db,env){
 const config=playReviewConfiguration(env);if(!config)return null;
 try{
  const row=await db.prepare('SELECT * FROM rig_play_review_account WHERE id=1 AND enabled=1').first();
  if(row?.user_id!==config.userId||row.username!==config.username||row.credential_sha256!==config.credentialHash||row.credential_version!==config.version||row.subject_hash!==await playReviewSubject(config.userId))return null;
  const identity=await db.prepare("SELECT 1 AS found FROM rig_sites_identities WHERE site_id='appgprj_6aeec13b50448191b88da670dac8aa98' AND subject_hash=? AND user_id=?").bind(row.subject_hash,row.user_id).first();
  return identity?.found?{...config,subjectHash:row.subject_hash}:null;
 }catch{return null;}
}
const equal=(a,b)=>{if(a.length!==b.length)return false;let diff=0;for(let i=0;i<a.length;i++)diff|=a.charCodeAt(i)^b.charCodeAt(i);return diff===0;};
export async function authenticatePlayReviewer(db,env,data,{now=Date.now()}={}){
 const config=await enabledPlayReviewer(db,env);if(!config)return null;
 if(!data||typeof data!=='object'||Array.isArray(data)||Object.keys(data).length!==3||!['username','credential','challenge'].every(k=>Object.hasOwn(data,k))||typeof data.username!=='string'||typeof data.credential!=='string'||!/^[A-Za-z0-9_-]{43,128}$/.test(data.credential)||typeof data.challenge!=='string'||!/^[A-Za-z0-9_-]{43}$/.test(data.challenge))return null;
 const digest=await sitesDigest(encode(data.credential));
 if(!equal(digest,config.credentialHash)||!equal(data.username,config.username))return null;
 // Only an authenticated reviewer can spend the shared D1 budget; rejected
 // public attempts remain bounded by the source-keyed ingress limiter.
 const allowed=await db.prepare(`INSERT INTO rig_play_review_login_limit(id,window_start,requests) VALUES(1,?,1)
  ON CONFLICT(id) DO UPDATE SET requests=CASE WHEN window_start<=? THEN 1 ELSE requests+1 END,window_start=CASE WHEN window_start<=? THEN excluded.window_start ELSE window_start END
  WHERE window_start<=? OR requests<10 RETURNING requests`).bind(now,now-60000,now-60000,now-60000).first();
 return allowed?config:null;
}
// Used by the atomic passkey gate and the database's independent job trigger.
// All values are server-owned, validated hashes and integers.
export function playReviewSessionSQL(alias,now){
 return `EXISTS(SELECT 1 FROM rig_play_review_sessions r JOIN rig_native_sessions n ON n.token_hash=r.token_hash JOIN rig_play_review_account a ON a.id=1
  WHERE r.token_hash=${alias}.native_session_hash AND n.user_id=${alias}.user_id AND n.revoked_at IS NULL AND n.expires_at>${now}
   AND a.enabled=1 AND a.user_id=n.user_id AND a.subject_hash=n.subject_hash AND r.credential_version=a.credential_version AND r.credential_sha256=a.credential_sha256)`;
}
