// Owner-approved EUR5 vouchers. Raw codes exist only in the issuing client and
// the authenticated redemption body; storage and owner reads contain no code.
import {validateProductionTenant} from './production-tenant.mjs';
import {prepareOwnerMutation,ownerSecurityHash} from './owner-security.mjs';
import {d1Limit} from './router.mjs';
import {redeemOwnerCreditCode} from './owner-credit-codes.mjs';

export const TESTER_CODE_CAMPAIGN='play-closed-20261125';
const USER=/^u-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/,UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/,HASH=/^[a-f0-9]{64}$/;
const fields=['idempotencyKey','codeId','codeHash','amountCents','campaign'];
const triggers=['issue_guard','issue_immutable_update','issue_immutable_delete','redemption_guard','redemption_ledger','redemption_immutable_update','redemption_immutable_delete','ledger_guard','ledger_immutable_update','ledger_immutable_delete','manual_campaign_guard','extra_campaign_guard'].map(name=>'rig_tester_code_'+name);
const current=`NOT EXISTS(SELECT 1 FROM rig_tester_credit_code_issues newer WHERE newer.code_id=i.code_id AND newer.version>i.version)`;
const manualCount='(SELECT COUNT(*) FROM rig_tester_credit_grants)+(SELECT COUNT(*) FROM rig_tester_credit_extra_grants)';
const reply=(value,status=200)=>Response.json(value,{status,headers:{'cache-control':'private, no-store','x-content-type-options':'nosniff','referrer-policy':'no-referrer'}});
const unavailable=(status=409)=>reply({code:'tester_code_unavailable',error:'Deze testcode kan niet worden geactiveerd.'},status);
const temporary=()=>reply({code:'tester_codes_unavailable',error:'Testtegoed is tijdelijk niet beschikbaar. Controleer de uitkomst voordat je opnieuw probeert.'},503);
const ownerFail=(error,status=409)=>reply({error},status);
export async function testerCodeSchemaReady(db){
 const row=await db.prepare(`SELECT COUNT(*) n FROM sqlite_master WHERE type='trigger' AND name IN(${triggers.map(()=>'?').join(',')})`).bind(...triggers).first();
 return row?.n===triggers.length;
}
export async function body(req,max){
 if(!/^application\/json(?:\s*;|$)/i.test(req.headers.get('content-type')||''))return null;
 const length=req.headers.get('content-length');if(length!==null&&(!/^\d+$/.test(length)||Number(length)>max))return null;
 const reader=req.body?.getReader();if(!reader)return null;let count=0,timer;const parts=[],timeout=new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Body timeout')),5000)});
 try{
  for(;;){const {done,value}=await Promise.race([reader.read(),timeout]);if(done)break;if(!(value instanceof Uint8Array)||(count+=value.length)>max)return null;parts.push(value)}
  if(length!==null&&Number(length)!==count)return null;
  const bytes=new Uint8Array(count);let at=0;for(const part of parts){bytes.set(part,at);at+=part.length}
  const value=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));return value&&typeof value==='object'&&!Array.isArray(value)?value:null;
 }catch{return null}finally{clearTimeout(timer);void reader.cancel().catch(()=>{})}
}
async function issueByKey(db,key){return db.prepare('SELECT * FROM rig_tester_credit_code_issues WHERE idempotency_key=?').bind(key).first()}
async function codeState(db,id){return db.prepare(`SELECT i.*,r.user_id,r.created_at AS redeemed_at FROM rig_tester_credit_code_issues i LEFT JOIN rig_tester_credit_code_redemptions r ON r.code_id=i.code_id WHERE i.code_id=? AND ${current}`).bind(id).first()}
async function ownerReceipt(db,row,replayed){
 const latest=await codeState(db,row.code_id),isCurrent=latest?.id===row.id;
 return reply({recorded:true,codeId:row.code_id,amountCents:500,currency:'EUR',campaign:TESTER_CODE_CAMPAIGN,replayed,current:isCurrent,state:!isCurrent?'replaced':latest.redeemed_at===null?'available':'redeemed',version:row.version,createdAt:row.created_at,updatedAt:latest?.created_at??row.created_at,automaticReload:false},replayed?200:201);
}
async function ownerStatus(db){
 const [result,count]=await db.batch([
  db.prepare(`SELECT i.code_id,i.version,i.idempotency_key,i.created_at,r.user_id,r.created_at AS redeemed_at,(SELECT MIN(created_at) FROM rig_tester_credit_code_issues first WHERE first.code_id=i.code_id) AS first_created_at FROM rig_tester_credit_code_issues i LEFT JOIN rig_tester_credit_code_redemptions r ON r.code_id=i.code_id WHERE ${current} ORDER BY first_created_at,i.code_id`),
  db.prepare(`SELECT ${manualCount} manual,(SELECT COUNT(*) FROM rig_tester_credit_code_redemptions) redeemed`)
 ]);
 if(result.success!==true||count.success!==true)throw Error('Status unavailable');
 const codes=(result.results??[]).map(row=>({codeId:row.code_id,createdAt:row.first_created_at,updatedAt:row.created_at,redeemedAt:row.redeemed_at,state:row.redeemed_at===null?'available':'redeemed',userId:row.user_id??null,version:row.version,lastIdempotencyKey:row.idempotency_key}));
 const issuedCents=(count.results[0].manual+count.results[0].redeemed)*500,reservedCents=codes.filter(code=>code.state==='available').length*500,remainingCents=6500-issuedCents-reservedCents;
 if(codes.length>12||remainingCents<0)throw Error('Campaign budget invalid');
 return reply({campaign:TESTER_CODE_CAMPAIGN,amountCents:500,maxCodes:12,maxRecipients:13,budgetCents:6500,issuedCents,reservedCents,remainingCents,remainingCodes:Math.min(12-codes.length,remainingCents/500),automaticReload:false,codes});
}
async function issue(req,env,db,owner,now){
 const data=await body(req,8192);
 if(!data||fields.some(key=>!Object.hasOwn(data,key))||Object.keys(data).some(key=>!fields.includes(key)&&key!=='verification')||!UUID.test(data.idempotencyKey||'')||!UUID.test(data.codeId||'')||!HASH.test(data.codeHash||'')||data.amountCents!==500||data.campaign!==TESTER_CODE_CAMPAIGN)return ownerFail('Controleer de codeaanvraag: eenmalig €5 per testcode.',400);
 const {verification,...payload}=data,requestHash=await ownerSecurityHash('tester-code-issue\0'+JSON.stringify(fields.map(key=>[key,payload[key]]))),prior=await issueByKey(db,payload.idempotencyKey);
 if(prior)return prior.owner_id===owner&&prior.request_hash===requestHash?ownerReceipt(db,prior,true):ownerFail('Deze aanvraagcode is al gebruikt.');
 const state=await codeState(db,payload.codeId);
 if(state?.redeemed_at!==undefined&&state.redeemed_at!==null)return ownerFail('Deze code is al ingewisseld en kan niet worden vervangen.');
 if(state&&(state.owner_id!==owner||state.code_hash===payload.codeHash))return ownerFail('Deze codeaanvraag moet worden gecontroleerd.');
 const frozen=await db.prepare('SELECT EXISTS(SELECT 1 FROM rig_frozen_accounts WHERE user_id=?) AS frozen,EXISTS(SELECT 1 FROM rig_sites_identities WHERE site_id=? AND user_id=?) AS known').bind(owner,env.RIG_PRODUCTION_SITE_ID,owner).first();
 if(frozen?.frozen!==0||frozen.known!==1)return ownerFail('Dit beheerdersaccount kan geen testcode uitgeven.');
 const security=await prepareOwnerMutation(db,{ownerId:owner,operation:'tester-code-issue',payload,verification,now});if(!security.ok)return security.response;
 const id=crypto.randomUUID(),version=(state?.version??0)+1;
 const insert=db.prepare(`INSERT INTO rig_tester_credit_code_issues(id,idempotency_key,code_id,version,code_hash,campaign,site_id,owner_id,amount_cents,request_hash,security_challenge_id,payload_hash,created_at)
  SELECT ?,?,?,?,?,?,?,?,500,?,?,?,? WHERE ${security.gate.sql}`).bind(id,payload.idempotencyKey,payload.codeId,version,payload.codeHash,TESTER_CODE_CAMPAIGN,env.RIG_PRODUCTION_SITE_ID,owner,requestHash,security.challengeId,security.payloadHash,now,...security.gate.params);
 try{await db.batch([...security.before,insert]);const saved=await issueByKey(db,payload.idempotencyKey);if(saved?.id===id)return ownerReceipt(db,saved,false)}catch{/* Atomic rollback includes owner proof, reservation and audit. */}
 const concurrent=await issueByKey(db,payload.idempotencyKey);if(concurrent?.owner_id===owner&&concurrent.request_hash===requestHash)return ownerReceipt(db,concurrent,true);
 return ownerFail('Geen nieuwe code bevestigd. Vernieuw het overzicht; de code of het resterende testbudget kan gewijzigd zijn.');
}
export async function handleOwnerTesterCreditCodes(req,env,{userId,now=Date.now(),limit=d1Limit}={}){
 if(!USER.test(env?.RIG_PRODUCTION_OWNER_USER_ID||'')||userId!==env.RIG_PRODUCTION_OWNER_USER_ID)return ownerFail('Geen toegang.',403);
 const mapped=await validateProductionTenant(env);if(!mapped)return temporary();
 const url=new URL(req.url);
 if(url.origin!==mapped.RIG_PUBLIC_ORIGIN||url.username||url.password||url.search||url.hash||req.method==='POST'&&req.headers.get('origin')!==mapped.RIG_PUBLIC_ORIGIN)return ownerFail('Aanvraag geweigerd.',403);
 if(url.pathname!=='/api/owner/tester-credit-codes'||!['GET','POST'].includes(req.method))return ownerFail('Niet gevonden.',404);
 try{
  if(!Number.isSafeInteger(now)||now<0||!await testerCodeSchemaReady(mapped.DB))return temporary();
  if((await limit({env:mapped,category:'finance',userId,method:req.method}))!==true)return ownerFail('Te veel aanvragen. Probeer later opnieuw.',429);
  return req.method==='GET'?await ownerStatus(mapped.DB):await issue(req,env,mapped.DB,userId,now);
 }catch{return temporary()}
}
const redeemed=(replayed,amountCents=500)=>reply({recorded:true,state:'redeemed',amountCents,currency:'EUR',replayed,automaticReload:false});
async function redemptionProof(db,hash,userId){return db.prepare(`SELECT r.id FROM rig_tester_credit_code_redemptions r JOIN rig_tester_credit_code_issues i ON i.id=r.issue_id AND i.code_id=r.code_id JOIN rig_ledger l ON l.event_id='promo:tester-code:'||r.code_id AND l.user_id=r.user_id AND l.delta=500 AND l.order_id IS NULL WHERE i.code_hash=? AND r.user_id=? AND r.amount_cents=500 AND r.campaign=?`).bind(hash,userId,TESTER_CODE_CAMPAIGN).first()}
export async function handleTesterCreditCodeRedeem(req,env,{userId,now=Date.now(),limit=d1Limit}={}){
 if(!USER.test(userId||''))return reply({error:'Meld je aan bij RIG.'},401);
 const mapped=await validateProductionTenant(env);if(!mapped)return temporary();
 const url=new URL(req.url);
 if(url.origin!==mapped.RIG_PUBLIC_ORIGIN||url.username||url.password||url.search||url.hash||req.headers.get('origin')!==mapped.RIG_PUBLIC_ORIGIN)return unavailable(403);
 if(url.pathname!=='/api/tester-credit-codes/redeem'||req.method!=='POST')return unavailable(404);
 try{
  if(!Number.isSafeInteger(now)||now<0||!await testerCodeSchemaReady(mapped.DB))return temporary();
  if((await limit({env:mapped,category:'account-service',userId,method:'POST'}))!==true)return reply({code:'tester_code_rate_limited',error:'Te veel pogingen. Probeer later opnieuw.'},429);
  const value=await body(req,256),code=typeof value?.code==='string'&&value.code.length<=64?value.code.trim().toUpperCase():'';
  if(!value||Object.keys(value).length!==1||!/^RIG-[A-F0-9]{32}$/.test(code))return unavailable(400);
  const eligibility=await mapped.DB.prepare(`SELECT EXISTS(SELECT 1 FROM rig_sites_identities WHERE site_id=? AND user_id=?) known,EXISTS(SELECT 1 FROM rig_frozen_accounts WHERE user_id IN(?,?)) frozen,EXISTS(SELECT 1 FROM rig_play_review_account WHERE user_id=?) reviewer`).bind(env.RIG_PRODUCTION_SITE_ID,userId,userId,env.RIG_PRODUCTION_OWNER_USER_ID,userId).first();
  if(userId===env.RIG_PRODUCTION_OWNER_USER_ID||eligibility?.known!==1||eligibility.frozen!==0||eligibility.reviewer!==0)return unavailable();
  const hash=await ownerSecurityHash(code);
  if(await redemptionProof(mapped.DB,hash,userId))return redeemed(true);
  const owned=await redeemOwnerCreditCode(mapped.DB,{hash,userId,now});
  if(owned)return owned.rejected?unavailable():redeemed(owned.replayed,owned.amountCents);
  const id=crypto.randomUUID();
  try{
   await mapped.DB.prepare(`INSERT INTO rig_tester_credit_code_redemptions(id,code_id,issue_id,campaign,site_id,user_id,amount_cents,created_at)
    SELECT ?,i.code_id,i.id,i.campaign,i.site_id,?,500,? FROM rig_tester_credit_code_issues i WHERE i.code_hash=? AND ${current}`).bind(id,userId,now,hash).run();
  }catch{/* No claim or money survives a rejected trigger or ledger collision. */}
  const proof=await redemptionProof(mapped.DB,hash,userId);return proof?redeemed(proof.id!==id):unavailable();
 }catch{return temporary()}
}
