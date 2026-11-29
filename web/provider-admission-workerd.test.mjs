import {beginCustomerForTest} from './customer-security-test-helper.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {Miniflare} from 'miniflare';
import {createD1GenerationStores} from './d1.mjs';
import {createProductionGenerationContext} from './production-generation-context.mjs';
import {seedVerifiedPaidCredit} from './funding-test-support.mjs';
import {createGenerationHandler} from './generation.mjs';

const USER='u-12345678-1234-4123-8123-123456789abc';
const SITE='https://rig-motion-studio.shortcutcomputerguy.chatgpt.site',BRIDGE='https://rig-api.shortcut-computerguy.workers.dev';
async function fixture({loseAdmissionReceipt=false}={}){
 const mf=new Miniflare({cf:false,modules:true,script:'export default {fetch(){return new Response(null,{status:404})}}',compatibilityDate:'2026-01-01',d1Databases:{DB:'test',PRODUCTION_DB:'production'}});
 const raw=await mf.getD1Database('PRODUCTION_DB'),legacy=await mf.getD1Database('DB');let loseReceipt=loseAdmissionReceipt;
 const db=loseAdmissionReceipt?{prepare(sql){
  const statement=raw.prepare(sql);if(!sql.startsWith('INSERT INTO rig_generation_costs'))return statement;
  return {bind(...args){const bound=statement.bind(...args);return {async run(){const result=await bound.run();if(loseReceipt){loseReceipt=false;throw Error('Lost admission receipt after commit')}return result;}};}};
 },batch:statements=>raw.batch(statements)}:raw;
 const sql=(await readFile(new URL('./production-schema.sql',import.meta.url),'utf8')).replace(/^\s*--.*$/gm,'');for(const statement of sql.split(';').map(v=>v.trim()).filter(Boolean))await db.prepare(statement).run();
 await db.prepare("INSERT INTO rig_payment_environment VALUES(1,'live')").run();
 await db.prepare('INSERT INTO rig_production_tenant VALUES(1,?,?,?,?,?,?,?)').bind('admission-fixture','live','appgprj_6aeec13b50448191b88da670dac8aa98',SITE,BRIDGE,'pfl_FIXTURE',BRIDGE+'/api/payments/webhook').run();
 await seedVerifiedPaidCredit(db,USER,500);
 const env={DB:legacy,PRODUCTION_DB:db,RIG_PRODUCTION_VIDEO_ENABLED:'yes',RIG_PRODUCTION_PAYMENTS_ENABLED:'yes',RIG_PRIVATE_SERVICE_ONLY:'yes',MOLLIE_LIVE_API_KEY:'live_fixture',RIG_PRODUCTION_MOLLIE_PROFILE:'pfl_FIXTURE',RIG_PRODUCTION_ENVIRONMENT_ID:'admission-fixture',RIG_PRODUCTION_SITE_ID:'appgprj_6aeec13b50448191b88da670dac8aa98',RIG_PRODUCTION_SITE_ORIGIN:SITE,RIG_PRODUCTION_BRIDGE_ORIGIN:BRIDGE,RIG_PRODUCTION_WEBHOOK_URL:BRIDGE+'/api/payments/webhook',RIG_PRODUCTION_PACKAGES:'[]'};
 const productionContext=await createProductionGenerationContext(env),stores=createD1GenerationStores(db,{mode:'live',dispatchMode:'paid',productionContext});
 async function begin(){
  const made=await stores.quotes.create({userId:USER,model:'fal-ai/kling-video/v3/pro/motion-control',input:{data:{quality:'pro'},providerEstimateUsdMicros:400000},priceCents:125,pricingVersion:'admission-fixture',durationSeconds:4});
  const quote=await stores.quotes.getOwned(USER,made.id),result=await beginCustomerForTest(db,stores,{userId:USER,quoteId:quote.id,idempotencyKey:crypto.randomUUID(),quote});assert.equal(result.kind,'created');return result.job;
 }
 const costs=()=>db.prepare('SELECT * FROM rig_generation_costs').all().then(r=>r.results);
 const balance=()=>db.prepare('SELECT SUM(delta) balance FROM rig_ledger WHERE user_id=?').bind(USER).first().then(r=>r.balance);
 return {mf,db,stores,productionContext,begin,costs,balance};
}

// Reproduce the shared capacity left on November 27. Only its total and day
// enter the decision. No tester media, identifiers or provider calls are used.
async function recordEarlierSpendToday(db,totalUsdMicros){
 const now=Date.now(),id=crypto.randomUUID(),other='earlier-user';
 const quote=db.prepare(`INSERT INTO rig_generation_quotes
   (id,user_id,model,input_json,price_cents,pricing_version,duration_seconds,expires_at,created_at)
   VALUES(?,?,'earlier-model','{}',1,'earlier',3,?,?)`).bind(id,other,now,now);
 const job=db.prepare(`INSERT INTO rig_generation_jobs
   (id,user_id,quote_id,idempotency_key,price_cents,state,created_at)
   VALUES(?,?,?,?,1,'completed',?)`).bind(id,other,id,id,now);
 const cost=db.prepare(`INSERT INTO rig_generation_costs
   (job_id,quote_id,user_id,funding_kind,provider_estimate_usd_micros,budget_day,authorized_at,snapshot_json)
   VALUES(?,?,?,'credits',?,?,?,'{}')`).bind(id,id,other,totalUsdMicros,new Date(now).toISOString().slice(0,10),now);
 await db.batch([quote,job,cost]);
}

function customerAPI(f,user=USER,afterReserve){
 let exports=0,submissions=0;
 const jobs={...f.stores.jobs,async begin(args){
  const result=await beginCustomerForTest(f.db,f.stores,args);
  if(result.kind==='created'&&afterReserve)await afterReserve();
  return result;
 }};
 const handle=createGenerationHandler({...f.stores,productionContext:f.productionContext,jobs,mode:'live',trustedOrigin:SITE,
  authenticate:async()=>({id:user}),falKey:'local-fixture',pricing:{pro:40,standard:30,version:'incident-fixture'},
  assets:{async getOwned(requestingUser,id){
   assert.equal(requestingUser,user);
   if(id==='photo')return {id,kind:'image',verified:true,sha256:'a'.repeat(64)};
   const durationSeconds={long:11.94,short:4.94}[id];
   if(durationSeconds)return {id,kind:'video',verified:true,durationVerified:true,durationSeconds,sha256:'b'.repeat(64)};
  },async uploadOwned(){exports++;throw Error('Unexpected media export');}},
  results:{store:assert.fail,read:assert.fail},trialGuard:{
   estimate:async(_quality,seconds)=>Math.ceil(seconds)*168000,
   retailPrice:async(_quality,seconds)=>Math.ceil(seconds)*40,
   permits:async()=>true,quoteCurrent:async()=>true,claimOnce:async()=>true}
 },async()=>{submissions++;throw Error('Unexpected generation');});
 async function call(path,data){
  const response=await handle(new Request(SITE+path,data?{method:'POST',headers:{origin:SITE,'content-type':'application/json'},body:JSON.stringify(data)}:{}));
  return {status:response.status,body:await response.json()};
 }
 return {
  quote:videoId=>call('/api/generation-quotes',{imageId:'photo',videoId,quality:'pro',prompt:'Follow the movement in the video.'}),
  confirm:(quoteId,idempotencyKey)=>call('/api/generations',{quoteId,idempotencyKey}),
  recent:()=>call('/api/generations/recent'),
  transfers:()=>({exports,submissions})
 };
}

async function countsFor(db,userId){
 const row=await db.prepare(`SELECT
  (SELECT COUNT(*) FROM rig_generation_quotes WHERE user_id=?1) AS quotes,
  (SELECT COUNT(*) FROM rig_generation_jobs WHERE user_id=?1) AS jobs,
  (SELECT COUNT(*) FROM rig_generation_costs WHERE user_id=?1) AS costs,
  (SELECT COUNT(*) FROM rig_ledger WHERE user_id=?1 AND event_id LIKE 'reserve:%') AS reserves,
  (SELECT COUNT(*) FROM rig_ledger WHERE user_id=?1 AND event_id LIKE 'release:%') AS releases`).bind(userId).first();
 return row;
}

test('the 11.94s tester clip is refused before a quote with 1.45 USD left for the day; 4.94s is quotable',async t=>{
 const f=await fixture();t.after(()=>f.mf.dispose());
 await recordEarlierSpendToday(f.db,8550000);
 const api=customerAPI(f),before=await countsFor(f.db,USER);
 const long=await api.quote('long');
 assert.equal(long.status,409,JSON.stringify(long.body));
 assert.equal(long.body.code,'generation_capacity');
 assert.equal(long.body.generationStarted,false);
 assert.deepEqual(Object.keys(long.body).sort(),['code','error','generationStarted']);
 assert.deepEqual(await countsFor(f.db,USER),before);
 const short=await api.quote('short');
 assert.equal(short.status,201,JSON.stringify(short.body));
 assert.equal(short.body.priceCents,200);
 assert.equal(short.body.durationSeconds,4.94);
 assert.deepEqual(await countsFor(f.db,USER),{...before,quotes:1});
 // Another job uses room after pricing, before customer confirmation.
 await recordEarlierSpendToday(f.db,840000);
 const confirmation=await api.confirm(short.body.id,crypto.randomUUID());
 assert.deepEqual(confirmation,long);
 assert.deepEqual(await countsFor(f.db,USER),{...before,quotes:1});
 assert.equal(await f.balance(),500);
 assert.deepEqual(api.transfers(),{exports:0,submissions:0});
});

test('two individually affordable quotes contend for the same daily funds; the losing reservation is released once before export',async t=>{
 const f=await fixture();t.after(()=>f.mf.dispose());
 await recordEarlierSpendToday(f.db,8550000);
 const other='u-22345678-1234-4123-8123-123456789abc';
 await seedVerifiedPaidCredit(f.db,other,500);
 const otherAPI=customerAPI(f,other),otherQuote=await otherAPI.quote('short');
 assert.equal(otherQuote.status,201,JSON.stringify(otherQuote.body));
 const owned=await f.stores.quotes.getOwned(other,otherQuote.body.id);
 const contender=await beginCustomerForTest(f.db,f.stores,{userId:other,quoteId:owned.id,quote:owned,idempotencyKey:crypto.randomUUID()});
 assert.equal(contender.kind,'created');
 const api=customerAPI(f,USER,async()=>{
  assert.equal(await f.stores.jobs.admitProviderWork(other,contender.job.id),true);
 });
 const quote=await api.quote('short'),key=crypto.randomUUID();
 assert.equal(quote.status,201);
 const result=await api.confirm(quote.body.id,key);
 assert.equal(result.status,200,JSON.stringify(result.body));
 assert.equal(result.body.state,'failed');
 assert.equal(result.body.failureCode,'generation_capacity');
 assert.ok(result.body.failureReason.en);
 assert.equal(result.body.refundConfirmed,true);
 for(const snapshot of [(await api.confirm(quote.body.id,key)).body,(await api.recent()).body.job]){
  assert.equal(snapshot.id,result.body.id);
  assert.equal(snapshot.failureCode,'generation_capacity');
  assert.equal(snapshot.refundConfirmed,true);
 }
 assert.deepEqual(await countsFor(f.db,USER),{quotes:1,jobs:1,costs:0,reserves:1,releases:1});
 assert.equal(await f.balance(),500);
 assert.deepEqual(api.transfers(),{exports:0,submissions:0});
});

test('a released customer balance retains the original provider ceiling when previewing later clips',async t=>{
 const f=await fixture();t.after(()=>f.mf.dispose());
 const api=customerAPI(f);
 assert.equal((await api.quote('long')).status,201);
 const short=await api.quote('short');
 const quote=await f.stores.quotes.getOwned(USER,short.body.id);
 const begun=await beginCustomerForTest(f.db,f.stores,{userId:USER,quoteId:quote.id,quote,idempotencyKey:crypto.randomUUID()});
 assert.equal(await f.stores.jobs.admitProviderWork(USER,begun.job.id),true);
 await f.stores.jobs.markPreparationFailed(USER,begun.job.id);
 assert.equal(await f.balance(),500);
 const before=await countsFor(f.db,USER),long=await api.quote('long');
 assert.equal(long.status,409);
 assert.equal(long.body.code,'generation_capacity');
 assert.deepEqual(await countsFor(f.db,USER),before);
 assert.equal((await api.quote('short')).status,201);
 assert.deepEqual(api.transfers(),{exports:0,submissions:0});
});

test('parallel admission reserves one immutable cost and parallel dispatch wins exactly once',async()=>{
 const f=await fixture();try{
  const job=await f.begin();assert.deepEqual(await Promise.all([f.stores.jobs.admitProviderWork(USER,job.id),f.stores.jobs.admitProviderWork(USER,job.id)]),[true,true]);
  assert.equal((await f.costs()).length,1);assert.deepEqual((await Promise.all([f.stores.jobs.authorizeDispatch(USER,job.id),f.stores.jobs.authorizeDispatch(USER,job.id)])).sort(),[false,true]);
  await f.stores.jobs.markUnknown(USER,job.id);assert.equal(await f.stores.jobs.admitProviderWork(USER,job.id),false);assert.equal((await f.costs()).length,1);assert.equal(await f.balance(),375);
 }finally{await f.mf.dispose()}
});

test('a lost admission receipt leaves its permanent cost and permits only a correct pre-export wallet refund',async()=>{
 const f=await fixture({loseAdmissionReceipt:true});try{
  const job=await f.begin();
  await assert.rejects(f.stores.jobs.admitProviderWork(USER,job.id),/Lost admission receipt/);
  await f.stores.jobs.markPreparationFailed(USER,job.id);assert.equal(await f.balance(),500);assert.equal((await f.costs()).length,1);assert.equal(await f.stores.jobs.authorizeDispatch(USER,job.id),false);
  assert.equal(await f.stores.jobs.confirmFailureRefund(USER,job.id),true);
 }finally{await f.mf.dispose()}
});

test('an admission crossing UTC midnight cannot export or dispatch on its old-day reservation',async()=>{
 const f=await fixture();try{
  const job=await f.begin();assert.equal(await f.stores.jobs.admitProviderWork(USER,job.id),true);
  await f.db.prepare("UPDATE rig_generation_costs SET budget_day='2000-01-01' WHERE job_id=?").bind(job.id).run();
  assert.equal(await f.stores.jobs.admitProviderWork(USER,job.id),false);assert.equal(await f.stores.jobs.authorizeDispatch(USER,job.id),false);
  await f.stores.jobs.markPreparationFailed(USER,job.id);assert.equal(await f.balance(),500);assert.equal((await f.costs()).length,1);
 }finally{await f.mf.dispose()}
});

test('policy changes or corrupt immutable cost evidence cannot reuse an early admission',async()=>{
 const f=await fixture();try{
  const job=await f.begin();assert.equal(await f.stores.jobs.admitProviderWork(USER,job.id),true);
  await f.db.prepare("UPDATE rig_finance_policy SET version='changed-after-admission' WHERE id=1").run();
  assert.equal(await f.stores.jobs.admitProviderWork(USER,job.id),false);assert.equal(await f.stores.jobs.authorizeDispatch(USER,job.id),false);
  await f.stores.jobs.markPreparationFailed(USER,job.id);assert.equal(await f.balance(),500);
  const second=await f.begin();assert.equal(await f.stores.jobs.admitProviderWork(USER,second.id),true);
  await f.db.prepare("UPDATE rig_generation_costs SET snapshot_json='{}' WHERE job_id=?").bind(second.id).run();
  assert.equal(await f.stores.jobs.authorizeDispatch(USER,second.id),false);await f.stores.jobs.markPreparationFailed(USER,second.id);assert.equal(await f.balance(),500);
 }finally{await f.mf.dispose()}
});
