import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {purchaseForGooglePlayProof} from './google-play-purchases.mjs';
import {createGooglePlayPublisherClient,orderForGooglePlayProof} from './google-play-publisher.mjs';
import {createGooglePlayFulfillmentStore} from './google-play-fulfillment-store.mjs';
import {googlePlayFulfillmentFixture,USER,OTHER,sealedToken,financial} from './google-play-fulfillment-fixture.mjs';
async function orphanOrder({token='fixture-orphan-token-1234567890',now=Date.now(),state='PROCESSED',mode='live',productId='rig_credit_5',orderId='GPA.1234-5678-9012-34567'}={}){
 const total={currencyCode:'EUR',units:'9',nanos:0};
 const publisher=createGooglePlayPublisherClient({enabled:true,mode,now:()=>now,getAccessToken:async()=> 'fixture_orphan_google_access_123456789',network:async()=>Response.json({orderId,purchaseToken:token,state,createTime:new Date(now-1000).toISOString(),lastEventTime:new Date(now).toISOString(),total,tax:{currencyCode:'EUR',units:'1',nanos:0},developerRevenueInBuyerCurrency:{currencyCode:'EUR',units:'6',nanos:0},lineItems:[{productId,total,oneTimePurchaseDetails:{quantity:1}}]})});
 return publisher.getOrder({orderId});
}

test('0018 preserves existing objects/data and only extends payable exposure with Google obligations',async()=>{
 const f=await googlePlayFulfillmentFixture();try{
  assert.equal(await f.store.schemaReady(),true);const after=await f.db.prepare("SELECT type,name,sql FROM sqlite_master WHERE name LIKE 'rig_%' ORDER BY name").all();
  for(const row of f.beforeSchema){if(row.name==='rig_funding_exposure')continue;assert.deepEqual(after.results.find(x=>x.name===row.name),row);}
  const source=await readFile(new URL('./production-migrations/0018_google_play_fulfillment.sql',import.meta.url),'utf8');assert.doesNotMatch(source,/\b(?:DROP TABLE|ALTER TABLE|DELETE FROM|UPDATE rig_(?:orders|ledger|purchase))\b/i);
  assert.deepEqual(await f.counts(),{orders:0,ledger:0,claims:0,receipts:0});assert.equal((await f.db.prepare('SELECT COUNT(*) n FROM rig_google_play_assertions').first()).n,0);
 }finally{await f.mf.dispose()}
});
test('prepare is deterministic and idempotent without extending expiry; request conflicts and second active intent are refused',async()=>{
 const f=await googlePlayFulfillmentFixture();try{
  const a=await f.prepare(),b=await f.prepare({requestId:a.intentId});assert.equal(a.intentId,b.intentId);assert.equal(a.expiresAt,b.expiresAt);assert.equal(a.state,'prepared');assert.equal(a.consumed,false);
  await assert.rejects(f.prepare({requestId:a.intentId,userId:OTHER}),{code:'play_intent_conflict'});await assert.rejects(f.prepare({requestId:a.intentId,productId:'rig_credit_10',creditsCents:1000}),{code:'play_intent_conflict'});
  await assert.rejects(f.prepare(),{code:'play_funding_unavailable'});assert.deepEqual((await f.store.ownedStatus({userId:OTHER,intentId:a.intentId})),{intent:null});
  assert.equal((await f.db.prepare('SELECT COUNT(*) n FROM rig_google_play_intents').first()).n,1);
 }finally{await f.mf.dispose()}
});
test('fresh snapshot plus intent insert serializes two customers against the same Fal stock',async()=>{
 const f=await googlePlayFulfillmentFixture({balance:9});try{
  const outcomes=await Promise.allSettled([f.prepare(),f.prepare({userId:OTHER})]);assert.equal(outcomes.filter(x=>x.status==='fulfilled').length,1);
  assert.equal((await f.db.prepare('SELECT COUNT(*) n FROM rig_google_play_intents').first()).n,1);
  assert.equal((await f.db.prepare('SELECT payable_order_cents n FROM rig_funding_exposure').first()).n,500);
  assert.equal((await f.db.prepare('SELECT COUNT(*) n FROM rig_funding_snapshots').first()).n,1,'rejected admission leaves no orphan snapshot');
 }finally{await f.mf.dispose()}
});
test('Google reservations are visible to the existing Mollie and owner admission views',async()=>{
 const f=await googlePlayFulfillmentFixture({balance:9});try{
  await f.prepare();const snapshot=await f.snapshot(9);await f.db.batch(snapshot.before);
  const row=await f.db.prepare('SELECT * FROM rig_funding_valid_snapshots WHERE snapshot_id=?').bind(snapshot.snapshotId).first();assert.equal(row.retail_liability_cents,500);
  assert.ok(row.retail_liability_cents*row.usd_micros_per_euro_cent+row.provider_reserved_usd_micros+row.buffer_usd_micros<row.balance_usd_micros);
  await assert.rejects(f.prepareMollie({userId:OTHER,orderId:crypto.randomUUID(),requestId:crypto.randomUUID(),pkg:{id:'five',amountCents:500,credits:500}}),e=>e.code==='funding_capacity');
 }finally{await f.mf.dispose()}
});
test('unverified retry tokens expire their backing hold; verified Google pending retains its obligation',async()=>{
 const f=await googlePlayFulfillmentFixture();try{
  const i=await f.prepare(),{proof}=await f.inspect({state:'PENDING'}),p=purchaseForGooglePlayProof(proof);
  await f.store.queueVerification({intentId:i.intentId,userId:USER,productId:i.productId,tokenHash:p.tokenHash,sealedToken});await f.backdate(i.intentId);
  assert.equal((await f.db.prepare('SELECT payable_order_cents n FROM rig_funding_exposure').first()).n,0);
  const expired=(await f.store.ownedStatus({userId:USER,intentId:i.intentId})).intent;assert.equal(expired.state,'expired');assert.equal(expired.newPurchasesBlocked,false);
  const j=await f.prepare();assert.notEqual(j.intentId,i.intentId);await f.store.observeVerifiedPurchase({intentId:j.intentId,proof,sealedToken});await f.backdate(j.intentId);
  assert.equal((await f.db.prepare('SELECT payable_order_cents n FROM rig_funding_exposure').first()).n,500);assert.equal((await f.store.ownedStatus({userId:USER,intentId:j.intentId})).intent.state,'pending');
 }finally{await f.mf.dispose()}
});
test('unverified provider failures back off and become terminal after a bounded number of checks',async()=>{
 const f=await googlePlayFulfillmentFixture();try{
  const i=await f.prepare(),{proof}=await f.inspect(),p=purchaseForGooglePlayProof(proof),started=Date.now(),delays=[60000,300000,900000,3600000];
  await f.store.queueVerification({intentId:i.intentId,userId:USER,productId:i.productId,tokenHash:p.tokenHash,sealedToken,now:started});
  for(let attempt=0;attempt<delays.length;attempt++){
   const checkedAt=started+attempt+1;await f.store.verificationFailed({intentId:i.intentId,tokenHash:p.tokenHash,now:checkedAt});
   const row=await f.db.prepare('SELECT state,attempts,next_check_at FROM rig_google_play_attempts WHERE intent_id=? AND token_hash=?').bind(i.intentId,p.tokenHash).first();
   assert.deepEqual(row,{state:'queued',attempts:attempt+1,next_check_at:checkedAt+delays[attempt]});
  }
  await f.store.verificationFailed({intentId:i.intentId,tokenHash:p.tokenHash,now:started+5});
  assert.deepEqual(await f.db.prepare('SELECT state,attempts,last_error FROM rig_google_play_attempts WHERE intent_id=? AND token_hash=?').bind(i.intentId,p.tokenHash).first(),{state:'invalid',attempts:5,last_error:'provider_unavailable'});
  await assert.rejects(f.store.queueVerification({intentId:i.intentId,userId:USER,productId:i.productId,tokenHash:p.tokenHash,sealedToken,now:started+6}),{code:'play_verification_unconfirmed'});
  assert.equal((await f.store.due({now:started+7200000})).attempts.length,0);const status=(await f.store.ownedStatus({userId:USER,intentId:i.intentId})).intent;assert.equal(status.state,'prepared');assert.equal(status.recoveryPending,false);
 }finally{await f.mf.dispose()}
});
test('a definitive provider rejection terminates its verification attempt immediately',async()=>{
 const f=await googlePlayFulfillmentFixture();try{
  const i=await f.prepare(),{proof}=await f.inspect(),p=purchaseForGooglePlayProof(proof),checkedAt=Date.now();
  await f.store.queueVerification({intentId:i.intentId,userId:USER,productId:i.productId,tokenHash:p.tokenHash,sealedToken,now:checkedAt});await f.store.verificationFailed({intentId:i.intentId,tokenHash:p.tokenHash,definitive:true,code:'purchase_invalid',now:checkedAt+1});
  assert.deepEqual(await f.db.prepare('SELECT state,attempts,last_error FROM rig_google_play_attempts WHERE intent_id=? AND token_hash=?').bind(i.intentId,p.tokenHash).first(),{state:'invalid',attempts:1,last_error:'purchase_invalid'});assert.equal((await f.store.due({now:checkedAt+7200000})).attempts.length,0);
 }finally{await f.mf.dispose()}
});
test('Google-proven payment credits once, preserving backing and never making a Mollie order',async()=>{
 const f=await googlePlayFulfillmentFixture();try{
  const i=await f.prepare(),{proof}=await f.inspect();const [a,b]=await Promise.all([f.grant(i.intentId,proof),f.grant(i.intentId,proof)]);
  assert.equal(a.state,'credited');assert.equal(b.state,'credited');assert.deepEqual(await f.counts(),{orders:0,ledger:1,claims:1,receipts:1});
  const exposure=await f.db.prepare('SELECT positive_wallet_cents,payable_order_cents FROM rig_funding_exposure').first();assert.deepEqual(exposure,{positive_wallet_cents:500,payable_order_cents:0});
  assert.equal((await f.db.prepare('SELECT SUM(delta) n FROM rig_ledger WHERE user_id=?').bind(USER).first()).n,500);
 }finally{await f.mf.dispose()}
});
test('two paid tokens for one intent give one credit and a separate refund, without replacing the primary result',async()=>{
 const f=await googlePlayFulfillmentFixture();try{
  const i=await f.prepare(),a=await f.inspect(),b=await f.inspect();await f.grant(i.intentId,a.proof);
  const extra=await f.grant(i.intentId,b.proof);assert.equal(extra.state,'credited');assert.equal(extra.refundPending,true);assert.equal(extra.newPurchasesBlocked,true);
  assert.deepEqual(await f.counts(),{orders:0,ledger:1,claims:1,receipts:2});assert.equal((await f.store.getReceipt(purchaseForGooglePlayProof(b.proof).tokenHash)).state,'refund_required');
  const returned=await f.inspect({token:b.token,refundableQuantity:0});await f.store.observeVerifiedPurchase({intentId:i.intentId,proof:returned.proof,sealedToken});
  assert.equal((await f.store.ownedStatus({userId:USER,intentId:i.intentId})).intent.state,'credited');assert.equal((await f.db.prepare('SELECT SUM(delta) n FROM rig_ledger').first()).n,500);
 }finally{await f.mf.dispose()}
});
test('late/uncovered/ineligible/consumed payments enter explicit refund recovery, never silent wallet failure',async()=>{
 for(const kind of ['late','capacity','financial','consumed','frozen']){
  const f=await googlePlayFulfillmentFixture();try{
   const i=await f.prepare();if(kind==='late')await f.backdate(i.intentId);if(kind==='frozen')await f.db.prepare("INSERT INTO rig_frozen_accounts(user_id,reason) VALUES(?,'fixture')").bind(USER).run();
   const {proof}=await f.inspect({consumed:kind==='consumed'}),result=await f.grant(i.intentId,proof,{...(kind==='capacity'?{funding:await f.snapshot(6)}:{}),...(kind==='financial'?{creditAllowed:false}:{})});
   assert.equal(result.state,'refund_pending',kind);assert.equal((await f.db.prepare('SELECT COUNT(*) n FROM rig_ledger').first()).n,0);assert.equal((await f.db.prepare('SELECT COUNT(*) n FROM rig_google_play_credit_claims').first()).n,0);
  }finally{await f.mf.dispose()}
 }
});
test('paid within original window can recover after offline TTL using new funding; proven pending allows delayed settlement',async()=>{
 const f=await googlePlayFulfillmentFixture();try{
  const i=await f.prepare(),expired=await f.backdate(i.intentId),p=await f.inspect({purchasedAt:expired-100});assert.equal((await f.grant(i.intentId,p.proof)).state,'credited');
 }finally{await f.mf.dispose()}
 const g=await googlePlayFulfillmentFixture();try{
  const i=await g.prepare(),pending=await g.inspect({state:'PENDING'});await g.store.observeVerifiedPurchase({intentId:i.intentId,proof:pending.proof,sealedToken});await g.backdate(i.intentId);
  const paid=await g.inspect({token:pending.token});assert.equal((await g.grant(i.intentId,paid.proof)).state,'credited');
 }finally{await g.mf.dispose()}
});
test('refund after spending makes one negative ledger event, preserves history and freezes an indebted account',async()=>{
 const f=await googlePlayFulfillmentFixture();try{
  const i=await f.prepare(),paid=await f.inspect();await f.grant(i.intentId,paid.proof);await f.db.prepare('INSERT INTO rig_ledger(event_id,user_id,delta) VALUES(?,?,?)').bind('fixture-spend',USER,-400).run();
  const refund=await f.inspect({token:paid.token,refundableQuantity:0});await f.store.observeVerifiedPurchase({intentId:i.intentId,proof:refund.proof,sealedToken});await f.store.observeVerifiedPurchase({intentId:i.intentId,proof:refund.proof,sealedToken});
  assert.equal((await f.db.prepare('SELECT SUM(delta) n FROM rig_ledger WHERE user_id=?').bind(USER).first()).n,-400);assert.equal((await f.db.prepare('SELECT COUNT(*) n FROM rig_google_play_reversals').first()).n,1);assert.ok(await f.db.prepare('SELECT user_id FROM rig_frozen_accounts WHERE user_id=?').bind(USER).first());
  assert.equal((await f.store.ownedStatus({userId:USER,intentId:i.intentId})).intent.state,'refunded');assert.equal((await f.db.prepare('SELECT COUNT(*) n FROM rig_ledger').first()).n,3);
 }finally{await f.mf.dispose()}
});
test('partial-refund review freezes credited wallet without inventing a full reversal',async()=>{
 const f=await googlePlayFulfillmentFixture();try{
  const i=await f.prepare(),paid=await f.inspect(),p=purchaseForGooglePlayProof(paid.proof);await f.grant(i.intentId,paid.proof);
  await f.store.markReview({tokenHash:p.tokenHash,financial,reason:'partial_refund',freeze:true});assert.equal((await f.db.prepare('SELECT SUM(delta) n FROM rig_ledger').first()).n,500);assert.equal((await f.db.prepare('SELECT COUNT(*) n FROM rig_google_play_reversals').first()).n,0);assert.ok(await f.db.prepare('SELECT user_id FROM rig_frozen_accounts WHERE user_id=?').bind(USER).first());
  const state=(await f.store.ownedStatus({userId:USER,intentId:i.intentId})).intent;assert.equal(state.state,'credited');assert.equal(state.recoveryPending,true);assert.equal(state.newPurchasesBlocked,true);
 }finally{await f.mf.dispose()}
});
test('transient financial-read review recovers with fresh money evidence, while partial-refund freeze remains',async()=>{
 const f=await googlePlayFulfillmentFixture();try{
  const i=await f.prepare(),paid=await f.inspect(),p=purchaseForGooglePlayProof(paid.proof);await f.store.observeVerifiedPurchase({intentId:i.intentId,proof:paid.proof,sealedToken});await f.store.markReview({tokenHash:p.tokenHash,reason:'purchase_ambiguous'});
  assert.equal((await f.grant(i.intentId,paid.proof)).state,'credited');assert.equal((await f.store.getReceipt(p.tokenHash)).state,'credited');
  await f.store.markReview({tokenHash:p.tokenHash,reason:'partial_refund',freeze:true});await f.grant(i.intentId,paid.proof);
  assert.equal((await f.store.getReceipt(p.tokenHash)).state,'review');assert.ok(await f.db.prepare('SELECT user_id FROM rig_frozen_accounts WHERE user_id=?').bind(USER).first());
 }finally{await f.mf.dispose()}
});
test('a globally claimed token cannot move to another user or be relabelled as another admission',async()=>{
 const f=await googlePlayFulfillmentFixture();try{
  const i=await f.prepare(),paid=await f.inspect();await f.grant(i.intentId,paid.proof);const j=await f.prepare({userId:OTHER}),forged=await f.inspect({userId:OTHER,token:paid.token});
  await assert.rejects(f.store.observeVerifiedPurchase({intentId:j.intentId,proof:forged.proof,sealedToken}),{code:'play_token_conflict'});assert.equal((await f.counts()).ledger,1);
 }finally{await f.mf.dispose()}
});
test('wrong database environment refuses mutations and forged proof JSON cannot establish a receipt',async()=>{
 const f=await googlePlayFulfillmentFixture();try{
  const i=await f.prepare(),paid=await f.inspect();await assert.rejects(f.store.observeVerifiedPurchase({intentId:i.intentId,proof:JSON.parse(JSON.stringify(paid.proof)),sealedToken}));
  await f.db.prepare("UPDATE rig_payment_environment SET mode='test'").run();await assert.rejects(f.store.queueVerification({intentId:i.intentId,userId:USER,productId:i.productId,tokenHash:purchaseForGooglePlayProof(paid.proof).tokenHash,sealedToken}),{code:'play_environment'});assert.equal(await f.store.schemaReady(),false);
  assert.equal((await f.counts()).ledger,0);assert.equal((await f.counts()).receipts,0);
 }finally{await f.mf.dispose()}
});
test('one provider inspection permits one consume/refund write; another authoritative read is required',async()=>{
 const f=await googlePlayFulfillmentFixture();try{
  const i=await f.prepare(),paid=await f.inspect(),p=purchaseForGooglePlayProof(paid.proof);await f.grant(i.intentId,paid.proof);
  assert.equal(await f.store.markConsumptionAttempt({tokenHash:p.tokenHash,inspectionId:p.inspectionId}),true);assert.equal(await f.store.markConsumptionAttempt({tokenHash:p.tokenHash,inspectionId:p.inspectionId}),false);
  const read=await f.inspect({token:paid.token});await f.store.observeVerifiedPurchase({intentId:i.intentId,proof:read.proof,sealedToken});assert.equal(await f.store.markConsumptionAttempt({tokenHash:p.tokenHash,inspectionId:purchaseForGooglePlayProof(read.proof).inspectionId}),true);
  const consumed=await f.inspect({token:paid.token,consumed:true});await f.store.recordConsumed({proof:consumed.proof});assert.equal((await f.store.ownedStatus({userId:USER,intentId:i.intentId})).intent.consumed,true);
  const next=await f.prepare();assert.notEqual(next.intentId,i.intentId);
 }finally{await f.mf.dispose()}
});
test('observing consumed credit atomically completes its intent even if processing stops before recordConsumed',async()=>{
 const f=await googlePlayFulfillmentFixture();try{
  const i=await f.prepare(),paid=await f.inspect();await f.grant(i.intentId,paid.proof);const consumed=await f.inspect({token:paid.token,consumed:true});
  await f.store.observeVerifiedPurchase({intentId:i.intentId,proof:consumed.proof,sealedToken});
  assert.equal((await f.store.getIntent(i.intentId,USER)).state,'complete');const p=(await f.store.ownedStatus({userId:USER,intentId:i.intentId})).intent;assert.equal(p.consumed,true);assert.equal(p.newPurchasesBlocked,false);assert.notEqual((await f.prepare()).intentId,i.intentId);
 }finally{await f.mf.dispose()}
});
test('encrypted notification inbox is durable/idempotent and does not credit on PubSub authority alone',async()=>{
 const f=await googlePlayFulfillmentFixture();try{
  const descriptor={messageId:'notice1',kind:'product',tokenHash:'a'.repeat(64),productId:'rig_credit_5',orderId:null,mode:'live',packageName:'dev.andyarijs.rig'};
  assert.equal(await f.store.noteNotification({descriptor,sealedToken}),true);assert.equal(await f.store.noteNotification({descriptor,sealedToken}),false);await assert.rejects(f.store.noteNotification({descriptor:{...descriptor,tokenHash:'b'.repeat(64)},sealedToken}),{code:'play_notification_conflict'});
  const due=await f.store.due();assert.equal(due.notifications.length,1);assert.equal(due.notifications[0].sealed_token,sealedToken);assert.equal((await f.counts()).ledger,0);await f.store.finishNotification({messageId:'notice1'});assert.equal((await f.store.due()).notifications.length,0);
 }finally{await f.mf.dispose()}
});
test('orphan refund requires a fresh matching private Google order proof and durable per-inspection/cooldown marker',async()=>{
 const f=await googlePlayFulfillmentFixture();try{
  const now=Date.now(),proof=await orphanOrder({now}),order=orderForGooglePlayProof(proof),descriptor={messageId:'orphan_notice',kind:'product',tokenHash:order.tokenHash,productId:'rig_credit_5',orderId:order.orderId,mode:'live',packageName:'dev.andyarijs.rig'};
  await f.store.noteNotification({descriptor,sealedToken,now});await assert.rejects(f.store.markOrphanRefundAttempt({messageId:descriptor.messageId,orderProof:JSON.parse(JSON.stringify(proof)),now}));
  assert.equal(await f.store.markOrphanRefundAttempt({messageId:descriptor.messageId,orderProof:proof,now}),true);assert.equal(await f.store.markOrphanRefundAttempt({messageId:descriptor.messageId,orderProof:proof,now}),false);
  const secondRead=await orphanOrder({now:now+1000});assert.equal(await f.store.markOrphanRefundAttempt({messageId:descriptor.messageId,orderProof:secondRead,now:now+1000}),false,'a fresh read cannot bypass the uncertain-write cooldown');
  await f.store.noteNotification({descriptor:{...descriptor,messageId:'orphan_duplicate_event'},sealedToken,now:now+1000});assert.equal(await f.store.markOrphanRefundAttempt({messageId:'orphan_duplicate_event',orderProof:secondRead,now:now+1000}),false,'another PubSub message cannot reset the same-token cooldown');
  const late=now+600001,afterCooldown=await orphanOrder({now:late});assert.equal(await f.store.markOrphanRefundAttempt({messageId:descriptor.messageId,orderProof:afterCooldown,now:late}),true);
  const row=await f.store.getNotification(descriptor.messageId);assert.equal(row.refund_attempt_inspection,orderForGooglePlayProof(afterCooldown).inspectionId);assert.equal(row.state,'queued');assert.equal((await f.counts()).ledger,0);
 }finally{await f.mf.dispose()}
});
test('an orphan refund already requested makes later client confirmation refund-only and shares its retry cooldown',async()=>{
 const f=await googlePlayFulfillmentFixture();try{
  const now=Date.now(),token='orphan-then-client-confirm-1234567890',orderProof=await orphanOrder({token,now}),order=orderForGooglePlayProof(orderProof),descriptor={messageId:'orphan_then_client',kind:'product',tokenHash:order.tokenHash,productId:'rig_credit_5',orderId:order.orderId,mode:'live',packageName:'dev.andyarijs.rig'};
  await f.store.noteNotification({descriptor,sealedToken,now});assert.equal(await f.store.markOrphanRefundAttempt({messageId:descriptor.messageId,orderProof,now}),true);
  const i=await f.prepare(),paid=await f.inspect({token});const result=await f.grant(i.intentId,paid.proof);assert.equal(result.state,'refund_pending');assert.equal((await f.counts()).ledger,0);assert.equal((await f.counts()).claims,0);
  assert.equal(await f.store.markRefundAttempt({tokenHash:order.tokenHash,inspectionId:purchaseForGooglePlayProof(paid.proof).inspectionId}),false,'moving the token into a receipt cannot reset the orphan refund cooldown');
 }finally{await f.mf.dispose()}
});
test('orphan refund cannot target a mismatched token or an existing owned receipt/entitlement',async()=>{
 const f=await googlePlayFulfillmentFixture();try{
  const proof=await orphanOrder(),order=orderForGooglePlayProof(proof),descriptor={messageId:'orphan_notice2',kind:'product',tokenHash:order.tokenHash,productId:'rig_credit_5',orderId:order.orderId,mode:'live',packageName:'dev.andyarijs.rig'};await f.store.noteNotification({descriptor,sealedToken});
  await assert.rejects(f.store.markOrphanRefundAttempt({messageId:descriptor.messageId,orderProof:await orphanOrder({token:'other-orphan-token-1234567890'})}),{code:'play_orphan_refund_binding'});
  const i=await f.prepare(),paid=await f.inspect({token:'fixture-orphan-token-1234567890'});await f.grant(i.intentId,paid.proof);assert.equal(await f.store.markOrphanRefundAttempt({messageId:descriptor.messageId,orderProof:proof}),false);assert.equal((await f.db.prepare('SELECT SUM(delta) n FROM rig_ledger').first()).n,500);
 }finally{await f.mf.dispose()}
});
test('voided catchup cursor never advances on unfinished page or backwards; leases exclude concurrent workers',async()=>{
 const f=await googlePlayFulfillmentFixture();try{
  const now=Date.now(),start=now-3600000;await f.store.saveVoidedCursor({completedUntilMs:null,windowStartMs:start,windowEndMs:now,pageToken:'page1',now});
  assert.equal((await f.store.getVoidedCursor()).completedUntilMs,null);await assert.rejects(f.store.saveVoidedCursor({completedUntilMs:now,windowStartMs:start,windowEndMs:now,pageToken:'page2',now}),{code:'play_voided_cursor'});
  await f.store.saveVoidedCursor({completedUntilMs:now,windowStartMs:start,windowEndMs:now,pageToken:null,now});assert.equal((await f.store.getVoidedCursor()).completedUntilMs,now);
  await assert.rejects(f.store.saveVoidedCursor({completedUntilMs:now-1000,windowStartMs:start,windowEndMs:now,pageToken:null,now}),{code:'play_voided_cursor'});
  const lease=await f.store.acquireLease({workId:'voided'});assert.ok(lease);assert.equal(await f.store.acquireLease({workId:'voided'}),null);await f.store.releaseLease({workId:'voided',leaseToken:lease});assert.ok(await f.store.acquireLease({workId:'voided'}));
 }finally{await f.mf.dispose()}
});

test('settled Order reconciliation rejects forged, stale and cross-receipt proof without changing any money or receipt',async()=>{
 const f=await googlePlayFulfillmentFixture();try{
  const i=await f.prepare(),paid=await f.inspect(),hash=purchaseForGooglePlayProof(paid.proof).tokenHash;await f.grant(i.intentId,paid.proof);const consumed=await f.inspect({token:paid.token,consumed:true});await f.store.recordConsumed({proof:consumed.proof});
  const now=Date.now(),proof=await orphanOrder({token:paid.token,now}),snapshot=async()=>JSON.stringify({receipt:await f.store.getReceipt(hash),counts:await f.counts(),claims:(await f.db.prepare('SELECT * FROM rig_google_play_credit_claims').all()).results,frozen:(await f.db.prepare('SELECT * FROM rig_frozen_accounts').all()).results});
  const before=await snapshot();
  for(const invalid of [JSON.parse(JSON.stringify(proof)),await orphanOrder({token:'another-customer-token-123456789',now}),await orphanOrder({token:paid.token,now,productId:'rig_credit_10'}),await orphanOrder({token:paid.token,now,orderId:'GPA.another-order'}),await orphanOrder({token:paid.token,now,mode:'test'}),await orphanOrder({token:paid.token,now:now-61000})]){
   await assert.rejects(f.store.reconcileSettledOrder({tokenHash:hash,proof:invalid,now}));assert.equal(await snapshot(),before);
  }
  await f.store.reconcileSettledOrder({tokenHash:hash,proof,now});assert.equal((await f.store.getReceipt(hash)).next_check_at,now+86400000);assert.equal((await f.counts()).ledger,1);
 }finally{await f.mf.dispose()}
});

test('a full reversal racing a settled PROCESSED inspection cannot restore credit, state or old financial evidence',async()=>{
 const f=await googlePlayFulfillmentFixture();try{
  const i=await f.prepare(),paid=await f.inspect(),hash=purchaseForGooglePlayProof(paid.proof).tokenHash;await f.grant(i.intentId,paid.proof);const consumed=await f.inspect({token:paid.token,consumed:true});await f.store.recordConsumed({proof:consumed.proof});
  const now=Date.now(),processed=await orphanOrder({token:paid.token,now}),refunded=await orphanOrder({token:paid.token,now:now+1,state:'REFUNDED'});
  let raced=false;const store=createGooglePlayFulfillmentStore({prepare:sql=>f.db.prepare(sql),batch:async statements=>{if(!raced){raced=true;await f.store.reconcileSettledOrder({tokenHash:hash,proof:refunded,now:now+1})}return f.db.batch(statements)}});
  await store.reconcileSettledOrder({tokenHash:hash,proof:processed,now:now+2});
  const terminal=await f.store.getReceipt(hash);assert.equal(terminal.state,'reversed');assert.equal(JSON.parse(terminal.finance_json).state,'REFUNDED');assert.equal(terminal.verified_at,now+1);assert.equal((await f.db.prepare('SELECT SUM(delta) n FROM rig_ledger').first()).n,0);
  await f.store.reconcileSettledOrder({tokenHash:hash,proof:processed,now:now+3});assert.equal((await f.store.getReceipt(hash)).finance_json,terminal.finance_json);assert.equal((await f.db.prepare('SELECT COUNT(*) n FROM rig_google_play_reversals').first()).n,1);
 }finally{await f.mf.dispose()}
});
