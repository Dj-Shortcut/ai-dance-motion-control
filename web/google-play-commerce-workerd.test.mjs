// Real isolated D1 transactions and the real verification/vault adapters, with
// synthetic Google/Fal replies only. No credentials or billable calls.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {Miniflare} from 'miniflare';
import {createGooglePlayCommerce} from './google-play-commerce.mjs';
import {googlePlayAccountId} from './google-play-purchases.mjs';
import {createProductionGenerationContext} from './production-generation-context.mjs';
import {createProductionD1GenerationStores} from './production-generation-stores.mjs';
import {verificationForCustomer} from './customer-security-test-helper.mjs';
import {createGooglePlayFulfillmentStore} from './google-play-fulfillment-store.mjs';
const USER='u-12345678-1234-4123-8123-123456789abc',OTHER='u-22345678-1234-4123-8123-123456789abc';
const origin='https://rig-motion-studio.shortcutcomputerguy.chatgpt.site',bridge='https://rig-api.shortcut-computerguy.workers.dev',site='appgprj_6aeec13b50448191b88da670dac8aa98',accountKey='fixture-account-binding-key-not-real-12345678';
const productId='rig_credit_5',token='fixture-commerce-purchase-token',orderId='GPA.1111-2222-3333-44444';
async function sql(db,file){let pending='',trigger=false;for(const line of (await readFile(new URL(file,import.meta.url),'utf8')).split('\n')){if(/^\s*--/.test(line))continue;pending+=line+'\n';if(/^\s*CREATE TRIGGER/.test(line))trigger=true;if(line.trim().endsWith(';')&&(!trigger||/^(?:\s*END;\s*|\s*BEGIN [^\n]*;\s*END;\s*)$/.test(line))){await db.prepare(pending.trim()).run();pending='';trigger=false;}}if(pending.trim())throw Error('incomplete SQL');}
async function fixture({storeTransform=store=>store}={}){
 const mf=new Miniflare({cf:false,modules:true,script:'export default {fetch(){return new Response(null,{status:404})}}',compatibilityDate:'2026-01-01',d1Databases:['DB']}),db=await mf.getD1Database('DB');
 await sql(db,'./production-schema.sql');await sql(db,'./production-migrations/0015_funding_coverage.sql');await sql(db,'./production-migrations/0018_google_play_fulfillment.sql');await sql(db,'./production-migrations/0028_google_play_issued_backing.sql');
 await db.prepare("INSERT INTO rig_payment_environment VALUES(1,'live')").run();await db.prepare("UPDATE rig_funding_policy SET enabled=1,expected_username='fixture-team' WHERE id=1").run();
 await db.prepare("INSERT INTO rig_production_tenant VALUES(1,'play-fixture','live','appgprj_6aeec13b50448191b88da670dac8aa98','https://rig-motion-studio.shortcutcomputerguy.chatgpt.site','https://rig-api.shortcut-computerguy.workers.dev','pfl_FIXTURE','https://rig-api.shortcut-computerguy.workers.dev/api/payments/webhook')").run();
 let at=Date.now(),purchasedAt=null,consumed=false,refunded=false,pending=false,orderFailure=false,consumeUncertain=false,balance=100,net='5',priceNanos=990000000,orderState='PROCESSED',purchaseUnavailable=false,purchaseMismatch=null,orderBarrier=null,missingRevenue=false,testPurchase=false;
 const calls=[],env={PRODUCTION_DB:db,DB:db,RIG_PRODUCTION_SITE_ID:site,RIG_PRODUCTION_BRIDGE_ORIGIN:bridge,RIG_PUBLIC_ORIGIN:origin,RIG_GOOGLE_PLAY_PROCESSING_ENABLED:'yes',RIG_GOOGLE_PLAY_SALES_ENABLED:'yes',RIG_GOOGLE_PLAY_ACCOUNT_HMAC_KEY:accountKey,RIG_GOOGLE_PLAY_TOKEN_KEY_ID:'fixture1',RIG_GOOGLE_PLAY_TOKEN_KEYS_JSON:JSON.stringify({fixture1:Buffer.alloc(32,7).toString('base64url')}),RIG_GOOGLE_PLAY_PUBSUB_AUDIENCE:bridge+'/api/payments/google-play/rtdn',RIG_GOOGLE_PLAY_PUBSUB_SUBSCRIPTION:'projects/fixture-project/subscriptions/rig-play',RIG_FUNDING_COVERAGE_ENABLED:'yes',FAL_KEY:'fixture-generation-key',RIG_GOOGLE_PLAY_PRICES:JSON.stringify({version:'rig-play-prices-v1',currency:'EUR',products:[{productId,creditsCents:500,priceCents:899},{productId:'rig_credit_10',creditsCents:1000,priceCents:1799},{productId:'rig_credit_25',creditsCents:2500,priceCents:4499}]})};
 const accountId=await googlePlayAccountId({key:accountKey,userId:USER,siteId:site,mode:'live'}),money=(units,nanos=0)=>({currencyCode:'EUR',units,nanos});
 const network=async(url,init={})=>{
  url=String(url);calls.push({url,method:init.method??'GET'});assert.equal(init.redirect,'manual');assert.equal(init.credentials,'omit');
  if(url==='https://api.fal.ai/v1/account/billing?expand=credits')return Response.json({username:'fixture-team',credits:{currency:'USD',current_balance:balance}});
  assert.ok(url.startsWith('https://androidpublisher.googleapis.com/androidpublisher/v3/applications/dev.andyarijs.rig/'));
  if(url.includes(':consume')){
   assert.equal((await db.prepare('SELECT COALESCE(SUM(delta),0) n FROM rig_ledger WHERE user_id=?').bind(USER).first()).n,500,'consumption must follow the committed wallet credit');consumed=true;if(consumeUncertain){consumeUncertain=false;return Response.json({error:'unknown'},{status:503})}return new Response(null,{status:204});
  }
  if(url.includes(':refund?')){refunded=true;return new Response(null,{status:204});}
  if(url.includes('/purchases/voidedpurchases'))return Response.json({});
  if(url.includes('/orders/')){
   if(orderBarrier){const barrier=orderBarrier;orderBarrier=null;barrier.enter();await barrier.wait;}
   if(orderFailure){orderFailure=false;return Response.json({error:'temporary'},{status:503});}
   const state=refunded?'REFUNDED':orderState,refundDetails={total:money(state==='PARTIALLY_REFUNDED'?'1':'8',state==='PARTIALLY_REFUNDED'?0:priceNanos),tax:money('0',210000000)};
   const orderHistory=state==='REFUNDED'?{refundEvent:{eventTime:new Date(at).toISOString(),refundReason:'DEVELOPER',state:'PROCESSED',refundDetails}}:state==='PARTIALLY_REFUNDED'?{partialRefundEvents:[{createTime:new Date(at).toISOString(),processTime:new Date(at).toISOString(),state:'PROCESSED_SUCCESSFULLY',refundDetails}]}:{};
   return Response.json({orderId,purchaseToken:token,state,createTime:new Date(purchasedAt??at).toISOString(),lastEventTime:new Date(at).toISOString(),total:money('8',priceNanos),tax:money('1',560330579),...(!missingRevenue?{developerRevenueInBuyerCurrency:money(net,200000000)}:{}),lineItems:[{productId,total:money('8',priceNanos),oneTimePurchaseDetails:{quantity:1}}],orderHistory});
  }
  purchasedAt??=at;
  if(purchaseUnavailable)return Response.json({error:'temporary'},{status:503});
  if(purchaseMismatch==='rejected')return Response.json({error:'untrusted-provider-detail'},{status:404});
  const resource={kind:'androidpublisher#productPurchaseV2',obfuscatedExternalAccountId:accountId,purchaseStateContext:{purchaseState:pending?'PENDING':'PURCHASED'},productLineItem:[{productId,productOfferDetails:{quantity:1,refundableQuantity:refunded?0:1,consumptionState:consumed?'CONSUMPTION_STATE_CONSUMED':'CONSUMPTION_STATE_YET_TO_BE_CONSUMED'}}],...(pending?{}:{purchaseCompletionTime:new Date(purchasedAt).toISOString()}),acknowledgementState:'ACKNOWLEDGEMENT_STATE_PENDING',orderId};
  if(testPurchase)resource.testPurchaseContext={fopType:'TEST'};
  if(purchaseMismatch==='account')resource.obfuscatedExternalAccountId='f'.repeat(64);
  if(purchaseMismatch==='account-missing')delete resource.obfuscatedExternalAccountId;
  if(purchaseMismatch==='test-malformed')resource.testPurchaseContext={fopType:'FOP_TYPE_UNSPECIFIED'};
  if(purchaseMismatch==='environment')resource.testPurchaseContext={fopType:'TEST'};
  if(purchaseMismatch==='product')resource.productLineItem[0].productOfferDetails.quantity=2;
  return Response.json(resource);
 };
 const store=storeTransform(createGooglePlayFulfillmentStore(db,{clock:()=>at}));
 const commerce=createGooglePlayCommerce({network,clock:()=>at,tenant:async()=>({DB:db,RIG_PUBLIC_ORIGIN:origin}),limiter:async()=>true,adapters:{store,oauth:{getAccessToken:async()=> 'fixture_access_token_123456789'},push:{verifyAuthorization:async value=>{if(value!=='Bearer fixture-signed')throw Error('invalid')}}}});
 async function request(path,{user=USER,body,method=body?'POST':'GET'}={}){return commerce.handleUser(new Request(origin+'/api/payments/google-play/'+path,{method,headers:{origin,'content-type':'application/json'},...(body?{body:JSON.stringify(body)}:{})}),env,{userId:user});}
 async function prepare(){const id=crypto.randomUUID(),res=await request('intents',{body:{productId,requestId:id}});assert.equal(res.status,201,await res.clone().text());return {id,intent:await res.json()};}
 const confirm=id=>request('confirm',{body:{intentId:id,productId,purchaseToken:token}});
 function blockNextOrder(){let enter,release;const entered=new Promise(resolve=>{enter=resolve}),wait=new Promise(resolve=>{release=resolve});orderBarrier={enter,wait};return {entered,release};}
 return {mf,db,env,commerce,request,prepare,confirm,calls,blockNextOrder,now:()=>at,advance:n=>{at+=n;},setPurchaseUnavailable:value=>{purchaseUnavailable=value;},dueNow:async()=>{at=Date.now();await db.prepare('UPDATE rig_google_play_receipts SET next_check_at=1').run();await db.prepare('UPDATE rig_google_play_attempts SET next_check_at=1').run();},set:opts=>{if('purchaseMismatch'in opts)purchaseMismatch=opts.purchaseMismatch;if('pending'in opts)pending=opts.pending;if('orderFailure'in opts)orderFailure=opts.orderFailure;if('consumeUncertain'in opts)consumeUncertain=opts.consumeUncertain;if('balance'in opts)balance=opts.balance;if('net'in opts)net=opts.net;if('orderState'in opts)orderState=opts.orderState;if('missingRevenue'in opts)missingRevenue=opts.missingRevenue;if('testPurchase'in opts)testPurchase=opts.testPurchase;},balance:async()=> (await db.prepare('SELECT COALESCE(SUM(delta),0) n FROM rig_ledger WHERE user_id=?').bind(USER).first()).n};
}
test('Google verified purchase credits exactly once before server consumption; recovery does not create Mollie orders',async()=>{
 const f=await fixture();try{
  const config=await (await f.request('config')).json();assert.equal(config.enabled,true);assert.equal(config.recoveryReady,true);assert.equal(config.products[0].priceCents,899);assert.match(config.accountId,/^[a-f0-9]{64}$/);
  const {id}=await f.prepare();f.advance(1);const res=await f.confirm(id);assert.equal(res.status,200,await res.clone().text());const result=await res.json();assert.equal(result.state,'credited');assert.equal(result.consumed,true);assert.equal(result.newPurchasesBlocked,false);assert.equal(await f.balance(),500);
  assert.equal((await f.confirm(id)).status,200);assert.equal(await f.balance(),500);assert.equal(f.calls.filter(c=>c.url.includes(':consume')).length,1);assert.equal((await f.db.prepare('SELECT COUNT(*) n FROM rig_orders').first()).n,0);assert.equal((await f.db.prepare('SELECT COUNT(*) n FROM rig_google_play_credit_claims').first()).n,1);
  assert.equal((await f.request('status?intentId='+id,{user:OTHER})).status,200);assert.deepEqual(await (await f.request('status?intentId='+id,{user:OTHER})).json(),{intent:null});
  const serialized=JSON.stringify(await (await f.request('status?intentId='+id)).json());assert.doesNotMatch(serialized,/sealed_token|purchase-token|GPA\.|fixture-generation-key/);
 }finally{await f.mf.dispose()}
});
test('paid purchase survives a failed financial read and disabling sales, then cron grants and consumes it',async()=>{
 const f=await fixture();try{
  const {id}=await f.prepare();f.set({orderFailure:true});assert.equal((await f.confirm(id)).status,202);assert.equal(await f.balance(),0);f.env.RIG_GOOGLE_PLAY_SALES_ENABLED='no';await f.dueNow();
  const config=await (await f.request('config')).json();assert.equal(config.enabled,false);assert.equal(config.recoveryReady,true);
  const stats=await f.commerce.collect(f.env,{limit:2});assert.equal(stats.unavailable,0);assert.equal(await f.balance(),500);assert.equal((await (await f.request('status?intentId='+id)).json()).intent.consumed,true);
  const blocked=await f.request('intents',{body:{productId,requestId:crypto.randomUUID()}});assert.equal(blocked.status,503);
 }finally{await f.mf.dispose()}
});
test('a live PROCESSED Order with unknown net revenue cannot grant or consume credit',async()=>{
 const f=await fixture();try{
  const {id}=await f.prepare();f.set({missingRevenue:true});const res=await f.confirm(id);assert.equal(res.status,202);assert.equal((await res.json()).state,'review');
  await f.dueNow();await f.commerce.collect(f.env,{limit:1});
  const row=await f.db.prepare('SELECT state,finance_json FROM rig_google_play_receipts').first();assert.equal(row.state,'review');assert.equal(JSON.parse(row.finance_json).developerRevenueInBuyerCurrency,null);
  assert.equal(await f.balance(),0);assert.equal((await f.db.prepare('SELECT COUNT(*) n FROM rig_google_play_credit_claims').first()).n,0);assert.equal((await f.db.prepare('SELECT COUNT(*) n FROM rig_google_play_issued_backing').first()).n,0);assert.ok(!f.calls.some(c=>c.url.includes(':consume')||c.url.includes(':refund?')));
 }finally{await f.mf.dispose()}
});
test('pending payment gives no credit, then completes automatically with exactly one ledger event',async()=>{
 const f=await fixture();try{
  f.set({pending:true});const {id}=await f.prepare();const res=await f.confirm(id);assert.equal((await res.json()).state,'pending');assert.equal(await f.balance(),0);assert.equal(f.calls.some(c=>c.method==='POST'),false);
  f.set({pending:false});await f.dueNow();await f.commerce.collect(f.env,{limit:2});assert.equal(await f.balance(),500);assert.equal(f.calls.filter(c=>c.url.includes(':consume')).length,1);
 }finally{await f.mf.dispose()}
});
test('an uncertain consumption reply is reconciled by reading Google, without a second charge or consume',async()=>{
 const f=await fixture();try{
  f.set({consumeUncertain:true});const {id}=await f.prepare();const first=await (await f.confirm(id)).json();assert.equal(first.state,'credited');assert.equal(first.recoveryPending,true);assert.equal(await f.balance(),500);await f.dueNow();await f.commerce.collect(f.env,{limit:2});assert.equal((await (await f.request('status?intentId='+id)).json()).intent.consumed,true);assert.equal(f.calls.filter(c=>c.url.includes(':consume')).length,1);assert.equal(await f.balance(),500);
 }finally{await f.mf.dispose()}
});
test('a valid paid offer that does not cover issued credit is explicitly refunded, never consumed or minted',async()=>{
 const f=await fixture();try{
  f.set({net:'4'});const {id}=await f.prepare();const res=await f.confirm(id);assert.equal(res.status,202,await res.clone().text());assert.equal((await res.json()).state,'refunded');assert.equal(await f.balance(),0);assert.equal(f.calls.filter(c=>c.url.includes(':refund?')).length,1);assert.equal(f.calls.some(c=>c.url.includes(':consume')),false);assert.equal((await f.confirm(id)).status,202);assert.equal(f.calls.filter(c=>c.url.includes(':refund?')).length,1);
 }finally{await f.mf.dispose()}
});
test('only a Google lookup controls live fulfillment; an RTDN body cannot declare a TEST purchase',async()=>{
 const f=await fixture();try{
  const {id}=await f.prepare(),envelope={subscription:f.env.RIG_GOOGLE_PLAY_PUBSUB_SUBSCRIPTION,message:{messageId:'fixture-message-1',data:Buffer.from(JSON.stringify({version:'1.0',packageName:'dev.andyarijs.rig',eventTimeMillis:String(Date.now()),testPurchaseContext:{fopType:'TEST'},oneTimeProductNotification:{version:'1.0',notificationType:1,sku:productId,purchaseToken:token}})).toString('base64')}};
  const req=auth=>new Request(bridge+'/api/payments/google-play/rtdn',{method:'POST',headers:{'content-type':'application/json',authorization:auth},body:JSON.stringify(envelope)});
  assert.equal((await f.commerce.handleNotification(req('Bearer attacker'),f.env)).status,401);assert.equal((await f.db.prepare('SELECT COUNT(*) n FROM rig_google_play_notifications').first()).n,0);
  assert.equal((await f.commerce.handleNotification(req('Bearer fixture-signed'),f.env)).status,200);assert.equal(await f.balance(),0);const row=await f.db.prepare('SELECT * FROM rig_google_play_notifications').first();assert.doesNotMatch(JSON.stringify(row),new RegExp(token));assert.equal(row.state,'queued');
  const stats=await f.commerce.collect(f.env,{limit:2});assert.equal(stats.unavailable,0);assert.equal(await f.balance(),500);assert.equal((await (await f.request('status?intentId='+id)).json()).intent.state,'credited');
  assert.equal((await f.db.prepare('SELECT last_error FROM rig_google_play_notifications').first()).last_error,null);
 }finally{await f.mf.dispose()}
});

for(const kind of ['product','voided'])test(`Google-verified TEST ${kind} notification is terminal in the live inbox without any live financial action`,async()=>{
 let checkedForgery=false;
 const f=await fixture({storeTransform:store=>({...store,completeTestNotification:async args=>{
  await assert.rejects(store.completeTestNotification({...args,proof:JSON.parse(JSON.stringify(args.proof))}),{code:'play_test_notification_proof'});
  await assert.rejects(store.completeTestNotification({...args,messageId:'different-message'}),{code:'play_test_notification_binding'});
  checkedForgery=true;return store.completeTestNotification(args);
 }})});try{
  f.set({testPurchase:true});f.env.RIG_GOOGLE_PLAY_SALES_ENABLED='no';
  const payload={version:'1.0',packageName:'dev.andyarijs.rig',eventTimeMillis:String(f.now()),...(kind==='product'?{oneTimeProductNotification:{version:'1.0',notificationType:1,sku:productId,purchaseToken:token}}:{voidedPurchaseNotification:{productType:2,refundType:1,orderId,purchaseToken:token}})};
  const envelope={subscription:f.env.RIG_GOOGLE_PLAY_PUBSUB_SUBSCRIPTION,message:{messageId:'fixture-test-'+kind,data:Buffer.from(JSON.stringify(payload)).toString('base64')}};
  const notify=()=>f.commerce.handleNotification(new Request(bridge+'/api/payments/google-play/rtdn',{method:'POST',headers:{'content-type':'application/json',authorization:'Bearer fixture-signed'},body:JSON.stringify(envelope)}),f.env);
  assert.equal((await notify()).status,200);assert.equal((await f.db.prepare('SELECT state FROM rig_google_play_notifications').first()).state,'queued');
  const first=await f.commerce.collect(f.env);assert.equal(first.notifications,1);assert.equal(first.unavailable,0);assert.equal(checkedForgery,true);
  assert.deepEqual(await f.db.prepare('SELECT kind,mode,state,last_error,attempts FROM rig_google_play_notifications').first(),{kind,mode:'live',state:'complete',last_error:'ignored_google_test_purchase',attempts:0});
  const lookups=f.calls.filter(c=>c.url.includes('/purchases/productsv2/')).length;assert.equal(lookups,1);assert.equal((await notify()).status,200);f.advance(60001);await f.commerce.collect(f.env);
  assert.equal(f.calls.filter(c=>c.url.includes('/purchases/productsv2/')).length,lookups,'a duplicate/collector must not reread a terminal test notification');
  for(const table of ['rig_google_play_intents','rig_google_play_attempts','rig_google_play_receipts','rig_google_play_credit_claims','rig_google_play_reversals','rig_google_play_issued_backing','rig_ledger'])assert.equal((await f.db.prepare('SELECT COUNT(*) n FROM '+table).first()).n,0,table);
  assert.ok(!f.calls.some(c=>c.method==='POST'||c.url.includes('/orders/')||c.url.includes('api.fal.ai')));
 }finally{await f.mf.dispose()}
});

test('unavailable or malformed TEST notification lookups remain queued instead of being ignored',async()=>{
 for(const mismatch of ['test-malformed','account-missing','product','network']){
  const f=await fixture();try{
   f.set({testPurchase:true,...(mismatch==='network'?{}:{purchaseMismatch:mismatch})});if(mismatch==='network')f.setPurchaseUnavailable(true);
   const envelope={subscription:f.env.RIG_GOOGLE_PLAY_PUBSUB_SUBSCRIPTION,message:{messageId:'fixture-unverified-'+mismatch,data:Buffer.from(JSON.stringify({version:'1.0',packageName:'dev.andyarijs.rig',eventTimeMillis:String(f.now()),oneTimeProductNotification:{version:'1.0',notificationType:1,sku:productId,purchaseToken:token}})).toString('base64')}};
   assert.equal((await f.commerce.handleNotification(new Request(bridge+'/api/payments/google-play/rtdn',{method:'POST',headers:{'content-type':'application/json',authorization:'Bearer fixture-signed'},body:JSON.stringify(envelope)}),f.env)).status,200);
   assert.equal((await f.commerce.collect(f.env)).unavailable,1);assert.deepEqual(await f.db.prepare('SELECT state,attempts,last_error FROM rig_google_play_notifications').first(),{state:'queued',attempts:1,last_error:'provider_unavailable'});
   assert.equal(await f.balance(),0);assert.equal((await f.db.prepare('SELECT COUNT(*) n FROM rig_google_play_receipts').first()).n,0);assert.ok(!f.calls.some(c=>c.method==='POST'));
  }finally{await f.mf.dispose()}
 }
});
test('a live entitlement appearing after a TEST lookup prevents terminal-ignore and keeps its money intact',async()=>{
 let f;
 f=await fixture({storeTransform:store=>({...store,completeTestNotification:async args=>{
  // Interleave a legitimate live fulfillment before the notification's D1
  // batch. The old TEST inspection must not hide that new obligation.
  f.set({testPurchase:false});const {id}=await f.prepare();f.advance(1);assert.equal((await f.confirm(id)).status,200);
  return store.completeTestNotification(args);
 }})});try{
  f.set({testPurchase:true});
  const envelope={subscription:f.env.RIG_GOOGLE_PLAY_PUBSUB_SUBSCRIPTION,message:{messageId:'fixture-test-live-race',data:Buffer.from(JSON.stringify({version:'1.0',packageName:'dev.andyarijs.rig',eventTimeMillis:String(f.now()),oneTimeProductNotification:{version:'1.0',notificationType:1,sku:productId,purchaseToken:token}})).toString('base64')}};
  assert.equal((await f.commerce.handleNotification(new Request(bridge+'/api/payments/google-play/rtdn',{method:'POST',headers:{'content-type':'application/json',authorization:'Bearer fixture-signed'},body:JSON.stringify(envelope)}),f.env)).status,200);
  assert.equal((await f.commerce.collect(f.env)).unavailable,1);
  assert.deepEqual(await f.db.prepare('SELECT state,attempts,last_error FROM rig_google_play_notifications').first(),{state:'queued',attempts:1,last_error:'provider_unavailable'});
  assert.equal(await f.balance(),500);assert.equal((await f.db.prepare('SELECT COUNT(*) n FROM rig_google_play_credit_claims').first()).n,1);
  f.advance(60001);assert.equal((await f.commerce.collect(f.env)).notifications,1);
  const row=await f.db.prepare('SELECT state,last_error FROM rig_google_play_notifications').first();assert.equal(row.state,'complete');assert.notEqual(row.last_error,'ignored_google_test_purchase');
  assert.equal(await f.balance(),500);assert.equal(f.calls.filter(c=>c.url.includes(':consume')).length,1);assert.equal(f.calls.filter(c=>c.url.includes(':refund?')).length,0);
 }finally{await f.mf.dispose()}
});
test('Google-proven notification recovers a purchase after five transient verification failures',async()=>{
 const f=await fixture();try{
  const {id}=await f.prepare();
  f.setPurchaseUnavailable(true);
  assert.equal((await f.confirm(id)).status,202);
  for(let retry=0;retry<4;retry++){
   await f.dueNow();
   assert.equal((await f.commerce.collect(f.env)).unavailable,1);
  }
  const attempt=()=>f.db.prepare('SELECT state,attempts,last_error FROM rig_google_play_attempts WHERE intent_id=?').bind(id).first();
  assert.deepEqual(await attempt(),{state:'invalid',attempts:5,last_error:'provider_unavailable'});
  f.setPurchaseUnavailable(false);
  assert.equal((await f.confirm(id)).status,503);
  assert.equal((await f.commerce.collect(f.env)).checked,0);
  assert.equal(await f.balance(),0);

  const data=Buffer.from(JSON.stringify({version:'1.0',packageName:'dev.andyarijs.rig',eventTimeMillis:String(f.now()),oneTimeProductNotification:{version:'1.0',notificationType:1,sku:productId,purchaseToken:token}})).toString('base64');
  const envelope={subscription:f.env.RIG_GOOGLE_PLAY_PUBSUB_SUBSCRIPTION,message:{messageId:'fixture-exhausted-verification',data}};
  const notify=()=>f.commerce.handleNotification(new Request(bridge+'/api/payments/google-play/rtdn',{method:'POST',headers:{'content-type':'application/json',authorization:'Bearer fixture-signed'},body:JSON.stringify(envelope)}),f.env);
  assert.equal((await notify()).status,200);
  const stats=await f.commerce.collect(f.env);
  assert.equal(stats.notifications,1);
  assert.equal(stats.unavailable,0);
  assert.equal((await attempt()).state,'verified');
  assert.equal((await f.db.prepare('SELECT state FROM rig_google_play_notifications').first()).state,'complete');
  assert.equal(await f.balance(),500);
  assert.equal((await notify()).status,200);
  await f.commerce.collect(f.env);
  assert.equal(await f.balance(),500);
  assert.equal(f.calls.filter(c=>c.url.includes(':consume')).length,1);
 }finally{await f.mf.dispose()}
});
test('a partial cash refund is discovered after consumption without RTDN or voided purchases, preserving review and the original credit',async()=>{
 const f=await fixture();try{
  const {id}=await f.prepare();assert.equal((await f.confirm(id)).status,200);f.set({orderState:'PARTIALLY_REFUNDED'});
  f.advance(86400001);const calls=f.calls.length,stats=await f.commerce.collect(f.env,{limit:2});assert.equal(stats.unavailable,0);assert.equal(stats.checked,1);assert.equal(await f.balance(),500,'a monetary partial refund is not proof that every purchased credit was reversed');
  let row=await f.db.prepare('SELECT state,review_reason,finance_json,next_check_at FROM rig_google_play_receipts').first();assert.equal(row.state,'review');assert.equal(row.review_reason,'partial_refund');assert.equal(row.next_check_at,f.now()+86400000);assert.equal(JSON.parse(row.finance_json).partialRefundEvents[0].total.units,'1');
  const frozen=await f.db.prepare('SELECT reason FROM rig_frozen_accounts WHERE user_id=?').bind(USER).first();assert.equal(frozen.reason,'google_play_review:partial_refund');assert.equal((await f.db.prepare('SELECT COUNT(*) n FROM rig_google_play_notifications').first()).n,0);
  assert.ok(f.calls.slice(calls).every(c=>c.method==='GET'&&(c.url.includes('/orders/')||c.url.includes('/purchases/voidedpurchases'))));
  // A later PROCESSED observation must never clear a security/manual review.
  f.set({orderState:'PROCESSED',net:'1'});f.advance(86400001);await f.commerce.collect(f.env,{limit:2});
  row=await f.db.prepare('SELECT state,review_reason FROM rig_google_play_receipts').first();assert.deepEqual(row,{state:'review',review_reason:'partial_refund'});assert.deepEqual(await f.db.prepare('SELECT reason FROM rig_frozen_accounts WHERE user_id=?').bind(USER).first(),frozen);
  assert.equal((await f.db.prepare('SELECT COUNT(*) n FROM rig_google_play_reversals').first()).n,0);assert.equal(await f.balance(),500);assert.equal(f.calls.filter(c=>c.url.includes(':consume')).length,1);assert.equal(f.calls.filter(c=>c.url.includes(':refund?')).length,0);
 }finally{await f.mf.dispose()}
});

test('daily Orders inspection catches a consumed non-revoking full refund exactly once and preserves original financial evidence',async()=>{
 const f=await fixture();try{
  const {id}=await f.prepare();assert.equal((await f.confirm(id)).status,200);
  const original=await f.db.prepare('SELECT finance_json FROM rig_google_play_credit_claims').first();
  assert.equal((await f.db.prepare('SELECT next_check_at FROM rig_google_play_receipts').first()).next_check_at,f.now()+86400000);
  f.set({orderState:'REFUNDED'});f.advance(86399999);const before=f.calls.filter(c=>c.url.includes('/orders/')).length;
  assert.equal((await f.commerce.collect(f.env,{limit:1})).checked,0);assert.equal(f.calls.filter(c=>c.url.includes('/orders/')).length,before);
  f.advance(2);f.env.RIG_GOOGLE_PLAY_SALES_ENABLED='no';const index=f.calls.length;
  assert.equal((await f.commerce.collect(f.env,{limit:1})).checked,1);assert.equal(await f.balance(),0);
  assert.ok(f.calls.slice(index).every(c=>c.method==='GET'&&(c.url.includes('/orders/')||c.url.includes('/purchases/voidedpurchases'))));
  assert.equal((await f.db.prepare('SELECT COUNT(*) n FROM rig_google_play_notifications').first()).n,0);assert.equal((await f.db.prepare('SELECT COUNT(*) n FROM rig_google_play_reversals').first()).n,1);
  const row=await f.db.prepare('SELECT state,finance_json FROM rig_google_play_receipts').first();assert.equal(row.state,'reversed');assert.equal(JSON.parse(row.finance_json).state,'REFUNDED');assert.equal(JSON.parse(row.finance_json).refundEvent.total.units,'8');assert.deepEqual(await f.db.prepare('SELECT finance_json FROM rig_google_play_credit_claims').first(),original);
  f.advance(86400001);await f.commerce.collect(f.env,{limit:1});assert.equal(await f.balance(),0);assert.equal((await f.db.prepare('SELECT COUNT(*) n FROM rig_google_play_reversals').first()).n,1);assert.equal(f.calls.filter(c=>c.url.includes(':consume')).length,1);assert.equal(f.calls.filter(c=>c.url.includes(':refund?')).length,0);
 }finally{await f.mf.dispose()}
});

test('settled Orders failure retries after five minutes without rereading products or regranting, repricing, consuming or starting a refund',async()=>{
 const f=await fixture();try{
  const {id}=await f.prepare();assert.equal((await f.confirm(id)).status,200);f.set({orderFailure:true,net:'1'});f.advance(86400001);const index=f.calls.length;
  const failed=await f.commerce.collect(f.env,{limit:1});assert.equal(failed.unavailable,1);assert.equal(await f.balance(),500);assert.equal((await f.db.prepare('SELECT next_check_at FROM rig_google_play_receipts').first()).next_check_at,f.now()+300000);
  const orders=f.calls.filter(c=>c.url.includes('/orders/')).length;await f.commerce.collect(f.env,{limit:1});assert.equal(f.calls.filter(c=>c.url.includes('/orders/')).length,orders);
  f.advance(300001);assert.equal((await f.commerce.collect(f.env,{limit:1})).checked,1);assert.equal(await f.balance(),500,'changed revenue must not retroactively reprice or refund the original issued entitlement');
  assert.ok(f.calls.slice(index).every(c=>c.method==='GET'&&(c.url.includes('/orders/')||c.url.includes('/purchases/voidedpurchases'))));assert.equal((await f.db.prepare('SELECT COUNT(*) n FROM rig_google_play_credit_claims').first()).n,1);assert.equal(f.calls.filter(c=>c.url.includes(':consume')).length,1);assert.equal(f.calls.filter(c=>c.url.includes(':refund?')).length,0);assert.equal((await f.db.prepare('SELECT next_check_at FROM rig_google_play_receipts').first()).next_check_at,f.now()+86400000);
 }finally{await f.mf.dispose()}
});

test('daily refund after resource admission freezes the spent wallet and prevents provider dispatch',async()=>{
 const f=await fixture();try{
  const {id}=await f.prepare();assert.equal((await f.confirm(id)).status,200);
  const env={...f.env,DB:{fixtureLegacy:true},RIG_PRIVATE_SERVICE_ONLY:'yes',RIG_PRODUCTION_PAYMENTS_ENABLED:'yes',RIG_PRODUCTION_VIDEO_ENABLED:'yes',MOLLIE_LIVE_API_KEY:'live_FIXTURE',RIG_PRODUCTION_MOLLIE_PROFILE:'pfl_FIXTURE',RIG_PRODUCTION_ENVIRONMENT_ID:'play-fixture',RIG_PRODUCTION_SITE_ORIGIN:origin,RIG_PRODUCTION_WEBHOOK_URL:bridge+'/api/payments/webhook',RIG_PRODUCTION_PACKAGES:'[]',RIG_PRODUCTION_OWNER_USER_ID:OTHER};
  const context=await createProductionGenerationContext(env);assert.ok(context);
  const stores=createProductionD1GenerationStores(f.db,{productionContext:context,fundingNetwork:async url=>{assert.equal(String(url),'https://api.fal.ai/v1/account/billing?expand=credits');return Response.json({username:'fixture-team',credits:{current_balance:100,currency:'USD'}})}});
  const created=await stores.quotes.create({userId:USER,model:'fal-ai/kling-video/v3/pro/motion-control',input:{data:{quality:'pro'},providerEstimateUsdMicros:100000},priceCents:125,pricingVersion:'play-refund-fixture',durationSeconds:4});
  const quote=await stores.quotes.getOwned(USER,created.id),payload={quoteId:quote.id,idempotencyKey:crypto.randomUUID()},verification=await verificationForCustomer(f.db,USER,payload,Date.now(),{env}),result=await stores.jobs.begin({userId:USER,quoteId:quote.id,idempotencyKey:payload.idempotencyKey,quote,verification,verificationPayload:payload});assert.equal(result.kind,'created');
  assert.equal(await stores.jobs.admitProviderWork(USER,result.job.id),true);assert.equal(await stores.jobs.authorizeDispatch(USER,result.job.id),true);
  f.set({orderState:'REFUNDED'});f.advance(86400001);await f.commerce.collect(f.env,{limit:1});
  assert.equal(await f.balance(),-125);assert.equal((await f.db.prepare('SELECT reason FROM rig_frozen_accounts WHERE user_id=?').bind(USER).first()).reason,'google_play_reversal');assert.equal(await stores.jobs.authorizeDispatch(USER,result.job.id),false);assert.equal((await f.db.prepare('SELECT COUNT(*) n FROM rig_google_play_credit_claims').first()).n,1);
 }finally{await f.mf.dispose()}
});

test('a duplicate confirmation holds the token lease until its settled Orders read completes', {timeout:10000},async()=>{
 const f=await fixture();let barrier,pending;try{
  const {id}=await f.prepare();assert.equal((await f.confirm(id)).status,200);barrier=f.blockNextOrder();const before=f.calls.filter(c=>c.url.includes('/orders/')).length;
  pending=f.confirm(id);await barrier.entered;
  assert.equal((await f.db.prepare("SELECT COUNT(*) n FROM rig_google_play_work_leases WHERE work_id LIKE 'token:%'").first()).n,1);
  assert.equal((await f.confirm(id)).status,200);assert.equal(f.calls.filter(c=>c.url.includes('/orders/')).length,before+1,'another confirmation must not start a second Orders read while the first is pending');
  barrier.release();assert.equal((await pending).status,200);pending=null;
  assert.equal((await f.db.prepare("SELECT COUNT(*) n FROM rig_google_play_work_leases WHERE work_id LIKE 'token:%'").first()).n,0);assert.equal(await f.balance(),500);assert.equal(f.calls.filter(c=>c.url.includes(':consume')).length,1);
 }finally{barrier?.release();if(pending)await pending;await f.mf.dispose()}
});

test('a pending settled cash refund stays frozen review with a bounded retry and never starts a refund write',async()=>{
 const f=await fixture();try{
  const {id}=await f.prepare();assert.equal((await f.confirm(id)).status,200);f.set({orderState:'PENDING_REFUND'});f.advance(86400001);
  assert.equal((await f.commerce.collect(f.env,{limit:1})).unavailable,1);assert.equal(await f.balance(),500);
  const row=await f.db.prepare('SELECT state,review_reason,next_check_at FROM rig_google_play_receipts').first();assert.deepEqual(row,{state:'review',review_reason:'purchase_ambiguous',next_check_at:f.now()+300000});assert.ok(await f.db.prepare('SELECT reason FROM rig_frozen_accounts WHERE user_id=?').bind(USER).first());
  assert.equal(f.calls.filter(c=>c.url.includes(':refund?')).length,0);assert.equal(f.calls.filter(c=>c.url.includes(':consume')).length,1);
 }finally{await f.mf.dispose()}
});

test('a receipt bound between confirmation admission and settlement cannot reveal another account or intent',async()=>{
 for(const conflict of ['user','intent','product']){
  let interrupted=false,entitlements=0;const foreignIntent=crypto.randomUUID();
  const f=await fixture({storeTransform:store=>({...store,queueVerification:async args=>{const result=await store.queueVerification(args);interrupted=true;return result;},getReceipt:async hash=>interrupted?{token_hash:hash,user_id:conflict==='user'?OTHER:USER,intent_id:conflict==='intent'?foreignIntent:currentIntent,product_id:conflict==='product'?'rig_credit_10':productId,consumed:1}:store.getReceipt(hash),getEntitlement:async()=>{entitlements++;throw Error('must not read another entitlement')},ownedStatus:args=>{assert.equal(args.userId,USER);assert.notEqual(args.intentId,foreignIntent);return store.ownedStatus(args)}})});
  let currentIntent;try{
   ({id:currentIntent}=await f.prepare());const res=await f.confirm(currentIntent);assert.equal(res.status,503);assert.equal(entitlements,0);assert.equal(f.calls.some(c=>c.url.includes('/orders/')),false);assert.equal(await f.balance(),0);assert.doesNotMatch(await res.text(),new RegExp(OTHER+'|'+foreignIntent));
  }finally{await f.mf.dispose()}
 }
});
test('a genuine Google payment without a deliverable RIG intent is refunded to its original payer, never stranded or credited',async()=>{
 const f=await fixture();try{
  const envelope={subscription:f.env.RIG_GOOGLE_PLAY_PUBSUB_SUBSCRIPTION,message:{messageId:'fixture-orphan-purchase',data:Buffer.from(JSON.stringify({version:'1.0',packageName:'dev.andyarijs.rig',eventTimeMillis:String(Date.now()),oneTimeProductNotification:{version:'1.0',notificationType:1,sku:productId,purchaseToken:token}})).toString('base64')}};
  const req=()=>new Request(bridge+'/api/payments/google-play/rtdn',{method:'POST',headers:{'content-type':'application/json',authorization:'Bearer fixture-signed'},body:JSON.stringify(envelope)});
  assert.equal((await f.commerce.handleNotification(req(),f.env)).status,200);const first=await f.commerce.collect(f.env,{limit:2});assert.equal(first.unavailable,0);assert.equal(first.notifications,1);assert.equal(await f.balance(),0);assert.equal(f.calls.filter(c=>c.url.includes(':refund?')).length,1);assert.equal(f.calls.some(c=>c.url.includes(':consume')),false);
  assert.equal((await f.db.prepare('SELECT state FROM rig_google_play_notifications').first()).state,'complete');assert.equal((await f.db.prepare('SELECT COUNT(*) n FROM rig_google_play_receipts').first()).n,0);assert.equal((await f.db.prepare('SELECT COUNT(*) n FROM rig_orders').first()).n,0);
  assert.equal((await f.commerce.handleNotification(req(),f.env)).status,200);await f.commerce.collect(f.env,{limit:2});assert.equal(f.calls.filter(c=>c.url.includes(':refund?')).length,1);assert.equal(await f.balance(),0);
 }finally{await f.mf.dispose()}
});

test('invalid purchases retain safe categorical evidence without saving provider text or issuing credit',async()=>{
 for(const [purchaseMismatch,reason]of [['account','account_mismatch'],['environment','environment_mismatch'],['product','product_mismatch'],['rejected','invalid_token']]){
  const f=await fixture();try{const {id}=await f.prepare();f.set({purchaseMismatch});assert.equal((await f.confirm(id)).status,202);
   const row=await f.db.prepare('SELECT state,last_error FROM rig_google_play_attempts WHERE intent_id=?').bind(id).first();assert.deepEqual(row,{state:'invalid',last_error:reason});
   assert.equal(await f.balance(),0);assert.equal((await f.db.prepare('SELECT COUNT(*) n FROM rig_google_play_receipts').first()).n,0);assert.ok(!JSON.stringify(row).includes('untrusted-provider-detail'));
  }finally{await f.mf.dispose()}
 }
});
