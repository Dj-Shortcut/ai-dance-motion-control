import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {Miniflare} from 'miniflare';
import {handleOwnerTesterCredits} from './owner-test-credit.mjs';
import {installTestOwnerCredential,verificationFor} from './owner-security-test-helper.mjs';
import {issuedCreditCentsSQL} from './credit-backing.mjs';
import {verificationForCustomer} from './customer-security-test-helper.mjs';
import {createProductionGenerationContext} from './production-generation-context.mjs';
import {createProductionD1GenerationStores} from './production-generation-stores.mjs';

const OWNER='u-12345678-1234-4123-8123-123456789abc',USER='u-22345678-1234-4123-8123-123456789abc',REVIEW='u-32345678-1234-4123-8123-123456789abc';
const ORIGIN='https://rig-motion-studio.shortcutcomputerguy.chatgpt.site',BRIDGE='https://rig-api.shortcut-computerguy.workers.dev',SITE='appgprj_6aeec13b50448191b88da670dac8aa98',CAMPAIGN='play-closed-20261125';
async function migrate(db,path){
 let sql=(await readFile(new URL(path,import.meta.url),'utf8')).replace(/^\s*--.*$/gm,'').trim();
 while(sql){const end=sql.startsWith('CREATE TRIGGER')?sql.indexOf('END;')+3:sql.indexOf(';');if(end<0)throw Error('Unterminated fixture SQL');await db.prepare(sql.slice(0,end)).run();sql=sql.slice(end+1).trim()}
}
async function fixture(){
 const mf=new Miniflare({cf:false,modules:true,script:'export default {fetch(){return new Response(null,{status:404})}}',compatibilityDate:'2026-01-01',d1Databases:{DB:'legacy',PRODUCTION_DB:'production'}}),db=await mf.getD1Database('PRODUCTION_DB'),legacy=await mf.getD1Database('DB');
 try{
 await migrate(db,'./production-schema.sql');
 await db.prepare('CREATE TABLE IF NOT EXISTS rig_play_review_account(id INTEGER PRIMARY KEY,enabled INTEGER,user_id TEXT,subject_hash TEXT,username TEXT,credential_sha256 TEXT,credential_version INTEGER)').run();
 await migrate(db,'./production-migrations/0025_tester_credit_grants.sql');
 await db.prepare("INSERT INTO rig_payment_environment VALUES(1,'live')").run();
 await db.prepare('INSERT INTO rig_production_tenant VALUES(1,?,?,?,?,?,?,?)').bind('tester-credit-fixture','live',SITE,ORIGIN,BRIDGE,'pfl_TESTER',BRIDGE+'/api/payments/webhook').run();
 const env={DB:legacy,PRODUCTION_DB:db,RIG_PRIVATE_SERVICE_ONLY:'yes',RIG_PRODUCTION_PAYMENTS_ENABLED:'yes',MOLLIE_LIVE_API_KEY:'live_TESTONLY',RIG_PRODUCTION_MOLLIE_PROFILE:'pfl_TESTER',RIG_PRODUCTION_ENVIRONMENT_ID:'tester-credit-fixture',RIG_PRODUCTION_SITE_ID:SITE,RIG_PRODUCTION_SITE_ORIGIN:ORIGIN,RIG_PRODUCTION_BRIDGE_ORIGIN:BRIDGE,RIG_PRODUCTION_WEBHOOK_URL:BRIDGE+'/api/payments/webhook',RIG_PRODUCTION_PACKAGES:'[]',RIG_PRODUCTION_OWNER_USER_ID:OWNER},now=Date.now();
 const identity=async user=>db.prepare('INSERT INTO rig_sites_identities(site_id,subject_hash,user_id,created_at) VALUES(?,?,?,?)').bind(SITE,'a'.repeat(28)+user.slice(2),user,now).run();
 for(const user of [OWNER,USER,REVIEW])await identity(user);
 await db.prepare('INSERT OR REPLACE INTO rig_play_review_account(id,enabled,user_id) VALUES(1,0,?)').bind(REVIEW).run();
 await installTestOwnerCredential(db,OWNER,{now});
 const payload=(patch={})=>({idempotencyKey:crypto.randomUUID(),userId:USER,amountCents:500,campaign:CAMPAIGN,...patch});
 const call=(data,{userId=OWNER,origin=ORIGIN,path='/api/owner/tester-credits',extraEnv={}}={})=>handleOwnerTesterCredits(new Request(ORIGIN+path,{method:data===undefined?'GET':'POST',headers:data===undefined?{}:{origin,'content-type':'application/json'},...(data===undefined?{}:{body:JSON.stringify(data)})}),{...env,...extraEnv},{userId,now});
 const proof=payload=>verificationFor(db,OWNER,'tester-credit',payload,now,{env});
 const backing=async user=>(await db.prepare(`SELECT ${issuedCreditCentsSQL('candidate.user_id')} AS backing FROM (SELECT ? AS user_id) candidate`).bind(user).first()).backing;
 const balance=async user=>(await db.prepare('SELECT COALESCE(SUM(delta),0) AS n FROM rig_ledger WHERE user_id=?').bind(user).first()).n;
 return {mf,db,env,now,identity,payload,call,proof,backing,balance};
 }catch(error){await mf.dispose();throw error}
}

test('tester grant requires owner, exact campaign and amount, real signed-in account and fresh owner verification',async()=>{
 const f=await fixture();try{
  const p=f.payload();assert.equal((await f.call(p,{userId:USER})).status,403);assert.equal((await f.call(p,{origin:'https://attacker.invalid'})).status,403);
  assert.equal((await f.call({...p,amountCents:50000})).status,400);assert.equal((await f.call({...p,campaign:'other'})).status,400);
  assert.equal((await f.call({...p,userId:'u-42345678-1234-4123-8123-123456789abc'})).status,409);
  assert.equal((await f.call({...p,userId:OWNER})).status,409);assert.equal((await f.call({...p,userId:REVIEW})).status,409);
  assert.equal((await f.call(p)).status,428);assert.equal(await f.balance(USER),0);assert.equal(await f.backing(USER),0);
  const verification=await f.proof(p),response=await f.call({...p,verification});assert.equal(response.status,201,await response.clone().text());const data=await response.json();assert.equal(data.amountCents,500);assert.equal(data.automaticReload,false);
  assert.equal(await f.balance(USER),500);assert.equal(await f.backing(USER),500);
  const status=await (await f.call()).json();assert.equal(status.recipientCount,1);assert.equal(status.remainingCents,5500);assert.deepEqual(status.excludedUserIds,[OWNER,REVIEW]);
 }finally{await f.mf.dispose()}
});

test('same request is idempotent while a different key cannot reload a tester wallet; arbitrary positives create no backing',async()=>{
 const f=await fixture();try{
  const p=f.payload(),verification=await f.proof(p);assert.equal((await f.call({...p,verification})).status,201);
  const again=await f.call({...p,verification});assert.equal(again.status,200);assert.equal((await again.json()).replayed,true);
  assert.equal((await f.call({...p,idempotencyKey:crypto.randomUUID(),verification})).status,409);
  assert.equal((await f.call({...p,userId:REVIEW,verification})).status,409);
  await f.db.prepare('INSERT INTO rig_ledger(event_id,user_id,delta) VALUES(?,?,500)').bind('unaudited-positive',REVIEW).run();
  assert.equal(await f.backing(REVIEW),0);assert.equal(await f.balance(USER),500);assert.equal(await f.backing(USER),500);
  await assert.rejects(f.db.prepare("INSERT INTO rig_ledger(event_id,user_id,delta) VALUES('promo:tester-credit:forged',?,500)").bind(USER).run(),/matching grant/);
  await assert.rejects(f.db.prepare('UPDATE rig_tester_credit_grants SET amount_cents=1000').run(),/immutable/);
  await assert.rejects(f.db.prepare('DELETE FROM rig_tester_credit_grants').run(),/immutable/);
  await assert.rejects(f.db.prepare("UPDATE rig_ledger SET delta=1000 WHERE event_id LIKE 'promo:tester-credit:%'").run(),/immutable/);
 }finally{await f.mf.dispose()}
});

test('frozen and changed recipients cannot receive a grant from a prior proof',async()=>{
 const f=await fixture();try{
  const p=f.payload(),verification=await f.proof(p);
  const other='u-42345678-1234-4123-8123-123456789abc';await f.identity(other);
  assert.equal((await f.call({...p,userId:other,verification})).status,428);assert.equal(await f.balance(other),0);assert.equal(await f.balance(USER),0);
  await f.db.prepare("INSERT INTO rig_frozen_accounts(user_id,reason,created_at) VALUES(?,'fixture',CURRENT_TIMESTAMP)").bind(USER).run();
  assert.equal((await f.call({...p,verification})).status,409);assert.equal(await f.balance(USER),0);
 }finally{await f.mf.dispose()}
});

test('incomplete grant migration refuses issuance before consuming verification or reserving a permanent campaign slot',async()=>{
 const f=await fixture();try{
  const p=f.payload(),verification=await f.proof(p);await f.db.prepare('DROP TRIGGER rig_tester_credit_grant_ledger').run();
  assert.equal((await f.call()).status,503);assert.equal((await f.call({...p,verification})).status,503);
  assert.equal((await f.db.prepare('SELECT COUNT(*) AS n FROM rig_tester_credit_grants').first()).n,0);assert.equal(await f.balance(USER),0);
  assert.equal((await f.db.prepare('SELECT used_at FROM rig_owner_security_challenges_v2 WHERE id=?').bind(verification.challengeId).first()).used_at,null);
 }finally{await f.mf.dispose()}
});

test('a tester gift buys a normal price-confirmed UV-approved video through real production admission without a provider call',async()=>{
 const f=await fixture();try{
  await migrate(f.db,'./production-migrations/0016_customer_security.sql');
  const p=f.payload(),verification=await f.proof(p);assert.equal((await f.call({...p,verification})).status,201);
  let calls=0;const network=async()=>{calls++;throw Error('No provider calls in this test')};
  const env={...f.env,RIG_PRODUCTION_VIDEO_ENABLED:'yes'},context=await createProductionGenerationContext(env),stores=createProductionD1GenerationStores(f.db,{productionContext:context,fundingNetwork:network});
  const q=await stores.quotes.create({userId:USER,model:'fal-ai/kling-video/v3/pro/motion-control',input:{data:{quality:'pro'},providerEstimateUsdMicros:100000},priceCents:125,pricingVersion:'tester-credit-fixture',durationSeconds:4}),quote=await stores.quotes.getOwned(USER,q.id),payload={quoteId:q.id,idempotencyKey:crypto.randomUUID()};
  assert.equal((await stores.jobs.begin({userId:USER,quoteId:q.id,idempotencyKey:payload.idempotencyKey,quote,verificationPayload:payload})).kind,'verification');
  const uv=await verificationForCustomer(f.db,USER,payload,Date.now(),{env}),begun=await stores.jobs.begin({userId:USER,quoteId:q.id,idempotencyKey:payload.idempotencyKey,quote,verification:uv,verificationPayload:payload});
  assert.equal(begun.kind,'created',JSON.stringify(begun));assert.equal(await stores.jobs.admitProviderWork(USER,begun.job.id),true);assert.equal(await stores.jobs.authorizeDispatch(USER,begun.job.id),true);
  assert.equal(await f.balance(USER),375);assert.equal(calls,0);
  assert.equal((await f.db.prepare('SELECT COUNT(*) AS n FROM rig_generation_costs WHERE user_id=?').bind(USER).first()).n,1);
 }finally{await f.mf.dispose()}
});

test('twelve permanent slots cap the total grant at EUR60 under racing owner requests',async()=>{
 const f=await fixture();try{
  const users=Array.from({length:13},(_,i)=>'u-'+String(i+40).padStart(8,'0')+'-1234-4123-8123-123456789abc');
  for(const user of users)await f.identity(user);
  // This case targets the permanent campaign cap, independently of the
  // separately tested per-minute owner verification limiter.
  for(const user of users.slice(0,11)){await f.db.prepare('DELETE FROM rig_rate_limits').run();const p=f.payload({userId:user}),verification=await f.proof(p);assert.equal((await f.call({...p,verification})).status,201)}
  await f.db.prepare('DELETE FROM rig_rate_limits').run();
  const a=f.payload({userId:users[11]}),b=f.payload({userId:users[12]}),av=await f.proof(a),bv=await f.proof(b);
  const results=await Promise.all([f.call({...a,verification:av}),f.call({...b,verification:bv})]);assert.deepEqual(results.map(r=>r.status).sort(),[201,409]);
  const status=await (await f.call()).json();assert.equal(status.recipientCount,12);assert.equal(status.issuedCents,6000);assert.equal(status.remainingRecipients,0);
  assert.equal((await f.db.prepare("SELECT COUNT(*) AS n FROM rig_ledger WHERE event_id LIKE 'promo:tester-credit:%'").first()).n,12);
 }finally{await f.mf.dispose()}
});
