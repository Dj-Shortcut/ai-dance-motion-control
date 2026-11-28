import {generateAuthenticationOptions,verifyAuthenticationResponse} from '@simplewebauthn/server';
import {CUSTOMER_ORIGIN,CUSTOMER_RP_ID} from './customer-security.mjs';
import {sitesDigest} from './sites-bridge-protocol.mjs';

const decoder=new TextDecoder('utf-8',{fatal:true});
const bytes=value=>Uint8Array.from(atob(value.replaceAll('-','+').replaceAll('_','/')),char=>char.charCodeAt(0));
const digest=value=>sitesDigest(new TextEncoder().encode(value));

// Only a previously enrolled customer credential can confirm a new sign-in method.
// One pending challenge per account. Quoting, spending and owner access use separate ceremonies.
export async function accountLinkCredential(db,{siteId,subjectHash,protectedUserIds,pilotUserId}){
 const row=await db.prepare(`SELECT k.* FROM rig_customer_credentials k JOIN rig_sites_identities i ON i.user_id=k.user_id
  WHERE i.site_id=? AND i.subject_hash=? AND k.state='active'`).bind(siteId,subjectHash).first();
 return row && !protectedUserIds.includes(row.user_id) && (!pilotUserId || row.user_id===pilotUserId) ? row : null;
}
export async function linkOptions(db,account,provider,state){
 const key=await accountLinkCredential(db,account);
 if(!key)return null;
 const publicKey=await generateAuthenticationOptions({rpID:CUSTOMER_RP_ID,timeout:120000,userVerification:'required',
  allowCredentials:[{id:key.credential_id,transports:JSON.parse(key.transports_json)}]});
 await db.prepare(`INSERT INTO rig_social_link_challenges(site_id,subject_hash,provider,state_hash,challenge,credential_id,expires_at)
  VALUES(?,?,?,?,?,?,?) ON CONFLICT(site_id,subject_hash) DO UPDATE SET provider=excluded.provider,state_hash=excluded.state_hash,
  challenge=excluded.challenge,credential_id=excluded.credential_id,expires_at=excluded.expires_at`)
  .bind(account.siteId,account.subjectHash,provider,await digest(state),publicKey.challenge,key.credential_id,Date.now()+120000).run();
 return {publicKey};
}
export async function verifyLinkProof(db,account,provider,state,credential){
 const key=await accountLinkCredential(db,account);
 if(!key||credential?.type!=='public-key'||credential.id!==key.credential_id||credential.rawId!==credential.id)return false;
 const binding=[account.siteId,account.subjectHash,provider,await digest(state),key.credential_id,Date.now()];
 const row=await db.prepare(`DELETE FROM rig_social_link_challenges WHERE site_id=? AND subject_hash=? AND provider=?
  AND state_hash=? AND credential_id=? AND expires_at>? RETURNING challenge`).bind(...binding).first();
 if(!row)return false;
 let proof;
 try{
  const data=JSON.parse(decoder.decode(bytes(credential.response.clientDataJSON)));
  const handle=credential.response.userHandle;
  if(data.crossOrigin===true||Object.hasOwn(data,'topOrigin')||(handle!=null&&handle!==key.user_handle))return false;
  proof=await verifyAuthenticationResponse({response:credential,expectedOrigin:CUSTOMER_ORIGIN,expectedRPID:CUSTOMER_RP_ID,
   expectedChallenge:row.challenge,requireUserVerification:true,credential:{id:key.credential_id,publicKey:bytes(key.public_key),
   counter:key.counter,transports:JSON.parse(key.transports_json)}});
 }catch{return false;}
 if(!proof.verified||proof.authenticationInfo.userVerified!==true)return false;
 const changed=await db.prepare(`UPDATE rig_customer_credentials SET counter=?,last_verified_at=? WHERE user_id=?
  AND credential_id=? AND counter=? AND public_key=? AND state='active'`).bind(proof.authenticationInfo.newCounter,
  Date.now(),key.user_id,key.credential_id,key.counter,key.public_key).run();
 return changed.meta.changes===1;
}
