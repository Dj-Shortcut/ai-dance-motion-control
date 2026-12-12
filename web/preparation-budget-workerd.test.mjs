import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {Miniflare} from 'miniflare';
import {createProductionGenerationContext} from './production-generation-context.mjs';
import {seedVerifiedPaidCredit} from './funding-test-support.mjs';
import {createPreparationBudget,consumePreparationReservation,preparationRequestBytes,preparationDeniedResponse,PREPARATION_MAX_BYTES,PREPARATION_LIMITS,PREPARATION_LIFETIME_ALLOWANCE} from './preparation-budget.mjs';

const SITE='https://rig-motion-studio.shortcutcomputerguy.chatgpt.site',BRIDGE='https://rig-api.shortcut-computerguy.workers.dev';
const ALICE='u-12345678-1234-4123-8123-123456789abc',BOB='u-22345678-1234-4123-8123-123456789abc';
// Each attempt opens its own loopback connection to the local D1 proxy. Racing a few hundred of them at once
// overflows the listen queue on macOS (ECONNRESET), so larger races run in waves that are still concurrent and
// sized so that one wave crosses the shared ceiling.
async function inWaves(attempts,size=120){const outcomes=[];for(let i=0;i<attempts.length;i+=size)outcomes.push(...await Promise.all(attempts.slice(i,i+size).map(attempt=>attempt())));return outcomes;}
async function migrate(db,file){const sql=(await readFile(new URL(file,import.meta.url),'utf8')).replace(/^\s*--.*$/gm,'');for(const q of sql.split(';').map(x=>x.trim()).filter(Boolean))await db.prepare(q).run();}
async function fixture({owner=false}={}){
 const mf=new Miniflare({cf:false,modules:true,script:'export default {fetch(){return new Response(null,{status:404})}}',compatibilityDate:'2026-01-01',d1Databases:{DB:'legacy',PRODUCTION_DB:'production'}});
 const db=await mf.getD1Database('PRODUCTION_DB'),legacy=await mf.getD1Database('DB');
 await migrate(db,'./production-schema.sql');
 // Exercise the additive upgrade too when running against an older baseline.
 if(!await db.prepare("SELECT name FROM sqlite_master WHERE name='rig_preparation_reservations'").first())await migrate(db,'./production-migrations/0005_preparation_budget.sql');
 await db.prepare("INSERT INTO rig_payment_environment VALUES(1,'live')").run();
 await db.prepare('INSERT INTO rig_production_tenant VALUES(1,?,?,?,?,?,?,?)').bind('prep-fixture','live','appgprj_6aeec13b50448191b88da670dac8aa98',SITE,BRIDGE,'pfl_PREPARATION',BRIDGE+'/api/payments/webhook').run();
 const env={DB:legacy,PRODUCTION_DB:db,RIG_PRIVATE_SERVICE_ONLY:'yes',RIG_PRODUCTION_PAYMENTS_ENABLED:'yes',RIG_PRODUCTION_VIDEO_ENABLED:'yes',MOLLIE_LIVE_API_KEY:'live_fixture',RIG_PRODUCTION_MOLLIE_PROFILE:'pfl_PREPARATION',RIG_PRODUCTION_ENVIRONMENT_ID:'prep-fixture',RIG_PRODUCTION_SITE_ID:'appgprj_6aeec13b50448191b88da670dac8aa98',RIG_PRODUCTION_SITE_ORIGIN:SITE,RIG_PRODUCTION_BRIDGE_ORIGIN:BRIDGE,RIG_PRODUCTION_WEBHOOK_URL:BRIDGE+'/api/payments/webhook',RIG_PRODUCTION_PACKAGES:'[]',...(owner?{RIG_PRODUCTION_OWNER_USER_ID:ALICE}:{})};
 const context=await createProductionGenerationContext(env);assert.ok(context);
 let now=Date.parse('2026-11-09T12:00:00Z');
 const budget=createPreparationBudget(db,{productionContext:context,clock:()=>now});
 const seed=(userId,cents=500)=>seedVerifiedPaidCredit(db,userId,cents);
 const promo=async userId=>{
  await db.prepare("INSERT INTO rig_production_invitation(id,code_hash,amount_cents,created_at,expires_at,source_environment_id,source_invitation_id,source_invalidated_at,redeemed_by,redeemed_at) VALUES(1,?,500,?,?,'rig-public-test-v1',1,?,?,?)").bind('a'.repeat(64),now-1,now+86400000,now-2,userId,now).run();
  await db.prepare("INSERT INTO rig_ledger(event_id,user_id,delta) VALUES('promo:rig-first-tester-v1',?,500)").bind(userId).run();
 };
 const totals=()=>db.prepare('SELECT COUNT(*) operations,COALESCE(SUM(bytes),0) bytes FROM rig_preparation_reservations').first();
 return {mf,db,legacy,context,budget,seed,promo,totals,nextDay:()=>{now+=86400000;}};
}

test('preparation budget validates trusted scope and byte bounds; no-credit and frozen accounts consume no allowance',async()=>{
 const f=await fixture();try{
  assert.throws(()=>createPreparationBudget(f.db,{productionContext:{...f.context}}));
  assert.throws(()=>createPreparationBudget(f.legacy,{productionContext:f.context}));
  const req=value=>new Request(SITE+'/api/assets',{headers:value===undefined?{}:{'content-length':value}});
  assert.equal(preparationRequestBytes(req()),PREPARATION_MAX_BYTES);
  assert.equal(preparationRequestBytes(req('100')),100);
  for(const value of ['0','-1','1e3','1.2','0001',String(PREPARATION_MAX_BYTES+1),'9007199254740992'])assert.equal(preparationRequestBytes(req(value)),null);
  for(const bytes of [0,-1,1.5,NaN,Infinity,PREPARATION_MAX_BYTES+1])await assert.rejects(f.budget.reserve({userId:ALICE,bytes}));
  await assert.rejects(f.budget.reserve({userId:'browser-owner',bytes:1}));
  assert.equal((await f.budget.reserve({userId:ALICE,bytes:1})).state,'unfunded');
  await f.seed(ALICE);await f.db.prepare('INSERT INTO rig_frozen_accounts(user_id,reason) VALUES(?,?)').bind(ALICE,'fixture').run();
  assert.equal((await f.budget.reserve({userId:ALICE,bytes:1})).state,'frozen');
  assert.deepEqual(await f.totals(),{operations:0,bytes:0});
  assert.equal(preparationDeniedResponse('limited').status,429);assert.equal(preparationDeniedResponse('unfunded').status,402);
  const wording=async scope=>(await preparationDeniedResponse('limited',scope).json()).error;
  assert.match(await wording('day'),/daglimiet.*morgen/);assert.equal(await wording(),await wording('day'));assert.equal(await wording('unknown'),await wording('day'));
  assert.match(await wording('lifetime'),/opgebruikt.*Wachten helpt niet/);assert.equal(preparationDeniedResponse('limited','lifetime').status,429);
 }finally{await f.mf.dispose();}
});

test('concurrent attempts stop at the per-user daily count; unknown and failed attempts stay counted; reservation is one-use and scoped',async()=>{
 const f=await fixture();try{
  await f.seed(ALICE);const admitted=await Promise.all(Array.from({length:25},()=>f.budget.reserve({userId:ALICE,bytes:10})));
  assert.equal(admitted.filter(x=>x.state==='reserved').length,PREPARATION_LIMITS.userOperations);
  assert.deepEqual(await f.totals(),{operations:20,bytes:200});
  const r=admitted.find(x=>x.state==='reserved').reservation;
  assert.equal(consumePreparationReservation({...r},{db:f.db,userId:ALICE,bytes:10}),false);
  assert.equal(consumePreparationReservation(r,{db:f.legacy,userId:ALICE,bytes:10}),false);
  assert.equal(consumePreparationReservation(r,{db:f.db,userId:BOB,bytes:10}),false);
  assert.equal(consumePreparationReservation(r,{db:f.db,userId:ALICE,bytes:11}),false);
  assert.equal(consumePreparationReservation(r,{db:f.db,userId:ALICE,bytes:10}),true);
  assert.equal(consumePreparationReservation(r,{db:f.db,userId:ALICE,bytes:10}),false);
  // There is deliberately no release function: unconsumed or uncertain work
  // cannot reclaim an allowance by reporting a browser-side failure.
  assert.deepEqual(await f.budget.reserve({userId:ALICE,bytes:1}),{state:'limited',scope:'day'});
  // A new day reopens the daily count until the permanent allowance for EUR 5 is spent.
  const days=PREPARATION_LIFETIME_ALLOWANCE.operations/PREPARATION_LIMITS.userOperations;assert.equal(days,3);
  for(let day=1;day<days;day++){
   f.nextDay();
   for(let i=0;i<PREPARATION_LIMITS.userOperations;i++)assert.equal((await f.budget.reserve({userId:ALICE,bytes:10})).state,'reserved');
   assert.deepEqual(await f.budget.reserve({userId:ALICE,bytes:1}),{state:'limited',scope:day===days-1?'lifetime':'day'});
  }
  assert.equal((await f.totals()).operations,PREPARATION_LIFETIME_ALLOWANCE.operations);
  f.nextDay();assert.deepEqual(await f.budget.reserve({userId:ALICE,bytes:1}),{state:'limited',scope:'lifetime'});
  await f.db.prepare("INSERT INTO rig_ledger(event_id,user_id,delta) VALUES('release:fake-positive',?,500)").bind(ALICE).run();
  assert.deepEqual(await f.budget.reserve({userId:ALICE,bytes:1}),{state:'limited',scope:'lifetime'});
  await f.seed(ALICE);assert.equal((await f.budget.reserve({userId:ALICE,bytes:1})).state,'reserved');
  assert.equal((await f.totals()).operations,PREPARATION_LIFETIME_ALLOWANCE.operations+1);
 }finally{await f.mf.dispose();}
});

test('a promotional account has one permanent byte allowance across days; only verified purchased credit extends it',async()=>{
 const f=await fixture();try{
  await f.promo(ALICE);
  const perDay=PREPARATION_LIMITS.userBytes/PREPARATION_MAX_BYTES,days=PREPARATION_LIFETIME_ALLOWANCE.bytes/PREPARATION_LIMITS.userBytes;
  assert.deepEqual([perDay,days],[8,4]);
  for(let day=0;day<days;day++){
   for(let i=0;i<perDay;i++)assert.equal((await f.budget.reserve({userId:ALICE,bytes:PREPARATION_MAX_BYTES})).state,'reserved');
   if(day<days-1)assert.deepEqual(await f.budget.reserve({userId:ALICE,bytes:1}),{state:'limited',scope:'day'});
   f.nextDay();
  }
  assert.deepEqual(await f.totals(),{operations:perDay*days,bytes:PREPARATION_LIFETIME_ALLOWANCE.bytes});
  assert.deepEqual(await f.budget.reserve({userId:ALICE,bytes:1}),{state:'limited',scope:'lifetime'});
  await f.db.prepare("INSERT INTO rig_ledger(event_id,user_id,delta) VALUES('release:returned-credit',?,500)").bind(ALICE).run();
  assert.deepEqual(await f.budget.reserve({userId:ALICE,bytes:1}),{state:'limited',scope:'lifetime'});
  await f.seed(ALICE);assert.equal((await f.budget.reserve({userId:ALICE,bytes:PREPARATION_MAX_BYTES})).state,'reserved');
 }finally{await f.mf.dispose();}
});

test('arbitrary positive ledger entries cannot buy preparation resources and reversed purchases stop backing new work',async()=>{
 const f=await fixture();try{
  await f.db.prepare("INSERT INTO rig_ledger(event_id,user_id,delta) VALUES('unverified-positive',?,500)").bind(ALICE).run();
  assert.equal((await f.budget.reserve({userId:ALICE,bytes:1})).state,'limited');
  const order=await f.seed(ALICE);assert.equal((await f.budget.reserve({userId:ALICE,bytes:1})).state,'reserved');
  // The exact reversal event removes backing even before any operator repairs
  // an inconsistent historical order state; a positive wallet is insufficient.
  await f.db.prepare('INSERT INTO rig_ledger(event_id,user_id,order_id,delta) VALUES(?,?,?,-500)').bind('reverse:'+order,ALICE,order).run();
  assert.equal((await f.budget.reserve({userId:ALICE,bytes:1})).state,'limited');
  assert.deepEqual(await f.totals(),{operations:1,bytes:1});
 }finally{await f.mf.dispose();}
});

test('only the owner has the higher daily count, without consuming a customer lifetime allowance',async()=>{
 const f=await fixture({owner:true});try{
  assert.equal(PREPARATION_LIMITS.ownerOperations,100);assert.equal(PREPARATION_LIMITS.userOperations,20);
  await f.seed(BOB);
  for(let day=0;day<3;day++){
   const outcomes=await Promise.all(Array.from({length:PREPARATION_LIMITS.ownerOperations},()=>f.budget.reserve({userId:ALICE,bytes:1})));
   assert.ok(outcomes.every(value=>value.state==='reserved'));
   assert.deepEqual(await f.budget.reserve({userId:ALICE,bytes:1}),{state:'limited',scope:'day'});
   f.nextDay();
  }
  assert.deepEqual(await f.totals(),{operations:300,bytes:300});
  // A customer next to the owner still stops at the customer count.
  const customer=await Promise.all(Array.from({length:25},()=>f.budget.reserve({userId:BOB,bytes:1})));
  assert.equal(customer.filter(x=>x.state==='reserved').length,PREPARATION_LIMITS.userOperations);
 }finally{await f.mf.dispose();}
});

test('different users concurrently share one global daily operation ceiling',async()=>{
 const f=await fixture();try{
  const users=Array.from({length:16},()=> 'u-'+crypto.randomUUID());for(const user of users)await f.seed(user);
  const outcomes=await inWaves(users.flatMap(userId=>Array.from({length:25},()=>()=>f.budget.reserve({userId,bytes:1}))));
  assert.equal(outcomes.filter(x=>x.state==='reserved').length,PREPARATION_LIMITS.globalOperations);
  assert.ok(outcomes.filter(x=>x.state!=='reserved').every(x=>x.state==='limited'&&x.scope==='day'),'a shared daily ceiling is never reported as a spent personal allowance');
  assert.deepEqual(await f.totals(),{operations:300,bytes:300});
  const perUser=await f.db.prepare('SELECT user_id,COUNT(*) operations FROM rig_preparation_reservations GROUP BY user_id').all();
  assert.ok(perUser.results.length>=2);assert.ok(perUser.results.every(x=>x.operations<=20));
 }finally{await f.mf.dispose();}
});

test('byte caps are atomic across users; a missing length reserves the full bound and the owner has the same ceilings',async()=>{
 const f=await fixture({owner:true});try{
  const users=[ALICE,BOB,...Array.from({length:11},()=> 'u-'+crypto.randomUUID())];for(const user of users.filter(x=>x!==ALICE))await f.seed(user);
  const outcomes=await inWaves(users.flatMap(userId=>Array.from({length:10},()=>()=>f.budget.reserve({userId,bytes:PREPARATION_MAX_BYTES}))),100);
  assert.equal(outcomes.filter(x=>x.state==='reserved').length,96);
  assert.deepEqual(await f.totals(),{operations:96,bytes:PREPARATION_LIMITS.globalBytes});
  const perUser=await f.db.prepare('SELECT user_id,SUM(bytes) bytes FROM rig_preparation_reservations GROUP BY user_id').all();
  assert.ok(perUser.results.every(x=>x.bytes<=PREPARATION_LIMITS.userBytes));
  assert.equal((await f.budget.reserve({userId:ALICE,bytes:1})).state,'limited');
  assert.equal((await f.db.prepare('SELECT COALESCE(SUM(delta),0) balance FROM rig_ledger WHERE user_id=?').bind(ALICE).first()).balance,0);
 }finally{await f.mf.dispose();}
});

test('missing quota storage and a changed payment environment fail closed',async()=>{
 const f=await fixture({owner:true});try{
  await f.db.prepare("UPDATE rig_payment_environment SET mode='test' WHERE id=1").run();
  assert.equal((await f.budget.reserve({userId:ALICE,bytes:1})).state,'limited');
  assert.deepEqual(await f.totals(),{operations:0,bytes:0});
  await f.db.prepare('DROP TABLE rig_preparation_reservations').run();
  await assert.rejects(f.budget.reserve({userId:ALICE,bytes:1}));
 }finally{await f.mf.dispose();}
});
