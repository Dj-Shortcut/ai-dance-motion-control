import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {build} from 'esbuild';
import {Miniflare} from 'miniflare';
import {nativePkceChallenge,authenticateNativeSession,exchangeNativeAuthorization} from './native-auth.mjs';
import {playReviewSubject} from './native-play-review.mjs';
import {sitesDigest,signSitesBridgeRequest} from './sites-bridge-protocol.mjs';
import {nativeTransportEnvironment,configuredAndroidOrigin} from './native-passkey.mjs';
import {prepareCustomerGeneration} from './customer-security.mjs';
import {createTestAuthenticator} from './owner-security-test-helper.mjs';
import {createProductionGenerationContext} from './production-generation-context.mjs';
import {createProductionD1GenerationStores} from './production-generation-stores.mjs';
import {loadProfitPolicy,createProfitSnapshot} from './profit-policy.mjs';
import ingress from './production-ingress.mjs';
const SITE='https://rig-motion-studio.shortcutcomputerguy.chatgpt.site',BRIDGE='https://rig-api.shortcut-computerguy.workers.dev',PROJECT='appgprj_6aeec13b50448191b88da670dac8aa98';
const REVIEWER='u-12345678-1234-4123-8123-123456789abc',OWNER='u-32345678-1234-4123-8123-123456789abc',KEY='ab'.repeat(32),CREDENTIAL='TEST_ONLY_REVIEW_CODE_'+ 'r'.repeat(43),USERNAME='rig-review-fixture';
const HASH=await sitesDigest(new TextEncoder().encode(CREDENTIAL));
const base={RIG_PRIVATE_SERVICE_ONLY:'yes',RIG_PRODUCTION_PAYMENTS_ENABLED:'yes',RIG_PRODUCTION_VIDEO_ENABLED:'yes',MOLLIE_LIVE_API_KEY:'live_FIXTURE',RIG_PRODUCTION_MOLLIE_PROFILE:'pfl_REVIEW',RIG_PRODUCTION_ENVIRONMENT_ID:'review-fixture',RIG_PRODUCTION_SITE_ID:PROJECT,RIG_PRODUCTION_SITE_ORIGIN:SITE,RIG_PRODUCTION_BRIDGE_ORIGIN:BRIDGE,RIG_PRODUCTION_WEBHOOK_URL:BRIDGE+'/api/payments/webhook',RIG_PRODUCTION_PACKAGES:'[]',RIG_PRODUCTION_SITES_BRIDGE_KEY:KEY,RIG_PRODUCTION_OWNER_USER_ID:OWNER,RIG_NATIVE_ANDROID_SIGNING_SHA256:Array(32).fill('BA').join(':'),RIG_PLAY_REVIEW_ENABLED:'yes',RIG_PLAY_REVIEW_USER_ID:REVIEWER,RIG_PLAY_REVIEW_USERNAME:USERNAME,RIG_PLAY_REVIEW_CREDENTIAL_SHA256:HASH,RIG_PLAY_REVIEW_VERSION:'1'};
const bundled=await build({stdin:{contents:`import {createProductionCommerceWorker} from './production-commerce-worker.mjs';export default createProductionCommerceWorker({network:async()=>{throw Error('No provider calls in reviewer tests')}});`,resolveDir:new URL('.',import.meta.url).pathname},bundle:true,format:'esm',platform:'browser',write:false,logLevel:'silent'});
async function migration(db,file){
 const sql=(await readFile(new URL(file,import.meta.url),'utf8')).replace(/^\s*--.*$/gm,'');
 for(const statement of sql.trim().match(/\s*CREATE TRIGGER[\s\S]*?END;|[^;]+;/gi)??[])await db.prepare(statement.trim()).run();
}
async function fixture({enabled=true,config={},schema=true}={}){
 const env={...base,...config},mf=new Miniflare({cf:false,modules:true,script:bundled.outputFiles[0].text,compatibilityDate:'2026-01-01',d1Databases:{DB:'old',PRODUCTION_DB:'prod'},bindings:env,outboundService:()=>{throw Error('Unexpected provider request')}}),db=await mf.getD1Database('PRODUCTION_DB');
 for(const file of ['production-schema.sql','production-migrations/0016_customer_security.sql','production-migrations/0019_native_auth.sql',...(schema?['production-migrations/0024_play_review_access.sql']:[])])await migration(db,file);
 await db.prepare("INSERT INTO rig_payment_environment VALUES(1,'live')").run();await db.prepare('INSERT INTO rig_production_tenant VALUES(1,?,?,?,?,?,?,?)').bind('review-fixture','live',PROJECT,SITE,BRIDGE,'pfl_REVIEW',BRIDGE+'/api/payments/webhook').run();
 if(schema&&enabled){const subject=await playReviewSubject(REVIEWER);await db.prepare('INSERT INTO rig_sites_identities VALUES(?,?,?,?)').bind(PROJECT,subject,REVIEWER,Date.now()).run();await db.prepare('UPDATE rig_play_review_account SET enabled=1,user_id=?,subject_hash=?,username=?,credential_sha256=? WHERE id=1').bind(REVIEWER,subject,USERNAME,HASH).run();}
 await db.prepare('UPDATE rig_customer_security_policy SET enabled=1 WHERE id=1').run();
 const call=(path,body,{token,headers={}}={})=>mf.dispatchFetch(BRIDGE+path,{method:body===undefined?'GET':'POST',headers:{...(token?{authorization:'Bearer '+token}:{}),...(body===undefined?{}:{'content-type':'application/json'}),...headers},...(body===undefined?{}:{body:JSON.stringify(body)})});
 async function login(){const verifier='v'.repeat(43),challenge=await nativePkceChallenge(verifier),ticket=await call('/api/native/auth/play-review',{username:USERNAME,credential:CREDENTIAL,challenge});assert.equal(ticket.status,201,await ticket.clone().text());const code=await ticket.json(),response=await call('/api/native/auth/exchange',{code:code.code,codeVerifier:verifier});assert.equal(response.status,200,await response.clone().text());return {...await response.json(),code,verifier};}
 async function normalLogin(subject='ordinary'){
  const verifier='n'.repeat(43),body=new TextEncoder().encode(JSON.stringify({challenge:await nativePkceChallenge(verifier)})),req=await signSitesBridgeRequest({env:{RIG_SITES_PROJECT_ID:PROJECT,RIG_SITES_PRODUCER_ORIGIN:SITE,RIG_SITES_BRIDGE_ORIGIN:BRIDGE,RIG_SITES_BRIDGE_KEY:KEY},subject,path:'/api/internal/native-auth/authorize',method:'POST',headers:{'content-type':'application/json'},body}),ticket=await mf.dispatchFetch(req.url,{method:'POST',headers:req.headers,body});assert.equal(ticket.status,201,await ticket.clone().text());const code=await ticket.json(),response=await call('/api/native/auth/exchange',{code:code.code,codeVerifier:verifier});assert.equal(response.status,200,await response.clone().text());return response.json();
 }
 async function resetQuota(){await db.batch([db.prepare('DELETE FROM rig_rate_limits'),...(schema?[db.prepare('DELETE FROM rig_play_review_login_limit')]:[])]);}
 async function options(session,path,body){await resetQuota();const response=await call('/api/native/security/'+path,body,{token:session.accessToken});assert.equal(response.status,201,await response.clone().text());return response.json();}
 async function enroll(session){const o=await options(session,'registration/options',{label:'Review device'}),a=createTestAuthenticator({userHandle:o.publicKey.user.id}),response=await call('/api/native/security/registration/verify',{challengeId:o.challengeId,credential:a.registration(o.publicKey,{origin:configuredAndroidOrigin(env),omitCrossOrigin:true})},{token:session.accessToken});assert.equal(response.status,201,await response.clone().text());if(session.userId!==REVIEWER)assert.equal(o.publicKey.user.id,Buffer.from(session.userId).toString('base64url'));return a;}
 async function quote(userId=REVIEWER){const now=Date.now(),policy=await loadProfitPolicy(db),snapshot=createProfitSnapshot({policy,fundingKind:'credits',retailPriceCents:125,providerEstimateUsdMicros:100000}),input={data:{quality:'pro'},providerEstimateUsdMicros:100000,profitSnapshot:snapshot};const q={id:crypto.randomUUID(),userId,model:'fal-ai/kling-video/v3/pro/motion-control',input,priceCents:125,pricingVersion:'review-fixture',durationSeconds:4,expiresAt:now+600000,fundingKind:'credits',providerEstimateUsdMicros:100000};await db.prepare('INSERT INTO rig_generation_quotes(id,user_id,model,input_json,price_cents,pricing_version,duration_seconds,expires_at,created_at,funding_kind) VALUES(?,?,?,?,?,?,?,?,?,?)').bind(q.id,userId,q.model,JSON.stringify(input),125,q.pricingVersion,4,q.expiresAt,now,'credits').run();return q;}
 async function proof(session,a,payload,overrides={}){const o=await options(session,'verification/options',{operation:'customer-generation',payload});return {challengeId:o.challengeId,credential:a.assertion(o.publicKey,{origin:configuredAndroidOrigin(env),omitCrossOrigin:true,...overrides})};}
 async function securityEnv(session){const verified=await authenticateNativeSession(db,'Bearer '+session.accessToken,{env:{...env,PRODUCTION_DB:db}});assert.ok(verified);return nativeTransportEnvironment({...env,PRODUCTION_DB:db},verified);}
 return {mf,db,env:{...env,PRODUCTION_DB:db},call,login,normalLogin,resetQuota,options,enroll,quote,proof,securityEnv,dispose:()=>mf.dispose()};
}
const payloadFor=q=>({quoteId:q.id,idempotencyKey:crypto.randomUUID()});
async function apply(db,s){assert.equal(s.ok,true,s.response&&await s.response.clone().text());const statement=db.prepare(`INSERT INTO rig_ledger(event_id,user_id,delta) SELECT ?,?,0 WHERE ${s.gate.sql}`).bind('test:'+crypto.randomUUID(),REVIEWER,...s.gate.params);return (await db.batch([...s.before,statement])).at(-1).meta.changes;}

test('review login is explicitly provisioned, default off and fail closed; public admission is narrow and rate limited',async()=>{
 for(const options of [{enabled:false},{schema:false},{config:{RIG_PLAY_REVIEW_ENABLED:'no'}},{config:{RIG_PLAY_REVIEW_USER_ID:OWNER}},{config:{RIG_PLAY_REVIEW_CREDENTIAL_SHA256:''}},{config:{RIG_PLAY_REVIEW_VERSION:'2'}}]){const f=await fixture(options);try{assert.deepEqual(await(await f.call('/api/native/auth/play-review')).json(),{enabled:false});const response=await f.call('/api/native/auth/play-review',{username:USERNAME,credential:CREDENTIAL,challenge:'x'.repeat(43)});assert.equal(response.status,401);assert.equal((await f.db.prepare('SELECT COUNT(*) n FROM rig_native_sessions').first()).n,0);}finally{await f.dispose();}}
 const f=await fixture();try{
  assert.deepEqual(await(await f.call('/api/native/auth/play-review')).json(),{enabled:true});
  for(const extra of [{userId:OWNER},{redirect:'https://evil.invalid'},{role:'owner'}])assert.equal((await f.call('/api/native/auth/play-review',{username:USERNAME,credential:CREDENTIAL,challenge:'x'.repeat(43),...extra})).status,401);
  assert.equal((await f.call('/api/native/auth/play-review',{username:USERNAME,credential:CREDENTIAL,challenge:'x'.repeat(43)},{headers:{origin:SITE}})).status,403);
  assert.equal((await f.call('/api/native/auth/play-review',{username:USERNAME,credential:CREDENTIAL,challenge:'x'.repeat(43)},{headers:{'content-type':'text/plain'}})).status,401);
  assert.equal((await f.call('/api/native/auth/play-review',{username:USERNAME,credential:'z'.repeat(2000),challenge:'x'.repeat(43)})).status,401);
  await f.resetQuota();
  for(const body of [null,{},...Array(10).fill({username:USERNAME,credential:'w'.repeat(43),challenge:'x'.repeat(43)})])assert.equal((await f.call('/api/native/auth/play-review',body)).status,401);
  assert.equal((await f.db.prepare('SELECT COUNT(*) n FROM rig_play_review_login_limit').first()).n,0);
  assert.equal((await f.call('/api/native/auth/play-review',{username:USERNAME,credential:CREDENTIAL,challenge:'x'.repeat(43)})).status,201);
  for(let i=1;i<10;i++)await f.login();
  assert.equal((await f.call('/api/native/auth/play-review',{username:USERNAME,credential:CREDENTIAL,challenge:'x'.repeat(43)})).status,401);
  assert.equal((await f.db.prepare('SELECT requests FROM rig_play_review_login_limit').first()).requests,10);
  const forwarded=[];const env={RIG_PRODUCTION_RELAY_ENABLED:'yes',RIG_PRODUCTION_BRIDGE_ORIGIN:BRIDGE,RIG_PUBLIC_LIMITER:{limit:async()=>({success:true})},CLOSED_VIDEO_SERVICE:{fetch:async req=>{forwarded.push(req);return Response.json({enabled:true})}}};
  assert.equal((await ingress.fetch(new Request(BRIDGE+'/api/native/auth/play-review',{headers:{'cf-connecting-ip':'127.0.0.1'}}),env)).status,200);
  assert.equal((await ingress.fetch(new Request(BRIDGE+'/api/native/auth/play-review?userId='+OWNER,{headers:{'cf-connecting-ip':'127.0.0.1'}}),env)).status,404);assert.equal(forwarded.length,1);
 }finally{await f.dispose();}
});

test('two fresh reviewer devices enroll independent real UV passkeys; session, quote, identity and replay fences remain intact',async()=>{
 const f=await fixture();try{
  const one=await f.login(),two=await f.login();assert.equal(one.userId,REVIEWER);assert.equal(two.userId,REVIEWER);const a=await f.enroll(one),b=await f.enroll(two);
  assert.equal((await f.db.prepare('SELECT COUNT(*) n FROM rig_play_review_credentials').first()).n,2);assert.equal((await f.db.prepare('SELECT COUNT(*) n FROM rig_customer_credentials').first()).n,0);assert.equal((await f.db.prepare('SELECT COUNT(*) n FROM rig_owner_credentials').first()).n,0);
  const q=await f.quote(),payload=payloadFor(q),envOne=await f.securityEnv(one),envTwo=await f.securityEnv(two),verification=await f.proof(one,a,payload);
  assert.equal((await prepareCustomerGeneration(f.db,{userId:REVIEWER,payload,verification,securityEnv:envTwo})).ok,false,'another review session cannot consume this challenge');
  assert.equal((await prepareCustomerGeneration(f.db,{userId:OWNER,payload,verification,securityEnv:envOne})).ok,false);
  assert.equal((await prepareCustomerGeneration(f.db,{userId:REVIEWER,payload:{...payload,idempotencyKey:'changed'},verification,securityEnv:envOne})).ok,false);
  assert.equal(await apply(f.db,await prepareCustomerGeneration(f.db,{userId:REVIEWER,payload,verification,securityEnv:envOne})),1);
  assert.equal((await prepareCustomerGeneration(f.db,{userId:REVIEWER,payload,verification,securityEnv:envOne})).ok,false,'replay');
  const wrongDevice=await f.proof(two,a,payload);assert.equal((await prepareCustomerGeneration(f.db,{userId:REVIEWER,payload,verification:wrongDevice,securityEnv:envTwo})).ok,false,'a different session key cannot answer this session challenge');
  const second=await f.proof(two,b,payload);assert.equal(await apply(f.db,await prepareCustomerGeneration(f.db,{userId:REVIEWER,payload,verification:second,securityEnv:envTwo})),1);
  const lowUV=await f.proof(two,b,payload,{flags:1});assert.equal((await prepareCustomerGeneration(f.db,{userId:REVIEWER,payload,verification:lowUV,securityEnv:envTwo})).ok,false);
  const changed=await f.proof(one,a,payload);await f.db.prepare('UPDATE rig_generation_quotes SET price_cents=126 WHERE id=?').bind(q.id).run();assert.equal((await prepareCustomerGeneration(f.db,{userId:REVIEWER,payload,verification:changed,securityEnv:envOne})).ok,false);
  assert.equal((await f.call('/api/native/provider-balance',undefined,{token:one.accessToken})).status,403);
  assert.equal((await f.call('/api/native/owner/security',undefined,{token:one.accessToken})).status,403);
  assert.equal((await f.call('/api/native/security/registration/options',{label:'Replacement'},{token:one.accessToken})).status,428);
  const ordinary=await f.normalLogin();await f.enroll(ordinary);assert.equal((await f.call('/api/native/security/registration/options',{label:'Replacement'},{token:ordinary.accessToken})).status,428);
 }finally{await f.dispose();}
});

test('review disable or credential rotation revokes existing sessions, pending PKCE codes and already-prepared atomic proofs',async()=>{
 for(const update of ["enabled=0","credential_version=2","credential_sha256='"+'f'.repeat(64)+"'","username='changed'"]){const f=await fixture();try{
  const session=await f.login(),a=await f.enroll(session),q=await f.quote(),payload=payloadFor(q),env=await f.securityEnv(session),verification=await f.proof(session,a,payload),prepared=await prepareCustomerGeneration(f.db,{userId:REVIEWER,payload,verification,securityEnv:env});assert.equal(prepared.ok,true);
  const pending=await f.call('/api/native/auth/play-review',{username:USERNAME,credential:CREDENTIAL,challenge:await nativePkceChallenge('p'.repeat(43))});assert.equal(pending.status,201);const ticket=await pending.json();
  await f.db.prepare('UPDATE rig_play_review_account SET '+update+' WHERE id=1').run();
  assert.equal(await authenticateNativeSession(f.db,'Bearer '+session.accessToken,{env:f.env}),null);assert.equal(await exchangeNativeAuthorization(f.db,{code:ticket.code,codeVerifier:'p'.repeat(43)},{env:f.env}),null);
  assert.equal(await apply(f.db,prepared),0,'revocation occurs after proof preparation and before atomic write');
  assert.equal((await f.db.prepare('SELECT COUNT(*) n FROM rig_ledger').first()).n,0);
  if(update==='enabled=0'){await f.db.prepare('UPDATE rig_play_review_account SET enabled=1 WHERE id=1').run();assert.equal(await authenticateNativeSession(f.db,'Bearer '+session.accessToken,{env:f.env}),null,'reenabling never revives old sessions');}
 }finally{await f.dispose();}}
});

test('100 reviewer logins keep one fixed wallet and bounded session/key storage; zero credits cannot create a production job',async()=>{
 const f=await fixture();try{
  for(let i=0;i<100;i++){await f.resetQuota();const s=await f.login();assert.equal(s.userId,REVIEWER);assert.equal((await f.call('/api/native/auth/logout',{}, {token:s.accessToken})).status,200);}
  assert.equal((await f.db.prepare('SELECT COUNT(*) n FROM rig_sites_identities').first()).n,1);assert.equal((await f.db.prepare('SELECT COUNT(*) n FROM rig_ledger').first()).n,0);assert.equal((await f.db.prepare('SELECT COUNT(*) n FROM rig_native_sessions').first()).n,1);
  await f.resetQuota();const session=await f.login(),a=await f.enroll(session),q=await f.quote(),payload=payloadFor(q),verification=await f.proof(session,a,payload),env=await f.securityEnv(session),context=await createProductionGenerationContext(env),stores=createProductionD1GenerationStores(f.db,{productionContext:context,fundingNetwork:async()=>{throw Error('No provider calls')}});
  const result=await stores.jobs.begin({userId:REVIEWER,quoteId:q.id,idempotencyKey:payload.idempotencyKey,quote:q,verification,verificationPayload:payload});assert.equal(result.kind,'insufficient');assert.equal((await f.db.prepare('SELECT COUNT(*) n FROM rig_generation_jobs').first()).n,0);assert.equal((await f.db.prepare('SELECT COUNT(*) n FROM rig_ledger').first()).n,0);
  const rows=JSON.stringify({codes:(await f.db.prepare('SELECT * FROM rig_native_login_codes').all()).results,sessions:(await f.db.prepare('SELECT * FROM rig_native_sessions').all()).results,config:(await f.db.prepare('SELECT * FROM rig_play_review_account').all()).results});assert.ok(!rows.includes(CREDENTIAL));assert.ok(!rows.includes(session.accessToken));assert.ok(!rows.includes(session.code.code));
 }finally{await f.dispose();}
});


test('new D1 trigger permits funded reviewer and ordinary customer proofs and rejects unverified jobs',async()=>{
 const f=await fixture();try{
  const reviewer=await f.login(),ordinary=await f.normalLogin();
  for(const session of [reviewer,ordinary]){
   const a=await f.enroll(session),q=await f.quote(session.userId),payload=payloadFor(q),env=await f.securityEnv(session),context=await createProductionGenerationContext(env),stores=createProductionD1GenerationStores(f.db,{productionContext:context,fundingNetwork:async()=>{throw Error('No provider calls')}});
   const raw=()=>f.db.prepare("INSERT INTO rig_generation_jobs(id,user_id,quote_id,idempotency_key,price_cents,state,created_at) VALUES(?,?,?,?,125,'submitting',?)").bind(crypto.randomUUID(),session.userId,q.id,payload.idempotencyKey,Date.now()).run();
   await assert.rejects(raw,/verified passkey/);
   await f.db.prepare('INSERT INTO rig_ledger(event_id,user_id,delta) VALUES(?,?,500)').bind('TEST_ONLY_fixture_funds:'+session.userId,session.userId).run();
   assert.equal((await stores.jobs.begin({userId:session.userId,quoteId:q.id,idempotencyKey:payload.idempotencyKey,quote:q,verificationPayload:payload})).kind,'verification');
   const verification=await f.proof(session,a,payload),result=await stores.jobs.begin({userId:session.userId,quoteId:q.id,idempotencyKey:payload.idempotencyKey,quote:q,verification,verificationPayload:payload});
   assert.equal(result.kind,'created',JSON.stringify(result));assert.equal(result.job.userId,session.userId);assert.equal(result.job.fundingKind,'credits');
   assert.equal((await f.db.prepare('SELECT SUM(delta) balance FROM rig_ledger WHERE user_id=?').bind(session.userId).first()).balance,375);
   assert.equal((await stores.jobs.begin({userId:session.userId,quoteId:q.id,idempotencyKey:payload.idempotencyKey,quote:q,verification,verificationPayload:payload})).kind,'existing');
  }
  assert.equal((await f.db.prepare('SELECT COUNT(*) n FROM rig_generation_jobs').first()).n,2);assert.equal((await f.db.prepare('SELECT COUNT(*) n FROM rig_owner_provider_usage').first()).n,0);
 }finally{await f.dispose();}
});


test('reviewer PKCE redemption remains single-use and the twelve-session cap is atomic',async()=>{
 const f=await fixture();try{
  const verifier='c'.repeat(43),challenge=await nativePkceChallenge(verifier),response=await f.call('/api/native/auth/play-review',{username:USERNAME,credential:CREDENTIAL,challenge});assert.equal(response.status,201);const ticket=await response.json();
  assert.equal(await exchangeNativeAuthorization(f.db,{code:ticket.code,codeVerifier:'wrong'.repeat(10)},{env:f.env}),null);
  const results=await Promise.all(Array.from({length:8},()=>exchangeNativeAuthorization(f.db,{code:ticket.code,codeVerifier:verifier},{env:f.env})));assert.equal(results.filter(Boolean).length,1);
  const first=results.find(Boolean);
  for(let i=1;i<12;i++){await f.resetQuota();await f.login();}
  assert.equal((await f.db.prepare('SELECT COUNT(*) n FROM rig_play_review_sessions').first()).n,12);
  await f.resetQuota();const pending=await f.call('/api/native/auth/play-review',{username:USERNAME,credential:CREDENTIAL,challenge});assert.equal(pending.status,201);const capped=await pending.json();
  const attempts=await Promise.all(Array.from({length:4},()=>exchangeNativeAuthorization(f.db,{code:capped.code,codeVerifier:verifier},{env:f.env})));assert.equal(attempts.filter(Boolean).length,0);
  assert.equal((await f.db.prepare('SELECT COUNT(*) n FROM rig_play_review_sessions').first()).n,12);
  assert.equal((await f.call('/api/native/auth/logout',{}, {token:first.accessToken})).status,200);
  assert.ok(await exchangeNativeAuthorization(f.db,{code:capped.code,codeVerifier:verifier},{env:f.env}),'failed cap admission rolled back code consumption');
  assert.equal((await f.db.prepare('SELECT COUNT(*) n FROM rig_native_sessions WHERE revoked_at IS NULL').first()).n,12);assert.equal((await f.db.prepare('SELECT COUNT(*) n FROM rig_ledger').first()).n,0);
 }finally{await f.dispose();}
});
