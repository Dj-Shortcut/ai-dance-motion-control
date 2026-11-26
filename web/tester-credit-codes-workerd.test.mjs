import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {Miniflare} from 'miniflare';
import {handleOwnerTesterCreditCodes,handleTesterCreditCodeRedeem} from './tester-credit-codes.mjs';
import {handleOwnerTesterCredits} from './owner-test-credit.mjs';
import {verificationFor,installTestOwnerCredential} from './owner-security-test-helper.mjs';
import {ownerSecurityHash} from './owner-security.mjs';
import {issuedCreditCentsSQL} from './credit-backing.mjs';
import {createProductionCommerceWorker} from './production-commerce-worker.mjs';
import {signSitesBridgeRequest,sitesDigest} from './sites-bridge-protocol.mjs';
import {issueNativeAuthorization,exchangeNativeAuthorization,nativePkceChallenge} from './native-auth.mjs';
import {nativeApiPath} from './native-api.mjs';
import {createProductionGenerationContext} from './production-generation-context.mjs';
import {createProductionD1GenerationStores} from './production-generation-stores.mjs';
import {verificationForCustomer} from './customer-security-test-helper.mjs';
import {invitationRenderLimits} from './invitation-render-budget.mjs';

const OWNER='u-12345678-1234-4123-8123-123456789abc',USER='u-22345678-1234-4123-8123-123456789abc',OTHER='u-32345678-1234-4123-8123-123456789abc',REVIEW='u-42345678-1234-4123-8123-123456789abc';
const ORIGIN='https://rig-motion-studio.shortcutcomputerguy.chatgpt.site',BRIDGE='https://rig-api.shortcut-computerguy.workers.dev',SITE='appgprj_6aeec13b50448191b88da670dac8aa98',CAMPAIGN='play-closed-20261125',KEY='ab'.repeat(32);
async function migration(db,file){
 let sql=(await readFile(new URL(file,import.meta.url),'utf8')).replace(/^\s*--.*$/gm,'').trim();
 while(sql){const end=sql.startsWith('CREATE TRIGGER')?sql.indexOf('END;')+3:sql.indexOf(';');assert.ok(end>=0);await db.prepare(sql.slice(0,end)).run();sql=sql.slice(end+1).trim()}
}
async function fixture(){
 const mf=new Miniflare({cf:false,modules:true,script:'export default {fetch(){return new Response(null,{status:404})}}',compatibilityDate:'2026-01-01',d1Databases:{PRODUCTION_DB:'codes',DB:'legacy'}}),db=await mf.getD1Database('PRODUCTION_DB'),legacy=await mf.getD1Database('DB');
 try{
  for(const file of ['production-schema.sql','production-migrations/0019_native_auth.sql','production-migrations/0025_tester_credit_grants.sql','production-migrations/0026_tester_credit_extra_slot.sql','production-migrations/0027_tester_credit_codes.sql'])await migration(db,file);
  await db.prepare("INSERT INTO rig_payment_environment VALUES(1,'live')").run();
  await db.prepare('INSERT INTO rig_production_tenant VALUES(1,?,?,?,?,?,?,?)').bind('tester-codes-fixture','live',SITE,ORIGIN,BRIDGE,'pfl_CODES',BRIDGE+'/api/payments/webhook').run();
  const env={DB:legacy,PRODUCTION_DB:db,RIG_PRIVATE_SERVICE_ONLY:'yes',RIG_PRODUCTION_PAYMENTS_ENABLED:'yes',RIG_PRODUCTION_VIDEO_ENABLED:'no',MOLLIE_LIVE_API_KEY:'live_FIXTURE',RIG_PRODUCTION_MOLLIE_PROFILE:'pfl_CODES',RIG_PRODUCTION_ENVIRONMENT_ID:'tester-codes-fixture',RIG_PRODUCTION_SITE_ID:SITE,RIG_PRODUCTION_SITE_ORIGIN:ORIGIN,RIG_PRODUCTION_BRIDGE_ORIGIN:BRIDGE,RIG_PRODUCTION_WEBHOOK_URL:BRIDGE+'/api/payments/webhook',RIG_PRODUCTION_PACKAGES:'[]',RIG_PRODUCTION_OWNER_USER_ID:OWNER,RIG_PRODUCTION_SITES_BRIDGE_KEY:KEY},now=Date.now();
  const identity=async(id,subject=id,site=SITE)=>db.prepare('INSERT INTO rig_sites_identities(site_id,subject_hash,user_id,created_at) VALUES(?,?,?,?)').bind(site,await sitesDigest(new TextEncoder().encode(site+'\0'+subject)),id,now).run();
  for(const id of [OWNER,USER,OTHER,REVIEW])await identity(id);
  await db.prepare('INSERT OR REPLACE INTO rig_play_review_account(id,enabled,user_id) VALUES(1,0,?)').bind(REVIEW).run();await installTestOwnerCredential(db,OWNER,{now});
  const request=(path,data,origin=ORIGIN)=>new Request(ORIGIN+path,{method:data===undefined?'GET':'POST',headers:data===undefined?{}:{origin,'content-type':'application/json'},...(data===undefined?{}:{body:JSON.stringify(data)})});
  const owner=(data,options={})=>handleOwnerTesterCreditCodes(request('/api/owner/tester-credit-codes',data,options.origin),{...env,...options.extraEnv},{userId:OWNER,now,...options});
  const redeem=(code,userId=USER,options={})=>handleTesterCreditCodeRedeem(request('/api/tester-credit-codes/redeem',{code},options.origin),{...env,...options.extraEnv},{userId,now,...options});
  const material=async({code='RIG-'+crypto.randomUUID().replaceAll('-','').toUpperCase(),codeId=crypto.randomUUID(),...patch}={})=>({code,payload:{idempotencyKey:crypto.randomUUID(),codeId,codeHash:await ownerSecurityHash(code),amountCents:500,campaign:CAMPAIGN,...patch}});
  const proof=payload=>verificationFor(db,OWNER,'tester-code-issue',payload,now,{env});
  const mint=async options=>{const value=await material(options),response=await owner({...value.payload,verification:await proof(value.payload)});assert.equal(response.status,201,await response.clone().text());return {...value,receipt:await response.json()}};
  const manual=async userId=>{const payload={idempotencyKey:crypto.randomUUID(),userId,amountCents:500,campaign:CAMPAIGN},verification=await verificationFor(db,OWNER,'tester-credit',payload,now,{env});return handleOwnerTesterCredits(request('/api/owner/tester-credits',{...payload,verification}),env,{userId:OWNER,now})};
  const balance=async userId=>(await db.prepare('SELECT COALESCE(SUM(delta),0) n FROM rig_ledger WHERE user_id=?').bind(userId).first()).n;
  const backing=async userId=>(await db.prepare(`SELECT ${issuedCreditCentsSQL('candidate.user_id')} AS n FROM (SELECT ? AS user_id) candidate`).bind(userId).first()).n;
  const clearRate=()=>db.prepare('DELETE FROM rig_rate_limits').run();
  return {mf,db,env,now,identity,owner,redeem,material,proof,mint,manual,balance,backing,clearRate,request};
 }catch(error){await mf.dispose();throw error}
}

test('a code reserves only EUR5 after exact owner UV and owner GET never contains its bearer or hash',async()=>{
 const f=await fixture();try{
  const m=await f.material();assert.equal((await f.owner(m.payload,{userId:USER})).status,403);assert.equal((await f.owner(m.payload,{origin:'https://attacker.invalid'})).status,403);assert.equal((await f.owner(m.payload)).status,428);
  const verification=await f.proof(m.payload);assert.equal((await f.owner({...m.payload,codeHash:'b'.repeat(64),verification})).status,428);assert.equal((await f.owner({...m.payload,verification})).status,201);
  const status=await(await f.owner()).json();assert.equal(status.reservedCents,500);assert.equal(status.issuedCents,0);assert.equal(status.remainingCents,6000);assert.equal(status.remainingCodes,11);assert.equal(status.codes[0].state,'available');assert.equal(status.codes[0].lastIdempotencyKey,m.payload.idempotencyKey);assert.equal(await f.balance(USER),0);assert.equal(await f.backing(USER),0);
  const text=JSON.stringify(status);assert.ok(!text.includes(m.code));assert.ok(!text.includes(m.payload.codeHash));assert.doesNotMatch(text,/credential|codeHash|payload_hash/);
  const stored=JSON.stringify((await f.db.prepare('SELECT * FROM rig_tester_credit_code_issues').all()).results);assert.ok(!stored.includes(m.code));assert.ok(stored.includes(m.payload.codeHash));
 }finally{await f.mf.dispose()}
});

test('exact owner retries are idempotent; a new UV-bound hash replaces only an unused code and retains immutable history',async()=>{
 const f=await fixture();try{
  const m=await f.mint();let response=await f.owner(m.payload);assert.equal(response.status,200);assert.equal((await response.json()).replayed,true);
  assert.equal((await f.owner({...m.payload,codeHash:'c'.repeat(64)})).status,409);
  const replacement=await f.mint({codeId:m.payload.codeId});assert.equal((await f.redeem(m.code)).status,409);response=await f.owner(m.payload);assert.equal((await response.json()).current,false);
  assert.equal((await f.redeem(' '+replacement.code.toLowerCase()+' ')).status,200);assert.equal(await f.balance(USER),500);assert.equal(await f.backing(USER),500);
  const retry=await(await f.redeem(replacement.code)).json();assert.equal(retry.replayed,true);assert.equal(await f.balance(USER),500);
  assert.equal((await f.redeem(replacement.code,OTHER)).status,409);assert.equal((await f.owner((await f.material({codeId:m.payload.codeId})).payload)).status,409);
  for(const statement of ['DELETE FROM rig_tester_credit_code_issues','UPDATE rig_tester_credit_code_issues SET version=9','DELETE FROM rig_tester_credit_code_redemptions','UPDATE rig_tester_credit_code_redemptions SET amount_cents=1000',"DELETE FROM rig_ledger WHERE event_id LIKE 'promo:tester-code:%'", "UPDATE rig_ledger SET delta=1000 WHERE event_id LIKE 'promo:tester-code:%'"])await assert.rejects(f.db.prepare(statement).run(),/immutable/);
  await assert.rejects(f.db.prepare("INSERT INTO rig_ledger(event_id,user_id,delta) VALUES('promo:tester-code:forged',?,500)").bind(USER).run(),/matching redemption/);
 }finally{await f.mf.dispose()}
});

test('racing claims grant one exact wallet; per-account gifts cannot be duplicated by another code or manual grant',async()=>{
 const f=await fixture();try{
  const a=await f.mint(),b=await f.mint();const results=await Promise.all([f.redeem(a.code,USER),f.redeem(a.code,OTHER)]);assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);
  const winner=results[0].status===200?USER:OTHER,loser=winner===USER?OTHER:USER;
  assert.equal(await f.balance(winner),500);assert.equal(await f.balance(loser),0);assert.equal((await f.redeem(b.code,winner)).status,409);assert.equal((await f.manual(winner)).status,409);
  assert.equal((await f.redeem(b.code,loser)).status,200);assert.equal(await f.balance(loser),500);
  const extra='u-52345678-1234-4123-8123-123456789abc';await f.identity(extra);assert.equal((await f.manual(extra)).status,201);const c=await f.mint();assert.equal((await f.redeem(c.code,extra)).status,409);
 }finally{await f.mf.dispose()}
});

test('owner, reviewer, unknown and frozen accounts cannot redeem; rate denials and incomplete schema consume no owner proof',async()=>{
 const f=await fixture();try{
  const m=await f.mint();for(const user of [OWNER,REVIEW,'u-62345678-1234-4123-8123-123456789abc'])assert.equal((await f.redeem(m.code,user)).status,409);
  await f.db.prepare("INSERT INTO rig_frozen_accounts(user_id,reason,created_at) VALUES(?,'fixture',CURRENT_TIMESTAMP)").bind(USER).run();assert.equal((await f.redeem(m.code)).status,409);assert.equal(await f.balance(USER),0);
  const next=await f.material(),verification=await f.proof(next.payload);
  for(const limit of [async()=>false,async()=>new Response(null,{status:429})]){assert.equal((await f.owner({...next.payload,verification},{limit})).status,429);assert.equal((await f.redeem(m.code,OTHER,{limit})).status,429)}
  await f.db.prepare('DROP TRIGGER rig_tester_code_redemption_ledger').run();assert.equal((await f.owner({...next.payload,verification})).status,503);assert.equal((await f.redeem(m.code,OTHER)).status,503);
  assert.equal((await f.db.prepare('SELECT used_at FROM rig_owner_security_challenges_v2 WHERE id=?').bind(verification.challengeId).first()).used_at,null);assert.equal(await f.balance(OTHER),0);
 }finally{await f.mf.dispose()}
});

test('Ad plus twelve lifetime code identities share EUR65, including pending reserves, under racing owner requests',async()=>{
 const f=await fixture();try{
  assert.equal((await f.manual(USER)).status,201);
  const codes=[];for(let i=0;i<11;i++){await f.clearRate();codes.push(await f.mint())}
  await f.clearRate();const a=await f.material(),b=await f.material(),av=await f.proof(a.payload),bv=await f.proof(b.payload),results=await Promise.all([f.owner({...a.payload,verification:av}),f.owner({...b.payload,verification:bv})]);assert.deepEqual(results.map(r=>r.status).sort(),[201,409]);
  const status=await(await f.owner()).json();assert.equal(status.codes.length,12);assert.equal(status.issuedCents,500);assert.equal(status.reservedCents,6000);assert.equal(status.remainingCents,0);assert.equal(status.remainingCodes,0);
  await f.clearRate();assert.equal((await f.manual(OTHER)).status,409);const rotated=await f.mint({codeId:codes[0].payload.codeId});assert.equal((await f.redeem(rotated.code,OTHER)).status,200);
  const after=await(await f.owner()).json();assert.equal(after.issuedCents,1000);assert.equal(after.reservedCents,5500);assert.equal(after.remainingCents,0);assert.equal(after.remainingCodes,0);
  const legacy=await handleOwnerTesterCredits(f.request('/api/owner/tester-credits'),f.env,{userId:OWNER,now:f.now}),data=await legacy.json();assert.equal(data.grants.length,2);assert.equal(data.reservedCents,5500);assert.equal(data.remainingRecipients,0);
  const unused=results[0].status===409?av:bv;assert.equal((await f.db.prepare('SELECT used_at FROM rig_owner_security_challenges_v2 WHERE id=?').bind(unused.challengeId).first()).used_at,null,'a cap rejection rolls back fresh owner verification');
 }finally{await f.mf.dispose()}
});

test('one manual gift and one new voucher race for the same final shared campaign slot',async()=>{
 const f=await fixture();try{
  assert.equal((await f.manual(USER)).status,201);
  for(let n=0;n<11;n++){await f.clearRate();await f.mint()}
  await f.clearRate();
  const code=await f.material(),codeProof=await f.proof(code.payload),manualPayload={idempotencyKey:crypto.randomUUID(),userId:OTHER,amountCents:500,campaign:CAMPAIGN},manualProof=await verificationFor(f.db,OWNER,'tester-credit',manualPayload,f.now,{env:f.env});
  const results=await Promise.all([f.owner({...code.payload,verification:codeProof}),handleOwnerTesterCredits(f.request('/api/owner/tester-credits',{...manualPayload,verification:manualProof}),f.env,{userId:OWNER,now:f.now})]);
  assert.deepEqual(results.map(result=>result.status).sort(),[201,409]);
  const state=await(await f.owner()).json();assert.equal(state.issuedCents+state.reservedCents,6500);assert.equal(state.remainingCents,0);assert.equal(await f.balance(OTHER),results[1].status===201?500:0);
  const unused=results[0].status===409?codeProof:manualProof;assert.equal((await f.db.prepare('SELECT used_at FROM rig_owner_security_challenges_v2 WHERE id=?').bind(unused.challengeId).first()).used_at,null,'the losing shared-budget transaction does not consume its owner proof');
  assert.equal((await f.db.prepare('SELECT COUNT(*) n FROM rig_tester_credit_grants').first()).n+(await f.db.prepare('SELECT COUNT(*) n FROM rig_tester_credit_extra_grants').first()).n+(await f.db.prepare('SELECT COUNT(DISTINCT code_id) n FROM rig_tester_credit_code_issues').first()).n,13);
 }finally{await f.mf.dispose()}
});

test('a ledger collision rolls back the claim; an arbitrary positive wallet creates no code backing',async()=>{
 const f=await fixture();try{
  const m=await f.mint();await f.db.prepare('DROP TRIGGER rig_tester_code_ledger_guard').run();await f.db.prepare('INSERT INTO rig_ledger(event_id,user_id,delta) VALUES(?,?,500)').bind('promo:tester-code:'+m.payload.codeId,OTHER).run();await migration(f.db,'production-migrations/0027_tester_credit_codes.sql');
  assert.equal((await f.redeem(m.code)).status,409);assert.equal((await f.db.prepare('SELECT COUNT(*) n FROM rig_tester_credit_code_redemptions').first()).n,0);assert.equal(await f.balance(USER),0);assert.equal(await f.backing(USER),0);assert.equal(await f.backing(OTHER),0);
 }finally{await f.mf.dispose()}
});

test('website and native redemption use their verified identity while owner issuance stays unavailable to native and raw caller claims',async()=>{
 const f=await fixture();try{
  let providerCalls=0;const worker=createProductionCommerceWorker({network:async()=>{providerCalls++;throw Error('No providers')},videoFactory:async()=>{throw Error('No video')}}),producer={RIG_SITES_PROJECT_ID:SITE,RIG_SITES_PRODUCER_ORIGIN:ORIGIN,RIG_SITES_BRIDGE_ORIGIN:BRIDGE,RIG_SITES_BRIDGE_KEY:KEY};
  const signed=async(path,subject,data)=>worker.fetch(await signSitesBridgeRequest({env:producer,subject,path,...(data===undefined?{}:{method:'POST',headers:{'content-type':'application/json'},body:new TextEncoder().encode(JSON.stringify(data))})}),f.env);
  assert.equal((await worker.fetch(new Request(BRIDGE+'/api/owner/tester-credit-codes',{headers:{'x-rig-user':OWNER}}),f.env)).status,401);assert.equal((await signed('/api/owner/tester-credit-codes',USER)).status,403);assert.equal((await signed('/api/owner/tester-credit-codes',OWNER)).status,200);
  const m=await f.mint(),verifier='v'.repeat(43),subjectHash=await sitesDigest(new TextEncoder().encode(SITE+'\0'+USER)),authorization=await issueNativeAuthorization(f.db,{siteId:SITE,subjectHash,userId:USER,challenge:await nativePkceChallenge(verifier)}),session=await exchangeNativeAuthorization(f.db,{code:authorization.code,codeVerifier:verifier},{env:f.env});assert.ok(session);
  const native=await worker.fetch(new Request(BRIDGE+'/api/native/tester-credit-codes/redeem',{method:'POST',headers:{authorization:'Bearer '+session.accessToken,'content-type':'application/json','x-rig-user':OTHER},body:JSON.stringify({code:m.code})}),f.env);assert.equal(native.status,200,await native.clone().text());assert.equal(await f.balance(USER),500);assert.equal(await f.balance(OTHER),0);
  assert.equal((await signed('/api/tester-credit-codes/redeem',USER,{code:m.code})).status,200);assert.equal(nativeApiPath('/api/native/owner/tester-credit-codes','POST'),null);assert.equal(nativeApiPath('/api/native/tester-credit-codes/redeem?code=secret','POST'),null);assert.equal(nativeApiPath('/api/native/tester-credit-codes/redeem','GET'),null);assert.equal(providerCalls,0);
 }finally{await f.mf.dispose()}
});

test('redeemed code backing funds multiple ordinary price- and UV-approved videos without the old first-tester attempt contract',async()=>{
 const f=await fixture();try{
  const m=await f.mint();assert.equal((await f.redeem(m.code)).status,200);assert.equal(await invitationRenderLimits(f.db,USER),null);
  await migration(f.db,'production-migrations/0016_customer_security.sql');let providerCalls=0;const env={...f.env,RIG_PRODUCTION_VIDEO_ENABLED:'yes'},context=await createProductionGenerationContext(env),stores=createProductionD1GenerationStores(f.db,{productionContext:context,fundingNetwork:async()=>{providerCalls++;throw Error('No providers')}});
  for(let n=0;n<2;n++){
   const q=await stores.quotes.create({userId:USER,model:'fal-ai/kling-video/v3/pro/motion-control',input:{data:{quality:'pro'},providerEstimateUsdMicros:100000},priceCents:125,pricingVersion:'voucher-fixture',durationSeconds:4}),quote=await stores.quotes.getOwned(USER,q.id),payload={quoteId:q.id,idempotencyKey:crypto.randomUUID()},verification=await verificationForCustomer(f.db,USER,payload,Date.now(),{env});
   const begun=await stores.jobs.begin({userId:USER,quoteId:q.id,idempotencyKey:payload.idempotencyKey,quote,verification,verificationPayload:payload});assert.equal(begun.kind,'created',JSON.stringify(begun));assert.equal(await stores.jobs.admitProviderWork(USER,begun.job.id),true);assert.equal(await stores.jobs.authorizeDispatch(USER,begun.job.id),true);
   const requestId='local-voucher-fixture-'+n;await stores.jobs.markSubmitted(USER,begun.job.id,requestId);const poll=await stores.jobs.claimPoll(USER,begun.job.id);assert.equal(poll.kind,'acquired');assert.equal((await stores.jobs.markCompleted(USER,begun.job.id,requestId,'rig-results/'+begun.job.id+'.mp4',poll.token)).state,'completed');
  }
  assert.equal(await f.balance(USER),250);assert.equal(await f.backing(USER),500);assert.equal(providerCalls,0);
 }finally{await f.mf.dispose()}
});
