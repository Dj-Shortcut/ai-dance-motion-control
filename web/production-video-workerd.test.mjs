import {collectProduction} from './production-collector.mjs';
import {signSitesBridgeRequest,sitesDigest} from './sites-bridge-protocol.mjs';
import {configuredAndroidOrigin} from './native-passkey.mjs';
import {handleOwnerTesterCreditCodes,handleTesterCreditCodeRedeem,TESTER_CODE_CAMPAIGN} from './tester-credit-codes.mjs';
import {inspectMp4} from './mp4-inspect.mjs';
import {execFileSync} from 'node:child_process';
import {ownerSecurityHash} from './owner-security.mjs';
import {REFERENCE_PAIR,REFERENCE_PAIR_MODEL,REFERENCE_PAIR_CONFIG_PATH} from './reference-pair-contract.mjs';
import {testCheckoutFunding,seedVerifiedPaidCredit} from './funding-test-support.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {Miniflare} from 'miniflare';
import {createProductionGenerationContext,isProductionGenerationContext} from './production-generation-context.mjs';
import {createProductionVideoService} from './production-video-service.mjs';
import {createProductionPayment} from './production-payment.mjs';
import {createD1GenerationStores} from './d1.mjs';
import {createDurableMediaLease} from './durable-media-lease.mjs';
import {createChatgptApprovals} from './rig-chatgpt-approvals.mjs';
import {installTestOwnerCredential,verificationFor} from './owner-security-test-helper.mjs';
import {verificationForCustomer,installTestCustomerCredential} from './customer-security-test-helper.mjs';
import {RECAST_BILLING} from './price-preflight.mjs';
import {createProductionCommerceWorker} from './production-commerce-worker.mjs';
import {issueNativeAuthorization,exchangeNativeAuthorization,nativePkceChallenge} from './native-auth.mjs';

const SITE='https://rig-motion-studio.shortcutcomputerguy.chatgpt.site';
const BRIDGE='https://rig-api.shortcut-computerguy.workers.dev';
const ALICE='u-12345678-1234-4123-8123-123456789abc',BOB='u-22345678-1234-4123-8123-123456789abc';
const KLING_REFERENCE = 'kling/v4/reference-to-video';
const SEEDANCE_REFERENCE = 'bytedance/seedance-2.5/reference-to-video';
const DREAMACTOR_MOTION = 'fal-ai/bytedance/dreamactor/v2';
const KLING_MOTION = 'fal-ai/kling-video/v2.6/pro/motion-control';
const KLING_SCENE_EDIT = 'kling/v4/video-to-video/edit';
const catalog = {
 'minimax/h3-max/recast': {unit_price:0.05,unit:'units',queue:'minimax/h3-max'},
 [KLING_SCENE_EDIT]: {unit_price:0.157,unit:'seconds',queue:'kling/v4'},
 [KLING_REFERENCE]: {unit_price:0.157, unit:'seconds', queue:'kling/v4'},
 ['fal-ai/kling-video/o3/pro/reference-to-video']: {unit_price:0.14, unit:'seconds', queue:'fal-ai/kling-video'},
 [SEEDANCE_REFERENCE]: {unit_price:0.0214, unit:'1000 tokens', queue:'bytedance/seedance-2.5'},
 [DREAMACTOR_MOTION]: {unit_price:0.05, unit:'seconds', queue:'fal-ai/bytedance'},
 [KLING_MOTION]: {unit_price:0.112, unit:'seconds', queue:'fal-ai/kling-video'},
};

const exactTextPrompt='Keep the text on the sign from A exactly legible, using the street from B.';
const paintedCharacterPrompt='Keep the cartoon mascot from A in a painterly gouache style from B.';
const pairConsent='fal-temporary-links-v1';
const windowPrompt='Plaats de persoon van foto A buiten het raam in video B. Laat die persoon beide handen tegen het glas leggen.';
const pairKinds = [['image','image'], ['video','video'], ['image','video'], ['video','image']];

function pairMedia(f, kinds) {
 return kinds.map((kind, index) => {
  const base = kind === 'image' ? f.image : f.video;
  if (index === 0) return base;
  // Keep the second JPEG or MP4 valid and independently identifiable by its bytes.
  return kind === 'image'
   ? Buffer.concat([base.subarray(0,2), Buffer.from([255,254,0,4,111,107]), base.subarray(2)])
   : Buffer.concat([base, Buffer.from([0,0,0,8,102,114,101,101])]);
 });
}

const quoteArgs={model:'fal-ai/kling-video/v3/pro/motion-control',priceCents:100,pricingVersion:'paid-v1',durationSeconds:4,input:{data:{quality:'pro'},providerEstimateUsdMicros:400000}};
async function migrate(db,file){
 let sql=(await readFile(new URL(file,import.meta.url),'utf8')).replace(/^\s*--.*$/gm,'').trim();
 while(sql){
  const end=sql.startsWith('CREATE TRIGGER')?sql.indexOf('END;')+3:sql.indexOf(';');
  assert.ok(end>0,'Missing SQL statement terminator in '+file);
  await db.prepare(sql.slice(0,end)).run();
  sql=sql.slice(end+1).trim();
 }
}
async function fixture({owner=false,editVideo=false,recastVideoDuration=null,pairInputs=false,shortResult=false,resultSeconds,windowScene=false}={}){
 const mf=new Miniflare({cf:false,modules:true,script:'export default {fetch(){return new Response(null,{status:404})}}',compatibilityDate:'2026-01-01',d1Databases:{DB:'test',PRODUCTION_DB:'production'},r2Buckets:['BUCKET']});
 const db=await mf.getD1Database('PRODUCTION_DB'),legacy=await mf.getD1Database('DB'),bucket=await mf.getR2Bucket('BUCKET');
 await migrate(db,'./production-schema.sql');await migrate(legacy,'./cloudflare-migrations/0001_test_baseline.sql');await migrate(legacy,'./closed-payment-migrations/0004_test_media_work_lock.sql');
 if(!await db.prepare("SELECT name FROM sqlite_master WHERE name='rig_preparation_reservations'").first())await migrate(db,'./production-migrations/0005_preparation_budget.sql');
 await db.prepare("INSERT INTO rig_payment_environment VALUES(1,'live')").run();
 await db.prepare('INSERT INTO rig_production_tenant VALUES(1,?,?,?,?,?,?,?)').bind('prod-fixture','live','appgprj_6aeec13b50448191b88da670dac8aa98',SITE,BRIDGE,'pfl_TESTPROFILE',BRIDGE+'/api/payments/webhook').run();
 await legacy.prepare('INSERT INTO rig_ledger(event_id,user_id,delta) VALUES(?,?,1000)').bind('legacy-only',ALICE).run();
 const clipSeconds=windowScene?13:recastVideoDuration??(pairInputs||editVideo?5:4);
 const videoFile=windowScene?'window-source-13.mp4':pairInputs&&clipSeconds===5?'reference-720.mp4':[5,6,12,13].includes(clipSeconds)?'silent-'+clipSeconds+'.mp4':'silent.mp4';
 const image=new Uint8Array(await readFile(new URL('./test/fixtures/input.jpg',import.meta.url)));
 const video=new Uint8Array(await readFile(new URL('./test/fixtures/'+videoFile,import.meta.url)));
 function dimensions(kind,bytes){
  if(pairInputs&&kind==='video'){
   const {width,height,durationSeconds,fps}=inspectMp4(bytes);
   return {width,height,durationSeconds,fps};
  }
  if(pairInputs)return {width:640,height:480};
  return kind==='video'&&editVideo?{width:1280,height:720}:{width:360,height:360};
 }
 // Provider output is independent of the reference clip. A four-second output
 // requested from a five-second source must still satisfy real MP4 inspection.
 const outputSeconds=shortResult?4:resultSeconds??clipSeconds;
 const resultVideo=windowScene?new Uint8Array(await readFile(new URL('./test/fixtures/window-result-13.mp4',import.meta.url))):outputSeconds===clipSeconds?video:new Uint8Array(await readFile(new URL(
  './test/fixtures/'+(outputSeconds===4?'silent.mp4':'silent-'+outputSeconds+'.mp4'),import.meta.url)));
 const catalogReads=[], catalogOverrides=new Map(), queueFamilies=new Map();
 const assets=new Map(),cdn=new Map(),temporaryCdn=new Set(),priceReads=[],queueInputs=[];let mediaCalls=0,dispatches=0,providerOutcome='complete',priceRate=.1,uploadPrice=null,temporaryResult=false,recastPricing={provider:'fal',currency:'USD',unit:'second',prices:{'human-recast':RECAST_BILLING.usdMicrosPerSecond/1e6},billingContracts:{'human-recast':{...RECAST_BILLING}}};
 async function source(kind,owner=ALICE,mediaBytes){const bytes=mediaBytes??(kind==='image'?image:video),id=crypto.randomUUID(),sha256=Buffer.from(await crypto.subtle.digest('SHA-256',bytes)).toString('hex');assets.set(id,{id,kind,bytes,owner,sha256});return id}
 const imageId=await source('image'),videoId=await source('video');
 const media={async fetch(req){mediaCalls++;const u=new URL(req.url);if(req.headers.get('authorization')!=='Bearer '+'x'.repeat(40))return new Response(null,{status:401});
  if(req.method==='POST'&&['/v1/normalize/image','/v1/normalize/video'].includes(u.pathname)){
   const kind=u.pathname.endsWith('/image')?'image':'video',owner=req.headers.get('x-rig-user');
   const id=await source(kind,owner,new Uint8Array(await req.arrayBuffer())),asset=assets.get(id);
   return Response.json({id,ownerId:owner,kind,mime:kind==='video'?'video/mp4':'image/jpeg',sha256:asset.sha256,size:asset.bytes.length,
    ...(kind==='video'?{durationSeconds:clipSeconds,fps:30}:{}),...dimensions(kind,asset.bytes)},{status:201});
  }
  const id=u.pathname.split('/').at(-1),a=assets.get(id);if(!a||req.headers.get('x-rig-user')!==a.owner)return new Response(null,{status:404});const meta=dimensions(a.kind,a.bytes);return new Response(a.bytes.slice(),{headers:{'content-type':a.kind==='image'?'image/jpeg':'video/mp4','content-length':String(a.bytes.length),'x-rig-asset-kind':a.kind,'x-rig-sha256':a.sha256,'x-rig-width':String(meta.width),'x-rig-height':String(meta.height),...(a.kind==='video'?{'x-rig-duration-seconds':String(meta.durationSeconds??clipSeconds),'x-rig-fps':String(meta.fps??30)}:{})}})}};
 const env={DB:legacy,PRODUCTION_DB:db,BUCKET:{get:(...args)=>bucket.get(...args),head:(...args)=>bucket.head(...args),put:(key,bytes,options)=>{assert.equal(options.onlyIf.get('If-None-Match'),'*');return bucket.put(key,bytes,{...options,onlyIf:{etagDoesNotMatch:'*'}})}},RIG_MEDIA:media,RIG_MEDIA_SECRET:'x'.repeat(40),FAL_KEY:'fake-provider-key',RIG_CLOSED_VIDEO_ENABLED:'yes',RIG_PRICE_STANDARD:'20',RIG_PRICE_PRO:'25',RIG_PRICE_EDIT:'20',RIG_EDIT_ENABLED:'yes',RIG_PRICE_VERSION:'paid-v1',RIG_CLOSED_VIDEO_MAX_CENTS:'800',RIG_CLOSED_VIDEO_MAX_USD_MICROS:'6000000',RIG_PRODUCTION_VIDEO_ENABLED:'yes',RIG_PRODUCTION_PAYMENTS_ENABLED:'yes',RIG_PRIVATE_SERVICE_ONLY:'yes',MOLLIE_LIVE_API_KEY:'live_fixture',RIG_PRODUCTION_MOLLIE_PROFILE:'pfl_TESTPROFILE',RIG_PRODUCTION_ENVIRONMENT_ID:'prod-fixture',RIG_PRODUCTION_SITE_ID:'appgprj_6aeec13b50448191b88da670dac8aa98',RIG_PRODUCTION_SITE_ORIGIN:SITE,RIG_PRODUCTION_BRIDGE_ORIGIN:BRIDGE,RIG_PRODUCTION_WEBHOOK_URL:BRIDGE+'/api/payments/webhook',RIG_PRODUCTION_PACKAGES:'[{"id":"five","amountCents":500,"credits":500}]'};
 if(owner){env.RIG_PRODUCTION_OWNER_USER_ID=ALICE;await installTestOwnerCredential(db,ALICE);}
 const provider=async(input,init={})=>{const u=new URL(String(input)),h=new Headers(init.headers);
  if(u.origin==='https://api.fal.ai'&&u.pathname==='/v1/models/pricing'){
   assert.equal(init.method,'GET');assert.equal(init.redirect,'manual');assert.equal(h.get('authorization'),'Key fake-provider-key');assert.equal(init.body,undefined);
   const ids=u.searchParams.getAll('endpoint_id');
   for(const id of ids){assert.ok(Object.hasOwn(catalog,id),'Unexpected price request for '+id);catalogReads.push(id);}
   return Response.json({prices:ids.flatMap(id=>{
    const row=catalogOverrides.has(id)?catalogOverrides.get(id):catalog[id];
    return row?[{endpoint_id:id,currency:'USD',unit_price:row.unit_price,unit:row.unit}]:[];
   })});
  }
  if(u.origin==='https://rest.fal.ai'&&u.pathname==='/storage/upload/initiate'){const id=crypto.randomUUID(),url='https://v3b.fal.media/files/b/fixture/'+id;cdn.set(url,null);if(h.get('x-fal-object-lifecycle-preference')==='{"expiration_duration_seconds":86400}')temporaryCdn.add(url);return Response.json({upload_url:'https://v3b.fal.media/upload/'+id,file_url:url})}
  if(u.origin==='https://v3b.fal.media'&&u.pathname.startsWith('/upload/')&&init.method==='PUT'){const value='https://v3b.fal.media/files/b/fixture/'+u.pathname.split('/').at(-1);cdn.set(value,{bytes:new Uint8Array(await init.body.arrayBuffer()),mime:h.get('content-type')});if(uploadPrice!==null)priceRate=uploadPrice;return new Response('OK')}
  if(u.origin==='https://rest.fal.ai'&&u.pathname==='/storage/files/acl')return Response.json({default:'forbid',rules:[]});
  if(u.origin==='https://rest.fal.ai'&&u.pathname==='/storage/auth/token')return Response.json({token:'fixture-token'});
  if(u.origin==='https://v3b.fal.media'&&u.pathname.endsWith('/sign'))return new Response(u.origin+u.pathname.slice(0,-5)+'?identity=fixture');
  if(u.origin==='https://v3b.fal.media'&&u.search==='?identity=fixture'){const c=cdn.get(u.origin+u.pathname);if(!c)throw Error('missing CDN input');return new Response(c.bytes.slice(),{headers:{'content-type':c.mime,'content-length':String(c.bytes.length)}})}
  if(u.origin==='https://v3b.fal.media'&&temporaryCdn.has(u.origin+u.pathname)&&!u.search){const c=cdn.get(u.origin+u.pathname);if(!c)throw Error('missing temporary CDN input');return new Response(c.bytes.slice(),{headers:{'content-type':c.mime,'content-length':String(c.bytes.length)}})}
  if(u.origin==='https://v3b.fal.media'&&u.pathname==='/files/b/fixture/result.mp4'&&(h.get('authorization')==='Bearer fixture-token'||temporaryResult))return new Response(resultVideo.slice(),{headers:{'content-type':'video/mp4','content-length':String(resultVideo.length)}});
  if(u.origin==='https://v3b.fal.media')return new Response(null,{status:403});
  if(u.origin==='https://queue.fal.run'&&init.method==='POST'){
   const model=u.pathname.slice(1),body=JSON.parse(init.body),requestId='provider-request-'+(++dispatches);
   queueInputs.push({endpoint:u.pathname,body,headers:Object.fromEntries(h)});
   const urls=Object.entries(body).filter(([name])=>/_urls?$/.test(name)).flatMap(([,value])=>value);
   temporaryResult=urls.length>0&&urls.every(url=>temporaryCdn.has(url));
   const queue=catalog[model]?.queue??(model==='kling/v4/video-to-video/edit'?'kling/v4':null);
   if(queue)queueFamilies.set(requestId,queue);
   if(providerOutcome==='unknown')throw Error('Lost response after submission');
   return Response.json({request_id:requestId});
  }
  if(u.origin==='https://queue.fal.run'){
   const match=u.pathname.match(/^\/(.+)\/requests\/([^/]+)(?:\/status)?$/);
   if(match&&queueFamilies.has(match[2]))assert.equal(match[1],queueFamilies.get(match[2]),'Wrong queue family for this request ID');
  }
  if(u.origin==='https://queue.fal.run'&&u.pathname.endsWith('/status'))return Response.json({status:'COMPLETED',request_id:'provider-request-'+dispatches,...(providerOutcome==='failure'?{error:'Fixture terminal failure'}:{})});
  if(u.origin==='https://queue.fal.run'&&providerOutcome==='pair-input-unavailable')return Response.json({detail:[{loc:['body'],type:'input_value_error',msg:'Failed to access the input file. Please ensure the URL is publicly accessible and in a supported format.'}]},{status:422});
  if(u.origin==='https://queue.fal.run'&&providerOutcome==='recast-reference-rejected')return Response.json({detail:[{loc:['body','reference_image_urls'],type:'value_error',msg:'None of the reference images shows a person to put in the video. Recast replaces people: each reference image must show the person who takes a place in the video.'}]},{status:422});
  if(u.origin==='https://queue.fal.run')return Response.json({video:{url:'https://v3b.fal.media/files/b/fixture/result.mp4'}});
  throw Error('Unexpected provider destination');
 };
 const priceFetch=async(_key,quality)=>{priceReads.push(quality);return quality==='human-recast'?recastPricing:({currency:'USD',unit:'second',prices:{standard:priceRate,pro:priceRate,'edit-standard':.14,'prompt-edit':.282}});};
 const service=async(user=ALICE,extra={})=>createProductionVideoService({...env,...extra},{trustedUserId:user,providerFetch:provider,...(extra.RIG_REFERENCE_PAIR_ENABLED==='yes'?{}:{priceFetch})});
 const call=async(handler,path,data)=>{
  if(owner&&path==='/api/generations'&&data&&!data.verification){
   const q=await db.prepare('SELECT funding_kind FROM rig_generation_quotes WHERE id=? AND user_id=?').bind(data.quoteId,ALICE).first();
   const prior=await db.prepare('SELECT id FROM rig_generation_jobs WHERE user_id=? AND idempotency_key=?').bind(ALICE,data.idempotencyKey).first();
   if(q?.funding_kind==='owner-provider'&&!prior)data={...data,verification:await verificationFor(db,ALICE,'owner-generation',data,Date.now(),{env})};
  }
  if(path==='/api/generations'&&data&&!data.verification){
   const q=await db.prepare('SELECT user_id,funding_kind FROM rig_generation_quotes WHERE id=?').bind(data.quoteId).first();
   const prior=q&&await db.prepare('SELECT id FROM rig_generation_jobs WHERE user_id=? AND idempotency_key=?').bind(q.user_id,data.idempotencyKey).first();
   if(q?.funding_kind==='credits'&&!prior&&q.user_id!==env.RIG_PRODUCTION_OWNER_USER_ID){const payload={quoteId:data.quoteId,idempotencyKey:data.idempotencyKey,...(data.transferConsent?{transferConsent:data.transferConsent}:{})};data={...data,verification:await verificationForCustomer(db,q.user_id,payload,Date.now(),{env})};}
  }
  return handler(new Request(SITE+path,{method:data===undefined?'GET':'POST',headers:data===undefined?{}:{origin:SITE,'content-type':'application/json'},...(data===undefined?{}:{body:JSON.stringify(data)})}));
 };
 const balance=async()=> (await db.prepare('SELECT COALESCE(SUM(delta),0) AS cents FROM rig_ledger WHERE user_id=?').bind(ALICE).first()).cents;
 async function fund(user=ALICE){let payment;
  const transport=async(input,init={})=>{const u=new URL(input);if(u.pathname==='/v2/profiles/me')return Response.json({id:'pfl_TESTPROFILE'});if(u.pathname==='/v2/payments'&&init.method==='POST'){const data=JSON.parse(init.body);payment={id:'tr_Fixture001',mode:'live',profileId:'pfl_TESTPROFILE',amount:data.amount,metadata:data.metadata,status:'open',_links:{checkout:{href:'https://www.mollie.com/checkout/fixture'}}};return Response.json(payment)}if(u.pathname.endsWith('/refunds'))return Response.json({_embedded:{refunds:[]}});if(u.pathname.endsWith('/chargebacks'))return Response.json({_embedded:{chargebacks:[]}});return Response.json(payment)};
  const payments=createProductionPayment({...testCheckoutFunding,transport});const result=await payments.user(new Request(SITE+'/api/payments/create',{method:'POST',headers:{origin:SITE,'content-type':'application/json'},body:JSON.stringify({packageId:'five',requestId:crypto.randomUUID()})}),env,user);assert.equal(result.status,200,await result.clone().text());payment.status='paid';
  for(let i=0;i<2;i++)assert.equal((await payments.webhook(new Request(env.RIG_PRODUCTION_WEBHOOK_URL,{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body:'id='+payment.id}),env)).status,200);
 }
 return {mf,db,legacy,env,imageId,videoId,image,video,resultVideo,catalogReads,setCatalogRow:(model,row)=>catalogOverrides.set(model,row),uploadedBytes:url=>cdn.get(url)?.bytes,source,service,call,balance,fund,queueInputs,provider,priceFetch,setOutcome:value=>{providerOutcome=value},setPrice:value=>{priceRate=value},setPriceDuringUpload:value=>{uploadPrice=value},setRecastPricing:value=>{recastPricing=value},priceReads:()=>[...priceReads],stats:()=>({mediaCalls,dispatches}),providerUploads:()=>cdn.size};
}

async function beginCustomer(db,stores,args){
 const payload={quoteId:args.quoteId,idempotencyKey:args.idempotencyKey,...(args.quote?.input?.data?.transferPolicy==='fal-temporary-links-v1'?{transferConsent:'fal-temporary-links-v1'}:{})};
 return stores.jobs.begin({...args,verificationPayload:payload,verification:await verificationForCustomer(db,args.userId,payload)});
}

async function seedFirstTester(f){
 const now=Date.now();
 await f.db.prepare('INSERT OR IGNORE INTO rig_sites_identities(site_id,subject_hash,user_id,created_at) VALUES(?,?,?,?)').bind(f.env.RIG_PRODUCTION_SITE_ID,'f'.repeat(64),ALICE,now).run();
 await f.db.prepare("INSERT INTO rig_production_invitation VALUES(1,?,500,?,?,'rig-public-test-v1',1,?,?,?)").bind('a'.repeat(64),now-10,now+86400000,now-20,ALICE,now).run();
 await f.db.prepare("INSERT INTO rig_ledger(event_id,user_id,order_id,delta) VALUES('promo:rig-first-tester-v1',?,NULL,500)").bind(ALICE).run();
}

test('first tester uses the normal private video path with image orientation and a permanent two-attempt ceiling',async()=>{
 const f=await fixture();try{
  await seedFirstTester(f);f.setPrice(.168);const h=await f.service();
  const config=await(await f.call(h,'/api/video-config')).json();assert.deepEqual(config.qualities,['standard','pro']);assert.deepEqual(config.invitationLimits,{version:'first-tester-bounded-v1',maxDurationSeconds:10,remainingAttempts:2,referenceImages:1,orientation:'image'});
  const select={imageId:f.imageId,videoId:f.videoId,quality:'pro',keepSound:false,steadyCamera:false};
  for(let attempt=1;attempt<=2;attempt++){
   const response=await f.call(h,'/api/generation-quotes',select);assert.equal(response.status,201,await response.clone().text());const quote=await response.json();
   const saved=JSON.parse((await f.db.prepare('SELECT input_json FROM rig_generation_quotes WHERE id=?').bind(quote.id).first()).input_json);assert.equal(saved.invitationRender.reservedUsdMicros,1848000);
   const r=await f.call(h,'/api/generations',{quoteId:quote.id,idempotencyKey:'bounded-'+attempt});assert.equal(r.status,202,await r.clone().text());const job=await r.json();assert.equal(job.state,'queued');
   const input=f.queueInputs.at(-1);assert.equal(input.body.character_orientation,'image');assert.equal(input.body.elements,undefined);assert.equal(input.headers['x-fal-no-retry'],'1');assert.equal(input.headers['x-app-fal-disable-fallback'],'true');
   const finished=await f.call(h,'/api/generations/'+job.id);assert.equal((await finished.json()).state,'completed');assert.equal((await f.call(h,'/api/generations/'+job.id+'/video')).status,200);
  }
  assert.equal(f.stats().dispatches,2);assert.equal((await(await f.call(h,'/api/video-config')).json()).invitationLimits.remainingAttempts,0);
  const stopped=await f.call(h,'/api/generation-quotes',select);assert.equal(stopped.status,400);assert.equal(f.stats().dispatches,2);
 }finally{await f.mf.dispose()}
});

test('customer login, quote approval and funded credit alone cannot reserve or dispatch a video without fresh passkey proof',async()=>{
 const f=await fixture();try{
  await seedFirstTester(f);const h=await f.service(),selection={imageId:f.imageId,videoId:f.videoId,quality:'pro',keepSound:false,steadyCamera:false};
  const q=await(await f.call(h,'/api/generation-quotes',selection)).json(),payload={quoteId:q.id,idempotencyKey:'customer-raw-proof'};
  const raw=data=>h(new Request(SITE+'/api/generations',{method:'POST',headers:{origin:SITE,'content-type':'application/json'},body:JSON.stringify(data)}));
  let response=await raw(payload);assert.equal(response.status,428);assert.equal((await response.json()).code,'security_setup_required');
  assert.equal(await f.balance(),500);assert.equal(f.providerUploads(),0);assert.equal(f.stats().dispatches,0);
  const verification=await verificationForCustomer(f.db,ALICE,payload,Date.now(),{env:f.env});
  response=await raw(payload);assert.equal(response.status,428);assert.equal((await response.json()).code,'step_up_required');
  response=await raw({...payload,idempotencyKey:'changed-operation',verification});assert.equal(response.status,428);assert.equal(await f.balance(),500);
  response=await raw({...payload,verification});assert.equal(response.status,202,await response.clone().text());const job=await response.json();assert.equal(job.state,'queued');assert.equal(f.stats().dispatches,1);
  const replay=await raw({...payload,verification});assert.equal(replay.status,200);assert.equal((await replay.json()).id,job.id);assert.equal(f.stats().dispatches,1);
 }finally{await f.mf.dispose()}
});

test('first tester rejects extra identity, price increases and expensive modes before provider work',async()=>{
 const f=await fixture();try{
  await seedFirstTester(f);const h=await f.service();const select={imageId:f.imageId,videoId:f.videoId,quality:'pro',keepSound:false,steadyCamera:false};
  const faceId=await f.source('image');assert.equal((await f.call(h,'/api/generation-quotes',{...select,faceId})).status,400);
  assert.equal((await f.call(h,'/api/generation-quotes',{...select,quality:'edit-standard',transferPolicy:'fal-temporary-links-v1'})).status,400);
  f.setPrice(.169);assert.equal((await f.call(h,'/api/generation-quotes',select)).status,503);
  assert.equal(f.stats().dispatches,0);assert.equal(f.providerUploads(),0);assert.equal(await f.balance(),500);
  f.setPrice(.168);const q=await(await f.call(h,'/api/generation-quotes',select)).json();f.setPriceDuringUpload(.169);
  const r=await f.call(h,'/api/generations',{quoteId:q.id,idempotencyKey:'price-changed-during-preparation'});assert.equal((await r.json()).state,'failed');assert.equal(f.stats().dispatches,0);assert.equal(await f.balance(),500);
  assert.equal((await(await f.call(h,'/api/video-config')).json()).invitationLimits.remainingAttempts,1);
 }finally{await f.mf.dispose()}
});

test('first tester refunds, new paid credits and UTC rollover never reopen its maximum purchase quantity',async()=>{
 const f=await fixture();try{
  await seedFirstTester(f);const context=await createProductionGenerationContext(f.env),stores=createD1GenerationStores(f.db,{mode:'live',dispatchMode:'paid',productionContext:context});
  const args={userId:ALICE,model:'fal-ai/kling-video/v3/pro/motion-control',priceCents:125,pricingVersion:'bounded',durationSeconds:4,input:{data:{quality:'pro',faceId:null,angleIds:[]},refs:[{id:f.imageId,kind:'image',sha256:'a'.repeat(64)},{id:f.videoId,kind:'video',sha256:'b'.repeat(64)}],providerEstimateUsdMicros:400000}};
  for(let n=0;n<3;n++){
   const made=await stores.quotes.create(args),quote=await stores.quotes.getOwned(ALICE,made.id),started=await beginCustomer(f.db,stores,{userId:ALICE,quoteId:made.id,idempotencyKey:'permanent-'+n,quote});assert.equal(started.kind,'created');
   assert.equal(await stores.jobs.admitProviderWork(ALICE,started.job.id),n<2);await stores.jobs.markPreparationFailed(ALICE,started.job.id);assert.equal(await f.balance(),n===2?1000:500);
   await f.db.prepare("UPDATE rig_generation_costs SET budget_day='2000-01-01'").run();
   if(n===1)await seedVerifiedPaidCredit(f.db,ALICE,500);
   if(n===2)assert.equal((await f.db.prepare('SELECT COUNT(*) n FROM rig_generation_costs').first()).n,2);
  }
 }finally{await f.mf.dispose()}
});

test('bounded tester cannot be sold extra credit that its immutable attempt limit would block',async()=>{
 const f=await fixture();try{
  await seedFirstTester(f);let calls=0;
  const payments=createProductionPayment({...testCheckoutFunding,transport:async()=>{calls++;throw Error('Must not create a payment')}});
  const request=new Request(SITE+'/api/payments/create',{method:'POST',headers:{origin:SITE,'content-type':'application/json'},body:JSON.stringify({packageId:'five',requestId:crypto.randomUUID()})});
  assert.equal((await payments.user(request,f.env,ALICE)).status,409);assert.equal(calls,0);
  assert.equal((await f.db.prepare('SELECT COUNT(*) n FROM rig_orders').first()).n,0);assert.equal(await f.balance(),500);
 }finally{await f.mf.dispose()}
});

test('fresh paid wallet: verified purchase, owned quote, one reserve, private result and isolated test balance',async()=>{
 const f=await fixture();try{
  const h=await f.service(),select={imageId:f.imageId,videoId:f.videoId,quality:'pro',keepSound:false,steadyCamera:false};
  let r=await f.call(h,'/api/video-config');assert.equal(r.status,200);assert.deepEqual(await r.json(),{enabled:true,funding:'credits',mode:'live',currency:'EUR',qualities:['standard','pro','edit-standard']});
  r=await f.call(h,'/api/estimate/fal?quality=pro&duration=4');assert.equal(r.status,200);const estimate=await r.json();assert.equal(estimate.customerProposal.priceCents,125);assert.equal(estimate.customerProposal.testOnly,false);assert.equal(estimate.providerEstimate,undefined);assert.doesNotMatch(JSON.stringify(estimate),/USD|usdMicros|providerEstimate|profitSnapshot|marginCents|providerVat/);
  const before=f.stats();r=await h(new Request(SITE+'/api/assets',{method:'POST',headers:{origin:SITE,'content-type':'image/jpeg','x-rig-asset-kind':'image'},body:new Uint8Array(64)}));assert.equal(r.status,402);assert.equal(f.stats().mediaCalls,before.mediaCalls);
  assert.equal((await f.call(h,'/api/generation-quotes',select)).status,400);assert.equal(await f.balance(),0);
  await f.fund();assert.equal(await f.balance(),500);assert.equal((await f.db.prepare('SELECT COUNT(*) n FROM rig_ledger').first()).n,1);
  const bob=await f.service(BOB);assert.equal((await f.call(bob,'/api/generation-quotes',select)).status,400);
  r=await f.call(h,'/api/generation-quotes',select);assert.equal(r.status,201,await r.clone().text());const quote=await r.json();assert.equal(quote.priceCents,125);assert.equal(quote.providerEstimateUsdMicros,undefined);assert.doesNotMatch(JSON.stringify(quote),/USD|usdMicros|providerEstimate|profitSnapshot|marginCents|providerVat/);
  const submission={quoteId:quote.id,idempotencyKey:'paid-generation-001'};
  const results=await Promise.all([f.call(h,'/api/generations',submission),f.call(h,'/api/generations',submission)]);assert.ok(results.every(x=>[200,202,503].includes(x.status)));const accepted=results.find(x=>x.status===202);assert.ok(accepted,await Promise.all(results.map(x=>x.clone().text())));const job=await accepted.json();
  assert.equal(f.stats().dispatches,1);assert.equal(await f.balance(),375);assert.equal((await f.call(h,'/api/generations',submission)).status,200);assert.equal(f.stats().dispatches,1);
  await f.db.prepare('INSERT INTO rig_frozen_accounts(user_id,reason) VALUES(?,?)').bind(ALICE,'test freeze after dispatch').run();
  r=await f.call(h,'/api/generations/'+job.id);assert.equal(r.status,200,await r.clone().text());assert.equal((await r.json()).state,'completed');
  r=await f.call(h,'/api/generations/'+job.id+'/video');assert.equal(r.status,200);assert.ok((await r.arrayBuffer()).byteLength>1000);
  assert.equal((await f.call(bob,'/api/generations/'+job.id)).status,404);assert.equal((await f.call(bob,'/api/generations/'+job.id+'/video')).status,404);
  assert.equal((await f.db.prepare("SELECT COUNT(*) n FROM rig_ledger WHERE event_id LIKE 'reserve:%'").first()).n,1);assert.equal((await f.db.prepare("SELECT COUNT(*) n FROM rig_ledger WHERE event_id LIKE 'settle:%'").first()).n,1);
  assert.equal((await f.legacy.prepare('SELECT SUM(delta) cents FROM rig_ledger WHERE user_id=?').bind(ALICE).first()).cents,1000);
 }finally{await f.mf.dispose()}
});

async function seedClosedCredits(f,grantId=crypto.randomUUID()){
  await f.db.prepare(`INSERT INTO rig_tester_credit_grants VALUES(?,?,'play-closed-20261125',1,?,?,?,500,?,?,?,?)`).bind(grantId,crypto.randomUUID(),f.env.RIG_PRODUCTION_SITE_ID,BOB,ALICE,'a'.repeat(64),crypto.randomUUID(),'b'.repeat(64),Date.now()).run();
  await f.db.prepare('INSERT INTO rig_ledger(event_id,user_id,delta) VALUES(?,?,500)').bind('promo:tester-credit:'+grantId,ALICE).run();
}

for(const resultMode of ['expired result','expired status','unrecognised 422','specific result','detail after status error','subject status after result expiry'])test('a closed tester recovers a Kling '+resultMode+' and receives exactly 200 cents once',async()=>{
 const f=await fixture();
 try{
  const requestId=crypto.randomUUID(),grantId=crypto.randomUUID(),model='fal-ai/kling-video/v3/pro/motion-control';
  await seedClosedCredits(f,grantId);
  const env={...f.env,RIG_PRICE_PRO:'50'};
  const detailed=resultMode==='specific result'||resultMode==='detail after status error';
  const subjectStatus=resultMode==='subject status after result expiry';
  let historyReads=0,historyAvailable=false,queueDown=true;
  const providerFetch=async(url,options)=>{
   const u=new URL(url);
   if(u.origin==='https://queue.fal.run'){
    if(options.method==='POST'){
     await f.provider(url,options);
     return Response.json({request_id:requestId});
    }
    if(queueDown)return new Response(null,{status:503});
    if(u.pathname.endsWith('/status') && resultMode!=='expired status'){
     const status={request_id:requestId,status:'COMPLETED'};
     if(resultMode==='detail after status error')status.error='Validation failed';
     if(subjectStatus){
      status.error_type='bad_request';
      status.error='Image recognition failed. Please make sure your image meets the requirements. Error: No complete upper body detected in the image; ensure the upper body is clearly visible.';
     }
     return Response.json(status);
    }
    if(detailed)return Response.json({request_id:requestId,detail:[{type:'video_duration_too_long',loc:['body','video_url'],msg:'Too long: https://private.invalid/token',input:'private-input-and-prompt'}]},{status:422});
    if(resultMode==='unrecognised 422')return Response.json({detail:'Unknown validation reason'},{status:422});
    return Response.json({detail:'Not found'},{status:404});
   }
   if(u.origin==='https://api.fal.ai' && u.pathname==='/v1/models/requests/by-endpoint'){
    historyReads++;
    if(!historyAvailable)return new Response(null,{status:403});
    assert.equal(u.searchParams.get('request_id'),requestId);assert.equal(u.searchParams.get('endpoint_id'),model);
    return Response.json({has_more:false,next_cursor:null,items:[{request_id:requestId,endpoint_id:model,status_code:422,sent_at:'2025-01-01T10:00:00Z',started_at:'2025-01-01T10:00:01Z',ended_at:'2025-01-01T10:00:02Z'}]});
   }
   return f.provider(url,options);
  };
  const h=await createProductionVideoService(env,{trustedUserId:ALICE,providerFetch,priceFetch:f.priceFetch});
  const quote=await (await f.call(h,'/api/generation-quotes',{imageId:f.imageId,videoId:f.videoId,quality:'pro'})).json();
  assert.equal(quote.priceCents,200);
  const submitted=await f.call(h,'/api/generations',{quoteId:quote.id,idempotencyKey:'tester-motion-activity'});
  assert.equal(submitted.status,202,await submitted.clone().text());
  const job=await submitted.json(),path='/api/generations/'+job.id;
  assert.equal(job.state,'queued');assert.equal(await f.balance(),300);
  assert.equal((await f.call(await f.service(BOB),path)).status,404);
  assert.equal(historyReads,0);
  assert.equal((await f.call(h,path)).status,503);
  assert.equal(historyReads,0);assert.equal(await f.balance(),300);
  queueDown=false;
  if(!detailed&&!subjectStatus){
   assert.equal((await f.call(h,path)).status,503);
   assert.equal(await f.balance(),300);
   historyAvailable=true;
  }
  const polls=await Promise.all([f.call(h,path),f.call(h,path)]);
  const outcomes=await Promise.all(polls.map(response=>response.json()));
  const terminal=outcomes.find(outcome=>outcome.state==='failed');
  assert.equal(terminal.id,job.id);assert.equal(terminal.priceCents,200);assert.equal(terminal.currency,'EUR');
  if(subjectStatus){
   assert.equal(terminal.failureCode,'provider_subject_not_detected');
   assert.match(terminal.failureReason.en,/person in your reference photo/);
  }else{
   assert.equal(terminal.failureCode,detailed?'provider_video_too_long':'provider_input_rejected');
   assert.match(terminal.failureReason.en,detailed?/clip is too long/:/No further details/);
  }
  assert.equal(typeof terminal.failureReason.fr,'string');assert.doesNotMatch(JSON.stringify(terminal),/private.invalid|private-input-and-prompt/);assert.equal(terminal.refundConfirmed,true);
  assert.ok(outcomes.every(outcome=>outcome.state==='failed' || outcome.state==='processing'));
  assert.equal(await f.balance(),500);
  assert.deepEqual(await (await f.call(h,path)).json(),terminal);
  assert.deepEqual(await (await f.call(h,'/api/generations/recent')).json(),{job:terminal});
  const ledger=await f.db.prepare(`SELECT event_id,delta FROM rig_ledger WHERE user_id=? AND event_id IN (?,?,?) ORDER BY event_id`).bind(ALICE,'release:'+job.id,'reserve:'+job.id,'settle:'+job.id).all();
  assert.deepEqual(ledger.results,[{event_id:'release:'+job.id,delta:200},{event_id:'reserve:'+job.id,delta:-200}]);
  assert.equal(historyReads,detailed||subjectStatus?0:2);assert.equal(f.stats().dispatches,1);
  assert.equal((await f.db.prepare('SELECT count(*) n FROM rig_generation_costs WHERE job_id=?').bind(job.id).first()).n,1);
 }finally{await f.mf.dispose()}
});

test('a funded wallet cannot prepare unlimited media: cumulative quota stops work without a wallet debit or Fal generation',async()=>{
 const f=await fixture();try{
  await seedVerifiedPaidCredit(f.db,ALICE,500);
  const h=await f.service(),before=f.stats();
  // Absent length is conservatively charged at 16 MiB, giving eight attempts
  // under the 128 MiB allowance, even though these fixture images are small.
  for(let i=0;i<8;i++){
   const r=await h(new Request(SITE+'/api/assets',{method:'POST',headers:{origin:SITE,'content-type':'image/jpeg','x-rig-asset-kind':'image'},body:f.image.slice()}));
   assert.equal(r.status,201,await r.clone().text());
   // Advance only the burst limiter's fixture window; the persisted daily
   // quota must still stop attempts made across otherwise quiet minutes.
   await f.db.prepare('UPDATE rig_rate_limits SET window_start=0').run();
  }
  const denied=await h(new Request(SITE+'/api/assets',{method:'POST',headers:{origin:SITE,'content-type':'image/jpeg','x-rig-asset-kind':'image'},body:f.image.slice()}));
  assert.equal(denied.status,429);assert.equal(f.stats().mediaCalls-before.mediaCalls,8);assert.equal(f.stats().dispatches,0);assert.equal(await f.balance(),500);
 }finally{await f.mf.dispose();}
});

test('production capability cannot be forged or moved to test storage; live release requires exact durable reservation',async()=>{
 const f=await fixture();try{
  const context=await createProductionGenerationContext(f.env);assert.ok(context);assert.ok(isProductionGenerationContext(context,{db:f.db}));assert.equal(isProductionGenerationContext({...context}),false);
  assert.throws(()=>createD1GenerationStores(f.db,{mode:'live',dispatchMode:'paid'}));assert.throws(()=>createD1GenerationStores(f.db,{mode:'live',dispatchMode:'paid',productionContext:{...context}}));assert.throws(()=>createD1GenerationStores(f.legacy,{mode:'live',dispatchMode:'paid',productionContext:context}));assert.throws(()=>createDurableMediaLease(f.db,{mode:'live'}));
  const lease=createDurableMediaLease(f.db,{mode:'live',productionContext:context}),claim=await lease.acquire(ALICE);assert.equal(claim.state,'acquired');assert.equal((await lease.acquire(BOB)).state,'busy');await lease.complete(claim.token,'settled');
  assert.equal((await f.legacy.prepare('SELECT COUNT(*) n FROM rig_media_work_lock').first()).n,0);
  await f.fund();const stores=createD1GenerationStores(f.db,{mode:'live',dispatchMode:'paid',productionContext:context}),q=await stores.quotes.create({...quoteArgs,userId:ALICE}),quote=await stores.quotes.getOwned(ALICE,q.id);
  const first=await beginCustomer(f.db,stores,{userId:ALICE,quoteId:q.id,idempotencyKey:'prepare-refund',quote});assert.equal(first.kind,'created');assert.equal(await f.balance(),400);
  await stores.jobs.markPreparationFailed(ALICE,first.job.id);await stores.jobs.markPreparationFailed(ALICE,first.job.id);assert.equal(await f.balance(),500);assert.equal(await stores.jobs.confirmFailureRefund(ALICE,first.job.id),true);assert.equal(await stores.jobs.confirmFailureRefund(BOB,first.job.id),false);
  const q2=await stores.quotes.create({...quoteArgs,userId:ALICE}),quote2=await stores.quotes.getOwned(ALICE,q2.id),second=await beginCustomer(f.db,stores,{userId:ALICE,quoteId:q2.id,idempotencyKey:'provider-refund',quote:quote2});assert.equal(second.kind,'created');assert.equal(await stores.jobs.authorizeDispatch(ALICE,second.job.id),true);assert.equal(await stores.jobs.authorizeDispatch(ALICE,second.job.id),false);await stores.jobs.markSubmitted(ALICE,second.job.id,'known-request');
  const poll=await stores.jobs.claimPoll(ALICE,second.job.id);assert.equal(poll.kind,'acquired');await stores.jobs.markProviderFailed(ALICE,second.job.id,'known-request',poll.token);assert.equal(await f.balance(),500);assert.equal(await stores.jobs.confirmFailureRefund(ALICE,second.job.id,'known-request'),true);
  const q3=await stores.quotes.create({...quoteArgs,userId:ALICE}),quote3=await stores.quotes.getOwned(ALICE,q3.id),unknown=await beginCustomer(f.db,stores,{userId:ALICE,quoteId:q3.id,idempotencyKey:'unknown-held',quote:quote3});await stores.jobs.authorizeDispatch(ALICE,unknown.job.id);await stores.jobs.markUnknown(ALICE,unknown.job.id);assert.equal(await f.balance(),400);await assert.rejects(stores.jobs.markPreparationFailed(ALICE,unknown.job.id));assert.equal(await stores.jobs.confirmFailureRefund(ALICE,unknown.job.id),false);assert.equal(await f.balance(),400);
 }finally{await f.mf.dispose()}
});

test('production feature off, wrong tenant and explicit test DB cannot prepare or spend purchased credits',async()=>{
 const f=await fixture();try{
  for(const extra of [{RIG_PRODUCTION_VIDEO_ENABLED:'no'},{PRODUCTION_DB:f.legacy},{RIG_PRODUCTION_SITE_ORIGIN:'https://attacker.example'}]){const h=await f.service(ALICE,extra);assert.equal((await f.call(h,'/api/video-config')).status,503);assert.equal((await f.call(h,'/api/generations',{quoteId:'q',idempotencyKey:'k'})).status,503)}
  assert.deepEqual(f.stats(),{mediaCalls:0,dispatches:0});assert.equal(await f.balance(),0);
 }finally{await f.mf.dispose()}
});

const temporaryEdit={quality:'edit-standard',prompt:'Replace only the person with my identity. Keep the outdoor scene and source camera.',keepSound:true,steadyCamera:false,transferPolicy:'fal-temporary-links-v1'};
const recastFlags={RIG_EDIT_ENABLED:'no',RIG_OWNER_EDIT_VALIDATION_ENABLED:'no',RIG_OWNER_RECAST_VALIDATION_ENABLED:'yes',RIG_PRICE_RECAST:'30'};
const recastSelection={...temporaryEdit,quality:'human-recast',prompt:'Replace the person with reference 1.'};
test('Recast is a separate default-off owner capability, never a customer flag, stale context or O3 fallback',async()=>{
 const f=await fixture({owner:true,recastVideoDuration:6});try{
  for(const patch of [{RIG_OWNER_RECAST_VALIDATION_ENABLED:undefined},{RIG_OWNER_RECAST_VALIDATION_ENABLED:'no'},{RIG_OWNER_RECAST_VALIDATION_ENABLED:true},{RIG_PRICE_RECAST:undefined},{RIG_PRICE_RECAST:'0'},{RIG_PRICE_RECAST:30}]){
   const h=await f.service(ALICE,{...recastFlags,...patch});assert.deepEqual((await(await f.call(h,'/api/video-config')).json()).qualities,['standard','pro']);assert.equal((await f.call(h,'/api/estimate/fal?quality=human-recast&duration=6')).status,400);
  }
  const owner=await f.service(ALICE,recastFlags);assert.deepEqual((await(await f.call(owner,'/api/video-config')).json()).qualities,['standard','pro','human-recast']);
  for(const user of [BOB]){
   const customer=await f.service(user,recastFlags);assert.deepEqual((await(await customer(new Request(SITE+'/api/video-config',{headers:{'x-rig-user':ALICE,'x-rig-owner':'yes'}}))).json()).qualities,['standard','pro']);
   assert.equal((await f.call(customer,'/api/generation-quotes',{...recastSelection,imageId:f.imageId,videoId:f.videoId,funding:'owner-provider',ownerId:ALICE,RIG_OWNER_RECAST_VALIDATION_ENABLED:'yes'})).status,503);
  }
  const context=await createProductionGenerationContext({...f.env,...recastFlags});
  const forged=await createProductionVideoService({...f.env,...recastFlags},{trustedUserId:ALICE,productionContext:{...context}});assert.equal((await f.call(forged,'/api/video-config')).status,503);
  for(const [env,capability] of [[{...f.env,...recastFlags,RIG_OWNER_RECAST_VALIDATION_ENABLED:'no'},context],[{...f.env,...recastFlags},await createProductionGenerationContext({...f.env,...recastFlags,RIG_OWNER_RECAST_VALIDATION_ENABLED:'no'})]]){
   const h=await createProductionVideoService(env,{trustedUserId:ALICE,productionContext:capability});assert.deepEqual((await(await f.call(h,'/api/video-config')).json()).qualities,['standard','pro']);
  }
  const changedPin=await createProductionVideoService({...f.env,...recastFlags,RIG_PRODUCTION_OWNER_USER_ID:BOB},{trustedUserId:ALICE,productionContext:context});assert.deepEqual((await(await f.call(changedPin,'/api/video-config')).json()).qualities,['standard','pro']);
  for(const seconds of ['4.999','15.001','30'])assert.equal((await f.call(owner,'/api/estimate/fal?quality=human-recast&duration='+seconds)).status,400);
  assert.deepEqual(f.stats(),{mediaCalls:0,dispatches:0});assert.equal(await f.balance(),0);
 }finally{await f.mf.dispose()}
});
test('1080P Recast prices six seconds at USD2.70 and keeps normal consent, passkey, one dispatch and recovery after disabling it',async()=>{
 const f=await fixture({owner:true,recastVideoDuration:6});try{
  const env={...f.env,...recastFlags},h=await f.service(ALICE,recastFlags),selection={...recastSelection,imageId:f.imageId,videoId:f.videoId};
  let response=await f.call(h,'/api/estimate/fal?quality=human-recast&duration=6');assert.equal(response.status,200);assert.equal((await response.json()).providerEstimate.usdMicros,2700000);
  response=await f.call(h,'/api/generation-quotes',selection);assert.equal(response.status,201,await response.clone().text());const q=await response.json();assert.equal(q.quality,'human-recast');assert.equal(q.funding,'owner-provider');assert.equal(q.providerEstimateUsdMicros,2700000);assert.equal(q.durationSeconds,6);assert.equal(q.priceCents,undefined);assert.equal(q.transferConsentRequired,true);
  const stored=await f.db.prepare('SELECT model,input_json FROM rig_generation_quotes WHERE id=?').bind(q.id).first();assert.equal(stored.model,'minimax/h3-max/recast');assert.deepEqual(JSON.parse(stored.input_json).providerSettings,{resolution:'1080P',enhance_realism:true,enable_safety_checker:true});
  const context=await createProductionGenerationContext(env),approvals=createChatgptApprovals(f.db,{mode:'live',productionContext:context}),approval=await approvals.issue(ALICE,{quoteId:q.id});assert.ok(approval);
  const submit={quoteId:q.id,idempotencyKey:approval.idempotencyKey,transferConsent:'fal-temporary-links-v1'},raw=data=>h(new Request(SITE+'/api/generations',{method:'POST',headers:{origin:SITE,'content-type':'application/json'},body:JSON.stringify(data)}));
  assert.equal((await raw({quoteId:q.id,idempotencyKey:submit.idempotencyKey})).status,400);response=await raw(submit);assert.equal(response.status,428);assert.equal((await response.json()).code,'step_up_required');assert.equal(f.stats().dispatches,0);assert.equal((await f.db.prepare('SELECT COUNT(*) n FROM rig_owner_provider_usage').first()).n,0);
  assert.ok(await approvals.consume(ALICE,{quoteId:q.id,approvalToken:approval.approvalToken}));const verification=await verificationFor(f.db,ALICE,'owner-generation',submit,Date.now(),{env});
  response=await raw({...submit,verification});assert.equal(response.status,202,await response.clone().text());const job=await response.json();assert.equal(f.stats().dispatches,1);
  const paused=await f.service(ALICE,{...recastFlags,RIG_OWNER_RECAST_VALIDATION_ENABLED:'no'});assert.deepEqual((await(await f.call(paused,'/api/video-config')).json()).qualities,['standard','pro']);
  assert.equal((await f.call(paused,'/api/generation-quotes',selection)).status,503);response=await f.call(paused,'/api/generations/'+job.id);assert.equal(response.status,200,await response.clone().text());const completed=await response.json();assert.equal(completed.state,'completed');assert.equal((await f.call(paused,completed.videoPath)).status,200);assert.equal((await f.call(paused,'/api/generations',submit)).status,200);assert.equal(f.stats().dispatches,1);
  const usage=await f.db.prepare('SELECT state,estimated_usd_micros FROM rig_owner_provider_usage WHERE job_id=?').bind(job.id).first();assert.deepEqual(usage,{state:'completed',estimated_usd_micros:2700000});
  await f.db.prepare("UPDATE rig_finance_policy SET daily_provider_limit_usd_micros=4000000,version='recast-budget-fixture' WHERE id=1").run();
  const next=await f.call(h,'/api/generation-quotes',selection);assert.equal(next.status,409,await next.clone().text());
  assert.equal((await next.json()).code,'generation_capacity');assert.equal(f.stats().dispatches,1);
  assert.equal((await f.db.prepare('SELECT COUNT(*) n FROM rig_generation_quotes').first()).n,1);
  assert.equal((await f.db.prepare('SELECT COUNT(*) n FROM rig_owner_provider_usage').first()).n,1);
  assert.equal(await f.balance(),0);assert.equal((await f.db.prepare('SELECT COUNT(*) n FROM rig_ledger').first()).n,0);
 }finally{await f.mf.dispose()}
});
test('a Recast reference rejection finalizes the existing owner job and returns a photo error',async()=>{
 const f=await fixture({owner:true,pairInputs:true,windowScene:true});try{
  const handler=await f.service(ALICE,recastFlags);
  const selection={...recastSelection,imageId:f.imageId,videoId:f.videoId};
  const quote=await f.call(handler,'/api/generation-quotes',selection);
  assert.equal(quote.status,201,await quote.clone().text());
  const quoteId=(await quote.json()).id;
  const preapproved=await f.call(handler,'/api/generation-quotes',selection);
  assert.equal(preapproved.status,201);
  const savedQuote=(await preapproved.json()).id;
  const submit={quoteId,idempotencyKey:'recast-reference-rejected',transferConsent:'fal-temporary-links-v1'};
  const submission=await f.call(handler,'/api/generations',submit);
  assert.equal(submission.status,202,await submission.clone().text());
  const accepted=await submission.json(),path='/api/generations/'+accepted.id;
  f.setOutcome('recast-reference-rejected');
  const status=await f.call(handler,path);
  assert.equal(status.status,200,await status.clone().text());
  const failed=await status.json();
  assert.equal(failed.state,'failed');
  assert.equal(failed.failureCode,'provider_subject_not_detected');
  assert.equal(failed.finalizationConfirmed,true);
  assert.match(failed.error,/herkende geen persoon op je referentiefoto/);
  assert.deepEqual(await (await f.call(handler,path)).json(),failed);
  assert.equal((await f.db.prepare('SELECT state FROM rig_owner_provider_usage WHERE job_id=?').bind(accepted.id).first()).state,'failed');
  // A stale offer and a fresh request both honour the verified earlier refusal,
  // while replaying the old confirmation recovers its existing terminal job.
  const again=await f.call(handler,'/api/generation-quotes',selection);
  assert.equal(again.status,400);
  assert.equal((await again.json()).code,'reference_photo_previously_rejected');
  const stale=await f.call(handler,'/api/generations',{...submit,quoteId:savedQuote,idempotencyKey:'recast-retry-before-refusal'});
  assert.equal(stale.status,409);
  assert.equal((await stale.json()).generationStarted,false);
  assert.equal((await (await f.call(handler,'/api/generations',submit)).json()).id,accepted.id);
  assert.equal((await f.db.prepare('SELECT COUNT(*) n FROM rig_owner_provider_usage').first()).n,1);
  // The normal two-file route can still use another eligible model for these
  // exact same files, including when the video is picked first.
  const planner=await f.service(ALICE,{...recastFlags,RIG_EDIT_ENABLED:'yes',RIG_PROMPT_EDIT_ENABLED:'yes',RIG_REFERENCE_PAIR_ENABLED:'yes',RIG_CLOSED_VIDEO_MAX_CENTS:'1200'});
  const repriced=await f.call(planner,'/api/generation-quotes',{quality:REFERENCE_PAIR,
    sources:[{kind:'video',id:f.videoId},{kind:'image',id:f.imageId}],durationSeconds:13,
    prompt:'Replace the person in the video with me.',transferPolicy:'fal-temporary-links-v1'});
  assert.equal(repriced.status,201,await repriced.clone().text());
  assert.equal((await repriced.json()).modelLabel,'Kling 4 Edit');
  // A different prepared photo or another user cannot match this job.
  const stored=JSON.parse((await f.db.prepare('SELECT input_json FROM rig_generation_quotes WHERE id=?').bind(quoteId).first()).input_json);
  const env={...f.env,...recastFlags},context=await createProductionGenerationContext(env);
  const jobs=createD1GenerationStores(f.db,{mode:'live',dispatchMode:'paid',productionContext:context}).jobs;
  assert.equal(await jobs.hasRejectedRecastPair(ALICE,[...stored.refs].reverse()),true);
  assert.equal(await jobs.hasRejectedRecastPair(BOB,stored.refs),false);
  assert.equal(await jobs.hasRejectedRecastPair(ALICE,stored.refs.map(ref=>ref.kind==='image'?{...ref,sha256:'f'.repeat(64)}:ref)),false);
  assert.equal(await jobs.hasRejectedRecastPair(ALICE,stored.refs.map(ref=>ref.kind==='video'?{...ref,sha256:'c'.repeat(64)}:ref)),false);
  await f.db.prepare('UPDATE rig_generation_jobs SET created_at=? WHERE id=?').bind(Date.now()-25*3600000,accepted.id).run();
  assert.equal(await jobs.hasRejectedRecastPair(ALICE,stored.refs),false);

  assert.equal(f.stats().dispatches,1);
  assert.equal((await f.db.prepare('SELECT COUNT(*) n FROM rig_ledger').first()).n,0);
 }finally{await f.mf.dispose()}
});
test('1080P Recast keeps the USD6 cap: thirteen seconds fits and fourteen is refused without another quality or higher limit',async()=>{
 const f=await fixture({owner:true,recastVideoDuration:13});try{
  const h=await f.service(ALICE,recastFlags);
  let r=await f.call(h,'/api/estimate/fal?quality=human-recast&duration=13');assert.equal(r.status,200);const estimate=await r.json();assert.equal(estimate.providerEstimate.usdMicros,5850000);assert.equal(estimate.providerEstimate.rateUsdMicrosPerSecond,450000);
  r=await f.call(h,'/api/generation-quotes',{...recastSelection,imageId:f.imageId,videoId:f.videoId});assert.equal(r.status,201,await r.clone().text());const q=await r.json();assert.equal(q.providerEstimateUsdMicros,5850000);assert.equal(JSON.parse((await f.db.prepare('SELECT input_json FROM rig_generation_quotes WHERE id=?').bind(q.id).first()).input_json).providerSettings.resolution,'1080P');
  for(const duration of ['13.001','14','15']){r=await f.call(h,'/api/estimate/fal?quality=human-recast&duration='+duration);assert.equal(r.status,400);const denied=await r.json();assert.equal(denied.code,'provider_limit_exceeded');assert.match(denied.error,/Fal-limiet.*korter/);}
  assert.ok(f.priceReads().every(quality=>quality==='human-recast'));assert.equal(f.env.RIG_CLOSED_VIDEO_MAX_USD_MICROS,'6000000');assert.equal(f.stats().dispatches,0);assert.equal(await f.balance(),0);assert.equal((await f.db.prepare('SELECT COUNT(*) n FROM rig_owner_provider_usage').first()).n,0);
 }finally{await f.mf.dispose()}
 const over=await fixture({owner:true,recastVideoDuration:14});try{
  const h=await over.service(ALICE,recastFlags),r=await over.call(h,'/api/generation-quotes',{...recastSelection,imageId:over.imageId,videoId:over.videoId});assert.equal(r.status,503);assert.equal((await over.db.prepare('SELECT COUNT(*) n FROM rig_generation_quotes').first()).n,0);assert.equal(over.stats().dispatches,0);
 }finally{await over.mf.dispose()}
});
test('Recast never treats generic units as seconds, exceeds the provider cap, or extends a too-short verified source to five seconds',async()=>{
 const f=await fixture({owner:true,recastVideoDuration:6});try{
  const selection={...recastSelection,imageId:f.imageId,videoId:f.videoId};
  const capped=await f.service(ALICE,{...recastFlags,RIG_CLOSED_VIDEO_MAX_USD_MICROS:'1000000'}),denied=await f.call(capped,'/api/estimate/fal?quality=human-recast&duration=6');assert.equal(denied.status,400);assert.match((await denied.json()).error,/korter/);assert.equal((await f.call(capped,'/api/generation-quotes',selection)).status,503);
  f.setRecastPricing({provider:'fal',currency:'USD',unit:'units',prices:{'human-recast':.05}});const h=await f.service(ALICE,recastFlags);assert.equal((await f.call(h,'/api/estimate/fal?quality=human-recast&duration=6')).status,503);assert.equal((await f.call(h,'/api/generation-quotes',selection)).status,503);assert.equal(f.stats().dispatches,0);assert.equal(await f.balance(),0);
 }finally{await f.mf.dispose()}
 const short=await fixture({owner:true,recastVideoDuration:4.99});try{
  const h=await short.service(ALICE,recastFlags),r=await short.call(h,'/api/generation-quotes',{...recastSelection,imageId:short.imageId,videoId:short.videoId});assert.equal(r.status,400);assert.equal(short.stats().dispatches,0);assert.equal((await short.db.prepare('SELECT COUNT(*) n FROM rig_generation_quotes').first()).n,0);
 }finally{await short.mf.dispose()}
});
test('private Edit validation requires the exact pinned production owner and an explicit server switch',async()=>{
 const f=await fixture({owner:true,editVideo:true});try{
  const selection={...temporaryEdit,imageId:f.imageId,videoId:f.videoId};
  for(const flag of [undefined,'no','true',true]){
   const h=await f.service(ALICE,{RIG_EDIT_ENABLED:'no',RIG_OWNER_EDIT_VALIDATION_ENABLED:flag});
   assert.deepEqual((await(await f.call(h,'/api/video-config')).json()).qualities,['standard','pro']);
   assert.equal((await f.call(h,'/api/estimate/fal?quality=edit-standard&duration=5')).status,400);
   assert.equal((await f.call(h,'/api/generation-quotes',selection)).status,503);
  }
  const flags={RIG_EDIT_ENABLED:'no',RIG_OWNER_EDIT_VALIDATION_ENABLED:'yes'};
  const owner=await f.service(ALICE,flags);assert.deepEqual((await(await f.call(owner,'/api/video-config')).json()).qualities,['standard','pro','edit-standard']);
  for(const [user,extra] of [[BOB,{}],[ALICE,{RIG_PRODUCTION_OWNER_USER_ID:BOB}]]){
   const customer=await f.service(user,{...flags,...extra});
   const forged=new Request(SITE+'/api/video-config',{headers:{'x-rig-user':ALICE,'x-rig-owner':'true'}});
   const config=await(await customer(forged)).json();assert.equal(config.funding,'credits');assert.deepEqual(config.qualities,['standard','pro']);
   assert.equal((await f.call(customer,'/api/estimate/fal?quality=edit-standard&duration=5')).status,400);
   assert.equal((await f.call(customer,'/api/generation-quotes',{...selection,ownerId:ALICE,funding:'owner-provider',RIG_OWNER_EDIT_VALIDATION_ENABLED:'yes'})).status,503);
  }
  const context=await createProductionGenerationContext({...f.env,...flags});
  const forged=await createProductionVideoService({...f.env,...flags},{trustedUserId:ALICE,productionContext:{...context}});
  assert.equal((await f.call(forged,'/api/video-config')).status,503);
  // A private switch supplied outside the validated immutable context is not
  // enough either, even when the caller supplies the correct owner UUID.
  const noValidationContext=await createProductionGenerationContext({...f.env,RIG_EDIT_ENABLED:'no'});
  const mismatch=await createProductionVideoService({...f.env,...flags},{trustedUserId:ALICE,productionContext:noValidationContext});
  assert.deepEqual((await(await f.call(mismatch,'/api/video-config')).json()).qualities,['standard','pro']);
  // A public reduction must win over a previously created capability, and a
  // newer server flag cannot enable a capability which did not allow it.
  for(const [contextFlag,currentFlag] of [['yes','no'],['no','yes']]){
   const stale=await createProductionGenerationContext({...f.env,RIG_EDIT_ENABLED:contextFlag,RIG_OWNER_EDIT_VALIDATION_ENABLED:'yes'});
   const customer=await createProductionVideoService({...f.env,...flags,RIG_EDIT_ENABLED:currentFlag},{trustedUserId:BOB,productionContext:stale});
   assert.deepEqual((await(await f.call(customer,'/api/video-config')).json()).qualities,['standard','pro']);
   assert.equal((await f.call(customer,'/api/generation-quotes',selection)).status,503);
  }
  const staleOwner=await createProductionGenerationContext(f.env);
  const noOwnerFlagInContext=await createProductionVideoService({...f.env,...flags},{trustedUserId:ALICE,productionContext:staleOwner});
  assert.deepEqual((await(await f.call(noOwnerFlagInContext,'/api/video-config')).json()).qualities,['standard','pro']);
  assert.deepEqual(f.stats(),{mediaCalls:0,dispatches:0});assert.equal(await f.balance(),0);
 }finally{await f.mf.dispose()}
});

test('pausing public Edit blocks new and cached customer requests before spending while Motion and purchased credits remain usable',async()=>{
 const f=await fixture({editVideo:true});try{
  await f.fund();const selection={...temporaryEdit,imageId:f.imageId,videoId:f.videoId},open=await f.service();
  const quoted=await f.call(open,'/api/generation-quotes',selection);assert.equal(quoted.status,201,await quoted.clone().text());const quote=await quoted.json();
  const paused=await f.service(ALICE,{RIG_EDIT_ENABLED:'no',RIG_OWNER_EDIT_VALIDATION_ENABLED:'yes'}),before=f.stats();
  assert.deepEqual(await(await f.call(paused,'/api/video-config')).json(),{enabled:true,funding:'credits',mode:'live',currency:'EUR',qualities:['standard','pro']});
  assert.equal((await f.call(paused,'/api/generation-quotes',selection)).status,503);
  assert.equal((await f.call(paused,'/api/generations',{quoteId:quote.id,idempotencyKey:'cached-customer-edit',transferConsent:'fal-temporary-links-v1'})).status,409);
  assert.deepEqual(f.stats(),before);assert.equal(await f.balance(),500);
  assert.equal((await f.db.prepare('SELECT COUNT(*) n FROM rig_generation_jobs').first()).n,0);
  assert.equal((await f.db.prepare('SELECT COUNT(*) n FROM rig_owner_provider_usage').first()).n,0);
  const estimate=await f.call(paused,'/api/estimate/fal?quality=pro&duration=5');assert.equal(estimate.status,200);assert.equal((await estimate.json()).customerProposal.currency,'EUR');
  const motion=await f.call(paused,'/api/generation-quotes',{imageId:f.imageId,videoId:f.videoId,quality:'pro',keepSound:false,steadyCamera:false});assert.equal(motion.status,201,await motion.clone().text());
  assert.equal(await f.balance(),500);assert.equal(f.stats().dispatches,0);
 }finally{await f.mf.dispose()}
});

test('five-second owner Edit validation keeps the USD price, transfer consent and passkey gate and preserves accepted-job recovery',async()=>{
 const f=await fixture({owner:true,editVideo:true});try{
  const flags={RIG_EDIT_ENABLED:'no',RIG_OWNER_EDIT_VALIDATION_ENABLED:'yes'},env={...f.env,...flags},h=await f.service(ALICE,flags);
  const selection={...temporaryEdit,imageId:f.imageId,videoId:f.videoId};
  const estimate=await f.call(h,'/api/estimate/fal?quality=edit-standard&duration=5');assert.equal(estimate.status,200);assert.equal((await estimate.json()).providerEstimate.usdMicros,700000);
  const quoted=await f.call(h,'/api/generation-quotes',selection);assert.equal(quoted.status,201,await quoted.clone().text());const q=await quoted.json();
  assert.equal(q.funding,'owner-provider');assert.equal(q.providerCurrency,'USD');assert.equal(q.providerEstimateUsdMicros,700000);assert.equal(q.priceCents,undefined);assert.equal(q.currency,undefined);assert.equal(q.transferConsentRequired,true);
  const context=await createProductionGenerationContext(env),approvals=createChatgptApprovals(f.db,{mode:'live',productionContext:context});
  assert.equal(await approvals.issue(BOB,{quoteId:q.id}),null);const approval=await approvals.issue(ALICE,{quoteId:q.id});assert.ok(approval);
  const submit={quoteId:q.id,idempotencyKey:approval.idempotencyKey,transferConsent:'fal-temporary-links-v1'};
  const raw=data=>h(new Request(SITE+'/api/generations',{method:'POST',headers:{origin:SITE,'content-type':'application/json'},body:JSON.stringify(data)}));
  const before=f.stats();let response=await raw({quoteId:q.id,idempotencyKey:submit.idempotencyKey});assert.equal(response.status,400);
  response=await raw(submit);assert.equal(response.status,428);assert.equal((await response.json()).code,'step_up_required');
  assert.deepEqual(f.stats(),before);assert.equal((await f.db.prepare('SELECT COUNT(*) n FROM rig_owner_provider_usage').first()).n,0);assert.equal((await f.db.prepare('SELECT COUNT(*) n FROM rig_generation_jobs').first()).n,0);
  assert.ok(await approvals.consume(ALICE,{quoteId:q.id,approvalToken:approval.approvalToken}));
  const verification=await verificationFor(f.db,ALICE,'owner-generation',submit,Date.now(),{env});
  response=await raw({...submit,verification});assert.equal(response.status,202,await response.clone().text());const job=await response.json();assert.equal(job.funding,'owner-provider');assert.equal(job.providerEstimateUsdMicros,700000);assert.equal(f.stats().dispatches,1);
  const paused=await f.service(ALICE,{RIG_EDIT_ENABLED:'no',RIG_OWNER_EDIT_VALIDATION_ENABLED:'no'});
  assert.deepEqual((await(await f.call(paused,'/api/video-config')).json()).qualities,['standard','pro']);
  response=await f.call(paused,'/api/generations/'+job.id);assert.equal(response.status,200,await response.clone().text());const completed=await response.json();assert.equal(completed.state,'completed');
  assert.equal((await f.call(paused,completed.videoPath)).status,200);assert.equal((await f.call(paused,'/api/generations',submit)).status,200);assert.equal(f.stats().dispatches,1);
  const usage=await f.db.prepare('SELECT state,estimated_usd_micros FROM rig_owner_provider_usage WHERE job_id=?').bind(job.id).first();assert.deepEqual(usage,{state:'completed',estimated_usd_micros:700000});
  assert.equal((await f.db.prepare('SELECT COUNT(*) n FROM rig_ledger').first()).n,0);assert.equal(await f.balance(),0);
 }finally{await f.mf.dispose()}
});

test('owner EUR0: private upload, USD quote, approval, one Fal submission and owned result never touch the EUR ledger',async()=>{
 const f=await fixture({owner:true});try{
  const h=await f.service(),context=await createProductionGenerationContext(f.env),approvals=createChatgptApprovals(f.db,{mode:'live',productionContext:context});
  assert.equal(await f.balance(),0);
  let r=await f.call(h,'/api/video-config');assert.deepEqual(await r.json(),{enabled:true,funding:'owner-provider',mode:'live',providerCurrency:'USD',qualities:['standard','pro','edit-standard']});
  const preview=await(await f.call(h,'/api/estimate/fal?quality=pro&duration=4')).json();assert.equal(preview.funding,'owner-provider');assert.equal(preview.customerProposal,undefined);assert.equal(preview.providerEstimate.usdMicros,400000);assert.equal(f.stats().dispatches,0);
  r=await h(new Request(SITE+'/api/assets',{method:'POST',headers:{origin:SITE,'content-type':'image/jpeg','x-rig-asset-kind':'image'},body:f.image}));assert.equal(r.status,201,await r.clone().text());const uploaded=await r.json();assert.equal(uploaded.kind,'image');
  const selected={imageId:uploaded.id,videoId:f.videoId,quality:'pro',prompt:'Follow the reference movements.',keepSound:false,steadyCamera:false};
  r=await f.call(h,'/api/generation-quotes',selected);assert.equal(r.status,201,await r.clone().text());const q=await r.json();assert.equal(q.funding,'owner-provider');assert.equal(q.providerCurrency,'USD');assert.equal(q.providerEstimateUsdMicros,400000);assert.equal(q.priceCents,undefined);assert.equal(q.currency,undefined);
  assert.equal(await approvals.issue(BOB,{quoteId:q.id}),null);const approval=await approvals.issue(ALICE,{quoteId:q.id});assert.ok(approval);assert.ok(await approvals.consume(ALICE,{quoteId:q.id,approvalToken:approval.approvalToken}));
  const submit={quoteId:q.id,idempotencyKey:approval.idempotencyKey};const responses=await Promise.all([f.call(h,'/api/generations',submit),f.call(h,'/api/generations',submit)]);const accepted=responses.find(x=>x.status===202);assert.ok(accepted,await Promise.all(responses.map(x=>x.clone().text())));const job=await accepted.json();assert.equal(job.funding,'owner-provider');assert.equal(job.priceCents,undefined);assert.equal(job.providerEstimateUsdMicros,400000);
  assert.equal(f.stats().dispatches,1);assert.equal((await f.call(h,'/api/generations',submit)).status,200);assert.equal(f.stats().dispatches,1);
  // Recovery follows the persisted funding even if owner access is revoked.
  const recovery=await f.service(ALICE,{RIG_PRODUCTION_OWNER_USER_ID:BOB});r=await f.call(recovery,'/api/generations/'+job.id);assert.equal(r.status,200,await r.clone().text());const completed=await r.json();assert.equal(completed.state,'completed');assert.equal(completed.funding,'owner-provider');
  const revokedApprovals=createChatgptApprovals(f.db,{mode:'live',productionContext:await createProductionGenerationContext({...f.env,RIG_PRODUCTION_OWNER_USER_ID:BOB})});assert.deepEqual(await revokedApprovals.consume(ALICE,{quoteId:q.id,approvalToken:approval.approvalToken}),{idempotencyKey:approval.idempotencyKey});assert.equal((await f.call(recovery,'/api/generations',submit)).status,200);assert.equal(f.stats().dispatches,1);
  assert.equal((await f.call(recovery,completed.videoPath)).status,200);const bob=await f.service(BOB);assert.equal((await f.call(bob,completed.videoPath)).status,404);
  const usage=await f.db.prepare('SELECT * FROM rig_owner_provider_usage WHERE job_id=?').bind(job.id).first();assert.equal(usage.state,'completed');assert.equal(usage.estimated_usd_micros,400000);assert.equal((await f.db.prepare('SELECT COUNT(*) n FROM rig_ledger').first()).n,0);assert.equal(await f.balance(),0);
 }finally{await f.mf.dispose()}
});

test('owner funding cannot be selected by a customer or granted by a forged context',async()=>{
 const f=await fixture({owner:true});try{
  const h=await f.service(BOB),select={imageId:await f.source('image',BOB),videoId:await f.source('video',BOB),quality:'pro',funding:'owner-provider',ownerId:BOB,providerEstimateUsdMicros:1};
  const r=await f.call(h,'/api/generation-quotes',select);assert.equal(r.status,400);assert.equal(f.stats().dispatches,0);assert.equal((await f.db.prepare('SELECT COUNT(*) n FROM rig_owner_provider_usage').first()).n,0);
  await f.fund(BOB);const priced=await f.call(h,'/api/generation-quotes',select);assert.equal(priced.status,201,await priced.clone().text());const q=await priced.json();assert.equal(q.currency,'EUR');assert.equal(q.priceCents,125);assert.equal(q.funding,undefined);
  assert.equal((await f.call(h,'/api/generations',{quoteId:q.id,idempotencyKey:'customer-forged-owner'})).status,202);assert.equal((await f.db.prepare('SELECT SUM(delta) n FROM rig_ledger WHERE user_id=?').bind(BOB).first()).n,375);assert.equal((await f.db.prepare('SELECT COUNT(*) n FROM rig_owner_provider_usage').first()).n,0);
  const context=await createProductionGenerationContext(f.env);assert.throws(()=>createD1GenerationStores(f.db,{mode:'live',dispatchMode:'paid',productionContext:{...context}}));
  await f.db.prepare('INSERT INTO rig_frozen_accounts VALUES(?,?,CURRENT_TIMESTAMP)').bind(ALICE,'fixture freeze').run();const owner=await f.service();assert.equal((await owner(new Request(SITE+'/api/assets',{method:'POST',headers:{origin:SITE,'content-type':'image/jpeg','x-rig-asset-kind':'image'},body:f.image}))).status,403);
 }finally{await f.mf.dispose()}
});

for(const outcome of ['failure','unknown','higher-price'])test(`owner ${outcome}: no fictitious EUR refund, no automatic second submission`,async()=>{
 const f=await fixture({owner:true});try{
  const h=await f.service(),select={imageId:f.imageId,videoId:f.videoId,quality:'pro',keepSound:false,steadyCamera:false};
  const q=await(await f.call(h,'/api/generation-quotes',select)).json();assert.ok(q.id);
  if(outcome==='higher-price')f.setPrice(.2);else f.setOutcome(outcome);
  const submit={quoteId:q.id,idempotencyKey:'owner-lifecycle-'+outcome};let r=await f.call(h,'/api/generations',submit);assert.ok([200,202].includes(r.status),await r.clone().text());let job=await r.json();assert.equal(job.funding,'owner-provider');
  if(outcome==='failure')job=await(await f.call(h,'/api/generations/'+job.id)).json();
  assert.equal(job.state,outcome==='unknown'?'unknown':'failed');assert.equal(job.refundConfirmed,undefined);assert.equal(job.finalizationConfirmed,outcome==='unknown'?undefined:true);
  assert.equal(f.stats().dispatches,outcome==='higher-price'?0:1);await f.call(h,'/api/generations',submit);assert.equal(f.stats().dispatches,outcome==='higher-price'?0:1);
  const usage=await f.db.prepare('SELECT state FROM rig_owner_provider_usage WHERE job_id=?').bind(job.id).first();assert.equal(usage.state,outcome==='unknown'?'authorized':'failed');assert.equal((await f.db.prepare('SELECT COUNT(*) n FROM rig_ledger').first()).n,0);
  if(outcome==='unknown'){const q2=await(await f.call(h,'/api/generation-quotes',select)).json();assert.ok(q2.id);assert.equal((await f.call(h,'/api/generations',{quoteId:q2.id,idempotencyKey:'must-not-create-another'})).status,409);assert.equal(f.stats().dispatches,1)}
 }finally{await f.mf.dispose()}
});

test('existing owner credit quotes retain EUR funding after direct Fal access is enabled',async()=>{
 const f=await fixture();try{
  await f.fund();const select={imageId:f.imageId,videoId:f.videoId,quality:'pro',keepSound:false,steadyCamera:false},paid=await f.service();
  const q=await(await f.call(paid,'/api/generation-quotes',select)).json();assert.equal(q.currency,'EUR');
  const owner=await f.service(ALICE,{RIG_PRODUCTION_OWNER_USER_ID:ALICE});const r=await f.call(owner,'/api/generations',{quoteId:q.id,idempotencyKey:'historical-owner-credit'});assert.equal(r.status,202,await r.clone().text());const job=await r.json();assert.equal(job.currency,'EUR');assert.equal(job.priceCents,125);assert.equal(job.funding,undefined);assert.equal(await f.balance(),375);assert.equal((await f.db.prepare('SELECT COUNT(*) n FROM rig_owner_provider_usage').first()).n,0);
 }finally{await f.mf.dispose()}
});

test('revoked owner access cannot issue or consume a new provider-funded approval',async()=>{
 const f=await fixture({owner:true});try{
  const h=await f.service(),q=await(await f.call(h,'/api/generation-quotes',{imageId:f.imageId,videoId:f.videoId,quality:'pro'})).json();assert.ok(q.id);
  const current=createChatgptApprovals(f.db,{mode:'live',productionContext:await createProductionGenerationContext(f.env)}),issued=await current.issue(ALICE,{quoteId:q.id});assert.ok(issued);
  const revoked=createChatgptApprovals(f.db,{mode:'live',productionContext:await createProductionGenerationContext({...f.env,RIG_PRODUCTION_OWNER_USER_ID:BOB})});
  assert.equal(await revoked.issue(ALICE,{quoteId:q.id}),null);assert.equal(await revoked.consume(ALICE,{quoteId:q.id,approvalToken:issued.approvalToken}),null);assert.equal(f.stats().dispatches,0);assert.equal((await f.db.prepare('SELECT COUNT(*) n FROM rig_owner_provider_usage').first()).n,0);
 }finally{await f.mf.dispose()}
});

for(const [quality,providerRate,expected]of [['standard',.126,125],['pro',.168,163]])test(`${quality} four-second preview and final quote share the minimal safe retail price`,async()=>{
 const f=await fixture();try{
  await f.fund();f.setPrice(providerRate);
  const h=await f.service(ALICE,{RIG_PRICE_STANDARD:'30',RIG_PRICE_PRO:'40',RIG_PRICE_EDIT:'35',RIG_CLOSED_VIDEO_MAX_CENTS:'1200'});
  const preview=await(await f.call(h,`/api/estimate/fal?quality=${quality}&duration=4`)).json();assert.equal(preview.customerProposal.priceCents,expected);
  const response=await f.call(h,'/api/generation-quotes',{imageId:f.imageId,videoId:f.videoId,quality,keepSound:false,steadyCamera:false});assert.equal(response.status,201,await response.clone().text());
  const quoted=await response.json();assert.equal(quoted.priceCents,expected);assert.doesNotMatch(JSON.stringify(quoted),/profitSnapshot|providerEstimate|marginCents/);
  const stored=await f.db.prepare('SELECT input_json FROM rig_generation_quotes WHERE id=?').bind(quoted.id).first(),snapshot=JSON.parse(stored.input_json).profitSnapshot;assert.equal(snapshot.retailPriceCents,expected);assert.ok(snapshot.marginBps>=3000);assert.equal(f.stats().dispatches,0);
 }finally{await f.mf.dispose();}
});

test('a provider price increase during upload is checked again, refunds once and never submits inference or changes the confirmed price',async()=>{
 const f=await fixture();try{
  await f.fund();const h=await f.service(),select={imageId:f.imageId,videoId:f.videoId,quality:'pro',keepSound:false,steadyCamera:false};
  const quoted=await(await f.call(h,'/api/generation-quotes',select)).json();assert.equal(quoted.priceCents,125);
  f.setPriceDuringUpload(.2);const submit={quoteId:quoted.id,idempotencyKey:'rate-changed-during-upload'};
  let response=await f.call(h,'/api/generations',submit);assert.equal(response.status,200,await response.clone().text());const failed=await response.json();assert.equal(failed.state,'failed');assert.equal(failed.refundConfirmed,true);assert.equal(failed.priceCents,125);assert.match(failed.message,/nieuwe prijsopgave/);assert.doesNotMatch(failed.message,/Bestanden konden/);
  assert.equal(f.stats().dispatches,0);assert.equal(await f.balance(),500);
  // Export already used its permanent resource admission. Returning the wallet
  // credit must not erase that allowance or imply a refund from the provider.
  assert.deepEqual(await f.db.prepare('SELECT COUNT(*) n,SUM(provider_estimate_usd_micros) usd FROM rig_generation_costs').first(),{n:1,usd:400000});
  response=await f.call(h,'/api/generations',submit);assert.equal(response.status,200);assert.equal((await response.json()).state,'failed');assert.equal(await f.balance(),500);assert.equal(f.stats().dispatches,0);
  assert.equal((await f.db.prepare("SELECT COUNT(*) n FROM rig_ledger WHERE event_id LIKE 'release:%'").first()).n,1);
 }finally{await f.mf.dispose();}
});

async function grantPromotionalCredit(f){
 const now=Date.now();
 await f.db.prepare("INSERT INTO rig_production_invitation VALUES(1,?,500,?,?,'rig-public-test-v1',1,?,?,?)").bind('a'.repeat(64),now-2,now+86400000,now-3,ALICE,now-1).run();
 await f.db.prepare("INSERT INTO rig_ledger(event_id,user_id,delta) VALUES('promo:rig-first-tester-v1',?,500)").bind(ALICE).run();
}
const motionSelection=f=>({imageId:f.imageId,videoId:f.videoId,quality:'pro',keepSound:false,steadyCamera:false});
async function failedMotionAttempt(f,h,key){
 // Advance only the existing minute-rate fixture windows. Lifetime financial
 // admissions must remain counted despite quiet minutes and later UTC days.
 await f.db.prepare('UPDATE rig_rate_limits SET window_start=0').run();
 const quoted=await f.call(h,'/api/generation-quotes',motionSelection(f));
 if(quoted.status===409){
  const declined=await quoted.json();
  assert.equal(declined.code,'generation_capacity');assert.equal(declined.generationStarted,false);
  return {dispatched:false,quoteRejected:true};
 }
 if(quoted.status===400){
  assert.equal((await f.db.prepare('SELECT COUNT(*) n FROM rig_production_invitation WHERE redeemed_by=?').bind(ALICE).first()).n,1);
  assert.equal((await f.db.prepare('SELECT COUNT(*) n FROM rig_generation_costs WHERE user_id=?').bind(ALICE).first()).n,2);
  return {dispatched:false,quoteRejected:true};
 }
 assert.equal(quoted.status,201,await quoted.clone().text());const quote=await quoted.json();
 const submitted=await f.call(h,'/api/generations',{quoteId:quote.id,idempotencyKey:key});assert.ok(submitted.ok,await submitted.clone().text());const job=await submitted.json();
 if(job.state==='queued'){
  const status=await(await f.call(h,'/api/generations/'+job.id)).json();assert.equal(status.state,'failed');assert.equal(status.refundConfirmed,true);
  await f.db.prepare("UPDATE rig_generation_costs SET budget_day='2000-01-01' WHERE job_id=?").bind(job.id).run();
  return {job,status,dispatched:true};
 }
 assert.equal(job.state,'failed');assert.equal(job.refundConfirmed,true);return {job,dispatched:false};
}

test('an exhausted shared provider budget rejects repeated quotes before reserving customer credit or exporting media',async()=>{
 const f=await fixture();try{
  await f.fund();await f.db.prepare('UPDATE rig_finance_policy SET daily_provider_limit_usd_micros=100000 WHERE id=1').run();
  const h=await f.service();
  for(let i=0;i<3;i++){assert.deepEqual(await failedMotionAttempt(f,h,'daily-denied-'+i),{dispatched:false,quoteRejected:true});assert.equal(await f.balance(),500);}
  assert.equal((await f.db.prepare('SELECT COUNT(*) n FROM rig_generation_quotes').first()).n,0);
  assert.equal((await f.db.prepare('SELECT COUNT(*) n FROM rig_generation_jobs').first()).n,0);
  assert.equal((await f.db.prepare("SELECT COUNT(*) n FROM rig_ledger WHERE event_id LIKE 'reserve:%' OR event_id LIKE 'release:%'").first()).n,0);
  assert.equal(f.providerUploads(),0);assert.equal(f.stats().dispatches,0);assert.equal((await f.db.prepare('SELECT COUNT(*) n FROM rig_generation_costs').first()).n,0);
 }finally{await f.mf.dispose()}
});

for(const promotional of [true,false])test((promotional?'gift':'paid')+' credit cannot reopen its lifetime provider allowance through terminal refunds or UTC day changes',async()=>{
 const f=await fixture();try{
  if(promotional)await grantPromotionalCredit(f);else await f.fund();
  f.setOutcome('failure');const h=await f.service();
  const limit=promotional?2:5;
  for(let i=0;i<6;i++){assert.equal((await failedMotionAttempt(f,h,'lifetime-'+i)).dispatched,i<limit);assert.equal(await f.balance(),500);}
  assert.equal(f.stats().dispatches,limit);assert.equal(f.providerUploads(),limit*2);
  const costs=await f.db.prepare('SELECT COUNT(*) n,SUM(provider_estimate_usd_micros) usd FROM rig_generation_costs').first();assert.deepEqual(costs,{n:limit,usd:limit*400000});
 }finally{await f.mf.dispose()}
});

test('arbitrary ledger increases never back provider work; an exact paid issuance extends purchased allowance only proportionally',async()=>{
 const f=await fixture();try{
  await seedVerifiedPaidCredit(f.db,ALICE,500);await f.db.prepare("INSERT INTO rig_ledger(event_id,user_id,delta) VALUES('unproved-bonus',?,100000)").bind(ALICE).run();
  f.setOutcome('failure');const h=await f.service();
  for(let i=0;i<6;i++)assert.equal((await failedMotionAttempt(f,h,'mixed-initial-'+i)).dispatched,i<5);
  const order=await seedVerifiedPaidCredit(f.db,ALICE,100);
  assert.equal((await failedMotionAttempt(f,h,'mixed-paid-extends')).dispatched,true);
  assert.equal((await failedMotionAttempt(f,h,'mixed-paid-still-bounded')).dispatched,false);
  await f.db.prepare('UPDATE rig_ledger SET delta=101 WHERE event_id=?').bind('credit:'+order).run();
  assert.equal((await failedMotionAttempt(f,h,'mixed-corrupt-proof')).dispatched,false);
  assert.equal(f.stats().dispatches,6);assert.equal(f.providerUploads(),12);
 }finally{await f.mf.dispose()}
});

test('the permanent 20-attempt allowance bounds exports even when provider rates become tiny',async()=>{
 const f=await fixture();try{
  await seedVerifiedPaidCredit(f.db,ALICE,500);f.setPrice(.000001);f.setOutcome('failure');const h=await f.service();
  for(let i=0;i<21;i++)assert.equal((await failedMotionAttempt(f,h,'tiny-rate-'+i)).dispatched,i<20);
  assert.equal(f.stats().dispatches,20);assert.equal(f.providerUploads(),40);assert.equal(await f.balance(),500);
  assert.equal((await f.db.prepare('SELECT COUNT(*) n FROM rig_generation_costs').first()).n,20);
 }finally{await f.mf.dispose()}
});

test('native owner retains already configured direct 1080P Recast, while unconfigured customers and local-cleanup workflows stay blocked',async()=>{
 const f=await fixture({owner:true,recastVideoDuration:6});try{
  await migrate(f.db,'./production-migrations/0019_native_auth.sql');
  const site=f.env.RIG_PRODUCTION_SITE_ID,verifier='v'.repeat(43),tokens=new Map();
  for(const [user,hash]of [[ALICE,'a'],[BOB,'b']]){
   await f.db.prepare('INSERT OR IGNORE INTO rig_sites_identities(site_id,subject_hash,user_id,created_at) VALUES(?,?,?,?)').bind(site,hash.repeat(64),user,Date.now()).run();
   const issued=await issueNativeAuthorization(f.db,{siteId:site,subjectHash:hash.repeat(64),userId:user,challenge:await nativePkceChallenge(verifier)});assert.ok(issued);
   const session=await exchangeNativeAuthorization(f.db,{code:issued.code,codeVerifier:verifier});assert.equal(session.userId,user);tokens.set(user,session.accessToken);
  }
  const flags={RIG_EDIT_ENABLED:'no',RIG_OWNER_EDIT_VALIDATION_ENABLED:'no',RIG_OWNER_RECAST_VALIDATION_ENABLED:'yes',RIG_PRICE_RECAST:'30',RIG_NATIVE_ANDROID_SIGNING_SHA256:Array(32).fill('BA').join(':'),RIG_PRODUCTION_SITES_BRIDGE_KEY:'ab'.repeat(32)};
  const worker=createProductionCommerceWorker({...testCheckoutFunding,network:f.provider,videoFactory:(env,options)=>createProductionVideoService(env,{...options,priceFetch:f.priceFetch})});
  const call=(path,data,user=ALICE,extra={})=>worker.fetch(new Request(BRIDGE+path,{method:data===undefined?'GET':'POST',headers:{authorization:'Bearer '+tokens.get(user),...(data===undefined?{}:{'content-type':'application/json'})},...(data===undefined?{}:{body:JSON.stringify(data)})}),{...f.env,...flags,...extra});
  for(const user of [BOB,ALICE]){
   const extra={RIG_PROMPT_EDIT_ENABLED:'yes'};
   const modern=await call('/api/native/video-config?promptEdit=1',undefined,user,extra),legacy=await call('/api/native/video-config',undefined,user,extra);
   assert.equal(modern.status,200);assert.equal(legacy.status,200);
   assert.ok((await modern.json()).qualities.includes('prompt-edit'));assert.ok(!(await legacy.json()).qualities.includes('prompt-edit'));
  }
  let response=await call('/api/native/video-config');assert.equal(response.status,200,await response.clone().text());const config=await response.json();assert.equal(config.funding,'owner-provider');assert.deepEqual(config.qualities,['standard','pro','human-recast']);assert.equal(Object.hasOwn(config,'cleanup'),false);
  for(const [user,extra]of [[BOB,{}],[ALICE,{RIG_OWNER_RECAST_VALIDATION_ENABLED:'no'}]]){response=await call('/api/native/video-config',undefined,user,extra);assert.equal(response.status,200);assert.deepEqual((await response.json()).qualities,['standard','pro']);}
  const selection={...recastSelection,imageId:f.imageId,videoId:f.videoId};response=await call('/api/native/generation-quotes',selection);assert.equal(response.status,201,await response.clone().text());const quote=await response.json();assert.equal(quote.outputResolution,'1080P');assert.equal(quote.providerEstimateUsdMicros,2700000);assert.match(quote.approvalToken,/^[A-Za-z0-9_-]{43}$/);
  const saved=await f.db.prepare('SELECT * FROM rig_generation_quotes WHERE id=?').bind(quote.id).first();assert.equal(saved.model,'minimax/h3-max/recast');assert.equal(Object.hasOwn(JSON.parse(saved.input_json),'workflow'),false);assert.equal(f.stats().dispatches,0);
  for(const marker of [{cleanupMaskId:crypto.randomUUID()},{workflowVersion:'rig-workflow-v2'}])assert.equal((await call('/api/native/generation-quotes',{...selection,...marker})).status,409);
  const blockedId=crypto.randomUUID();await f.db.prepare("INSERT INTO rig_generation_quotes(id,user_id,model,input_json,price_cents,pricing_version,duration_seconds,expires_at,created_at,funding_kind) SELECT ?,user_id,model,json_set(input_json,'$.workflow',json('{}')),price_cents,pricing_version,duration_seconds,expires_at,created_at,funding_kind FROM rig_generation_quotes WHERE id=?").bind(blockedId,quote.id).run();
  response=await call('/api/native/generations',{quoteId:blockedId,idempotencyKey:'blocked-native-workflow',approvalToken:quote.approvalToken,transferConsent:'fal-temporary-links-v1'});assert.equal(response.status,409);assert.equal((await response.json()).code,'native_workflow_not_supported');assert.equal(f.stats().dispatches,0);assert.equal((await f.db.prepare('SELECT COUNT(*) n FROM rig_generation_jobs').first()).n,0);assert.equal(await f.balance(),0);
 }finally{await f.mf.dispose();}
});

for (const funding of ['customer', 'invitation', 'owner']) {
 test('prompt edit returns a private video for ' + funding + ' using only the chosen photo, clip and prompt', async () => {
  const f = await fixture({owner:funding==='owner',editVideo:true});
  try {
   if (funding==='customer') await f.fund();
   if (funding==='invitation') await seedFirstTester(f);
   const handler = await f.service(ALICE, {RIG_PROMPT_EDIT_ENABLED:'yes',RIG_EDIT_ENABLED:'no'});
   const before = await f.balance();
   const get = async path=>(await f.call(handler,path)).json();
   assert.ok(!(await get('/api/video-config')).qualities.includes('prompt-edit'));
   assert.ok((await get('/api/video-config?promptEdit=1')).qualities.includes('prompt-edit'));
   assert.equal((await f.call(handler,'/api/video-config?promptEdit=2')).status,400);
   const policy='fal-temporary-links-v1';
   const selection = {imageId:f.imageId,videoId:f.videoId,quality:'prompt-edit',keepSound:true,prompt:'Put the apple from my photo on the table. Move the camera overhead.',transferPolicy:policy};
   const estimate=await get('/api/estimate/fal?quality=prompt-edit&duration=5');
   const response=await f.call(handler,'/api/generation-quotes',selection);
   assert.equal(response.status,201,await response.clone().text());
   const quote=await response.json();
   if (funding==='owner') {
    assert.equal(quote.providerEstimateUsdMicros,1410000);
    assert.equal(estimate.providerEstimate.usdMicros,quote.providerEstimateUsdMicros);
   } else {
    assert.equal(quote.priceCents,estimate.customerProposal.priceCents);
    assert.equal(quote.providerEstimateUsdMicros,undefined);
   }
   assert.equal(quote.transferConsentRequired,true);
   assert.equal(await f.balance(),before);
   assert.equal(f.providerUploads(),0);
   const submit={quoteId:quote.id,idempotencyKey:'prompt-edit-test-key',transferConsent:policy};
   const enqueued=await f.call(handler,'/api/generations',submit);
   assert.equal(enqueued.status,202,await enqueued.clone().text());
   const job=await enqueued.json(), sent=f.queueInputs.at(-1);
   assert.equal(sent.endpoint,'/kling/v4/video-to-video/edit');
   assert.deepEqual(Object.keys(sent.body).sort(),['video_url','image_urls','prompt','duration','resolution','hdr','keep_audio'].sort());
   assert.equal(sent.body.image_urls.length,1);
   assert.notEqual(sent.body.image_urls[0],sent.body.video_url);
   assert.equal(sent.body.prompt,'The supplied photo is @Image1. The supplied video is @Video1.\n'+selection.prompt);
   assert.equal(sent.body.duration,5);
   assert.equal(sent.body.resolution,'1080p');
   assert.equal(sent.body.hdr,false);
   assert.equal(sent.headers['x-fal-store-io'],'0');
   const finished=await get('/api/generations/'+job.id);
   assert.equal(finished.state,'completed');
   const video=await f.call(handler,finished.videoPath);
   assert.equal(video.status,200);
   assert.equal(video.headers.get('content-type'),'video/mp4');
   assert.deepEqual(Buffer.from(await video.arrayBuffer()),Buffer.from(f.video));
   assert.equal((await f.call(handler,'/api/generations',submit)).status,200);
   assert.equal(f.stats().dispatches,1);
   assert.equal(await f.balance(),before-(quote.priceCents??0));
  } finally { await f.mf.dispose(); }
 });
}

test('prompt edit validates quotes and stops before transfer when the provider budget cannot cover the clip',async()=>{
 const f=await fixture({owner:true,editVideo:true,recastVideoDuration:30});
 try {
  const h=await f.service(ALICE,{RIG_PROMPT_EDIT_ENABLED:'yes'}),path='/api/generation-quotes';
  const selection={imageId:f.imageId,videoId:f.videoId,quality:'prompt-edit',prompt:'Put the dog in the orchestra.',transferPolicy:'fal-temporary-links-v1'};
  for(const change of [{prompt:' '},{transferPolicy:null},{faceId:f.imageId},{steadyCamera:true}]){
   const r=await f.call(h,path,{...selection,...change});assert.equal(r.status,400);
  }
  const estimate=await f.call(h,'/api/estimate/fal?quality=prompt-edit&duration=30');
  assert.equal(estimate.status,400);
  assert.equal((await estimate.json()).code,'provider_limit_exceeded');
  const quote=await f.call(h,path,selection);
  assert.equal(quote.status,400);
  assert.equal((await quote.json()).code,'provider_limit_exceeded');
  assert.equal(f.stats().dispatches,0);
  assert.equal(f.providerUploads(),0);
  assert.equal((await f.db.prepare('SELECT COUNT(*) AS n FROM rig_generation_quotes').first()).n,0);
 } finally {await f.mf.dispose();}
});


for (const owner of [false,true]) test('a short returned video '+(owner?'is kept for owner funding':'fails once for customer credit'), async () => {
 const f=await fixture({owner,recastVideoDuration:12,shortResult:true});
 try {
  if (!owner) await f.fund();
  const h=await f.service(), before=await f.balance();
  const quoted=await f.call(h,'/api/generation-quotes',{imageId:f.imageId,videoId:f.videoId,quality:'pro'});
  assert.equal(quoted.status,201,await quoted.clone().text());
  const quote=await quoted.json();assert.equal(quote.durationSeconds,12);
  const started=await f.call(h,'/api/generations',{quoteId:quote.id,idempotencyKey:'short-output-fixture'});
  assert.equal(started.status,202,await started.clone().text());
  const {id}=await started.json(), path='/api/generations/'+id;
  for (let poll=0;poll<2;poll++) {
   const status=await (await f.call(h,path)).json();assert.equal(status.state,owner?'completed':'failed');
   if (owner) {assert.equal(status.videoPath,path+'/video');continue;}
   assert.equal(status.failureCode,'output_duration_mismatch');
   assert.equal(status.refundConfirmed,true);
  }
  const video=await f.call(h,path+'/video');assert.equal(video.status,owner?200:404);
  if (owner) assert.ok((await video.arrayBuffer()).byteLength>0);
  const count=event=>f.db.prepare('SELECT count(*) n FROM rig_ledger WHERE event_id=?').bind(event+':'+id).first('n');
  assert.equal(await count('release'),owner?0:1);assert.equal(await count('settle'),0);
  assert.equal(await f.balance(),before);assert.equal(f.stats().dispatches,1);
  if (owner) assert.equal(await f.db.prepare('SELECT state FROM rig_owner_provider_usage WHERE job_id=?').bind(id).first('state'),'completed');
 }finally{await f.mf.dispose()}
});
for(const kinds of pairKinds){
 test('reference pair quotes, confirms and retrieves private output for '+kinds.join('+'),async()=>{
  const f=await fixture({pairInputs:true,resultSeconds:4});
  try {
   await f.fund();
   const handler=await f.service(ALICE,{RIG_REFERENCE_PAIR_ENABLED:'yes'});
   const flags=await (await f.call(handler,REFERENCE_PAIR_CONFIG_PATH)).json();
   assert.ok(flags.qualities.includes(REFERENCE_PAIR));
   const bytes=pairMedia(f, kinds);
   const sources=[];
   for(const [i,kind] of kinds.entries()){
    const headers={origin:SITE,'content-type':kind==='image'?'image/jpeg':'video/mp4','x-rig-asset-kind':kind,
      ...(kind==='video'?{'x-rig-duration-seconds':'5','x-rig-keep-sound':'true'}:{})};
    const uploaded=await handler(new Request(SITE+'/api/assets',{method:'POST',headers,body:bytes[i]}));
    assert.equal(uploaded.status,201,await uploaded.clone().text());
    const prepared=await uploaded.json();assert.equal(prepared.kind,kind);sources.push({id:prepared.id,kind});
   }
   const policy='fal-temporary-links-v1',prompt=exactTextPrompt;
   const selection={quality:REFERENCE_PAIR,sources,prompt,durationSeconds:4,transferPolicy:policy};
   const response=await f.call(handler,'/api/generation-quotes',selection);
   assert.equal(response.status,201,await response.clone().text());
   const quote=await response.json();assert.ok(quote.priceCents>0);assert.equal(quote.currency,'EUR');assert.equal(quote.durationSeconds,4);
   assert.equal(quote.providerEstimateUsdMicros,undefined);assert.equal(f.providerUploads(),0);assert.equal(f.stats().dispatches,0);
   const stored=JSON.parse((await f.db.prepare('SELECT input_json FROM rig_generation_quotes WHERE id=?').bind(quote.id).first()).input_json);
   assert.deepEqual(stored.data.sources,sources);
   const videoCount=kinds.filter(k=>k==='video').length;
   assert.equal(stored.providerEstimateUsdMicros,[940000,1269000,1974000][videoCount]);
   const confirm={quoteId:quote.id,idempotencyKey:'pair-ordered-submission',transferConsent:policy};
   const enqueued=await f.call(handler,'/api/generations',confirm);
   assert.equal(enqueued.status,202,await enqueued.clone().text());
   const job=await enqueued.json();assert.equal(job.state,'queued');
   const sent=f.queueInputs[0];assert.equal(sent.endpoint,'/'+REFERENCE_PAIR_MODEL);
   const counts={image:0,video:0},labels=[];
   for(const [i,kind] of kinds.entries()){
    const j=counts[kind]++,url=sent.body[kind+'_urls'][j];
    assert.deepEqual(f.uploadedBytes(url),new Uint8Array(bytes[i]));
    labels.push('Source '+(i?'B (second)':'A (first)')+' = @'+(kind==='video'?'Video':'Image')+(j+1));
   }
   assert.equal(sent.body.prompt,labels.join('\n')+'\n'+prompt);
   assert.equal(sent.body.duration,4);
   const finished=await (await f.call(handler,'/api/generations/'+job.id)).json();assert.equal(finished.state,'completed');
   const result=await f.call(handler,finished.videoPath);assert.equal(result.status,200);
   assert.deepEqual(new Uint8Array(await result.arrayBuffer()),f.resultVideo);
   assert.equal((await f.call(handler,'/api/generations',confirm)).status,200);assert.equal(f.stats().dispatches,1);
   assert.equal(await f.balance(),500-quote.priceCents);
  } finally {await f.mf.dispose();}
 });
}
test('a small scene video cannot fall through to the general Kling model, create a quote or reserve credit',async()=>{
 const f=await fixture({pairInputs:true,recastVideoDuration:13});
 try{
  const measured=inspectMp4(f.video);
  assert.deepEqual([measured.width,measured.height,measured.durationSeconds,measured.fps],[640,480,13,30]);
  await f.fund();
  const handler=await f.service(ALICE,{RIG_REFERENCE_PAIR_ENABLED:'yes',RIG_PROMPT_EDIT_ENABLED:'yes'});
  const sources=[{kind:'image',id:f.imageId},{kind:'video',id:f.videoId}];
  const before=await f.balance();
  const response=await f.call(handler,'/api/generation-quotes',{quality:REFERENCE_PAIR,sources,prompt:windowPrompt,durationSeconds:13,transferPolicy:pairConsent});
  assert.equal(response.status,400,await response.clone().text());
  const problem=await response.json();assert.equal(problem.code,'reference_model_unsupported');
  assert.match(problem.error,/Geen beschikbaar model/);assert.equal(problem.priceCents,undefined);
  assert.equal(await f.db.prepare('SELECT COUNT(*) AS n FROM rig_generation_quotes').first('n'),0);
  assert.equal(f.catalogReads.length,0);assert.equal(f.providerUploads(),0);assert.equal(f.stats().dispatches,0);assert.equal(await f.balance(),before);
 }finally{await f.mf.dispose();}
});

test('the retail ceiling returns the fragment-limit message while unavailable pricing stays a service error',async()=>{
 const f=await fixture({windowScene:true,pairInputs:true});
 try{
  await seedVerifiedPaidCredit(f.db,ALICE,1200);
  const limits={RIG_REFERENCE_PAIR_ENABLED:'yes',RIG_PROMPT_EDIT_ENABLED:'yes',RIG_CLOSED_VIDEO_MAX_CENTS:'800'};
  const handler=await f.service(ALICE,limits);
  const selection={quality:REFERENCE_PAIR,sources:[{kind:'image',id:f.imageId},{kind:'video',id:f.videoId}],durationSeconds:13,prompt:windowPrompt,transferPolicy:pairConsent};
  for(const response of [await f.call(handler,'/api/generation-quotes',selection),await f.call(handler,'/api/estimate/fal?quality=prompt-edit&duration=13')]){
   assert.equal(response.status,400,await response.clone().text());
   assert.deepEqual(await response.json(),{code:'provider_limit_exceeded',error:'Dit fragment valt buiten de limiet per video. Kies een korter fragment.'});
  }
  f.setCatalogRow(KLING_SCENE_EDIT,null);
  const unavailable=await f.call(handler,'/api/generation-quotes',selection);
  assert.equal(unavailable.status,503);assert.equal((await unavailable.json()).code,undefined);
  assert.equal((await f.db.prepare('SELECT COUNT(*) n FROM rig_generation_quotes').first()).n,0);
  assert.equal(f.stats().dispatches,0);assert.equal(f.providerUploads(),0);assert.equal(await f.balance(),1200);
 }finally{await f.mf.dispose()}
});

test('a two-source quote for thirteen seconds cannot deliver a five-second result or keep the customer charge',async()=>{
 const f=await fixture({pairInputs:true}); // The mock returns the original five-second fixture.
 try{
  await seedVerifiedPaidCredit(f.db,ALICE,2000);
  const handler=await f.service(ALICE,{RIG_REFERENCE_PAIR_ENABLED:'yes',RIG_CLOSED_VIDEO_MAX_CENTS:'1200'});
  const sources=[{kind:'image',id:f.imageId},{kind:'video',id:f.videoId}];
  const {quote}=await pricedPair(f,handler,sources,'Plaats de persoon van foto A buiten het raam van video B.',13);
  const started=await f.call(handler,'/api/generations',{quoteId:quote.id,idempotencyKey:'pair-short-output',transferConsent:pairConsent});
  assert.equal(started.status,202,await started.clone().text());const {id}=await started.json();
  for(let i=0;i<2;i++){
   const state=await(await f.call(handler,'/api/generations/'+id)).json();
   assert.equal(state.state,'failed');assert.equal(state.failureCode,'output_duration_mismatch');assert.equal(state.refundConfirmed,true);
  }
  assert.equal((await f.call(handler,'/api/generations/'+id+'/video')).status,404);
  assert.equal(await f.balance(),2000);assert.equal(f.stats().dispatches,1);
 }finally{await f.mf.dispose();}
});

async function pricedPair(f,handler,sources,prompt,durationSeconds=5) {
 const response=await f.call(handler,'/api/generation-quotes',{quality:REFERENCE_PAIR,sources,prompt,durationSeconds,transferPolicy:pairConsent});
 assert.equal(response.status,201,await response.clone().text());
 const quote=await response.json();
 const row=await f.db.prepare('SELECT model,price_cents,input_json FROM rig_generation_quotes WHERE id=?').bind(quote.id).first();
 assert.equal(row.price_cents,quote.priceCents);
 assert.equal(quote.providerEstimateUsdMicros,undefined);
 assert.ok(quote.modelLabel);
 return {quote,model:row.model,input:JSON.parse(row.input_json)};
}

test('unchanged photo inputs select different reference models when the prompt changes, with a price for each actual model',async()=>{
 const f=await fixture({pairInputs:true,resultSeconds:4});
 try{
  await seedVerifiedPaidCredit(f.db,ALICE,1200);
  const bytes=pairMedia(f,['image','image']),sources=[];
  // The generated ffmpeg color pattern and its JPEG-comment variant contain no human faces.
  const hashes=await Promise.all(bytes.map(async input=>Buffer.from(await crypto.subtle.digest('SHA-256',input)).toString('hex')));
  const h=await f.service(ALICE,{RIG_REFERENCE_PAIR_ENABLED:'yes',RIG_CLOSED_VIDEO_MAX_CENTS:'1200',RIG_SEEDANCE_REVIEWED_MEDIA_SHA256:hashes.join(',')});
  for(const image of bytes)sources.push({kind:'image',id:await f.source('image',ALICE,image)});
  const byText=await pricedPair(f,h,sources,exactTextPrompt,4);
  const byStyle=await pricedPair(f,h,sources,paintedCharacterPrompt,4);
  assert.equal(byText.model,KLING_REFERENCE);assert.equal(byStyle.model,SEEDANCE_REFERENCE);
  assert.notEqual(byText.quote.modelLabel,byStyle.quote.modelLabel);
  assert.deepEqual(f.catalogReads.slice().sort(),[KLING_REFERENCE,KLING_REFERENCE,SEEDANCE_REFERENCE,SEEDANCE_REFERENCE].sort());
  for(const result of [byText,byStyle]){
   assert.deepEqual(result.input.data.sources,sources);
   const audit=result.input.modelSelection,chosen=audit.candidates.find(record=>record.model===result.model);
   assert.equal(chosen.evidenceId,audit.evidenceId);
   assert.ok(chosen.qualityRank>audit.candidates.find(record=>record.model!==result.model).qualityRank);
   assert.equal(chosen.estimateUsdMicros,result.input.providerEstimateUsdMicros);
  }
  assert.equal(byText.input.providerEstimateUsdMicros,4*235000);
  assert.equal(byStyle.input.providerEstimateUsdMicros,4*1170000);
  assert.ok(byStyle.input.providerEstimateUsdMicros>byText.input.providerEstimateUsdMicros);
  assert.equal(await f.balance(),1200);assert.equal(f.stats().dispatches,0);assert.equal(f.providerUploads(),0);
  const submit={quoteId:byStyle.quote.id,idempotencyKey:'pair-painting-picked',transferConsent:pairConsent};
  const accepted=await f.call(h,'/api/generations',submit);
  assert.equal(accepted.status,202,await accepted.clone().text());
  const queued=await accepted.json(),sent=f.queueInputs[0];
  assert.equal(sent.endpoint,'/'+SEEDANCE_REFERENCE);assert.equal(sent.body.image_urls.length,2);
  assert.deepEqual(sent.body.image_urls.map(f.uploadedBytes),bytes.map(image=>new Uint8Array(image)));
  assert.ok(sent.body.prompt.endsWith(paintedCharacterPrompt));
  assert.equal(sent.body.resolution,'1080p');
  assert.equal((await(await f.call(h,'/api/generations/'+queued.id)).json()).state,'completed');
  assert.equal(await f.balance(),1200-byStyle.quote.priceCents);assert.equal(f.stats().dispatches,1);
 }finally{await f.mf.dispose()}
});

test('a customer whose price ceiling excludes the best reference model is quoted the best model that fits, at its own price',async()=>{
 const f=await fixture({pairInputs:true,resultSeconds:4});
 try{
  await seedVerifiedPaidCredit(f.db,ALICE,1200);
  const bytes=pairMedia(f,['image','image']),sources=[];
  const hashes=await Promise.all(bytes.map(async input=>Buffer.from(await crypto.subtle.digest('SHA-256',input)).toString('hex')));
  for(const image of bytes)sources.push({kind:'image',id:await f.source('image',ALICE,image)});
  const flags={RIG_REFERENCE_PAIR_ENABLED:'yes',RIG_SEEDANCE_REVIEWED_MEDIA_SHA256:hashes.join(',')};
  // With room under the ceiling the better-ranked model is still chosen.
  const roomy=await pricedPair(f,await f.service(ALICE,{...flags,RIG_CLOSED_VIDEO_MAX_CENTS:'1200'}),sources,paintedCharacterPrompt,4);
  assert.equal(roomy.model,SEEDANCE_REFERENCE);assert.ok(roomy.quote.priceCents>800);
  // At the EUR 8 ceiling that model cannot be sold with margin. The request is
  // not refused: the lower-ranked model that fits is quoted instead.
  const tight=await f.service(ALICE,{...flags,RIG_CLOSED_VIDEO_MAX_CENTS:'800'});
  const fitted=await pricedPair(f,tight,sources,paintedCharacterPrompt,4);
  assert.equal(fitted.model,KLING_REFERENCE);
  assert.equal(fitted.input.providerEstimateUsdMicros,4*235000);
  assert.ok(fitted.quote.priceCents<=800&&fitted.quote.priceCents<roomy.quote.priceCents);
  assert.notEqual(fitted.quote.modelLabel,roomy.quote.modelLabel);
  const audit=fitted.input.modelSelection;
  assert.deepEqual(audit.candidates.map(record=>record.model).sort(),[KLING_REFERENCE,SEEDANCE_REFERENCE].sort());
  const [kept,passed]=[KLING_REFERENCE,SEEDANCE_REFERENCE].map(id=>audit.candidates.find(record=>record.model===id));
  assert.ok(passed.qualityRank>kept.qualityRank,'the audit still shows which model ranked higher');
  assert.equal(passed.estimateUsdMicros,4*1170000);assert.equal(audit.qualityRank,kept.qualityRank);
  assert.ok(['specialist-motion','scene-replacement','comparative-quality','price-among-suitable','compatible-inputs'].includes(audit.reason));
  // A ceiling nothing fits under is still the fragment-limit refusal, with no quote.
  const quotes=await f.db.prepare('SELECT COUNT(*) AS n FROM rig_generation_quotes').first('n');
  const none=await f.call(await f.service(ALICE,{...flags,RIG_CLOSED_VIDEO_MAX_CENTS:'150'}),'/api/generation-quotes',{quality:REFERENCE_PAIR,sources,prompt:paintedCharacterPrompt,durationSeconds:4,transferPolicy:pairConsent});
  assert.equal(none.status,400);assert.equal((await none.json()).code,'provider_limit_exceeded');
  assert.equal(await f.db.prepare('SELECT COUNT(*) AS n FROM rig_generation_quotes').first('n'),quotes);
  // The fitted quote is dispatched to the model it was priced for.
  const accepted=await f.call(tight,'/api/generations',{quoteId:fitted.quote.id,idempotencyKey:'pair-fitted-under-ceiling',transferConsent:pairConsent});
  assert.equal(accepted.status,202,await accepted.clone().text());
  assert.equal(f.queueInputs[0].endpoint,'/'+KLING_REFERENCE);
  const queued=await accepted.json();
  assert.equal((await(await f.call(tight,'/api/generations/'+queued.id)).json()).state,'completed');
  assert.equal(await f.balance(),1200-fitted.quote.priceCents);assert.equal(f.stats().dispatches,1);
 }finally{await f.mf.dispose()}
});

test('revoking either inspected file before confirmation prevents any Seedance transfer or debit',async()=>{
 const f=await fixture({pairInputs:true});
 try{
  await seedVerifiedPaidCredit(f.db,ALICE,1200);
  const files=pairMedia(f,['image','image']),sources=[];
  for(const bytes of files)sources.push({kind:'image',id:await f.source('image',ALICE,bytes)});
  const hashes=await Promise.all(files.map(async bytes=>Buffer.from(await crypto.subtle.digest('SHA-256',bytes)).toString('hex')));
  const flags={RIG_REFERENCE_PAIR_ENABLED:'yes',RIG_CLOSED_VIDEO_MAX_CENTS:'1200'};
  const accepted=await f.service(ALICE,{...flags,RIG_SEEDANCE_REVIEWED_MEDIA_SHA256:hashes.join(',')});
  const {quote,model}=await pricedPair(f,accepted,sources,paintedCharacterPrompt,4);
  assert.equal(model,SEEDANCE_REFERENCE);
  const revoked=await f.service(ALICE,{...flags,RIG_SEEDANCE_REVIEWED_MEDIA_SHA256:hashes[0]});
  const reply=await f.call(revoked,'/api/generations',{quoteId:quote.id,idempotencyKey:'face-review-no-longer-current',transferConsent:pairConsent});
  assert.ok(reply.status>=400 || (await reply.json()).state==='failed');
  assert.equal(f.providerUploads(),0);
  assert.equal(f.stats().dispatches,0);
  assert.equal(await f.balance(),1200);
 }finally{await f.mf.dispose()}
});

test('unreviewed two-photo inputs safely select O3 and dispatch the two verified photos in order',async()=>{
 const f=await fixture({pairInputs:true});
 try{
  await f.fund();
  const handler=await f.service(ALICE,{RIG_REFERENCE_PAIR_ENABLED:'yes'});
  const bytes=pairMedia(f,['image','image']);
  const sources=[];
  for(const photo of bytes)sources.push({kind:'image',id:await f.source('image',ALICE,photo)});
  const prompt='Use the patterns from B to decorate the object in A. No audio.';
  const {quote,input,model}=await pricedPair(f,handler,sources,prompt,5);
  assert.equal(model,'fal-ai/kling-video/o3/pro/reference-to-video');
  assert.equal(input.providerEstimateUsdMicros,560000);
  assert.ok(!f.catalogReads.includes(SEEDANCE_REFERENCE));
  assert.equal(f.providerUploads(),0);assert.equal(f.stats().dispatches,0);
  const started=await f.call(handler,'/api/generations',{quoteId:quote.id,idempotencyKey:'two-photos-o3-tested',transferConsent:pairConsent});
  assert.equal(started.status,202,await started.clone().text());
  const job=await started.json(),sent=f.queueInputs[0];
  assert.equal(sent.endpoint,'/'+model);
  assert.deepEqual(sent.body.image_urls.map(f.uploadedBytes),bytes.map(photo=>new Uint8Array(photo)));
  assert.deepEqual(Object.keys(sent.body).sort(),['aspect_ratio','duration','generate_audio','image_urls','prompt']);
  assert.equal(sent.body.generate_audio,false);
  assert.ok(sent.body.prompt.endsWith(prompt));
  assert.equal((await(await f.call(handler,'/api/generations/'+job.id)).json()).state,'completed');
  assert.equal(await f.balance(),500-quote.priceCents);
 }finally{await f.mf.dispose()}
});

test('a motion prompt assigns the second source to appearance, compares motion prices and keeps the selected Fal contract through completion',async()=>{
 const f=await fixture({pairInputs:true});
 try{
  await f.fund();
  const handler=await f.service(ALICE,{RIG_REFERENCE_PAIR_ENABLED:'yes'});
  const sources=[{kind:'video',id:f.videoId},{kind:'image',id:f.imageId}];
  const prompt='Make the person in photo B do exactly the same dance as the person in video A.';
  let balance=500;
  for(const [index,model] of [DREAMACTOR_MOTION,KLING_MOTION].entries()){
   if(index===1)f.setCatalogRow(DREAMACTOR_MOTION,{unit_price:0.17,unit:'seconds'});
   const previousReads=f.catalogReads.length;
   const chosen=await pricedPair(f,handler,sources,prompt);
   assert.equal(chosen.model,model);
   assert.deepEqual(f.catalogReads.slice(previousReads).sort(),[DREAMACTOR_MOTION,KLING_MOTION,KLING_REFERENCE].sort());
   assert.equal(chosen.input.providerEstimateUsdMicros,index===0?300000:560000);
   assert.equal(chosen.input.modelSelection.intent,'motion-transfer');
   assert.equal(f.stats().dispatches,index);assert.equal(await f.balance(),balance);
   const submit={quoteId:chosen.quote.id,idempotencyKey:'pair-dance-cost-'+index,transferConsent:pairConsent};
   const accepted=await f.call(handler,'/api/generations',submit);
   assert.equal(accepted.status,202,await accepted.clone().text());
   const job=await accepted.json(),sent=f.queueInputs[index];
   assert.equal(sent.endpoint,'/'+model);assert.deepEqual(f.uploadedBytes(sent.body.image_url),f.image);assert.deepEqual(f.uploadedBytes(sent.body.video_url),f.video);
   if(model===DREAMACTOR_MOTION){
    assert.deepEqual(Object.keys(sent.body).sort(),['image_url','trim_first_second','video_url']);assert.equal(sent.body.trim_first_second,true);
   }else{
    assert.equal(sent.body.prompt,prompt);assert.equal(sent.body.character_orientation,'video');assert.equal(sent.body.keep_original_sound,true);
   }
   balance-=chosen.quote.priceCents;
   const result=await(await f.call(handler,'/api/generations/'+job.id)).json();
   assert.equal(result.state,'completed');
   assert.deepEqual(new Uint8Array(await(await f.call(handler,result.videoPath)).arrayBuffer()),f.video);
   assert.equal((await f.call(handler,'/api/generations',submit)).status,200);
   assert.equal(await f.balance(),balance);assert.equal(f.stats().dispatches,index+1);
  }
 }finally{await f.mf.dispose()}
});

test('a persisted pre-selection quote still dispatches and reads the original Kling job for its confirmed price',async()=>{
 const f=await fixture({pairInputs:true,resultSeconds:4});
 try{
  await f.fund();
  const h=await f.service(ALICE,{RIG_REFERENCE_PAIR_ENABLED:'yes'});
  const sources=[{kind:'image',id:f.imageId},{kind:'image',id:await f.source('image')}];
  const {quote,input}=await pricedPair(f,h,sources,exactTextPrompt,4);
  // The previous release stored these fields and pinned Kling even for painting prompts.
  delete input.modelSelection;
  input.data.prompt=input.prompt=paintedCharacterPrompt;
  input.refs=input.refs.map(({id,kind,sha256})=>({id,kind,sha256}));
  await f.db.prepare('UPDATE rig_generation_quotes SET input_json=? WHERE id=?').bind(JSON.stringify(input),quote.id).run();
  const from=f.catalogReads.length;
  const response=await f.call(h,'/api/generations',{quoteId:quote.id,idempotencyKey:'original-kling-quote',transferConsent:pairConsent});
  assert.equal(response.status,202,await response.clone().text());
  const job=await response.json();
  assert.equal((await(await f.call(h,'/api/generations/'+job.id)).json()).state,'completed');
  assert.ok(f.catalogReads.slice(from).length>0);assert.ok(f.catalogReads.slice(from).every(model=>model===KLING_REFERENCE));
  assert.equal(f.queueInputs[0].endpoint,'/'+KLING_REFERENCE);assert.ok(f.queueInputs[0].body.prompt.endsWith(paintedCharacterPrompt));
  assert.equal(await f.balance(),500-quote.priceCents);
 }finally{await f.mf.dispose()}
});

test('an unavailable price for the best matched reference model prevents quoting or switching after confirmation',async()=>{
 const f=await fixture({pairInputs:true});
 try{
  await f.fund();
  const h=await f.service(ALICE,{RIG_REFERENCE_PAIR_ENABLED:'yes'});
  const sources=[{id:f.imageId,kind:'image'},{id:f.videoId,kind:'video'}];
  const {quote,model}=await pricedPair(f,h,sources,exactTextPrompt);assert.equal(model,KLING_REFERENCE);
  f.setCatalogRow(KLING_REFERENCE,null);
  const spec={quality:REFERENCE_PAIR,sources,prompt:exactTextPrompt,durationSeconds:5,transferPolicy:pairConsent};
  const unavailable=await f.call(h,'/api/generation-quotes',spec);
  assert.equal(unavailable.status,503,await unavailable.clone().text());
  assert.equal((await f.db.prepare('SELECT COUNT(*) n FROM rig_generation_quotes').first()).n,1);
  const recovered=await f.call(h,'/api/generations',{quoteId:quote.id,idempotencyKey:'pair-pinned-price',transferConsent:pairConsent});
  const result=await recovered.json();assert.equal(result.state,'failed');assert.equal(result.refundConfirmed,true);
  assert.equal(f.stats().dispatches,0);assert.equal(f.providerUploads(),0);assert.equal(await f.balance(),500);
 }finally{await f.mf.dispose()}
});

test('reference pair refuses forged roles, synthetic durations and third-party assets before charging',async()=>{
 const f=await fixture({pairInputs:true});try{
  await f.fund();
  const handler=await f.service(ALICE,{RIG_REFERENCE_PAIR_ENABLED:'yes'});
  const sources=[{id:f.videoId,kind:'video'},{id:f.imageId,kind:'image'}];
  const base={quality:REFERENCE_PAIR,sources,prompt:'Move B behind A.',durationSeconds:4,transferPolicy:'fal-temporary-links-v1'};
  const stranger=await f.source('image',BOB);
  for(const change of [{sources:[sources[0],{id:stranger,kind:'image'}]},{sources:[{...sources[0],kind:'image'},sources[1]]},{sources:[{...sources[0],durationSeconds:3},sources[1]]},{sources:[sources[0],sources[0]]},{prompt:' '},{durationSeconds:4.1},{model:DREAMACTOR_MOTION},{modelSelection:{model:DREAMACTOR_MOTION}},{faceId:f.imageId},{transferPolicy:undefined}]){
   assert.equal((await f.call(handler,'/api/generation-quotes',{...base,...change})).status,400);
  }
  assert.equal(f.stats().dispatches,0);assert.equal(f.providerUploads(),0);assert.equal(await f.balance(),500);
 }finally{await f.mf.dispose()}
});

test('reference pair returns the classified 422 reason and releases the customer reservation once',async()=>{
 const f=await fixture({pairInputs:true});try{
  await f.fund();f.setOutcome('pair-input-unavailable');
  const h=await f.service(ALICE,{RIG_REFERENCE_PAIR_ENABLED:'yes'}),policy='fal-temporary-links-v1';
  const base={quality:REFERENCE_PAIR,sources:[{id:f.videoId,kind:'video'},{id:f.imageId,kind:'image'}],prompt:'Repeat the opening pose of A in the style of B.',durationSeconds:4,transferPolicy:policy};
  const quoted=await f.call(h,'/api/generation-quotes',base);
  assert.equal(quoted.status,201,await quoted.clone().text());const quote=await quoted.json();
  const submission=await f.call(h,'/api/generations',{quoteId:quote.id,idempotencyKey:'pair-rejected-refund',transferConsent:policy});
  assert.equal(submission.status,202,await submission.clone().text());const job=await submission.json(),path='/api/generations/'+job.id;
  assert.equal(await f.balance(),500-quote.priceCents);
  for(let i=0;i<2;i++){
   const result=await(await f.call(h,path)).json();assert.equal(result.state,'failed');assert.equal(result.refundConfirmed,true);
   assert.equal(result.failureCode,'provider_input_unavailable');assert.ok(result.failureReason.en);assert.equal(await f.balance(),500);
  }
  assert.equal(f.stats().dispatches,1);
  assert.equal((await f.db.prepare("SELECT COUNT(*) n FROM rig_ledger WHERE event_id LIKE 'release:%'").first()).n,1);
 }finally{await f.mf.dispose()}
});

test('reference pair requires fresh consent, a current quote, sufficient provider budget and both real input durations',async()=>{
 const f=await fixture({owner:true,editVideo:true,recastVideoDuration:16});
 try{
  const policy='fal-temporary-links-v1',sources=[{id:f.videoId,kind:'video'},{id:f.imageId,kind:'image'}];
  const base={quality:REFERENCE_PAIR,sources,prompt:'Let A follow the color palette in B.',durationSeconds:3,transferPolicy:policy};
  const armed={RIG_REFERENCE_PAIR_ENABLED:'yes'},h=await f.service(ALICE,armed);
  const disabled=await f.service();assert.ok(!(await(await f.call(disabled,REFERENCE_PAIR_CONFIG_PATH)).json()).qualities.includes(REFERENCE_PAIR));
  assert.equal((await f.call(disabled,'/api/generation-quotes',base)).status,503);
  const over=await f.call(await f.service(ALICE,{...armed,RIG_CLOSED_VIDEO_MAX_USD_MICROS:'2000000'}),'/api/generation-quotes',base);
  assert.equal(over.status,400);assert.equal((await over.json()).code,'provider_limit_exceeded');
  assert.equal((await f.call(h,'/api/generation-quotes',{...base,sources:[sources[0],{id:await f.source('video'),kind:'video'}]})).status,400);
  const quote=await(await f.call(h,'/api/generation-quotes',base)).json();
  assert.equal(quote.providerEstimateUsdMicros,2679000);
  const confirm={quoteId:quote.id,idempotencyKey:'pair-consent-bound'};
  const post=body=>h(new Request(SITE+'/api/generations',{method:'POST',headers:{origin:SITE,'content-type':'application/json'},body:JSON.stringify(body)}));
  assert.equal((await post(confirm)).status,400);
  const saved=JSON.parse((await f.db.prepare('SELECT input_json FROM rig_generation_quotes WHERE id=?').bind(quote.id).first()).input_json);
  saved.refs.reverse();
  await f.db.prepare('UPDATE rig_generation_quotes SET input_json=? WHERE id=?').bind(JSON.stringify(saved),quote.id).run();
  assert.equal((await post({...confirm,transferConsent:policy})).status,409);
  assert.equal(f.stats().dispatches,0);assert.equal(f.providerUploads(),0);
 }finally{await f.mf.dispose()}
});

test('reference pair displays an unaffordable price before accepting a redeemed Android tester code as real backing',async()=>{
 const f=await fixture({pairInputs:true});try{
  const now=Date.now(),owner=BOB,env={...f.env,RIG_PRODUCTION_OWNER_USER_ID:owner,RIG_PRODUCTION_SITES_BRIDGE_KEY:'ab'.repeat(32),RIG_REFERENCE_PAIR_ENABLED:'yes',RIG_PROMPT_EDIT_ENABLED:'yes'};
  const h=await f.service(ALICE,env),policy='fal-temporary-links-v1';
  const select={quality:REFERENCE_PAIR,sources:[{id:f.imageId,kind:'image'},{id:f.videoId,kind:'video'}],durationSeconds:3,prompt:'Borrow the colors of A and use the framing of B.',transferPolicy:policy};
  const unpaid=await f.call(h,'/api/generation-quotes',select);
  assert.equal(unpaid.status,402,await unpaid.clone().text());const preview=await unpaid.json();assert.equal(preview.code,'insufficient_credits');
  assert.equal(preview.currency,'EUR');assert.equal(preview.durationSeconds,3);assert.ok(preview.priceCents>0);
  assert.equal(preview.id,undefined);assert.equal(preview.providerEstimateUsdMicros,undefined);
  assert.equal((await f.db.prepare('SELECT COUNT(*) n FROM rig_generation_quotes').first()).n,0);
  for(const file of ['0019_native_auth','0025_tester_credit_grants','0026_tester_credit_extra_slot','0027_tester_credit_codes'])await migrate(f.db,'./production-migrations/'+file+'.sql');
  for(const [i,id] of [ALICE,owner].entries())await f.db.prepare('INSERT INTO rig_sites_identities(site_id,subject_hash,user_id,created_at) VALUES(?,?,?,?)').bind(env.RIG_PRODUCTION_SITE_ID,String(i+1).repeat(64),id,now).run();
  const code='RIG-'+crypto.randomUUID().replaceAll('-','').toUpperCase();
  const payload={idempotencyKey:crypto.randomUUID(),codeId:crypto.randomUUID(),codeHash:await ownerSecurityHash(code),amountCents:500,campaign:TESTER_CODE_CAMPAIGN};
  const req=(path,data)=>new Request(SITE+path,{method:'POST',headers:{origin:SITE,'content-type':'application/json'},body:JSON.stringify(data)});
  const verification=await verificationFor(f.db,owner,'tester-code-issue',payload,now,{env});
  const issued=await handleOwnerTesterCreditCodes(req('/api/owner/tester-credit-codes',{...payload,verification}),env,{userId:owner,now});
  assert.equal(issued.status,201,await issued.clone().text());
  const redeemed=await handleTesterCreditCodeRedeem(req('/api/tester-credit-codes/redeem',{code}),env,{userId:ALICE,now});
  assert.equal(redeemed.status,200,await redeemed.clone().text());assert.equal(await f.balance(),500);
  const cfg=await(await f.call(h,REFERENCE_PAIR_CONFIG_PATH)).json();assert.ok(cfg.qualities.includes(REFERENCE_PAIR));assert.ok(cfg.qualities.includes('prompt-edit'));
  const priced=await f.call(h,'/api/generation-quotes',select);assert.equal(priced.status,201,await priced.clone().text());
  const quote=await priced.json();assert.equal(quote.priceCents,preview.priceCents);
  const queued=await f.call(h,'/api/generations',{quoteId:quote.id,idempotencyKey:'voucher-pair',transferConsent:policy});
  assert.equal(queued.status,202,await queued.clone().text());assert.equal((await queued.json()).state,'queued');
  assert.equal(f.stats().dispatches,1);assert.equal(await f.balance(),500-quote.priceCents);
 }finally{await f.mf.dispose()}
});
test('legacy invitation keeps its bounded prompt-edit option on the reference-pair config path',async()=>{
 const f=await fixture();try{
  await seedFirstTester(f);
  const h=await f.service(ALICE,{RIG_REFERENCE_PAIR_ENABLED:'yes',RIG_PROMPT_EDIT_ENABLED:'yes'});
  const config=await(await f.call(h,REFERENCE_PAIR_CONFIG_PATH)).json();
  assert.ok(config.qualities.includes('prompt-edit'));assert.ok(!config.qualities.includes(REFERENCE_PAIR));
  assert.equal(config.invitationLimits.promptEditMaxDurationSeconds,6);assert.equal(config.invitationLimits.remainingAttempts,2);
 }finally{await f.mf.dispose()}
});

function authenticatedIngressCase(platform,kinds,{windowScene=false}={}){
 const title=windowScene?'website authenticated production ingress delivers the thirteen-second window scene with the selected editor':platform+' authenticated production ingress accepts '+kinds.join('+')+' only after quote, transfer consent and customer passkey';
 test(title,async t=>{
  const motion=kinds[0]==='video'&&kinds[1]==='image';
  const durationSeconds=windowScene?13:motion?5:4;
  const f=await fixture({pairInputs:true,resultSeconds:durationSeconds,windowScene});
  try{
   const startingCredit=windowScene?1200:500;
   if(windowScene)await seedVerifiedPaidCredit(f.db,ALICE,startingCredit);else await f.fund();
   const env={...f.env,...(windowScene?{RIG_PROMPT_EDIT_ENABLED:'yes',RIG_CLOSED_VIDEO_MAX_CENTS:'1200'}:{}),RIG_REFERENCE_PAIR_ENABLED:'yes',RIG_PRODUCTION_SITES_BRIDGE_KEY:'ab'.repeat(32),RIG_NATIVE_ANDROID_SIGNING_SHA256:Array(32).fill('BA').join(':')};
   const site=env.RIG_PRODUCTION_SITE_ID,subject='local-pair-'+platform,encoder=new TextEncoder();
   const hash=await sitesDigest(encoder.encode(site+'\0'+subject));
   await f.db.prepare('INSERT INTO rig_sites_identities(site_id,subject_hash,user_id,created_at) VALUES(?,?,?,?)').bind(site,hash,ALICE,Date.now()).run();
   const authenticator=await installTestCustomerCredential(f.db,ALICE);
   const worker=createProductionCommerceWorker({...testCheckoutFunding,network:f.provider});
   let token;
   if(platform==='android'){
    await migrate(f.db,'./production-migrations/0019_native_auth.sql');
    const verifier='v'.repeat(43),authorization=await issueNativeAuthorization(f.db,{siteId:site,subjectHash:hash,userId:ALICE,challenge:await nativePkceChallenge(verifier)});
    token=(await exchangeNativeAuthorization(f.db,{code:authorization.code,codeVerifier:verifier})).accessToken;
   }
   async function call(path,data,mediaHeaders={}){
    const method=data===undefined?'GET':'POST',headers=new Headers(mediaHeaders);
    const media=data instanceof Uint8Array;
    const body=media?data:data===undefined?new Uint8Array():encoder.encode(JSON.stringify(data));
    if(data!==undefined&&!media)headers.set('content-type','application/json');
    if(platform==='website'){
     const siteEnv={RIG_SITES_PROJECT_ID:site,RIG_SITES_BRIDGE_ORIGIN:BRIDGE,RIG_SITES_PRODUCER_ORIGIN:SITE,RIG_SITES_BRIDGE_KEY:env.RIG_PRODUCTION_SITES_BRIDGE_KEY};
     return worker.fetch(await signSitesBridgeRequest({env:siteEnv,subject,path,method,headers,body}),env);
    }
    headers.set('authorization','Bearer '+token);
    if(media){headers.set('x-rig-native-body-sha256',await sitesDigest(body));headers.set('content-length',String(body.length));}
    return worker.fetch(new Request(BRIDGE+path.replace('/api/','/api/native/'),{method,headers,...(method==='POST'?{body}:{})}),env);
   }
   const config=await call(REFERENCE_PAIR_CONFIG_PATH);assert.equal(config.status,200,await config.clone().text());
   assert.ok((await config.json()).qualities.includes(REFERENCE_PAIR));
   const sources=[], bytes=pairMedia(f, kinds);
   for(const [index,kind] of kinds.entries()){
    const response=await call('/api/assets',bytes[index],{'content-type':kind==='video'?'video/mp4':'image/jpeg','x-rig-asset-kind':kind,...(kind==='video'?{'x-rig-duration-seconds':windowScene?'13':'5','x-rig-keep-sound':'true'}:{})});
    assert.equal(response.status,201,await response.clone().text());sources.push({kind,id:(await response.json()).id});
   }
   const policy=pairConsent,prompt=windowScene?windowPrompt:motion?'Make the person in photo B do exactly the same dance as the person in video A.':exactTextPrompt;
   const priced=await call('/api/generation-quotes',{quality:REFERENCE_PAIR,sources,durationSeconds,prompt,transferPolicy:policy});
   assert.equal(priced.status,201,await priced.clone().text());
   const quote=await priced.json();assert.equal(quote.currency,'EUR');assert.ok(quote.priceCents>0);assert.equal(quote.providerEstimateUsdMicros,undefined);
   assert.equal(quote.modelLabel,windowScene?'Kling 4 Edit':motion?'DreamActor v2':'Kling 4');
   const stored=await f.db.prepare('SELECT model,price_cents,input_json FROM rig_generation_quotes WHERE id=?').bind(quote.id).first();
   if(windowScene){
    const input=JSON.parse(stored.input_json),source=inspectMp4(new Uint8Array(bytes[1]));
    assert.deepEqual([source.width,source.height,source.durationSeconds,source.hasAudio],[960,720,13,true]);
    assert.equal(quote.selectionReason,'scene-replacement');assert.equal(stored.model,KLING_SCENE_EDIT);
    assert.equal(input.providerEstimateUsdMicros,13*282000);assert.equal(input.profitSnapshot.retailPriceCents,quote.priceCents);
    assert.equal(stored.price_cents,quote.priceCents);assert.equal(quote.durationSeconds,13);
    assert.equal(quote.transferPolicy,pairConsent);assert.equal(quote.transferConsentRequired,true);
   }
   let approval=quote;
   if(platform==='website'){
    const approved=await call('/api/chatgpt/quote-approvals',{quoteId:quote.id});assert.equal(approved.status,201,await approved.clone().text());approval=await approved.json();
   }
   assert.match(approval.approvalToken,/^[A-Za-z0-9_-]{43}$/);
   const payload={quoteId:quote.id,idempotencyKey:approval.idempotencyKey,transferConsent:policy};
   const missing=await call('/api/generations',{quoteId:quote.id,idempotencyKey:approval.idempotencyKey,approvalToken:approval.approvalToken});
   assert.equal(missing.status,400);
   const noDevice=await call('/api/generations',{...payload,approvalToken:approval.approvalToken});
   assert.ok(!noDevice.ok);
   assert.equal(f.stats().dispatches,0);assert.equal(f.providerUploads(),0);assert.equal(await f.balance(),startingCredit);
   const options=await call('/api/security/verification/options',{operation:'customer-generation',payload});
   assert.equal(options.status,201,await options.clone().text());const challenge=await options.json();
   const credential=authenticator.assertion(challenge.publicKey,{origin:platform==='website'?SITE:configuredAndroidOrigin(env)});
   const submit={...payload,approvalToken:approval.approvalToken,verification:{challengeId:challenge.challengeId,credential}};
   const accepted=await call('/api/generations',submit);assert.equal(accepted.status,202,await accepted.clone().text());
   const job=await accepted.json();assert.equal(job.state,'queued');
   const sent=f.queueInputs[0];assert.equal(sent.endpoint,'/'+stored.model);
   if(motion){
    assert.equal(stored.model,DREAMACTOR_MOTION);assert.deepEqual(f.uploadedBytes(sent.body.video_url),new Uint8Array(bytes[0]));
    assert.deepEqual(f.uploadedBytes(sent.body.image_url),new Uint8Array(bytes[1]));
   }else if(windowScene){
    assert.deepEqual(Object.keys(sent.body).sort(),['video_url','image_urls','prompt','duration','resolution','hdr','keep_audio'].sort());
    assert.equal(sent.body.prompt,'Source A (first) = @Image1\nSource B (second) = @Video1\n'+prompt);
    assert.equal(sent.body.image_urls.length,1);assert.deepEqual(f.uploadedBytes(sent.body.image_urls[0]),new Uint8Array(bytes[0]));
    assert.deepEqual(f.uploadedBytes(sent.body.video_url),new Uint8Array(bytes[1]));
    assert.deepEqual([sent.body.duration,sent.body.resolution,sent.body.keep_audio,sent.body.hdr],[13,'1080p',true,false]);
    assert.deepEqual(JSON.parse(sent.headers['x-fal-object-lifecycle-preference']),{expiration_duration_seconds:86400});assert.equal(sent.headers['x-fal-store-io'],'0');
   }else{
    assert.equal(stored.model,KLING_REFERENCE);assert.ok(sent.body.prompt.endsWith(prompt));
   }
   const finished=await(await call('/api/generations/'+job.id)).json();assert.equal(finished.state,'completed');
   const result=await call(finished.videoPath);assert.equal(result.status,200);const delivered=new Uint8Array(await result.arrayBuffer());assert.deepEqual(delivered,f.resultVideo);
   if(windowScene){
    const {streams}=JSON.parse(execFileSync('ffprobe',['-v','error','-count_frames','-show_entries','stream=codec_type,width,height,duration,nb_read_frames','-of','json','pipe:0'],{input:delivered}));
    const actual=streams.find(stream=>stream.codec_type==='video');
    assert.deepEqual([actual.width,actual.height,Number(actual.duration),Number(actual.nb_read_frames)],[1440,1080,13,390]);
    assert.ok(streams.some(stream=>stream.codec_type==='audio'));
    assert.notEqual(await sitesDigest(delivered),await sitesDigest(new Uint8Array(bytes[1])));
    t.diagnostic(`Local price fixture: ${quote.modelLabel}, ${quote.priceCents} EUR cents. Received distinct 13-second MP4 with ${actual.nb_read_frames} decoded video frames and audio.`);
   }
   assert.equal((await call('/api/generations',submit)).status,200);assert.equal(f.stats().dispatches,1);assert.equal(await f.balance(),startingCredit-quote.priceCents);
  }finally{await f.mf.dispose()}
 });
}
for(const platform of ['website','android'])for(const kinds of pairKinds)authenticatedIngressCase(platform,kinds);
authenticatedIngressCase('website',['image','video'],{windowScene:true});

test('the photo test account reaches the generation quote, everyone else stays paused',async()=>{
 const f=await fixture();try{
  const priceFetch=async(_key,quality)=>({currency:'USD',unit:'second',prices:{[quality]:quality==='photo-standard'?0.112:0.168}});
  const h=await createProductionVideoService({...f.env,RIG_PHOTO_TEST_USER_ID:ALICE},{trustedUserId:ALICE,providerFetch:f.provider,priceFetch});
  assert.ok((await(await f.call(h,'/api/video-config?promptEdit=1')).json()).qualities.includes('photo-standard'));
 }finally{await f.mf.dispose()}
});
test('fixed products: modern web config advertises flat prices, estimates are exact and unprofitable rates are refused',async()=>{
 const f=await fixture();try{
  let rate=null;const reads=[];
  const priceFetch=async(_key,quality)=>{reads.push(quality);return {currency:'USD',unit:'second',prices:{[quality]:rate??(quality==='photo-standard'?0.112:0.168)}};};
  const paused=await createProductionVideoService(f.env,{trustedUserId:ALICE,providerFetch:f.provider,priceFetch});
  assert.deepEqual((await(await f.call(paused,'/api/video-config?promptEdit=1')).json()).qualities.slice(-3),['photo-standard','photo-pro','video-swap'],'photo products are open without the test account');
  const h=await createProductionVideoService({...f.env,RIG_PHOTO_TEST_USER_ID:ALICE},{trustedUserId:ALICE,providerFetch:f.provider,priceFetch});
  assert.deepEqual((await(await f.call(h,'/api/video-config')).json()).qualities,['standard','pro','edit-standard']);
  const modern=await(await f.call(h,'/api/video-config?promptEdit=1')).json();
  assert.deepEqual(modern.qualities.slice(-3),['photo-standard','photo-pro','video-swap']);
  assert.deepEqual(modern.fixedProducts,{'photo-standard':{maxDurationSeconds:9,priceCents:250,currency:'EUR'},'photo-pro':{maxDurationSeconds:10,priceCents:500,currency:'EUR'},'video-swap':{maxDurationSeconds:10,priceCents:500,currency:'EUR'}});
  const noEdit=await createProductionVideoService({...f.env,RIG_PHOTO_TEST_USER_ID:ALICE,RIG_EDIT_ENABLED:'no'},{trustedUserId:ALICE,providerFetch:f.provider,priceFetch});
  assert.ok(!(await(await f.call(noEdit,'/api/video-config?promptEdit=1')).json()).qualities.includes('video-swap'));
  assert.equal((await f.call(noEdit,'/api/estimate/fal?quality=video-swap&duration=5')).status,400);
  for(const [quality,duration,cents] of [['photo-standard','9',250],['photo-pro','10',500],['video-swap','10',500],['photo-standard','3',250]]){
   const r=await f.call(h,`/api/estimate/fal?quality=${quality}&duration=${duration}`);assert.equal(r.status,200,await r.clone().text());
   const estimate=await r.json();assert.equal(estimate.customerProposal.priceCents,cents);assert.doesNotMatch(JSON.stringify(estimate),/usdMicros|profitSnapshot|marginCents/);
  }
  for(const [quality,duration] of [['photo-standard','9.5'],['photo-pro','10.5'],['video-swap','11']]){
   const r=await f.call(h,`/api/estimate/fal?quality=${quality}&duration=${duration}`);assert.equal(r.status,400);assert.equal((await r.json()).code,'fixed_duration');
  }
  rate=0.6;const refused=await f.call(h,'/api/estimate/fal?quality=photo-standard&duration=9');assert.equal(refused.status,400);assert.equal((await refused.json()).code,'provider_limit_exceeded');
  rate=null;await f.fund();
  for(const [quality,cents] of [['photo-standard',250],['photo-pro',500]]){
   const r=await f.call(h,'/api/generation-quotes',{imageId:f.imageId,videoId:f.videoId,quality,keepSound:false});assert.equal(r.status,201,await r.clone().text());
   const quote=await r.json();assert.equal(quote.priceCents,cents);assert.equal(quote.quality,quality);
  }
  rate=0.6;assert.equal((await f.call(h,'/api/generation-quotes',{imageId:f.imageId,videoId:f.videoId,quality:'photo-pro',keepSound:false})).status,400);
  assert.equal(f.stats().dispatches,0);
 }finally{await f.mf.dispose()}
});

for (const stage of ['submission','result']) {
 test(`photo-standard retains the customer's verified subject rejection from ${stage} across quote and atomic reservation`,async()=>{
  const f=await fixture();
  try {
   await f.fund();
   const selection={imageId:f.imageId,videoId:f.videoId,quality:'photo-standard'};
   const subjectError=()=>Response.json({detail:[{loc:['body'],type:'input_value_error',msg:
    'Image recognition failed. Please make sure your image meets the requirements. Error: No complete upper body detected in the image; ensure the upper body is clearly visible.'}]},{status:422});
   const priceFetch=async(_key,quality)=>({currency:'USD',unit:'second',prices:{[quality]:0.112}});
   let submissions=0;
   const providerFetch=async(url,init)=>{
    const endpoint=new URL(url);
    if(endpoint.origin==='https://queue.fal.run'){
     if(init.method==='POST'){
      assert.equal(endpoint.pathname,'/'+KLING_MOTION);
      submissions++;
      if(stage==='submission')return subjectError();
     }else if(!endpoint.pathname.endsWith('/status'))return subjectError();
    }
    return f.provider(url,init);
   };
   const service=await createProductionVideoService(f.env,{trustedUserId:ALICE,providerFetch,priceFetch});
   const quote=()=>f.call(service,'/api/generation-quotes',selection);
   const initial=await quote(),stale=await quote();
   assert.equal(initial.status,201);assert.equal(stale.status,201);
   const initialQuote=await initial.json(),staleQuote=await stale.json();
   const submitted=await f.call(service,'/api/generations',{quoteId:initialQuote.id,idempotencyKey:'fixed-photo'});
   const job=await submitted.json();
   const failure=stage==='result'?await (await f.call(service,'/api/generations/'+job.id)).json():job;
   assert.equal(failure.failureCode,'provider_subject_not_detected');
   assert.equal(failure.refundConfirmed,true);
   const denied=await quote();assert.equal(denied.status,400);assert.equal((await denied.json()).code,'subject_rejected');
   const confirmation=await f.call(service,'/api/generations',{quoteId:staleQuote.id,idempotencyKey:'stale-fixed-photo'});
   assert.equal(confirmation.status,409);assert.equal((await confirmation.json()).code,'subject_rejected');

   // Exercise the reservation write itself, independently of the HTTP precheck.
   const productionContext=await createProductionGenerationContext(f.env);
   const stores=createD1GenerationStores(f.db,{mode:'live',dispatchMode:'paid',productionContext});
   const stored=await stores.quotes.getOwned(ALICE,staleQuote.id);
   const admission=await beginCustomer(f.db,stores,{userId:ALICE,quoteId:stored.id,idempotencyKey:'atomic-fixed-photo',quote:stored});
   assert.equal(admission.kind,'subject_rejected');
   assert.equal(await stores.jobs.hasKnownSubjectRejection(BOB,stored.input.refs[0].sha256),false);
   assert.equal(await stores.jobs.hasKnownSubjectRejection(ALICE,'f'.repeat(64)),false);
   assert.equal((await f.db.prepare('SELECT COUNT(*) AS n FROM rig_generation_jobs').first()).n,1);
   assert.equal(await f.balance(),500);
   assert.equal(submissions,1);
  } finally {await f.mf.dispose();}
 });
}

for(const mode of ['expired status','expired result','status 504','result 504','generic error','typed timeout']){
 test('photo-standard automatically releases one video once on a confirmed Fal timeout: '+mode,async()=>{
  const f=await fixture();
  try{
   await seedClosedCredits(f);
   const requestId=crypto.randomUUID(),env={...f.env,RIG_PRODUCTION_COLLECTION_ENABLED:'yes'};
   const priceFetch=async(_key,quality)=>({currency:'USD',unit:'second',prices:{[quality]:0.112}});
   let reads=0,confirmed=false;
   const network=async(url,init)=>{
    const u=new URL(url);
    if(u.origin==='https://queue.fal.run'){
     if(init.method==='POST'){
      assert.equal(u.pathname,'/'+KLING_MOTION);
      await f.provider(url,init);
      return Response.json({request_id:requestId});
     }
     if(u.pathname.endsWith('/status')){
      if(!confirmed || mode==='status 504')return new Response('Gateway timeout',{status:504});
      if(mode==='expired status')return new Response(null,{status:404});
      const status={request_id:requestId,status:'COMPLETED'};
      if(mode==='generic error')status.error='private diagnostic';
      if(mode==='typed timeout')status.error_type='request_timeout';
      return Response.json(status);
     }
     // The failed result body can stall. Terminal proof comes from metadata.
     if(mode==='result 504')return new Response(new ReadableStream({}),{status:504});
     return new Response(null,{status:mode==='expired result'?404:504});
    }
    if(u.origin==='https://api.fal.ai' && u.pathname==='/v1/models/requests/by-endpoint'){
     assert.equal(u.searchParams.get('request_id'),requestId);
     assert.equal(u.searchParams.get('endpoint_id'),KLING_MOTION);
     reads++;
     return Response.json({has_more:false,next_cursor:null,items:[{
      request_id:requestId,endpoint_id:KLING_MOTION,status_code:504,
      sent_at:'2025-01-01T10:00:00Z',started_at:'2025-01-01T10:00:01Z',
      ended_at:confirmed?'2025-01-01T10:30:07Z':null
     }]});
    }
    return f.provider(url,init);
   };
   const service=await createProductionVideoService(env,{trustedUserId:ALICE,providerFetch:network,priceFetch});
   const quote=await (await f.call(service,'/api/generation-quotes',{imageId:f.imageId,videoId:f.videoId,quality:'photo-standard'})).json();
   const job=await (await f.call(service,'/api/generations',{quoteId:quote.id,idempotencyKey:'fixed-timeout'})).json();
   assert.equal(job.state,'queued');assert.equal(await f.balance(),250);
   const run=()=>collectProduction(env,{network});
   const path='/api/generations/'+job.id;
   assert.equal((await run()).unavailable,1);
   assert.equal(reads,1);assert.equal(await f.balance(),250);
   assert.equal((await f.db.prepare('SELECT state FROM rig_generation_jobs WHERE id=?').bind(job.id).first()).state,'queued');
   confirmed=true;
   if(mode==='result 504')await Promise.all([run(),f.call(service,path)]);
   else assert.equal((await run()).videosChecked,1);
   assert.equal((await run()).videosChecked,0);
   const terminal=(await (await f.call(service,'/api/generations/recent')).json()).job;
   assert.equal(terminal.state,'failed');assert.equal(terminal.failureCode,'provider_timeout');
   assert.equal(terminal.refundConfirmed,true);
   assert.match(terminal.failureReason.nl,/tijd/);assert.match(terminal.failureReason.en,/timed out/);assert.match(terminal.failureReason.fr,/délai/);
   assert.doesNotMatch(JSON.stringify(terminal),/private diagnostic|Gateway timeout/);
   assert.deepEqual(await (await f.call(service,path)).json(),terminal);
   assert.equal(await f.balance(),500);assert.equal(f.stats().dispatches,1);
   assert.equal(reads,mode==='typed timeout'?1:2);
   const ledger=await f.db.prepare('SELECT event_id,delta FROM rig_ledger WHERE user_id=? AND event_id IN (?,?,?) ORDER BY event_id').bind(ALICE,'release:'+job.id,'reserve:'+job.id,'settle:'+job.id).all();
   assert.deepEqual(ledger.results,[{event_id:'release:'+job.id,delta:250},{event_id:'reserve:'+job.id,delta:-250}]);
  }finally{await f.mf.dispose();}
 });
}
