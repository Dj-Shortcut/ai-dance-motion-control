import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {Miniflare} from 'miniflare';
import {handleOwnerCreditCodes} from './owner-credit-codes.mjs';
import {handleOwnerTesterCreditCodes,handleTesterCreditCodeRedeem} from './tester-credit-codes.mjs';
import {verificationFor,installTestOwnerCredential} from './owner-security-test-helper.mjs';
import {ownerSecurityHash} from './owner-security.mjs';
import {issuedCreditCentsSQL} from './credit-backing.mjs';
import {sitesDigest} from './sites-bridge-protocol.mjs';

const OWNER='u-12345678-1234-4123-8123-123456789abc',USER='u-22345678-1234-4123-8123-123456789abc',OTHER='u-32345678-1234-4123-8123-123456789abc',REVIEW='u-42345678-1234-4123-8123-123456789abc';
const ORIGIN='https://rig-motion-studio.shortcutcomputerguy.chatgpt.site',BRIDGE='https://rig-api.shortcut-computerguy.workers.dev',SITE='appgprj_6aeec13b50448191b88da670dac8aa98',CAMPAIGN='play-closed-20261125',KEY='ab'.repeat(32);
async function migration(db,file){
 let sql=(await readFile(new URL(file,import.meta.url),'utf8')).replace(/^\s*--.*$/gm,'').trim();
 while(sql){const end=sql.startsWith('CREATE TRIGGER')?sql.indexOf('END;')+3:sql.indexOf(';');assert.ok(end>=0);await db.prepare(sql.slice(0,end)).run();sql=sql.slice(end+1).trim()}
}
async function fixture(){
 const mf=new Miniflare({cf:false,modules:true,script:'export default {fetch(){return new Response(null,{status:404})}}',compatibilityDate:'2026-01-01',d1Databases:{PRODUCTION_DB:'codes',DB:'legacy'}}),db=await mf.getD1Database('PRODUCTION_DB'),legacy=await mf.getD1Database('DB');
 try{
  for(const file of ['production-schema.sql','production-migrations/0019_native_auth.sql','production-migrations/0025_tester_credit_grants.sql','production-migrations/0026_tester_credit_extra_slot.sql','production-migrations/0027_tester_credit_codes.sql','production-migrations/0031_owner_credit_codes.sql'])await migration(db,file);
  await db.prepare("INSERT INTO rig_payment_environment VALUES(1,'live')").run();
  await db.prepare('INSERT INTO rig_production_tenant VALUES(1,?,?,?,?,?,?,?)').bind('owner-codes-fixture','live',SITE,ORIGIN,BRIDGE,'pfl_CODES',BRIDGE+'/api/payments/webhook').run();
  const env={DB:legacy,PRODUCTION_DB:db,RIG_PRIVATE_SERVICE_ONLY:'yes',RIG_PRODUCTION_PAYMENTS_ENABLED:'yes',RIG_PRODUCTION_VIDEO_ENABLED:'no',MOLLIE_LIVE_API_KEY:'live_FIXTURE',RIG_PRODUCTION_MOLLIE_PROFILE:'pfl_CODES',RIG_PRODUCTION_ENVIRONMENT_ID:'owner-codes-fixture',RIG_PRODUCTION_SITE_ID:SITE,RIG_PRODUCTION_SITE_ORIGIN:ORIGIN,RIG_PRODUCTION_BRIDGE_ORIGIN:BRIDGE,RIG_PRODUCTION_WEBHOOK_URL:BRIDGE+'/api/payments/webhook',RIG_PRODUCTION_PACKAGES:'[]',RIG_PRODUCTION_OWNER_USER_ID:OWNER,RIG_PRODUCTION_SITES_BRIDGE_KEY:KEY},now=Date.now();
  const identity=async(id,subject=id,site=SITE)=>db.prepare('INSERT INTO rig_sites_identities(site_id,subject_hash,user_id,created_at) VALUES(?,?,?,?)').bind(site,await sitesDigest(new TextEncoder().encode(site+'\0'+subject)),id,now).run();
  for(const id of [OWNER,USER,OTHER,REVIEW])await identity(id);
  await db.prepare('INSERT OR REPLACE INTO rig_play_review_account(id,enabled,user_id) VALUES(1,0,?)').bind(REVIEW).run();await installTestOwnerCredential(db,OWNER,{now});
  const request=(path,data,origin=ORIGIN)=>new Request(ORIGIN+path,{method:data===undefined?'GET':'POST',headers:data===undefined?{}:{origin,'content-type':'application/json'},...(data===undefined?{}:{body:JSON.stringify(data)})});
  const owner=(data,options={})=>handleOwnerCreditCodes(request('/api/owner/credit-codes',data,options.origin),env,{userId:OWNER,now,...options});
  const redeem=(code,userId=USER)=>handleTesterCreditCodeRedeem(request('/api/tester-credit-codes/redeem',{code}),env,{userId,now});
  const material=async(patch={})=>{const code='RIG-'+crypto.randomUUID().replaceAll('-','').toUpperCase();return {code,payload:{idempotencyKey:crypto.randomUUID(),codeId:crypto.randomUUID(),codeHash:await ownerSecurityHash(code),amountCents:1000,maxPerUser:2,audience:'tester',label:'Testgroep',...patch}}};
  const proof=payload=>verificationFor(db,OWNER,'owner-credit-code',payload,now,{env});
  const mint=async patch=>{const value=await material(patch),response=await owner({...value.payload,verification:await proof(value.payload)});assert.equal(response.status,201,await response.clone().text());return {...value,receipt:await response.json()}};
  const balance=async userId=>(await db.prepare('SELECT COALESCE(SUM(delta),0) n FROM rig_ledger WHERE user_id=?').bind(userId).first()).n;
  const backing=async userId=>(await db.prepare(`SELECT ${issuedCreditCentsSQL('candidate.user_id')} AS n FROM (SELECT ? AS user_id) candidate`).bind(userId).first()).n;
  const clearRate=()=>db.prepare('DELETE FROM rig_rate_limits').run();
  return {mf,db,env,now,owner,redeem,material,proof,mint,balance,backing,clearRate,request};
 }catch(error){await mf.dispose();throw error}
}

test('an owner code needs the owner, the right origin and a passkey bound to the exact amount and limit',async()=>{
 const f=await fixture();try{
  const m=await f.material();
  assert.equal((await f.owner(m.payload,{userId:USER})).status,403);
  assert.equal((await f.owner(m.payload,{origin:'https://attacker.invalid'})).status,403);
  assert.equal((await f.owner(m.payload)).status,428);
  const verification=await f.proof(m.payload);
  assert.equal((await f.owner({...m.payload,amountCents:5000,verification})).status,428);
  assert.equal((await f.owner({...m.payload,maxPerUser:20,verification})).status,428);
  await f.clearRate();for(const patch of [{amountCents:50},{amountCents:5100},{amountCents:150},{maxPerUser:0},{maxPerUser:21},{audience:'staff'},{label:'x'.repeat(61)},{label:' padded'}])assert.equal((await f.owner({...m.payload,...patch})).status,400);
  await f.clearRate();const response=await f.owner({...m.payload,verification});assert.equal(response.status,201);
  const receipt=await response.json();assert.equal(receipt.amountCents,1000);assert.equal(receipt.state,'available');assert.equal(receipt.replayed,false);
  const status=await(await f.owner()).json();assert.equal(status.reservedCents,1000);assert.equal(status.redeemedCents,0);assert.equal(status.codes[0].label,'Testgroep');
  const text=JSON.stringify(status);assert.ok(!text.includes(m.code));assert.ok(!text.includes(m.payload.codeHash));
  await f.clearRate();const replay=await f.owner({...m.payload,verification});assert.equal(replay.status,200);assert.equal((await replay.json()).replayed,true);
  assert.equal(await f.balance(USER),0);
 }finally{await f.mf.dispose()}
});

test('redeeming credits the chosen amount once, backs the AI-cost limit and keeps the ledger immutable',async()=>{
 const f=await fixture();try{
  const m=await f.mint({amountCents:2500});
  let response=await f.redeem(' '+m.code.toLowerCase()+' ');assert.equal(response.status,200);
  const receipt=await response.json();assert.equal(receipt.amountCents,2500);assert.equal(receipt.replayed,false);
  assert.equal(await f.balance(USER),2500);assert.equal(await f.backing(USER),2500);
  response=await f.redeem(m.code);assert.equal((await response.json()).replayed,true);assert.equal(await f.balance(USER),2500);
  assert.equal((await f.redeem(m.code,OTHER)).status,409);assert.equal(await f.balance(OTHER),0);
  const status=await(await f.owner()).json();assert.equal(status.redeemedCents,2500);assert.equal(status.codes[0].userId,USER);
  for(const statement of ['DELETE FROM rig_owner_credit_codes','UPDATE rig_owner_credit_codes SET amount_cents=5000','DELETE FROM rig_owner_credit_code_redemptions','UPDATE rig_owner_credit_code_redemptions SET amount_cents=5000',"DELETE FROM rig_ledger WHERE event_id LIKE 'promo:owner-code:%'","UPDATE rig_ledger SET delta=5000 WHERE event_id LIKE 'promo:owner-code:%'"])await assert.rejects(f.db.prepare(statement).run(),/immutable/);
  await assert.rejects(f.db.prepare("INSERT INTO rig_ledger(event_id,user_id,delta) VALUES('promo:owner-code:forged',?,2500)").bind(USER).run(),/matching redemption/);
 }finally{await f.mf.dispose()}
});

test('the owner-chosen limit caps how many owner codes one account redeems, alongside an earlier tester code',async()=>{
 const f=await fixture();try{
  const tester='RIG-'+crypto.randomUUID().replaceAll('-','').toUpperCase(),payload={idempotencyKey:crypto.randomUUID(),codeId:crypto.randomUUID(),codeHash:await ownerSecurityHash(tester),amountCents:500,campaign:CAMPAIGN};
  const issued=await handleOwnerTesterCreditCodes(f.request('/api/owner/tester-credit-codes',{...payload,verification:await verificationFor(f.db,OWNER,'tester-code-issue',payload,f.now,{env:f.env})}),f.env,{userId:OWNER,now:f.now});assert.equal(issued.status,201);
  assert.equal((await f.redeem(tester)).status,200);
  const a=await f.mint({maxPerUser:2}),b=await f.mint({maxPerUser:2}),c=await f.mint({maxPerUser:2}),d=await f.mint({maxPerUser:3});
  assert.equal((await f.redeem(a.code)).status,200);assert.equal((await f.redeem(b.code)).status,200);await f.clearRate();
  assert.equal((await f.redeem(c.code)).status,409);
  assert.equal(await f.balance(USER),2500);assert.equal(await f.backing(USER),2500);
  assert.equal((await f.redeem(d.code)).status,200);assert.equal(await f.balance(USER),3500);
  assert.equal((await f.redeem(c.code,OTHER)).status,200);assert.equal(await f.balance(OTHER),1000);
 }finally{await f.mf.dispose()}
});

test('two accounts redeeming one code at the same time get one credit between them',async()=>{
 const f=await fixture();try{
  const m=await f.mint({amountCents:700});
  const statuses=(await Promise.all([f.redeem(m.code,USER),f.redeem(m.code,OTHER)])).map(response=>response.status).sort();
  assert.deepEqual(statuses,[200,409]);
  assert.equal((await f.db.prepare('SELECT COUNT(*) n FROM rig_owner_credit_code_redemptions').first()).n,1);
  assert.equal((await f.db.prepare("SELECT COUNT(*) n FROM rig_ledger WHERE event_id LIKE 'promo:owner-code:%'").first()).n,1);
  assert.equal(await f.balance(USER)+await f.balance(OTHER),700);
 }finally{await f.mf.dispose()}
});

test('status reports totals and the number of codes from the database',async()=>{
 const f=await fixture();try{
  const redeemed=await f.mint({amountCents:300});assert.equal((await f.redeem(redeemed.code)).status,200);
  await f.mint({amountCents:200});
  const status=await(await f.owner()).json();assert.equal(status.totalCodes,2);assert.equal(status.redeemedCents,300);assert.equal(status.reservedCents,200);
 }finally{await f.mf.dispose()}
});

test('the owner, the Play reviewer and a frozen account cannot redeem an owner code',async()=>{
 const f=await fixture();try{
  const m=await f.mint();
  assert.equal((await f.redeem(m.code,OWNER)).status,409);assert.equal((await f.redeem(m.code,REVIEW)).status,409);
  await f.db.prepare("INSERT INTO rig_frozen_accounts(user_id,reason) VALUES(?,'test')").bind(USER).run();assert.equal((await f.redeem(m.code,USER)).status,409);
  assert.equal(await f.balance(USER),0);assert.equal(await f.balance(OWNER),0);assert.equal(await f.balance(REVIEW),0);
  assert.equal((await f.redeem(m.code,OTHER)).status,200);
 }finally{await f.mf.dispose()}
});
