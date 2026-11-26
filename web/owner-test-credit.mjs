// One explicit, owner-funded grant per existing account. No mail, provider
// call, automatic reload, login bonus or purchase is performed by this route.
import {validateProductionTenant} from './production-tenant.mjs';
import {prepareOwnerMutation,ownerSecurityHash} from './owner-security.mjs';
import {d1Limit} from './router.mjs';
import {testerCodeSchemaReady} from './tester-credit-codes.mjs';

export const TESTER_CREDIT_CAMPAIGN='play-closed-20261125';
export const TESTER_CREDIT_AMOUNT_CENTS=500;
export const TESTER_CREDIT_MAX_RECIPIENTS=13;
const USER=/^u-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const fields=['idempotencyKey','userId','amountCents','campaign'];
const triggerNames=['rig_tester_credit_grant_guard','rig_tester_credit_grant_ledger','rig_tester_credit_grant_immutable_update','rig_tester_credit_grant_immutable_delete','rig_tester_credit_ledger_guard','rig_tester_credit_ledger_immutable_update','rig_tester_credit_ledger_immutable_delete','rig_tester_credit_extra_grant_guard','rig_tester_credit_extra_grant_ledger','rig_tester_credit_extra_grant_immutable_update','rig_tester_credit_extra_grant_immutable_delete','rig_tester_credit_extra_ledger_guard','rig_tester_credit_extra_ledger_immutable_update','rig_tester_credit_extra_ledger_immutable_delete'];
const grantColumns='id,idempotency_key,campaign,slot,site_id,owner_id,user_id,amount_cents,request_hash,security_challenge_id,payload_hash,created_at';
const grantsSQL=`SELECT ${grantColumns},'promo:tester-credit:' AS event_prefix FROM rig_tester_credit_grants UNION ALL SELECT ${grantColumns},'promo:tester-credit-extra:' AS event_prefix FROM rig_tester_credit_extra_grants`;
const reply=(data,status=200)=>Response.json(data,{status,headers:{'cache-control':'private, no-store','x-content-type-options':'nosniff','referrer-policy':'no-referrer'}});
const fail=(error,status=400)=>reply({error},status);
async function readBody(req){
 if(!/^application\/json(?:\s*;|$)/i.test(req.headers.get('content-type')||''))return null;
 const length=req.headers.get('content-length');if(length!==null&&(!/^\d+$/.test(length)||Number(length)>8192))return null;
 const reader=req.body?.getReader();if(!reader)return null;let size=0,timer;const chunks=[];
 const timeout=new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Body timeout')),10000)});
 try{for(;;){const {done,value}=await Promise.race([reader.read(),timeout]);if(done)break;if(!(value instanceof Uint8Array)||(size+=value.length)>8192)return null;chunks.push(value)}const bytes=new Uint8Array(size);let at=0;for(const chunk of chunks){bytes.set(chunk,at);at+=chunk.length}const data=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));return data&&typeof data==='object'&&!Array.isArray(data)?data:null}catch{return null}finally{clearTimeout(timer);void reader.cancel().catch(()=>{})}
}
const grantFields=row=>({id:row.id,userId:row.user_id,amountCents:row.amount_cents,createdAt:row.created_at});
const receipt=(row,replayed)=>reply({...grantFields(row),campaign:TESTER_CREDIT_CAMPAIGN,currency:'EUR',recorded:true,replayed,automaticReload:false},replayed?200:201);
async function existing(db,key){return db.prepare('SELECT * FROM ('+grantsSQL+') WHERE idempotency_key=?').bind(key).first()}
async function proofOfGrant(db,id){return db.prepare(`SELECT g.* FROM (${grantsSQL}) g JOIN rig_ledger l ON l.event_id=g.event_prefix||g.id AND l.user_id=g.user_id AND l.order_id IS NULL AND l.delta=g.amount_cents WHERE g.id=? AND g.campaign=? AND g.amount_cents=500`).bind(id,TESTER_CREDIT_CAMPAIGN).first()}
async function status(db,owner){
 const [result,review,pending]=await db.batch([db.prepare('SELECT id,user_id,amount_cents,created_at FROM ('+grantsSQL+') WHERE campaign=? UNION ALL SELECT id,user_id,amount_cents,created_at FROM rig_tester_credit_code_redemptions WHERE campaign=? ORDER BY created_at,id').bind(TESTER_CREDIT_CAMPAIGN,TESTER_CREDIT_CAMPAIGN),db.prepare('SELECT user_id FROM rig_play_review_account WHERE user_id IS NOT NULL'),db.prepare('SELECT COUNT(DISTINCT i.code_id) n FROM rig_tester_credit_code_issues i WHERE NOT EXISTS(SELECT 1 FROM rig_tester_credit_code_redemptions r WHERE r.code_id=i.code_id)')]);
 if(result.success!==true||review.success!==true||pending.success!==true)throw Error('Tester credit unavailable');
 const grants=(result.results??[]).map(grantFields),issuedCents=grants.reduce((n,g)=>n+g.amountCents,0),reservedCents=pending.results[0].n*500,remainingCents=6500-issuedCents-reservedCents;
 if(remainingCents<0)throw Error('Tester credit budget invalid');
 const excludedAccounts=[{userId:owner,kind:'owner'},...(review.results??[]).map(row=>({userId:row.user_id,kind:'google-play-review'}))];
 return reply({campaign:TESTER_CREDIT_CAMPAIGN,amountCents:500,maxRecipients:13,budgetCents:6500,issuedCents,reservedCents,remainingCents,recipientCount:grants.length,remainingRecipients:remainingCents/500,automaticReload:false,excludedUserIds:excludedAccounts.map(row=>row.userId),excludedAccounts,grants});
}
async function grant(req,env,mapped,owner,now){
 const data=await readBody(req);
 if(!data||fields.some(key=>!Object.hasOwn(data,key))||Object.keys(data).some(key=>!fields.includes(key)&&key!=='verification')||!UUID.test(data.idempotencyKey||'')||!USER.test(data.userId||'')||data.amountCents!==500||data.campaign!==TESTER_CREDIT_CAMPAIGN)return fail('Controleer het testtegoed. Deze campagne geeft eenmalig €5 per tester.');
 const {verification,...payload}=data,hash=await ownerSecurityHash('tester-credit\0'+JSON.stringify(fields.map(key=>[key,payload[key]]))),db=mapped.DB;
 const prior=await existing(db,data.idempotencyKey);
 if(prior){if(prior.owner_id!==owner||prior.request_hash!==hash)return fail('Deze aanvraagcode is al gebruikt.',409);const proof=await proofOfGrant(db,prior.id);return proof?receipt(proof,true):fail('De toekenning moet worden gecontroleerd. Geef geen tweede tegoed.',409)}
 const identity=await db.prepare(`SELECT EXISTS(SELECT 1 FROM rig_sites_identities WHERE site_id=? AND user_id=?) AS known,
  EXISTS(SELECT 1 FROM rig_frozen_accounts WHERE user_id IN(?,?)) AS frozen,
  EXISTS(SELECT 1 FROM rig_play_review_account WHERE user_id=?) AS reviewer,
  (EXISTS(SELECT 1 FROM (${grantsSQL}) WHERE campaign=? AND user_id=?) OR EXISTS(SELECT 1 FROM rig_tester_credit_code_redemptions WHERE campaign=? AND user_id=?)) AS granted`).bind(env.RIG_PRODUCTION_SITE_ID,data.userId,data.userId,owner,data.userId,TESTER_CREDIT_CAMPAIGN,data.userId,TESTER_CREDIT_CAMPAIGN,data.userId).first();
 if(data.userId===owner||identity?.known!==1||identity.frozen===1||identity.reviewer===1)return fail('Kies een aangemelde tester met een beschikbaar eigen RIG-account.',409);
 if(identity.granted===1)return fail('Deze tester heeft de eenmalige €5 al gekregen.',409);
 const security=await prepareOwnerMutation(db,{ownerId:owner,operation:'tester-credit',payload,verification,now});if(!security.ok)return security.response;
 const id=crypto.randomUUID();
 const insert=db.prepare(`INSERT INTO rig_tester_credit_grants(id,idempotency_key,campaign,slot,site_id,owner_id,user_id,amount_cents,request_hash,security_challenge_id,payload_hash,created_at)
  SELECT ?,?,?,(SELECT COALESCE(MAX(slot),0)+1 FROM rig_tester_credit_grants),?,?,?,?,?,?,?,?
  WHERE (${security.gate.sql}) AND (SELECT COUNT(*) FROM rig_tester_credit_grants)<12
   AND NOT EXISTS(SELECT 1 FROM (${grantsSQL}) WHERE campaign=? AND user_id=?)
   AND NOT EXISTS(SELECT 1 FROM rig_play_review_account WHERE user_id=?)
   AND NOT EXISTS(SELECT 1 FROM rig_frozen_accounts WHERE user_id IN(?,?))
   AND EXISTS(SELECT 1 FROM rig_sites_identities WHERE site_id=? AND user_id=?)
   AND EXISTS(SELECT 1 FROM rig_payment_environment WHERE id=1 AND mode='live')`)
  .bind(id,data.idempotencyKey,TESTER_CREDIT_CAMPAIGN,env.RIG_PRODUCTION_SITE_ID,owner,data.userId,500,hash,security.challengeId,security.payloadHash,now,...security.gate.params,TESTER_CREDIT_CAMPAIGN,data.userId,data.userId,data.userId,owner,env.RIG_PRODUCTION_SITE_ID,data.userId);
 // Only one branch can insert. If the twelfth legacy slot was inserted above,
 // that same recipient now exists and the additional-slot branch is false.
 const extra=db.prepare(`INSERT INTO rig_tester_credit_extra_grants(id,idempotency_key,campaign,slot,site_id,owner_id,user_id,amount_cents,request_hash,security_challenge_id,payload_hash,created_at)
  SELECT ?,?,?,13,?,?,?,?,?,?,?,? WHERE (${security.gate.sql})
   AND (SELECT COUNT(*) FROM rig_tester_credit_grants)=12
   AND NOT EXISTS(SELECT 1 FROM rig_tester_credit_extra_grants)
   AND NOT EXISTS(SELECT 1 FROM (${grantsSQL}) WHERE campaign=? AND user_id=?)
   AND NOT EXISTS(SELECT 1 FROM rig_play_review_account WHERE user_id=?)
   AND NOT EXISTS(SELECT 1 FROM rig_frozen_accounts WHERE user_id IN(?,?))
   AND EXISTS(SELECT 1 FROM rig_sites_identities WHERE site_id=? AND user_id=?)
   AND EXISTS(SELECT 1 FROM rig_payment_environment WHERE id=1 AND mode='live')`)
  .bind(id,data.idempotencyKey,TESTER_CREDIT_CAMPAIGN,env.RIG_PRODUCTION_SITE_ID,owner,data.userId,500,hash,security.challengeId,security.payloadHash,now,...security.gate.params,TESTER_CREDIT_CAMPAIGN,data.userId,data.userId,data.userId,owner,env.RIG_PRODUCTION_SITE_ID,data.userId);
 try{await db.batch([...security.before,insert,extra]);const saved=await proofOfGrant(db,id);if(saved)return receipt(saved,false)}catch{/* Atomic rollback includes proof consumption and the exact ledger insertion. */}
 const concurrent=await existing(db,data.idempotencyKey);if(concurrent&&concurrent.owner_id===owner&&concurrent.request_hash===hash){const proof=await proofOfGrant(db,concurrent.id);if(proof)return receipt(proof,true)}
 return fail('Geen nieuw tegoed toegekend. Vernieuw het overzicht; de tester kan al tegoed hebben of het campagnebudget is bereikt.',409);
}
export async function handleOwnerTesterCredits(req,env,{userId,now,clock=Date.now}={}){
 if(!USER.test(env?.RIG_PRODUCTION_OWNER_USER_ID||'')||userId!==env.RIG_PRODUCTION_OWNER_USER_ID)return fail('Geen toegang.',403);
 const mapped=await validateProductionTenant(env);if(!mapped)return fail('Testtegoedbeheer is tijdelijk niet beschikbaar.',503);
 const url=new URL(req.url);
 if(url.origin!==mapped.RIG_PUBLIC_ORIGIN||url.username||url.password||url.search||url.hash||req.method==='POST'&&req.headers.get('origin')!==mapped.RIG_PUBLIC_ORIGIN)return fail('Aanvraag geweigerd.',403);
 if(url.pathname!=='/api/owner/tester-credits'||!['GET','POST'].includes(req.method))return fail('Niet gevonden.',404);
 try{const at=now??clock();if(!Number.isSafeInteger(at)||at<0)throw Error('Invalid time');if(await d1Limit({env:mapped,category:'finance',userId,method:req.method})!==true)return fail('Te veel aanvragen. Probeer later opnieuw.',429);
  const schema=await mapped.DB.prepare(`SELECT COUNT(*) AS n FROM sqlite_master WHERE type='trigger' AND name IN (${triggerNames.map(()=>'?').join(',')})`).bind(...triggerNames).first();if(schema?.n!==triggerNames.length||!await testerCodeSchemaReady(mapped.DB))throw Error('Tester credit guards missing');
  return req.method==='GET'?await status(mapped.DB,userId):await grant(req,env,mapped,userId,at)}catch{return fail('Testtegoedbeheer is tijdelijk niet beschikbaar. Controleer het overzicht voordat je opnieuw probeert.',503)}
}
