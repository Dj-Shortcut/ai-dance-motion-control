// Owner-chosen credit codes for customers and testers. The owner picks the
// amount and how many owner codes one account may redeem in total. Raw codes
// exist only in the issuing client and the authenticated redemption body.
import {validateProductionTenant} from './production-tenant.mjs';
import {prepareOwnerMutation,ownerSecurityHash} from './owner-security.mjs';
import {validateAdministrationPayload} from './owner-administration-operations.mjs';
import {body} from './tester-credit-codes.mjs';
import {d1Limit} from './router.mjs';

const USER=/^u-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const fields=['idempotencyKey','codeId','codeHash','amountCents','maxPerUser','audience','label'];
const triggers=['issue_guard','issue_immutable_update','issue_immutable_delete','redemption_guard','redemption_ledger','redemption_immutable_update','redemption_immutable_delete','ledger_guard','ledger_immutable_update','ledger_immutable_delete'].map(name=>'rig_owner_code_'+name);
const reply=(value,status=200)=>Response.json(value,{status,headers:{'cache-control':'private, no-store','x-content-type-options':'nosniff','referrer-policy':'no-referrer'}});
const temporary=()=>reply({code:'owner_codes_unavailable',error:'Tegoedcodes zijn tijdelijk niet beschikbaar. Controleer de uitkomst voordat je opnieuw probeert.'},503);
const ownerFail=(error,status=409)=>reply({error},status);
export async function ownerCodeSchemaReady(db){
 const row=await db.prepare(`SELECT COUNT(*) n FROM sqlite_master WHERE type='trigger' AND name IN(${triggers.map(()=>'?').join(',')})`).bind(...triggers).first();
 return row?.n===triggers.length;
}
const codeRow=(db,where,value)=>db.prepare(`SELECT c.*,r.user_id,r.created_at AS redeemed_at FROM rig_owner_credit_codes c LEFT JOIN rig_owner_credit_code_redemptions r ON r.code_id=c.id WHERE c.${where}=?`).bind(value).first();
function view(row){
 return {codeId:row.id,amountCents:row.amount_cents,maxPerUser:row.max_per_user,audience:row.audience,label:row.label,createdAt:row.created_at,
  state:row.redeemed_at===null?'available':'redeemed',redeemedAt:row.redeemed_at,userId:row.user_id??null};
}
async function ownerStatus(db){
 const result=await db.prepare(`SELECT c.*,r.user_id,r.created_at AS redeemed_at FROM rig_owner_credit_codes c LEFT JOIN rig_owner_credit_code_redemptions r ON r.code_id=c.id ORDER BY c.created_at DESC,c.id LIMIT 200`).all();
 if(result.success!==true)throw Error('Status unavailable');
 const codes=(result.results??[]).map(view);
 // Totals cover every code, not only the newest 200 that are listed.
 const totals=await db.prepare(`SELECT COUNT(*) AS total,COALESCE(SUM(CASE WHEN r.id IS NULL THEN 0 ELSE c.amount_cents END),0) AS redeemed,COALESCE(SUM(CASE WHEN r.id IS NULL THEN c.amount_cents ELSE 0 END),0) AS reserved FROM rig_owner_credit_codes c LEFT JOIN rig_owner_credit_code_redemptions r ON r.code_id=c.id`).first();
 if(!Number.isSafeInteger(totals?.total)||totals.total<codes.length)throw Error('Status unavailable');
 return reply({currency:'EUR',minAmountCents:100,maxAmountCents:5000,maxPerUserLimit:20,redeemedCents:totals.redeemed,reservedCents:totals.reserved,totalCodes:totals.total,automaticReload:false,codes});
}
async function issue(req,env,db,owner,now){
 const data=await body(req,8192);
 if(!data||Object.keys(data).some(key=>!fields.includes(key)&&key!=='verification'))return ownerFail('Controleer de codeaanvraag.',400);
 const {verification,...payload}=data;
 try{validateAdministrationPayload('owner-credit-code',payload)}catch{return ownerFail('Controleer de codeaanvraag: €1 tot €50 in hele euro’s en 1 tot 20 codes per persoon.',400)}
 const requestHash=await ownerSecurityHash('owner-credit-code\0'+JSON.stringify(fields.map(key=>[key,payload[key]]))),prior=await codeRow(db,'idempotency_key',payload.idempotencyKey);
 if(prior)return prior.owner_id===owner&&prior.request_hash===requestHash?reply({recorded:true,replayed:true,currency:'EUR',...view(prior)}):ownerFail('Deze aanvraagcode is al gebruikt.');
 if(await codeRow(db,'id',payload.codeId))return ownerFail('Deze codereferentie bestaat al. Maak een nieuwe code.');
 const owned=await db.prepare('SELECT EXISTS(SELECT 1 FROM rig_frozen_accounts WHERE user_id=?) AS frozen,EXISTS(SELECT 1 FROM rig_sites_identities WHERE site_id=? AND user_id=?) AS known').bind(owner,env.RIG_PRODUCTION_SITE_ID,owner).first();
 if(owned?.frozen!==0||owned.known!==1)return ownerFail('Dit beheerdersaccount kan geen tegoedcode uitgeven.');
 const security=await prepareOwnerMutation(db,{ownerId:owner,operation:'owner-credit-code',payload,verification,now});if(!security.ok)return security.response;
 const insert=db.prepare(`INSERT INTO rig_owner_credit_codes(id,idempotency_key,code_hash,site_id,owner_id,amount_cents,max_per_user,audience,label,request_hash,security_challenge_id,payload_hash,created_at)
  SELECT ?,?,?,?,?,?,?,?,?,?,?,?,? WHERE ${security.gate.sql}`).bind(payload.codeId,payload.idempotencyKey,payload.codeHash,env.RIG_PRODUCTION_SITE_ID,owner,payload.amountCents,payload.maxPerUser,payload.audience,payload.label,requestHash,security.challengeId,security.payloadHash,now,...security.gate.params);
 try{await db.batch([...security.before,insert])}catch{/* Atomic rollback includes owner proof and audit. */}
 const saved=await codeRow(db,'idempotency_key',payload.idempotencyKey);
 if(saved?.owner_id===owner&&saved.request_hash===requestHash)return reply({recorded:true,replayed:saved.security_challenge_id!==security.challengeId,currency:'EUR',...view(saved)},201);
 return ownerFail('Geen nieuwe code bevestigd. Vernieuw het overzicht voordat je opnieuw probeert.');
}
export async function handleOwnerCreditCodes(req,env,{userId,now=Date.now(),limit=d1Limit}={}){
 if(!USER.test(env?.RIG_PRODUCTION_OWNER_USER_ID||'')||userId!==env.RIG_PRODUCTION_OWNER_USER_ID)return ownerFail('Geen toegang.',403);
 const mapped=await validateProductionTenant(env);if(!mapped)return temporary();
 const url=new URL(req.url);
 if(url.origin!==mapped.RIG_PUBLIC_ORIGIN||url.username||url.password||url.search||url.hash||req.method==='POST'&&req.headers.get('origin')!==mapped.RIG_PUBLIC_ORIGIN)return ownerFail('Aanvraag geweigerd.',403);
 if(url.pathname!=='/api/owner/credit-codes'||!['GET','POST'].includes(req.method))return ownerFail('Niet gevonden.',404);
 try{
  if(!Number.isSafeInteger(now)||now<0||!await ownerCodeSchemaReady(mapped.DB))return temporary();
  if((await limit({env:mapped,category:'finance',userId,method:req.method}))!==true)return ownerFail('Te veel aanvragen. Probeer later opnieuw.',429);
  return req.method==='GET'?await ownerStatus(mapped.DB):await issue(req,env,mapped.DB,userId,now);
 }catch{return temporary()}
}
const proofFor=(db,hash,userId)=>db.prepare(`SELECT r.id,r.amount_cents FROM rig_owner_credit_code_redemptions r JOIN rig_owner_credit_codes c ON c.id=r.code_id JOIN rig_ledger l ON l.event_id='promo:owner-code:'||r.code_id AND l.user_id=r.user_id AND l.delta=r.amount_cents AND l.order_id IS NULL WHERE c.code_hash=? AND r.user_id=?`).bind(hash,userId).first();
// Called by the shared redeem route after eligibility checks. Returns null when
// the hash is not an owner code, so the caller can answer as before.
export async function redeemOwnerCreditCode(db,{hash,userId,now}){
 if(!await ownerCodeSchemaReady(db))return null;
 const code=await db.prepare('SELECT id,amount_cents FROM rig_owner_credit_codes WHERE code_hash=?').bind(hash).first();
 if(!code)return null;
 const prior=await proofFor(db,hash,userId);if(prior)return {replayed:true,amountCents:prior.amount_cents};
 const id=crypto.randomUUID();
 try{
  await db.prepare('INSERT INTO rig_owner_credit_code_redemptions(id,code_id,user_id,amount_cents,created_at) VALUES(?,?,?,?,?)').bind(id,code.id,userId,code.amount_cents,now).run();
 }catch{/* A redeemed code, the per-account limit or a frozen account leaves no claim or money. */}
 const proof=await proofFor(db,hash,userId);return proof?{replayed:proof.id!==id,amountCents:proof.amount_cents}:{rejected:true};
}
