import test from 'node:test';
import assert from 'node:assert/strict';
import {cancelledForeignPurchaseForGooglePlayProof,purchaseForGooglePlayProof,receiptForGooglePlayProof,notificationPurchaseForGooglePlayProof} from './google-play-purchases.mjs';
import {purchaseFixture} from './google-play-test-fixture.mjs';

function cancelled(body){delete body.testPurchaseContext;body.purchaseStateContext.purchaseState='CANCELLED';body.productLineItem[0].productOfferDetails.refundableQuantity=0;body.orderId='GPA.1234-5678-9012-34567';}

test('REAL cancelled proof is negative-only and cannot become TEST credit or consumption authority',async()=>{
 const f=await purchaseFixture({mode:'test',mutate:cancelled});
 const proof=await f.verifier.inspectCancelledForeignOwned(f.input,{accountId:f.accountId}),negative=cancelledForeignPurchaseForGooglePlayProof(proof);
 assert.equal(negative.mode,'live');assert.equal(negative.receiverMode,'test');assert.equal(negative.state,'CANCELLED');assert.equal(negative.refundableQuantity,0);assert.equal(negative.accountId,f.accountId);
 for(const getter of [purchaseForGooglePlayProof,receiptForGooglePlayProof,notificationPurchaseForGooglePlayProof])assert.throws(()=>getter(proof),{code:'play_proof'});
 assert.throws(()=>cancelledForeignPurchaseForGooglePlayProof(JSON.parse(JSON.stringify(proof))),{code:'play_proof'});
 await assert.rejects(f.verifier.consume(proof,{}),{code:'play_proof'});
 assert.equal(f.calls.length,1);assert.ok(f.calls.every(c=>c.method==='GET'));
 await assert.rejects(f.verifier.inspectOwned(f.input,{accountId:f.accountId}),{code:'play_environment'});
});

test('negative inspection rejects active/pending/refundable/TEST/misbound/malformed purchases',async()=>{
 const changes=[b=>{b.purchaseStateContext.purchaseState='PURCHASED'},b=>{b.purchaseStateContext.purchaseState='PENDING'},b=>{b.productLineItem[0].productOfferDetails.refundableQuantity=1},b=>{b.testPurchaseContext={fopType:'TEST'}},b=>{b.obfuscatedExternalAccountId='b'.repeat(64)},b=>{b.productLineItem[0].productOfferDetails.quantity=2},b=>{delete b.orderId},b=>{b.productLineItem[0].productId='rig_credit_25'}];
 for(const change of changes){const f=await purchaseFixture({mode:'test',mutate:b=>{cancelled(b);change(b)}});await assert.rejects(f.verifier.inspectCancelledForeignOwned(f.input,{accountId:f.accountId}));assert.equal(f.calls.length,1);assert.equal(f.calls[0].method,'GET');}
 const live=await purchaseFixture({mode:'live',mutate:cancelled});await assert.rejects(live.verifier.inspectCancelledForeignOwned(live.input,{accountId:live.accountId}),{code:'play_binding'});assert.equal(live.calls.length,0);
});
