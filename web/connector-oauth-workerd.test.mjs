import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {build} from 'esbuild';
import {Miniflare} from 'miniflare';
import {signSitesBridgeRequest} from './sites-bridge-protocol.mjs';
import {connectorPkceChallenge,CONNECTOR_ACCESS_TTL} from './connector-oauth.mjs';
import {CONNECTOR_TOOLS} from './connector-api.mjs';
const SITE='https://rig-motion-studio.shortcutcomputerguy.chatgpt.site',BRIDGE='https://rig-api.shortcut-computerguy.workers.dev',PROJECT='appgprj_6aeec13b50448191b88da670dac8aa98',KEY='ad'.repeat(32),OWNER='u-32345678-1234-4123-8123-123456789abc';
const CALLBACK='https://claude.ai/api/mcp/auth_callback',HOSTED='rig-connector-hosted';
const base={RIG_PRIVATE_SERVICE_ONLY:'yes',RIG_PRODUCTION_PAYMENTS_ENABLED:'yes',RIG_PRODUCTION_VIDEO_ENABLED:'yes',MOLLIE_LIVE_API_KEY:'live_FIXTURE',RIG_PRODUCTION_MOLLIE_PROFILE:'pfl_NATIVE',RIG_PRODUCTION_ENVIRONMENT_ID:'native-fixture',RIG_PRODUCTION_SITE_ID:PROJECT,RIG_PRODUCTION_SITE_ORIGIN:SITE,RIG_PRODUCTION_BRIDGE_ORIGIN:BRIDGE,RIG_PRODUCTION_WEBHOOK_URL:BRIDGE+'/api/payments/webhook',RIG_PRODUCTION_PACKAGES:'[]',RIG_PRODUCTION_SITES_BRIDGE_KEY:KEY,RIG_PRODUCTION_OWNER_USER_ID:OWNER,RIG_CONNECTOR_ENABLED:'yes'};
const producer={RIG_SITES_PROJECT_ID:PROJECT,RIG_SITES_PRODUCER_ORIGIN:SITE,RIG_SITES_BRIDGE_ORIGIN:BRIDGE,RIG_SITES_BRIDGE_KEY:KEY};
// The private video handlers are replaced by a recorder. It proves which paths a
// connector token can reach and that the signed identity is the token's owner.
const bundled=await build({stdin:{contents:`import {createProductionCommerceWorker} from './production-commerce-worker.mjs';
const seen=[];
const worker=createProductionCommerceWorker({videoFactory:async(env,{trustedUserId})=>async req=>{
 const url=new URL(req.url);seen.push(req.method+' '+url.pathname+' '+trustedUserId);
 if(url.pathname==='/api/video-config')return Response.json({enabled:true,funding:'credits',mode:'live',currency:'EUR'});
 if(url.pathname==='/api/sponsor-invitations/status')return Response.json({state:'unavailable'});
 if(url.pathname==='/api/generations/recent')return Response.json({job:{id:'job-1',state:'processing',priceCents:120,currency:'EUR'}});
 if(url.pathname==='/api/generations/job-1')return Response.json({id:'job-1',state:'completed',priceCents:120,currency:'EUR',videoPath:'/api/generations/job-1/video'});
 return Response.json({userId:trustedUserId});
}});
export default {fetch(req,env,ctx){if(new URL(req.url).pathname==='/__seen')return Response.json(seen);return worker.fetch(req,env,ctx);}};`,resolveDir:new URL('.',import.meta.url).pathname},bundle:true,platform:'browser',format:'esm',write:false,logLevel:'silent'});
async function fixture(bindings={}){
 const mf=new Miniflare({cf:false,modules:true,script:bundled.outputFiles[0].text,compatibilityDate:'2026-01-01',d1Databases:{DB:'old',PRODUCTION_DB:'prod'},bindings:{...base,...bindings}});
 const db=await mf.getD1Database('PRODUCTION_DB');
 for(const file of ['production-schema.sql','production-migrations/0019_native_auth.sql','production-migrations/0029_connector_oauth.sql']){const sql=(await readFile(new URL(file,import.meta.url),'utf8')).replace(/^\s*--.*$/gm,'');for(const statement of sql.split(';').map(x=>x.trim()).filter(Boolean))await db.prepare(statement).run();}
 await db.prepare("INSERT INTO rig_payment_environment VALUES(1,'live')").run();await db.prepare('INSERT INTO rig_production_tenant VALUES(1,?,?,?,?,?,?,?)').bind('native-fixture','live',PROJECT,SITE,BRIDGE,'pfl_NATIVE',BRIDGE+'/api/payments/webhook').run();
 async function signed(path,body,subject='alice'){const r=await signSitesBridgeRequest({env:producer,subject,path,method:body===undefined?'GET':'POST',headers:body===undefined?{}:{'content-type':'application/json'},body:body===undefined?new Uint8Array():new TextEncoder().encode(JSON.stringify(body))});return mf.dispatchFetch(r.url,{method:r.method,headers:r.headers,...(body===undefined?{}:{body:await r.arrayBuffer()})});}
 const post=(path,values)=>mf.dispatchFetch(BRIDGE+path,{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams(values).toString()});
 async function authorize(subject='alice',verifier='v'.repeat(43),extra={}){
  const r=await signed('/api/internal/connector-auth/authorize',{challenge:await connectorPkceChallenge(verifier),clientId:HOSTED,redirectUri:CALLBACK,...extra},subject);
  return {response:r,verifier,...(r.status===201?await r.json():{})};
 }
 async function connect(subject='alice'){
  const code=await authorize(subject);assert.equal(code.response.status,201);
  const r=await post('/oauth/token',{grant_type:'authorization_code',code:code.code,code_verifier:code.verifier,client_id:HOSTED,redirect_uri:CALLBACK});assert.equal(r.status,200,await r.clone().text());
  return {...await r.json(),code};
 }
 const mcp=(token,method,params,id=1)=>mf.dispatchFetch(BRIDGE+'/mcp',{method:'POST',headers:{'content-type':'application/json',...(token?{authorization:'Bearer '+token}:{})},body:JSON.stringify({jsonrpc:'2.0',...(id===null?{}:{id}),method,...(params?{params}:{})})});
 const seen=async()=>(await mf.dispatchFetch(BRIDGE+'/__seen')).json();
 return {mf,db,signed,post,authorize,connect,mcp,seen,dispose:()=>mf.dispose()};
}

test('discovery, registration and an unauthenticated MCP call give Claude what it needs to start sign-in',async()=>{
 const f=await fixture();try{
  const resource=await(await f.mf.dispatchFetch(BRIDGE+'/.well-known/oauth-protected-resource')).json();
  assert.deepEqual(resource,await(await f.mf.dispatchFetch(BRIDGE+'/.well-known/oauth-protected-resource/mcp')).json());
  assert.equal(resource.resource,BRIDGE+'/mcp');assert.deepEqual(resource.authorization_servers,[BRIDGE]);
  const server=await(await f.mf.dispatchFetch(BRIDGE+'/.well-known/oauth-authorization-server')).json();
  assert.equal(server.issuer,BRIDGE);assert.equal(server.authorization_endpoint,SITE+'/connect/authorize');assert.equal(server.token_endpoint,BRIDGE+'/oauth/token');assert.equal(server.registration_endpoint,BRIDGE+'/oauth/register');
  assert.deepEqual(server.code_challenge_methods_supported,['S256']);assert.deepEqual(server.token_endpoint_auth_methods_supported,['none']);
  const register=body=>f.mf.dispatchFetch(BRIDGE+'/oauth/register',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
  const client=await register({client_name:'Claude',redirect_uris:[CALLBACK],grant_types:['authorization_code','refresh_token'],token_endpoint_auth_method:'none'});
  assert.equal(client.status,201);assert.equal((await client.json()).client_id,HOSTED);
  assert.equal((await(await register({redirect_uris:['http://localhost:3118/callback','http://127.0.0.1:41000/callback']})).json()).client_id,'rig-connector-local');
  for(const redirect_uris of [['https://attacker.invalid/api/mcp/auth_callback'],[CALLBACK,'http://localhost:1/callback'],['https://claude.ai.attacker.invalid/api/mcp/auth_callback'],['http://localhost:3118/callback?x=1'],['http://192.168.1.4:80/callback'],[]])assert.equal((await register({redirect_uris})).status,400,JSON.stringify(redirect_uris));
  const anonymous=await f.mcp(null,'tools/list');assert.equal(anonymous.status,401);
  assert.equal(anonymous.headers.get('www-authenticate'),'Bearer resource_metadata="'+BRIDGE+'/.well-known/oauth-protected-resource", scope="rig.read"');
  assert.equal((await f.mcp('rig_connector_'+'x'.repeat(43),'tools/list')).status,401);
  assert.equal((await f.mf.dispatchFetch(BRIDGE+'/mcp')).status,405);
 }finally{await f.dispose();}
});

test('a consented code becomes a read-only token bound to the same RIG account',async()=>{
 const f=await fixture();try{
  const alice=await f.connect('alice');
  assert.match(alice.access_token,/^rig_connector_[A-Za-z0-9_-]{43}$/);assert.equal(alice.token_type,'Bearer');assert.equal(alice.expires_in,CONNECTOR_ACCESS_TTL/1000);assert.equal(alice.scope,'rig.read');
  const user=(await f.db.prepare('SELECT user_id FROM rig_connector_grants').first()).user_id;
  const stored=JSON.stringify(await f.db.prepare('SELECT * FROM rig_connector_grants').all())+JSON.stringify(await f.db.prepare('SELECT * FROM rig_connector_codes').all());
  for(const secret of [alice.access_token,alice.refresh_token,alice.code.code])assert.ok(!stored.includes(secret.replace(/^rig_connector_(?:refresh_)?/,'')),'only hashes are stored');
  const init=await(await f.mcp(alice.access_token,'initialize',{protocolVersion:'2025-06-18',capabilities:{},clientInfo:{name:'claude-ai',version:'1'}})).json();
  assert.equal(init.result.protocolVersion,'2025-06-18');assert.match(init.result.instructions,/read-only/);assert.match(init.result.instructions,/rig_open_studio/);
  assert.equal((await(await f.mcp(alice.access_token,'initialize',{protocolVersion:'1999-01-01'})).json()).result.protocolVersion,'2025-11-25');
  assert.equal((await f.mcp(alice.access_token,'notifications/initialized',undefined,null)).status,202);
  const tools=(await(await f.mcp(alice.access_token,'tools/list')).json()).result.tools;
  assert.deepEqual(tools.map(tool=>tool.name).sort(),[...CONNECTOR_TOOLS].sort());
  for(const tool of tools){assert.equal(tool.annotations.readOnlyHint,true,tool.name);assert.ok(tool.title,tool.name);}
  assert.deepEqual((await(await f.mcp(alice.access_token,'resources/list')).json()).result.resources,[]);
  const recent=await(await f.mcp(alice.access_token,'tools/call',{name:'rig_get_recent_generation',arguments:{}})).json();
  assert.deepEqual(recent.result.structuredContent,{job:{jobId:'job-1',state:'processing',priceCents:120,currency:'EUR'}});
  const done=await(await f.mcp(alice.access_token,'tools/call',{name:'rig_get_generation',arguments:{jobId:'job-1'}})).json();
  assert.equal(done.result.structuredContent.videoUrl,SITE+'/api/generations/job-1/video');
  const studio=await(await f.mcp(alice.access_token,'tools/call',{name:'rig_open_studio',arguments:{}})).json();assert.equal(studio.result.structuredContent.studioUrl,SITE+'/');
  const capabilities=await(await f.mcp(alice.access_token,'tools/call',{name:'rig_get_capabilities',arguments:{}})).json();
  assert.equal(capabilities.result.structuredContent.directFilePreparation,false);assert.equal(capabilities.result.structuredContent.explicitPriceConfirmation,false);assert.match(capabilities.result.content[0].text,/Claude/);assert.doesNotMatch(capabilities.result.content[0].text,/ChatGPT/);
  // Spending, upload, quote and invitation tools do not exist for a connector.
  for(const name of ['rig_create_quote','rig_confirm_generation','rig_prepare_files','rig_activate_invitation'])assert.equal((await(await f.mcp(alice.access_token,'tools/call',{name,arguments:{}})).json()).error.code,-32602,name);
  const seen=await f.seen();assert.ok(seen.length>0);
  for(const entry of seen){const [method,path,owner]=entry.split(' ');assert.equal(method,'GET',entry);assert.equal(owner,user,entry);assert.match(path,/^\/api\/(?:video-config|sponsor-invitations\/status|generations\/(?:recent|job-1))$/,entry);}
  // A connector token is not a native session and reaches no native or Site route.
  for(const path of ['/api/native/session','/api/native/generations','/api/native/generation-quotes'])assert.equal((await f.mf.dispatchFetch(BRIDGE+path,{method:path.endsWith('session')?'GET':'POST',headers:{authorization:'Bearer '+alice.access_token,'content-type':'application/json'},...(path.endsWith('session')?{}:{body:'{}'})})).status,401,path);
  assert.equal((await f.mf.dispatchFetch(BRIDGE+'/api/session',{headers:{authorization:'Bearer '+alice.access_token}})).status,401);
  const bob=await f.connect('bob');const other=(await f.db.prepare('SELECT user_id FROM rig_connector_grants WHERE user_id<>?').bind(user).first()).user_id;assert.notEqual(other,user);
  await f.mcp(bob.access_token,'tools/call',{name:'rig_get_recent_generation',arguments:{}});assert.ok((await f.seen()).at(-1).endsWith(other));
 }finally{await f.dispose();}
});

test('codes are single-use and bound to PKCE, client and redirect; refresh rotates and revocation ends access',async()=>{
 const f=await fixture();try{
  const token=values=>f.post('/oauth/token',values);
  const first=await f.authorize();
  const wrong=await token({grant_type:'authorization_code',code:first.code,code_verifier:'w'.repeat(43),client_id:HOSTED,redirect_uri:CALLBACK});assert.equal(wrong.status,400);assert.equal((await wrong.json()).error,'invalid_grant');
  assert.equal((await token({grant_type:'authorization_code',code:first.code,code_verifier:first.verifier,client_id:'rig-connector-local',redirect_uri:'http://localhost:3118/callback'})).status,400);
  assert.equal((await token({grant_type:'authorization_code',code:first.code,code_verifier:first.verifier,client_id:HOSTED,redirect_uri:'https://claude.com/api/mcp/auth_callback'})).status,400);
  assert.equal((await token({grant_type:'authorization_code',code:first.code,code_verifier:first.verifier,client_id:HOSTED,redirect_uri:CALLBACK,resource:'https://attacker.invalid/mcp'})).status,400);
  const ok=await token({grant_type:'authorization_code',code:first.code,code_verifier:first.verifier,client_id:HOSTED,redirect_uri:CALLBACK,resource:BRIDGE+'/mcp'});assert.equal(ok.status,200);const pair=await ok.json();
  assert.equal((await token({grant_type:'authorization_code',code:first.code,code_verifier:first.verifier,client_id:HOSTED,redirect_uri:CALLBACK})).status,400,'replay');
  assert.equal((await token({grant_type:'client_credentials',client_id:HOSTED})).status,400);
  assert.equal((await f.mf.dispatchFetch(BRIDGE+'/oauth/token',{method:'POST',headers:{'content-type':'application/json'},body:'{}'})).status,400);
  assert.equal((await f.mcp(pair.refresh_token,'tools/list')).status,401,'a refresh token is not an access token');
  const rotated=await token({grant_type:'refresh_token',refresh_token:pair.refresh_token,client_id:HOSTED});assert.equal(rotated.status,200);const next=await rotated.json();
  assert.notEqual(next.access_token,pair.access_token);assert.notEqual(next.refresh_token,pair.refresh_token);
  assert.equal((await f.mcp(pair.access_token,'tools/list')).status,401);assert.equal((await f.mcp(next.access_token,'tools/list')).status,200);
  const reuse=await token({grant_type:'refresh_token',refresh_token:pair.refresh_token,client_id:HOSTED});assert.equal(reuse.status,400);assert.equal((await reuse.json()).error,'invalid_grant');
  assert.equal((await token({grant_type:'refresh_token',refresh_token:next.refresh_token,client_id:'rig-connector-local'})).status,400);
  assert.equal((await f.post('/oauth/revoke',{token:next.refresh_token})).status,200);assert.equal((await f.post('/oauth/revoke',{token:'unknown'})).status,200);
  assert.equal((await f.mcp(next.access_token,'tools/list')).status,401);assert.equal((await token({grant_type:'refresh_token',refresh_token:next.refresh_token,client_id:HOSTED})).status,400);
  // Expiry is enforced on the stored row, not on anything the client sends.
  const live=await f.connect();await f.db.prepare('UPDATE rig_connector_grants SET expires_at=created_at+1 WHERE revoked_at IS NULL').run();assert.equal((await f.mcp(live.access_token,'tools/list')).status,401);
 }finally{await f.dispose();}
});

test('authorization needs a signed Site identity, an allow-listed redirect and the feature switch',async()=>{
 const f=await fixture();try{
  assert.equal((await f.authorize('alice','v'.repeat(43),{redirectUri:'https://attacker.invalid/cb'})).response.status,409);
  assert.equal((await f.authorize('alice','v'.repeat(43),{clientId:'rig-connector-local'})).response.status,409);
  assert.equal((await f.authorize('alice','v'.repeat(43),{userId:'u-32345678-1234-4123-8123-123456789abc'})).response.status,400);
  const unsigned=await f.mf.dispatchFetch(BRIDGE+'/api/internal/connector-auth/authorize',{method:'POST',headers:{'content-type':'application/json',origin:SITE},body:JSON.stringify({challenge:'c'.repeat(43),clientId:HOSTED,redirectUri:CALLBACK})});assert.equal(unsigned.status,401);
  for(let i=0;i<5;i++)assert.equal((await f.authorize('carol')).response.status,201);assert.equal((await f.authorize('carol')).response.status,409,'at most five open codes per account');
 }finally{await f.dispose();}
 const off=await fixture({RIG_CONNECTOR_ENABLED:'no'});try{
  for(const path of ['/.well-known/oauth-protected-resource','/.well-known/oauth-authorization-server'])assert.equal((await off.mf.dispatchFetch(BRIDGE+path)).status,404,path);
  assert.equal((await off.mcp(null,'tools/list')).status,404);assert.equal((await off.post('/oauth/token',{grant_type:'refresh_token'})).status,404);
  assert.equal((await off.authorize()).response.status,404);
 }finally{await off.dispose();}
});
