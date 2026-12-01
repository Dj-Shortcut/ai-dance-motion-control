// Negative-only TEST receiver recovery with real D1/store/vault/controller and
// synthetic authoritative Google GETs. No actual provider credentials or network calls.
import test from 'node:test';
import assert from 'node:assert/strict';
import {createGooglePlayLicenseTestHarness} from './google-play-license-harness.mjs';
import {googlePlayAccountId} from './google-play-purchases.mjs';
import {googlePlayFulfillmentFixture,USER,OTHER} from './google-play-fulfillment-fixture.mjs';

const OLD=Date.UTC(2026,10,25,12),NOW=Date.UTC(2026,10,26,12),CUT_OFF=Date.UTC(2026,10,26);
const SKU='rig_credit_5',TOKEN='fixture-legacy-license-purchase-token',ORDER='GPA.1234-5678-9012-34567';
const ZERO={currencyCode:'EUR',units:'0',nanos:0},PAID={currencyCode:'EUR',units:'7',nanos:490000000};

async function fixture({createdAt=OLD,initialError='state'}={}){
 const f=await googlePlayFulfillmentFixture();
 try{
  await f.db.prepare("UPDATE rig_payment_environment SET mode='test'").run();
  // D1 checks the policy against wall time; simulated purchases still use their historical dates.
  const policyExpiresAt = Math.max(Date.now(), NOW) + 2 * 86400000;
  await f.db.prepare('UPDATE rig_google_play_test_policy SET enabled=1,budget_credit_cents=500,allowed_users_json=?,expires_at=? WHERE id=1').bind(JSON.stringify([USER]),policyExpiresAt).run();
  const key='fixture-legacy-license-hmac-not-real-secret',siteId='appgprj_fixture_rig';
  const accountId=await googlePlayAccountId({key,userId:USER,siteId,mode:'test'});
  const foreignAccount=await googlePlayAccountId({key,userId:OTHER,siteId,mode:'test'});
  let now=createdAt,state='LEGACY_UNRECOGNIZED_STATE',refundable=1,consumed=false,foreign=initialError==='account',testContext=true,product=SKU,unavailable=false,orderState='REFUNDED',orderToken=TOKEN,orderProduct=SKU;
  const calls=[];
  const network=async(url,init={})=>{
   const parsed=new URL(url);assert.equal(parsed.origin,'https://androidpublisher.googleapis.com');assert.ok(parsed.pathname.startsWith('/androidpublisher/v3/applications/dev.andyarijs.rig/'));assert.equal(init.credentials,'omit');assert.equal(init.redirect,'manual');assert.equal(init.method,'GET','negative recovery must never consume, refund or make any provider write');
   const kind=parsed.pathname.endsWith(':consume')?'consume':parsed.pathname.includes('/orders/')?'order':'purchase';calls.push(kind);
   if(kind==='consume'){
    assert.equal((await f.db.prepare('SELECT SUM(delta) n FROM rig_ledger WHERE user_id=?').bind(USER).first()).n,500,'credit must already be durable before consumption');
    consumed=true;return new Response(null,{status:204});
   }
   if(unavailable)return new Response(null,{status:503});
   if(kind==='order')return Response.json({orderId:ORDER,purchaseToken:orderToken,state:orderState,createTime:new Date(createdAt+1).toISOString(),lastEventTime:new Date(now).toISOString(),total:PAID,tax:ZERO,...(orderState==='REFUNDED'?{orderHistory:{refundEvent:{eventTime:new Date(now).toISOString(),state:'PROCESSED',refundReason:'DEVELOPER',refundDetails:{total:PAID,tax:ZERO}}}}:{}),lineItems:[{productId:orderProduct,total:PAID,oneTimePurchaseDetails:{quantity:1}}]});
   return Response.json({kind:'androidpublisher#productPurchaseV2',obfuscatedExternalAccountId:foreign?foreignAccount:accountId,purchaseStateContext:{purchaseState:state},...(testContext?{testPurchaseContext:{fopType:'TEST'}}:{}),productLineItem:[{productId:product,productOfferDetails:{quantity:1,refundableQuantity:refundable,consumptionState:consumed?'CONSUMPTION_STATE_CONSUMED':'CONSUMPTION_STATE_YET_TO_BE_CONSUMED'}}],...(state==='PURCHASED'?{purchaseCompletionTime:new Date(createdAt+1).toISOString()}:{}),acknowledgementState:consumed?'ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED':'ACKNOWLEDGEMENT_STATE_PENDING',orderId:ORDER});
  };
  const prices={version:'rig-play-prices-v1',currency:'EUR',products:[{productId:SKU,creditsCents:500,priceCents:749},{productId:'rig_credit_10',creditsCents:1000,priceCents:1499},{productId:'rig_credit_25',creditsCents:2500,priceCents:3749}]};
  const harness=createGooglePlayLicenseTestHarness({testDB:f.db,testDatabaseId:'11111111-1111-4111-8111-111111111111',productionDatabaseId:'22222222-2222-4222-8222-222222222222',allowedUserIds:[USER],clock:()=>now,network,limiter:async()=>true,adapters:{oauth:{getAccessToken:async()=> 'fixture_license_access_token_123456789'}},providerEnv:{RIG_GOOGLE_PLAY_PROCESSING_ENABLED:'yes',RIG_GOOGLE_PLAY_SALES_ENABLED:'yes',RIG_PRODUCTION_SITE_ID:siteId,RIG_GOOGLE_PLAY_ACCOUNT_HMAC_KEY:key,RIG_GOOGLE_PLAY_TOKEN_KEY_ID:'fixture1',RIG_GOOGLE_PLAY_TOKEN_KEYS_JSON:JSON.stringify({fixture1:Buffer.alloc(32,7).toString('base64url')}),RIG_GOOGLE_PLAY_PRICES:JSON.stringify(prices)}});
  const request=(path,body,userId=USER)=>harness.request({userId,path:'/api/payments/google-play/'+path,...(body?{method:'POST',body}:{})});
  const intentId=crypto.randomUUID();assert.equal((await request('intents',{productId:SKU,requestId:intentId})).status,201);
  const confirm=()=>request('confirm',{intentId,productId:SKU,purchaseToken:TOKEN});
  const initial=await confirm();assert.equal(initial.status,202);
  const invalid=await f.db.prepare('SELECT * FROM rig_google_play_attempts WHERE intent_id=?').bind(intentId).first();
  assert.equal(invalid.state,'invalid');assert.equal(invalid.attempts,1);assert.equal(invalid.last_error,initialError==='account'?'account_mismatch':'purchase_invalid');
  now=NOW;state='CANCELLED';refundable=0;testContext=false;foreign=false;
  return {...f,intentId,confirm,request,calls,harness,
   update(values){if(Object.hasOwn(values,'now'))now=values.now;if(Object.hasOwn(values,'state'))state=values.state;if(Object.hasOwn(values,'refundable'))refundable=values.refundable;if(Object.hasOwn(values,'foreign'))foreign=values.foreign;if(Object.hasOwn(values,'testContext'))testContext=values.testContext;if(Object.hasOwn(values,'product'))product=values.product;if(Object.hasOwn(values,'unavailable'))unavailable=values.unavailable;if(Object.hasOwn(values,'orderState'))orderState=values.orderState;if(Object.hasOwn(values,'orderToken'))orderToken=values.orderToken;if(Object.hasOwn(values,'orderProduct'))orderProduct=values.orderProduct;},
   attempt:()=>f.db.prepare('SELECT * FROM rig_google_play_attempts WHERE intent_id=?').bind(intentId).first(),
   receipt:()=>f.db.prepare('SELECT * FROM rig_google_play_receipts WHERE intent_id=?').bind(intentId).first(),
   wallet:async()=>Number((await f.db.prepare('SELECT COALESCE(SUM(delta),0) n FROM rig_ledger WHERE user_id=?').bind(USER).first()).n)};
 }catch(error){await f.mf.dispose();throw error;}
}

test('old REAL cancelled and refunded purchase is recorded only as a negative TEST attestation, without grant or provider POST',async()=>{
 const f=await fixture();try{
  const before=await f.counts();assert.deepEqual(before,{orders:0,ledger:0,claims:0,receipts:0});
  const response=await f.confirm();assert.equal(response.status,200);const flat=await response.json();assert.equal(flat.state,'cancelled');assert.equal(flat.newPurchasesBlocked,false);
  assert.deepEqual(await f.counts(),before);assert.equal(await f.wallet(),0);assert.equal(await f.receipt(),null);assert.deepEqual(f.calls,['purchase','purchase','order']);
  const attempt=await f.attempt();assert.equal(attempt.state,'invalid');assert.equal(attempt.attempts,2);assert.equal(attempt.last_error,'ignored_real_cancelled_purchase');
  const status=await (await f.request('status')).json();assert.equal(status.intent.state,'cancelled');assert.equal(status.ignoredCancelledPurchases.length,1);
  const mark=status.ignoredCancelledPurchases[0];assert.deepEqual(Object.keys(mark).sort(),['accountId','productId','purchaseMode','reason','receiverMode','tokenHash','verifiedAt']);assert.equal(mark.tokenHash,attempt.token_hash);assert.equal(mark.productId,SKU);assert.equal(mark.accountId,status.intent.accountId);assert.equal(mark.purchaseMode,'live');assert.equal(mark.receiverMode,'test');assert.equal(mark.reason,'cancelled_refunded');assert.equal(mark.verifiedAt,NOW);
  assert.ok(!JSON.stringify(status).includes(TOKEN),'the marker exposes a hash, never the raw purchase token');
  const reads=f.calls.length;assert.equal((await f.confirm()).status,200);assert.equal(f.calls.length,reads,'replay reads the durable negative attestation, not Google');
  const nextId=crypto.randomUUID(),next=await f.request('intents',{productId:SKU,requestId:nextId});assert.equal(next.status,201,'negative recovery must not use up the500 test budget');
  const later=await (await f.request('status')).json();assert.equal(later.intent.intentId,nextId);assert.deepEqual(later.ignoredCancelledPurchases,[mark],'the old negative marker survives a new intent');
  await assert.rejects(f.request('status',undefined,OTHER),{code:'play_license_operator'});assert.deepEqual(await f.counts(),before);assert.equal(f.calls.length,reads);
 }finally{await f.mf.dispose();}
});

test('parallel negative confirmations share the token lease and cannot create a receipt, claim or wallet credit',async()=>{
 const f=await fixture();try{
  const replies=await Promise.all([f.confirm(),f.confirm()]);assert.ok(replies.some(r=>r.status===200));assert.ok(replies.every(r=>[200,503].includes(r.status)));
  assert.equal((await f.attempt()).attempts,2);assert.deepEqual(f.calls,['purchase','purchase','order']);assert.deepEqual(await f.counts(),{orders:0,ledger:0,claims:0,receipts:0});assert.equal(await f.wallet(),0);
  const status=await (await f.request('status')).json();assert.equal(status.ignoredCancelledPurchases.length,1);assert.equal(status.intent.state,'cancelled');
 }finally{await f.mf.dispose();}
});

for(const scenario of ['test','purchased','pending','refundable','account','product','processed-order','order-token','order-product'])test(`negative-only TEST recovery rejects ${scenario} and never turns it into credit`,async()=>{
 const f=await fixture();try{
  f.update(scenario==='test'?{testContext:true}:scenario==='purchased'?{state:'PURCHASED'}:scenario==='pending'?{state:'PENDING'}:scenario==='refundable'?{refundable:1}:scenario==='account'?{foreign:true}:scenario==='product'?{product:'rig_credit_10'}:scenario==='processed-order'?{orderState:'PROCESSED'}:scenario==='order-token'?{orderToken:'fixture-another-purchase-token'}:{orderProduct:'rig_credit_10'});
  assert.equal((await f.confirm()).status,503);const row=await f.attempt();assert.equal(row.state,'invalid');assert.equal(row.attempts,2);assert.notEqual(row.last_error,'ignored_real_cancelled_purchase');
  const status=await (await f.request('status')).json();assert.deepEqual(status.ignoredCancelledPurchases,[]);assert.deepEqual(await f.counts(),{orders:0,ledger:0,claims:0,receipts:0});assert.equal(await f.wallet(),0);assert.equal(await f.receipt(),null);
 }finally{await f.mf.dispose();}
});

for(const scenario of ['cutoff','granular'])test(`negative recovery rejects ${scenario} failures before contacting Google again`,async()=>{
 const f=await fixture(scenario==='cutoff'?{createdAt:CUT_OFF}:{initialError:'account'});try{
  const reads=f.calls.length;assert.equal((await f.confirm()).status,503);assert.equal(f.calls.length,reads);assert.equal((await f.attempt()).attempts,1);assert.equal(await f.receipt(),null);assert.equal(await f.wallet(),0);
 }finally{await f.mf.dispose();}
});

test('negative cancellation lookup transient failures preserve bounded backoff and stop at five total attempts',async()=>{
 const f=await fixture();try{
  f.update({unavailable:true});let now=NOW;
  for(const [attempts,delay] of [[2,60000],[3,300000],[4,900000],[5,3600000]]){
   f.update({now});assert.equal((await f.confirm()).status,503);const row=await f.attempt();assert.equal(row.attempts,attempts);assert.equal(row.state,'invalid');assert.equal(row.last_error,'purchase_invalid');assert.equal(row.next_check_at,now+delay);
   const reads=f.calls.length;assert.equal((await f.confirm()).status,503);assert.equal(f.calls.length,reads);now+=delay;
  }
  const reads=f.calls.length;f.update({now,unavailable:false});assert.equal((await f.confirm()).status,503);assert.equal(f.calls.length,reads);assert.equal((await f.attempt()).attempts,5);
  const status=await (await f.request('status')).json();assert.deepEqual(status.ignoredCancelledPurchases,[]);assert.deepEqual(await f.counts(),{orders:0,ledger:0,claims:0,receipts:0});assert.equal(await f.wallet(),0);
 }finally{await f.mf.dispose();}
});

