// Regression: a visible reviewer wallet must also pass the real production
// provider-admission gate. Isolated D1, software UV and fake providers only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {Miniflare} from 'miniflare';
import {createProductionCommerceWorker} from './production-commerce-worker.mjs';
import {nativePkceChallenge,authenticateNativeSession} from './native-auth.mjs';
import {playReviewSubject} from './native-play-review.mjs';
import {sitesDigest} from './sites-bridge-protocol.mjs';
import {nativeTransportEnvironment,configuredAndroidOrigin} from './native-passkey.mjs';
import {createTestAuthenticator} from './owner-security-test-helper.mjs';
import {createProductionGenerationContext} from './production-generation-context.mjs';
import {createProductionD1GenerationStores} from './production-generation-stores.mjs';

const SITE='https://rig-motion-studio.shortcutcomputerguy.chatgpt.site';
const BRIDGE='https://rig-api.shortcut-computerguy.workers.dev';
const PROJECT='appgprj_6aeec13b50448191b88da670dac8aa98';
const REVIEWER='u-12345678-1234-4123-8123-123456789abc';
const OWNER='u-32345678-1234-4123-8123-123456789abc';
const OTHER='u-42345678-1234-4123-8123-123456789abc';
const CREDENTIAL='TEST_ONLY_REVIEW_CODE_'+'r'.repeat(43);
const GRANT='google-play-review:initial-5-eur:v1';

async function migration(db,file){
 const sql=(await readFile(new URL(file,import.meta.url),'utf8')).replace(/^\s*--.*$/gm,'');
 for(const statement of sql.trim().match(/\s*CREATE TRIGGER[\s\S]*?END;|[^;]+;/gi)??[])await db.prepare(statement.trim()).run();
}

async function fixture({event=GRANT,amount=500,grantUser=REVIEWER}={}){
 let providerCalls=0;
 const network=async()=>{providerCalls++;throw Error('No real provider calls permitted');};
 const mf=new Miniflare({cf:false,modules:true,script:'export default {fetch(){return new Response(null,{status:404})}}',compatibilityDate:'2026-01-01',d1Databases:{DB:'old',PRODUCTION_DB:'prod'}});
 try{
 const db=await mf.getD1Database('PRODUCTION_DB'),legacy=await mf.getD1Database('DB');
 for(const file of ['production-schema.sql','production-migrations/0016_customer_security.sql','production-migrations/0019_native_auth.sql','production-migrations/0024_play_review_access.sql'])await migration(db,file);
 const hash=await sitesDigest(new TextEncoder().encode(CREDENTIAL));
 const env={DB:legacy,PRODUCTION_DB:db,RIG_PRIVATE_SERVICE_ONLY:'yes',RIG_PRODUCTION_PAYMENTS_ENABLED:'yes',RIG_PRODUCTION_VIDEO_ENABLED:'yes',MOLLIE_LIVE_API_KEY:'live_FIXTURE',RIG_PRODUCTION_MOLLIE_PROFILE:'pfl_REVIEW',RIG_PRODUCTION_ENVIRONMENT_ID:'review-fixture',RIG_PRODUCTION_SITE_ID:PROJECT,RIG_PRODUCTION_SITE_ORIGIN:SITE,RIG_PRODUCTION_BRIDGE_ORIGIN:BRIDGE,RIG_PRODUCTION_WEBHOOK_URL:BRIDGE+'/api/payments/webhook',RIG_PRODUCTION_PACKAGES:'[]',RIG_PRODUCTION_SITES_BRIDGE_KEY:'ab'.repeat(32),RIG_PRODUCTION_OWNER_USER_ID:OWNER,RIG_NATIVE_ANDROID_SIGNING_SHA256:Array(32).fill('BA').join(':'),RIG_PLAY_REVIEW_ENABLED:'yes',RIG_PLAY_REVIEW_USER_ID:REVIEWER,RIG_PLAY_REVIEW_USERNAME:'rig-review-fixture',RIG_PLAY_REVIEW_CREDENTIAL_SHA256:hash,RIG_PLAY_REVIEW_VERSION:'1'};
 await db.prepare("INSERT INTO rig_payment_environment VALUES(1,'live')").run();
 await db.prepare('INSERT INTO rig_production_tenant VALUES(1,?,?,?,?,?,?,?)').bind('review-fixture','live',PROJECT,SITE,BRIDGE,'pfl_REVIEW',BRIDGE+'/api/payments/webhook').run();
 const subject=await playReviewSubject(REVIEWER);
 await db.prepare('INSERT INTO rig_sites_identities VALUES(?,?,?,?)').bind(PROJECT,subject,REVIEWER,Date.now()).run();
 await db.prepare('UPDATE rig_play_review_account SET enabled=1,user_id=?,subject_hash=?,username=?,credential_sha256=? WHERE id=1').bind(REVIEWER,subject,env.RIG_PLAY_REVIEW_USERNAME,hash).run();
 await db.prepare('UPDATE rig_customer_security_policy SET enabled=1 WHERE id=1').run();
 await db.prepare('INSERT INTO rig_ledger(event_id,user_id,delta) VALUES(?,?,?)').bind(event,grantUser,amount).run();
 // Wrong-owner proofs deliberately get a separate untrusted visible balance.
 if(grantUser!==REVIEWER)await db.prepare('INSERT INTO rig_ledger(event_id,user_id,delta) VALUES(?,?,500)').bind('untrusted-wallet-only',REVIEWER).run();
 const worker=createProductionCommerceWorker({network});
 const call=async(path,body,token)=>worker.fetch(new Request(BRIDGE+path,{method:body===undefined?'GET':'POST',headers:{...(token?{authorization:'Bearer '+token}:{}),...(body===undefined?{}:{'content-type':'application/json'})},...(body===undefined?{}:{body:JSON.stringify(body)})}),env);
 async function json(path,body,token){const response=await call(path,body,token);assert.equal(response.status,201,await response.clone().text());return response.json();}
 const verifier='v'.repeat(43),ticket=await json('/api/native/auth/play-review',{username:env.RIG_PLAY_REVIEW_USERNAME,credential:CREDENTIAL,challenge:await nativePkceChallenge(verifier)});
 const exchanged=await call('/api/native/auth/exchange',{code:ticket.code,codeVerifier:verifier});assert.equal(exchanged.status,200,await exchanged.clone().text());const session=await exchanged.json();
 const options=await json('/api/native/security/registration/options',{label:'Review device'},session.accessToken),authenticator=createTestAuthenticator({userHandle:options.publicKey.user.id});
 await json('/api/native/security/registration/verify',{challengeId:options.challengeId,credential:authenticator.registration(options.publicKey,{origin:configuredAndroidOrigin(env),omitCrossOrigin:true})},session.accessToken);
 const verified=await authenticateNativeSession(db,'Bearer '+session.accessToken,{env});assert.ok(verified);
 const transport=nativeTransportEnvironment(env,verified),context=await createProductionGenerationContext(transport);assert.ok(context);
 const stores=createProductionD1GenerationStores(db,{productionContext:context,fundingNetwork:network});
 async function begin({estimate=100000,price=125}={}){
  const created=await stores.quotes.create({userId:REVIEWER,model:'fal-ai/kling-video/v3/pro/motion-control',input:{data:{quality:'pro'},providerEstimateUsdMicros:estimate},priceCents:price,pricingVersion:'review-fixture',durationSeconds:4});
  const quote=await stores.quotes.getOwned(REVIEWER,created.id),payload={quoteId:quote.id,idempotencyKey:crypto.randomUUID()};
  const options=await json('/api/native/security/verification/options',{operation:'customer-generation',payload},session.accessToken);
  const verification={challengeId:options.challengeId,credential:authenticator.assertion(options.publicKey,{origin:configuredAndroidOrigin(env),omitCrossOrigin:true})};
  const result=await stores.jobs.begin({userId:REVIEWER,quoteId:quote.id,idempotencyKey:payload.idempotencyKey,quote,verification,verificationPayload:payload});assert.equal(result.kind,'created',JSON.stringify(result));return result.job;
 }
 return {db,env,stores,begin,providerCalls:()=>providerCalls,dispose:()=>mf.dispose()};
 }catch(error){await mf.dispose();throw error;}
}

test('the exact initial Google review grant supports a real UV-approved production provider admission and dispatch',async()=>{
 const f=await fixture();try{
  const job=await f.begin();
  assert.equal(await f.stores.jobs.admitProviderWork(REVIEWER,job.id),true,'a funded reviewer must pass lifetime backing, not merely see a wallet');
  assert.equal(await f.stores.jobs.authorizeDispatch(REVIEWER,job.id),true);
  assert.equal((await f.db.prepare('SELECT SUM(delta) cents FROM rig_ledger WHERE user_id=?').bind(REVIEWER).first()).cents,375);
  assert.equal((await f.db.prepare('SELECT COUNT(*) n FROM rig_generation_costs WHERE job_id=?').bind(job.id).first()).n,1);
  assert.equal(f.providerCalls(),0);
 }finally{await f.dispose();}
});

for(const [label,options]of [['wrong event',{event:'TEST_ONLY_wallet_credit'}],['wrong amount',{amount:501}],['wrong recipient',{grantUser:OTHER}]])test('a reviewer wallet with '+label+' cannot create provider backing',async()=>{
 const f=await fixture(options);try{
  const job=await f.begin();
  assert.equal(await f.stores.jobs.admitProviderWork(REVIEWER,job.id),false);
  assert.equal(await f.stores.jobs.authorizeDispatch(REVIEWER,job.id),false);
  assert.equal((await f.db.prepare('SELECT COUNT(*) n FROM rig_generation_costs').first()).n,0);
  assert.equal(f.providerCalls(),0);
 }finally{await f.dispose();}
});

