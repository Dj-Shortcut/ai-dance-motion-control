import test from 'node:test';
import assert from 'node:assert/strict';
import {FIXED_PRODUCTS,FIXED_QUALITIES,fixedDurationAllowed} from './fixed-products.mjs';
import {parseProfitPolicy,flatRetailPriceCents,retailPriceCents,RetailPriceLimitError,createProfitSnapshot,profitable} from './profit-policy.mjs';
import {getFalPricePreflight} from './price-preflight.mjs';
import {closedVideoTesting} from './closed-video-service.mjs';

const row={id:1,version:'rig-margin-2026-11-09-v1',eur_per_usd_micros:1000000,provider_vat_bps:2100,payment_fee_bps:1000,failure_buffer_bps:1000,preparation_cents:5,min_margin_bps:3000,daily_provider_limit_usd_micros:10000000,min_price_cents:100,min_pro_price_cents:125};
const policy=parseProfitPolicy(row);
const V26='fal-ai/kling-video/v2.6/pro/motion-control',V3PRO='fal-ai/kling-video/v3/pro/motion-control',O3='fal-ai/kling-video/o3/standard/video-to-video/edit';

test('one shared table defines the three fixed products, models, flat prices and maximum durations',()=>{
 assert.deepEqual(FIXED_QUALITIES,['photo-standard','photo-pro','video-swap']);
 assert.deepEqual(JSON.parse(JSON.stringify(FIXED_PRODUCTS)),{
  'photo-standard':{model:V26,priceCents:250,maxSeconds:9},
  'photo-pro':{model:V3PRO,priceCents:500,maxSeconds:10},
  'video-swap':{model:O3,priceCents:500,maxSeconds:10}});
 assert.ok(Object.isFrozen(FIXED_PRODUCTS)&&Object.isFrozen(FIXED_PRODUCTS['photo-pro']));
 for(const [quality,max] of [['photo-standard',9],['photo-pro',10],['video-swap',10]]){
  assert.equal(fixedDurationAllowed(quality,3),true);assert.equal(fixedDurationAllowed(quality,max),true);
  assert.equal(fixedDurationAllowed(quality,2.99),false);assert.equal(fixedDurationAllowed(quality,max+0.001),false);
 }
 for(const legacy of ['standard','pro','edit-standard','reference-pair','human-recast','prompt-edit','__proto__'])assert.equal(fixedDurationAllowed(legacy,5),false);
});

test('a profitable fixed product is sold at exactly its flat price, never raised',()=>{
 // 9 s at USD 0.112/s and 10 s at USD 0.168/s stay profitable at the flat prices.
 for(const [quality,usd,cents] of [['photo-standard',1008000,250],['photo-pro',1680000,500],['video-swap',1680000,500],['photo-standard',1,250]]){
  assert.equal(flatRetailPriceCents(policy,{quality,priceCents:cents,providerEstimateUsdMicros:usd}),cents);
  assert.equal(profitable(createProfitSnapshot({policy,fundingKind:'credits',retailPriceCents:cents,providerEstimateUsdMicros:usd})),true);
 }
});

test('an unprofitable fixed product is refused instead of repriced, and the cap is respected',()=>{
 // A raised provider rate (USD 0.30/s for 9 s) makes EUR 2.50 unprofitable.
 assert.equal(profitable(createProfitSnapshot({policy,fundingKind:'credits',retailPriceCents:250,providerEstimateUsdMicros:2700000})),false);
 assert.throws(()=>flatRetailPriceCents(policy,{quality:'photo-standard',priceCents:250,providerEstimateUsdMicros:2700000}),RetailPriceLimitError);
 assert.throws(()=>flatRetailPriceCents(policy,{quality:'video-swap',priceCents:500,providerEstimateUsdMicros:6000000}),RetailPriceLimitError);
 assert.throws(()=>flatRetailPriceCents(policy,{quality:'photo-pro',priceCents:500,providerEstimateUsdMicros:1000,maxPriceCents:499}),RetailPriceLimitError);
 assert.equal(flatRetailPriceCents(policy,{quality:'photo-pro',priceCents:500,providerEstimateUsdMicros:1000,maxPriceCents:500}),500);
});

test('flat price input is validated: unknown quality, changed price or missing estimate fail closed',()=>{
 for(const args of [{quality:'pro',priceCents:500,providerEstimateUsdMicros:1000},{quality:'photo-pro',priceCents:501,providerEstimateUsdMicros:1000},{quality:'photo-pro',priceCents:500},{quality:'photo-pro',priceCents:500,providerEstimateUsdMicros:0},{quality:'photo-pro',priceCents:500,providerEstimateUsdMicros:1000,fundingKind:'gift'}]){
  assert.throws(()=>flatRetailPriceCents(policy,args),error=>!(error instanceof RetailPriceLimitError));
 }
 // Per-second pricing does not accept fixed products, so they cannot drift onto it.
 assert.throws(()=>retailPriceCents(policy,{quality:'photo-pro',billedSeconds:5,rateCents:40}));
});

test('the direct-provider owner always gets the flat price',()=>{
 for(const [quality,cents] of [['photo-standard',250],['photo-pro',500],['video-swap',500]])
  assert.equal(flatRetailPriceCents(policy,{quality,priceCents:cents,providerEstimateUsdMicros:6000000,fundingKind:'owner-provider'}),cents);
});

function preflightFixture(){
 const endpoints=[];
 return {endpoints,fetch:async(url,options)=>{assert.equal(options.redirect,'manual');const endpoint=new URL(url).searchParams.get('endpoint_id');endpoints.push(endpoint);
  return Response.json({prices:[{endpoint_id:endpoint,unit_price:endpoint===V26?0.112:endpoint===O3?0.168:0.168,unit:'seconds',currency:'USD'}]});}};
}
test('provider price preflight reads each fixed product from its own endpoint and leaves the default unchanged',async()=>{
 for(const [quality,endpoint,rate] of [['photo-standard',V26,0.112],['photo-pro',V3PRO,0.168],['video-swap',O3,0.168]]){
  const f=preflightFixture();const p=await getFalPricePreflight('fixture-key',f.fetch,{includeEdit:true,quality});
  assert.deepEqual(f.endpoints,[endpoint]);assert.deepEqual(p.prices,{[quality]:rate});
 }
 const swap=preflightFixture();await assert.rejects(getFalPricePreflight('fixture-key',swap.fetch,{quality:'video-swap'}));assert.equal(swap.endpoints.length,0);
 const all=preflightFixture();const p=await getFalPricePreflight('fixture-key',all.fetch,{includeEdit:true});
 assert.deepEqual(Object.keys(p.prices),['standard','pro','edit-standard']);
});

const env={RIG_MODE:'test',RIG_MOLLIE_MODE:'test',RIG_PRICE_STANDARD:'25',RIG_PRICE_PRO:'25',RIG_PRICE_EDIT:'35',RIG_EDIT_ENABLED:'yes',RIG_CLOSED_VIDEO_MAX_CENTS:'800',RIG_CLOSED_VIDEO_MAX_USD_MICROS:'6000000',DB:{prepare:sql=>{assert.match(sql,/rig_finance_policy/);return {first:async()=>row};}}};
const priceFetch=async(key,quality)=>({provider:'fal',currency:'USD',unit:'second',prices:{[quality]:quality==='photo-standard'?0.112:0.168}});
const guardFor=(patch={},fetcher=priceFetch)=>closedVideoTesting.guard({...env,...patch},fetcher,{trustedUserId:'alice',accessMode:'owner'});

test('the video service estimates and flat-prices fixed products within their duration limits',async()=>{
 const guard=guardFor();
 assert.equal(await guard.estimate('photo-standard',9,[]),112000*9);
 assert.equal(await guard.estimate('photo-pro',9.2,[]),168000*10);
 assert.equal(await guard.estimate('video-swap',10,[]),168000*10);
 for(const [quality,seconds] of [['photo-standard',9.01],['photo-pro',10.01],['video-swap',10.5],['photo-pro',2.9]]){
  await assert.rejects(guard.estimate(quality,seconds,[]));await assert.rejects(guard.retailPrice(quality,seconds,1000000));
 }
 assert.equal(await guard.retailPrice('photo-standard',9,1008000),250);
 assert.equal(await guard.retailPrice('photo-pro',10,1680000),500);
 assert.equal(await guard.retailPrice('video-swap',10,1680000),500);
 await assert.rejects(guard.retailPrice('photo-standard',9,2700000),RetailPriceLimitError);
 await assert.rejects(guardFor({RIG_CLOSED_VIDEO_MAX_CENTS:'400'}).retailPrice('photo-pro',5,100000),RetailPriceLimitError);
 // Legacy per-second pricing is unchanged for the same guard.
 assert.equal(await guard.retailPrice('pro',5,840000),retailPriceCents(policy,{quality:'pro',billedSeconds:5,rateCents:25,providerEstimateUsdMicros:840000}));
});

test('the video swap follows the existing edit switch; photo products do not need it',async()=>{
 const guard=guardFor({RIG_EDIT_ENABLED:'no'});
 await assert.rejects(guard.estimate('video-swap',5,[]));await assert.rejects(guard.retailPrice('video-swap',5,100000));
 assert.equal(await guard.retailPrice('photo-pro',5,100000),500);
});
