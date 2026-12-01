// Real local D1 transactions and real production resource/security guards.
// Provider replies are synthetic; no credential, checkout or media is used.
import test from 'node:test';
import assert from 'node:assert/strict';
import {googlePlayFulfillmentFixture,USER,OTHER,financial} from './google-play-fulfillment-fixture.mjs';
import {issuedCreditCentsSQL} from './credit-backing.mjs';
import {createProductionGenerationContext} from './production-generation-context.mjs';
import {createProductionD1GenerationStores} from './production-generation-stores.mjs';
import {createPreparationBudget} from './preparation-budget.mjs';
import {verificationForCustomer} from './customer-security-test-helper.mjs';

const SITE='appgprj_6aeec13b50448191b88da670dac8aa98',ORIGIN='https://rig-motion-studio.shortcutcomputerguy.chatgpt.site',BRIDGE='https://rig-api.shortcut-computerguy.workers.dev';
async function backing(db,user=USER){return (await db.prepare(`SELECT ${issuedCreditCentsSQL('candidate.user_id')} n FROM (SELECT ? user_id) candidate`).bind(user).first()).n}
async function generation(f){
 const env={...f.env,DB:{fixtureLegacy:true},PRODUCTION_DB:f.db,RIG_PRIVATE_SERVICE_ONLY:'yes',RIG_PRODUCTION_PAYMENTS_ENABLED:'yes',RIG_PRODUCTION_VIDEO_ENABLED:'yes',MOLLIE_LIVE_API_KEY:'live_FIXTURE',RIG_PRODUCTION_MOLLIE_PROFILE:'pfl_FIXTURE',RIG_PRODUCTION_ENVIRONMENT_ID:'play-fixture',RIG_PRODUCTION_SITE_ID:SITE,RIG_PRODUCTION_SITE_ORIGIN:ORIGIN,RIG_PRODUCTION_BRIDGE_ORIGIN:BRIDGE,RIG_PRODUCTION_WEBHOOK_URL:BRIDGE+'/api/payments/webhook',RIG_PRODUCTION_PACKAGES:'[]',RIG_PRODUCTION_OWNER_USER_ID:OTHER};
 const context=await createProductionGenerationContext(env);assert.ok(context);
 const network=async url=>{assert.equal(String(url),'https://api.fal.ai/v1/account/billing?expand=credits');return Response.json({username:'fixture-team',credits:{current_balance:100,currency:'USD'}})};
 const stores=createProductionD1GenerationStores(f.db,{productionContext:context,fundingNetwork:network}),budget=createPreparationBudget(f.db,{productionContext:context});
 async function begin(){
  const created=await stores.quotes.create({userId:USER,model:'fal-ai/kling-video/v3/pro/motion-control',input:{data:{quality:'pro'},providerEstimateUsdMicros:100000},priceCents:125,pricingVersion:'play-backing-fixture',durationSeconds:4});
  const quote=await stores.quotes.getOwned(USER,created.id),payload={quoteId:quote.id,idempotencyKey:crypto.randomUUID()},verification=await verificationForCustomer(f.db,USER,payload,Date.now(),{env});
  const result=await stores.jobs.begin({userId:USER,quoteId:quote.id,idempotencyKey:payload.idempotencyKey,quote,verification,verificationPayload:payload});assert.equal(result.kind,'created',JSON.stringify(result));return result.job;
 }
 return {stores,budget,begin};
}

test('a real issued Play credit supports preparation and UV-approved provider work, including after consumption and paused sales',async()=>{
 const f=await googlePlayFulfillmentFixture();try{
  const intent=await f.prepare(),paid=await f.inspect();assert.equal((await f.grant(intent.intentId,paid.proof)).state,'credited');assert.equal(await backing(f.db),500);
  const again=await f.grant(intent.intentId,paid.proof);assert.equal(again.state,'credited');assert.equal(await backing(f.db),500);
  const consumed=await f.inspect({token:paid.token,consumed:true});await f.store.recordConsumed({proof:consumed.proof});assert.equal(await backing(f.db),500);
  f.env.RIG_GOOGLE_PLAY_PROCESSING_ENABLED='no';f.env.RIG_GOOGLE_PLAY_SALES_ENABLED='no';
  const g=await generation(f);assert.equal((await g.budget.reserve({userId:USER,bytes:1024})).state,'reserved');
  for(let n=0;n<2;n++){
   const job=await g.begin(),providerId=crypto.randomUUID();assert.equal(await g.stores.jobs.admitProviderWork(USER,job.id),true);assert.equal(await g.stores.jobs.authorizeDispatch(USER,job.id),true);
   await g.stores.jobs.markSubmitted(USER,job.id,providerId);const poll=await g.stores.jobs.claimPoll(USER,job.id);assert.equal(poll.kind,'acquired');
   assert.equal((await g.stores.jobs.markCompleted(USER,job.id,providerId,`rig-results/${job.id}.mp4`,poll.token)).state,'completed');
  }
  assert.equal((await f.db.prepare('SELECT SUM(delta) n FROM rig_ledger WHERE user_id=?').bind(USER).first()).n,250);
  assert.equal((await f.db.prepare('SELECT COUNT(*) n FROM rig_google_play_issued_backing').first()).n,1);assert.equal(await backing(f.db),500);
 }finally{await f.mf.dispose()}
});

test('a refund after spending reverses backing exactly once and freezes an indebted wallet',async()=>{
 const f=await googlePlayFulfillmentFixture();try{
  const intent=await f.prepare(),paid=await f.inspect();await f.grant(intent.intentId,paid.proof);const g=await generation(f),job=await g.begin();assert.equal(await g.stores.jobs.admitProviderWork(USER,job.id),true);
  const refunded=await f.inspect({token:paid.token,refundableQuantity:0});
  for(let n=0;n<2;n++)await f.store.observeVerifiedPurchase({intentId:intent.intentId,proof:refunded.proof,sealedToken:'rig-play-token-v1.fixture.AAAAAAAAAAAAAAAA.'+'B'.repeat(64)});
  assert.equal(await backing(f.db),0);assert.equal((await f.db.prepare('SELECT SUM(delta) n FROM rig_ledger WHERE user_id=?').bind(USER).first()).n,-125);
  assert.equal((await f.db.prepare('SELECT COUNT(*) n FROM rig_google_play_reversals').first()).n,1);assert.equal((await f.db.prepare('SELECT COUNT(*) n FROM rig_frozen_accounts WHERE user_id=?').bind(USER).first()).n,1);
  assert.equal(await g.stores.jobs.authorizeDispatch(USER,job.id),false,'a refund between provider admission and dispatch must prevent the outbound request');
  assert.equal((await g.budget.reserve({userId:USER,bytes:1024})).state,'frozen');
  assert.equal((await f.db.prepare('SELECT COUNT(*) n FROM rig_google_play_issued_backing').first()).n,1,'original issuance history remains immutable');
 }finally{await f.mf.dispose()}
});

test('backing guard failure atomically rolls back claim and wallet; forged balances and proof rows cannot buy resources',async()=>{
 const f=await googlePlayFulfillmentFixture();try{
  const intent=await f.prepare(),paid=await f.inspect();assert.equal((await f.grant(intent.intentId,paid.proof,{financial:{...financial,mode:'test'}})).state,'refund_pending');
  for(const table of ['rig_google_play_credit_claims','rig_google_play_issued_backing','rig_ledger'])assert.equal((await f.db.prepare('SELECT COUNT(*) n FROM '+table).first()).n,0);
  await assert.rejects(f.db.prepare('INSERT INTO rig_google_play_issued_backing VALUES(?,?,?,?,?)').bind('a'.repeat(64),crypto.randomUUID(),USER,500,Date.now()).run(),/exact live issued proof/);
  await f.db.prepare("INSERT INTO rig_ledger(event_id,user_id,delta) VALUES('unproven-positive',?,500)").bind(USER).run();assert.equal(await backing(f.db),0);
  const g=await generation(f);assert.equal((await g.budget.reserve({userId:USER,bytes:1024})).state,'limited');
 }finally{await f.mf.dispose()}
});

test('Play credit, claim and backing history cannot be edited or deleted; missing guards fail readiness closed',async()=>{
 const f=await googlePlayFulfillmentFixture();try{
  const intent=await f.prepare(),paid=await f.inspect();await f.grant(intent.intentId,paid.proof);
  for(const sql of ['UPDATE rig_google_play_credit_claims SET credit_cents=1000','DELETE FROM rig_google_play_credit_claims','UPDATE rig_google_play_issued_backing SET credit_cents=1000','DELETE FROM rig_google_play_issued_backing',"UPDATE rig_ledger SET delta=1000 WHERE event_id LIKE 'google-play:%'","DELETE FROM rig_ledger WHERE event_id LIKE 'google-play:%'"])await assert.rejects(f.db.prepare(sql).run(),/immutable/);
  assert.equal(await backing(f.db),500);assert.equal(await f.store.schemaReady(),true);await f.db.prepare('DROP TRIGGER rig_google_play_backing_proof_guard').run();assert.equal(await f.store.schemaReady(),false);
 }finally{await f.mf.dispose()}
});

test('commerce readiness requires both provenance and original funding/ledger guards',async()=>{
 for(const trigger of ['rig_google_play_backing_credit_ledger','rig_google_play_claim_funding','rig_google_play_credit_event']){
  const f=await googlePlayFulfillmentFixture();try{assert.equal(await f.store.schemaReady(),true);await f.db.prepare('DROP TRIGGER '+trigger).run();assert.equal(await f.store.schemaReady(),false)}finally{await f.mf.dispose()}
 }
});
