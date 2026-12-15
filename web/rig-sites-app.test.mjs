import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRigSitesApp} from './rig-sites-app.mjs';
import {rigMcpTesting} from './rig-mcp.mjs';
import {sitesCanonical,sitesHmac,sitesPaymentPath} from './sites-bridge-protocol.mjs';
import {CLEANUP_STATIC_ASSETS,OCR_WORKER_POLICY} from './cleanup-static-assets.mjs';

test('fixed local OCR software has a worker-only Wasm policy and never reaches private services',async()=>{
 const bytes=Uint8Array.from([0,97,115,109,0,1,2,255]),origin='https://rig.example.chatgpt.site';
 const entries=Object.fromEntries(Object.keys(CLEANUP_STATIC_ASSETS).map(path=>[path,{kind:'public-cleanup-asset',base64:Buffer.from(bytes).toString('base64'),type:'text/html'}]));
 entries['/multiuser/index.html']='<h1>RIG</h1>';
 entries['/multiuser/ocr/v7/private.mp4']={kind:'public-cleanup-asset',base64:Buffer.from(bytes).toString('base64')};
 const app=createRigSitesApp({uiFiles:entries,fetchImpl:()=>{throw Error('Software must never reach private services')}}),env={RIG_SITES_PRODUCER_ORIGIN:origin};
 for(const [path,config]of Object.entries(CLEANUP_STATIC_ASSETS)){
  const response=await app.fetch(new Request(origin+path),env);
  assert.equal(response.status,200,path);assert.equal(response.headers.get('content-type'),config.type);
  assert.equal(response.headers.get('content-encoding'),null,'trained data is a gzip file; Tesseract performs decompression');
  assert.equal(response.headers.get('cross-origin-resource-policy'),'same-origin');
  assert.equal(response.headers.get('content-security-policy'),config.worker?OCR_WORKER_POLICY:"default-src 'none'; sandbox");
  assert.deepEqual(new Uint8Array(await response.arrayBuffer()),bytes);
  assert.equal((await app.fetch(new Request(origin+path,{method:'HEAD'}),env)).body,null);
  assert.equal((await app.fetch(new Request(origin+path+'?file=private'),env)).status,404);
  assert.equal((await app.fetch(new Request(origin+path,{method:'POST'}),env)).status,404);
 }
 const page=await app.fetch(new Request(origin+'/'),env),policy=page.headers.get('content-security-policy');
 assert.match(policy,/worker-src 'self'/);assert.doesNotMatch(policy,/wasm-unsafe-eval|unsafe-eval/);
 assert.equal((await app.fetch(new Request(origin+'/multiuser/ocr/v7/private.mp4'),env)).status,404);
});

test('owner finance routes use native identity, a signed exact month and no browser-supplied role',async()=>{
 const origin='https://rig-motion-studio.shortcutcomputerguy.chatgpt.site',bridge='https://rig-api.shortcut-computerguy.workers.dev',project='appgprj_6aeec13b50448191b88da670dac8aa98',key='a'.repeat(64),owner='u-11111111-1111-4111-8111-111111111111',calls=[];
 const env={RIG_SITES_PROJECT_ID:project,RIG_SITES_PRODUCER_ORIGIN:origin,RIG_PRODUCTION_PAYMENTS_ENABLED:'yes',RIG_PRODUCTION_BRIDGE_ORIGIN:bridge,RIG_PRODUCTION_SITES_BRIDGE_KEY:key};
 const app=createRigSitesApp({fetchImpl:async req=>{
  calls.push(req);const url=new URL(req.url),h=req.headers;
  const signature=await sitesHmac(key,sitesCanonical({env:{RIG_SITES_PROJECT_ID:project,RIG_SITES_PRODUCER_ORIGIN:origin,RIG_SITES_BRIDGE_ORIGIN:bridge},method:req.method,path:url.pathname+url.search,subjectHash:h.get('x-rig-sites-subject'),time:h.get('x-rig-sites-time'),nonce:h.get('x-rig-sites-nonce'),digest:h.get('x-rig-sites-body-sha256'),headers:h}));
  assert.equal(h.get('x-rig-sites-signature'),signature);
  for(const name of ['authorization','cookie','x-rig-owner','x-rig-user'])assert.equal(h.get(name),null);
  if(url.pathname==='/api/session')return Response.json({userId:owner,balanceCents:0,currency:'EUR',mode:'live',purchasesEnabled:true,funding:'credits'});
  assert.equal(url.pathname+url.search,'/api/owner/finance?month=2026-11');return Response.json({currency:'EUR',income:{cashReceivedCents:2500}},{headers:{'set-cookie':'forbidden=value'}});
 }});
 const url=origin+'/api/owner/finance?month=2026-11';
 assert.equal((await app.fetch(new Request(url),env)).status,401);assert.equal(calls.length,0);
 const response=await app.fetch(new Request(url,{headers:{'oai-authenticated-user-id':'native-owner-subject',authorization:'Bearer forged',cookie:'private=forged','x-rig-owner':'true'}}),env);
 assert.equal(response.status,200);assert.equal(calls.length,2);assert.equal(response.headers.get('set-cookie'),null);assert.equal(response.headers.get('cache-control'),'private, no-store');assert.equal((await response.json()).income.cashReceivedCents,2500);
 const forbidden=await app.fetch(new Request(origin+'/api/owner/finance/expenses',{method:'POST',headers:{origin,'oai-authenticated-user-id':'native-owner-subject','x-rig-expected-user':'u-22222222-2222-4222-8222-222222222222','content-type':'application/json'},body:'{}'}),env);assert.equal(forbidden.status,403);assert.equal(calls.length,3);
 const wrongRealm=await app.fetch(new Request(url,{headers:{'oai-authenticated-user-id':'native-owner-subject'}}),{...env,RIG_PRODUCTION_PAYMENTS_ENABLED:'no'});assert.equal(wrongRealm.status,404);
});
const origin='https://rig-motion-studio.shortcutcomputerguy.chatgpt.site';
const bridge='https://rig-chatgpt-ingress.shortcut-computerguy.workers.dev';
const owner='u-63e2e668-eeb1-43af-a35c-6998a1de7879';
const env={RIG_SITES_PRODUCER_ORIGIN:origin,RIG_SITES_BRIDGE_ORIGIN:bridge,RIG_SITES_PROJECT_ID:'appgprj_6aeec13b50448191b88da670dac8aa98',RIG_SITES_BRIDGE_KEY:'a'.repeat(64),RIG_EDIT_ENABLED:'yes'};
function fixture(){const calls=[];let approvalStatus=201;const app=createRigSitesApp({uiFiles:{'/multiuser/index.html':'<h1>RIG</h1>','/multiuser/app.js':'/* RIG app */','/multiuser/style.css':'body{}'},fetchImpl:async req=>{calls.push(req);assert.equal(new URL(req.url).origin,bridge);assert.equal(req.headers.get('authorization'),null);assert.equal(req.headers.get('cookie'),null);assert.equal(req.headers.get('oai-authenticated-user-id'),null);assert.match(req.headers.get('x-rig-sites-signature'),/^[a-f0-9]{64}$/);const path=new URL(req.url).pathname;if(path==='/api/session')return Response.json({userId:owner,balanceCents:500,frozen:false});if(path==='/api/generation-quotes')return Response.json({id:'abc',priceCents:100,currency:'EUR'},{status:201});if(path.startsWith('/api/generation-quotes/'))return Response.json({id:path.slice(23),quality:'photo-standard',priceCents:250,currency:'EUR'});if(path==='/api/chatgpt/quote-approvals')return Response.json(approvalStatus===201?{approvalToken:'A'.repeat(43),idempotencyKey:'rigchatgpt_abc'}:{error:'Insufficient'},{status:approvalStatus});return Response.json({enabled:true,funding:'owner'})}});return {app,calls,setApprovalStatus:value=>{approvalStatus=value}};}
const request=(path,options={})=>new Request(origin+path,options);
const identity={'oai-authenticated-user-id':'native-subject','x-rig-expected-user':owner};
test('only the signed production Site can relay a bound start-photo request',async()=>{
 const live={...env,RIG_PRODUCTION_PAYMENTS_ENABLED:'yes',RIG_PRODUCTION_BRIDGE_ORIGIN:'https://rig-api.shortcut-computerguy.workers.dev',RIG_PRODUCTION_SITES_BRIDGE_KEY:env.RIG_SITES_BRIDGE_KEY};
 const calls=[];
 const app=createRigSitesApp({fetchImpl:async req=>{
  const path=new URL(req.url).pathname;
  if(path==='/api/session')return Response.json({userId:owner,balanceCents:0,currency:'EUR',mode:'live',purchasesEnabled:false});
  calls.push(req);
  return new Response(new Uint8Array([255,216,255,217]),{headers:{'content-type':'image/jpeg'}});
 }});
 const path='/api/start-photo',form=new FormData();
 form.set('mode','edit');form.set('requestId',crypto.randomUUID());form.set('prompt','Een DJ');
 form.set('image',new Blob([new Uint8Array(32*1024)],{type:'image/jpeg'}),'foto.jpg');
 const post=headers=>request(path,{method:'POST',headers,body:form});
 assert.equal((await app.fetch(post({...identity,origin}),env)).status,404);
 assert.equal((await app.fetch(post(identity),live)).status,403);
 assert.equal((await app.fetch(post({origin}),live)).status,401);
 assert.equal((await app.fetch(post({origin,'oai-authenticated-user-id':identity['oai-authenticated-user-id']}),live)).status,403);
 assert.equal(calls.length,0);
 const response=await app.fetch(post({...identity,origin,authorization:'Bearer client-value'}),live);
 assert.equal(response.status,200);
 assert.equal(response.headers.get('cache-control'),'private, no-store');
 assert.equal(response.headers.get('content-type'),'image/jpeg');
 assert.equal(calls.length,1);
 assert.equal(calls[0].headers.get('authorization'),null);
 assert.match(calls[0].headers.get('x-rig-sites-signature'),/^[a-f0-9]{64}$/);
 assert.equal((await calls[0].formData()).get('image').size,32*1024);
});
test('native API refuses anonymous callers and account changes before write dispatch',async()=>{
 const {app,calls}=fixture();assert.equal((await app.fetch(request('/api/video-config'),env)).status,401);assert.equal(calls.length,0);
 const headers={...identity,origin,'content-type':'application/json','x-rig-expected-user':'u-00000000-0000-4000-8000-000000000000'};
 assert.equal((await app.fetch(request('/api/generations',{method:'POST',headers,body:'{}'}),env)).status,403);assert.equal(calls.length,1);assert.equal(new URL(calls[0].url).pathname,'/api/session');
});
test('browser writes require same origin and bound account, and cannot mint approvals directly',async()=>{
 for(const headers of [identity,{...identity,origin:'https://evil.invalid'},{'oai-authenticated-user-id':'native-subject',origin}]){const {app,calls}=fixture();assert.equal((await app.fetch(request('/api/generations',{method:'POST',headers,body:'{}'}),env)).status,403);assert.ok(calls.length<=1)}
 const {app,calls}=fixture();assert.equal((await app.fetch(request('/api/chatgpt/quote-approvals',{method:'POST',headers:{...identity,origin},body:'{}'}),env)).status,404);assert.equal(calls.length,0);
});
test('native quotes receive an account-bound confirmation and never leak client credentials to relay',async()=>{
 const {app,calls}=fixture();const response=await app.fetch(request('/api/generation-quotes',{method:'POST',headers:{...identity,origin,'content-type':'application/json',authorization:'Bearer browser-value',cookie:'secret=value'},body:'{}'}),env);
 assert.equal(response.status,201);assert.deepEqual(await response.json(),{id:'abc',priceCents:100,currency:'EUR',approvalToken:'A'.repeat(43),idempotencyKey:'rigchatgpt_abc'});assert.equal(calls.length,3);
});
test('a quote prepared in Claude gets its own confirmation when Studio opens it',async()=>{
 const id='55555555-5555-4555-8555-555555555555',{app,calls}=fixture();
 const response=await app.fetch(request('/api/generation-quotes/'+id,{headers:{...identity,origin}}),env);
 assert.equal(response.status,200);assert.deepEqual(await response.json(),{id,quality:'photo-standard',priceCents:250,currency:'EUR',approvalToken:'A'.repeat(43),idempotencyKey:'rigchatgpt_abc'});
 assert.deepEqual(calls.map(c=>c.method+' '+new URL(c.url).pathname).slice(-2),['GET /api/generation-quotes/'+id,'POST /api/chatgpt/quote-approvals']);
 assert.equal((await app.fetch(request('/api/generation-quotes/not-a-uuid',{headers:{...identity,origin}}),env)).status,404);
});
test('over-budget quote remains visible without a generation capability',async()=>{
 const {app,setApprovalStatus}=fixture();setApprovalStatus(409);const response=await app.fetch(request('/api/generation-quotes',{method:'POST',headers:{...identity,origin},body:'{}'}),env);assert.equal(response.status,201);assert.deepEqual(await response.json(),{id:'abc',priceCents:100,currency:'EUR'});
});
test('native Site reuses central balance but exposes no checkout path',async()=>{
 const {app}=fixture();const response=await app.fetch(request('/api/payments/balance',{headers:identity}),env);assert.deepEqual(await response.json(),{balance:500,frozen:false,currency:'EUR',mode:'test',purchasesEnabled:false});assert.equal((await app.fetch(request('/api/payments/create',{method:'POST',headers:{...identity,origin},body:'{}'}),env)).status,404);
});
test('production native payments use their own signed realm and production account only',async()=>{
 const productionBridge='https://rig-api.shortcut-computerguy.workers.dev',productionUser='u-11111111-1111-4111-8111-111111111111',key='b'.repeat(64),calls=[];
 const configured={...env,RIG_PRODUCTION_PAYMENTS_ENABLED:'yes',RIG_PRODUCTION_BRIDGE_ORIGIN:productionBridge,RIG_PRODUCTION_SITES_BRIDGE_KEY:key};
 const app=createRigSitesApp({fetchImpl:async req=>{
  calls.push(req);assert.equal(new URL(req.url).origin,productionBridge);
  const h=req.headers,path=new URL(req.url).pathname;
  assert.equal(h.get('authorization'),null);assert.equal(h.get('cookie'),null);assert.equal(h.get('x-rig-expected-user'),null);
  const signature=await sitesHmac(key,sitesCanonical({env:{...env,RIG_SITES_BRIDGE_ORIGIN:productionBridge},method:req.method,path,subjectHash:h.get('x-rig-sites-subject'),time:h.get('x-rig-sites-time'),nonce:h.get('x-rig-sites-nonce'),digest:h.get('x-rig-sites-body-sha256'),headers:h}));
  assert.equal(h.get('x-rig-sites-signature'),signature);
  if(path==='/api/session')return Response.json({userId:productionUser,balanceCents:0,frozen:false,currency:'EUR',mode:'live',purchasesEnabled:true,funding:'credits'});
  if(path==='/api/internal/account-activity'){assert.deepEqual(await req.json(),{displayName:null,email:null});return new Response(null,{status:204})}
  if(path==='/api/payments/create'){assert.equal(h.get('origin'),origin);assert.deepEqual(await req.json(),{packageId:'small',requestId:'purchase-intent-0001'});return Response.json({checkoutUrl:'https://www.mollie.com/checkout/purchase'})}
  return Response.json({packages:[{id:'small',amountCents:500,credits:500}],currency:'EUR',mode:'live',purchasesEnabled:true});
 }});
 const session=await app.fetch(request('/api/session',{headers:{'oai-authenticated-user-id':'native-subject'}}),configured);assert.equal((await session.json()).userId,productionUser);assert.equal(calls.length,2);assert.equal(new URL(calls[1].url).pathname,'/api/internal/account-activity');
 const headers={...identity,'x-rig-expected-user':productionUser,origin,'content-type':'application/json',authorization:'browser-secret',cookie:'browser=private'};
 const packages=await app.fetch(request('/api/payments/packages',{headers}),configured);assert.equal((await packages.json()).packages[0].credits,500);
 const result=await app.fetch(request('/api/payments/create',{method:'POST',headers,body:JSON.stringify({packageId:'small',requestId:'purchase-intent-0001'})}),configured);assert.equal(result.status,200);assert.equal((await result.json()).checkoutUrl,'https://www.mollie.com/checkout/purchase');
 const before=calls.length;assert.equal((await app.fetch(request('/api/payments/create',{method:'POST',headers:{...headers,'x-rig-expected-user':owner},body:'{}'}),configured)).status,403);assert.equal(calls.length,before+1);assert.equal(new URL(calls.at(-1).url).pathname,'/api/session');
});
test('production purchase configuration and realm failures never fall back to test credit',async()=>{
 const {app,calls}=fixture();
 for(const bad of [
  {...env,RIG_PRODUCTION_PAYMENTS_ENABLED:'yes'},
  {...env,RIG_PRODUCTION_PAYMENTS_ENABLED:'yes',RIG_PRODUCTION_BRIDGE_ORIGIN:'https://evil.invalid',RIG_PRODUCTION_SITES_BRIDGE_KEY:'b'.repeat(64)}
 ])assert.equal((await app.fetch(request('/api/payments/balance',{headers:identity}),bad)).status,503);
 assert.equal(calls.length,0);
 const configured={...env,RIG_PRODUCTION_PAYMENTS_ENABLED:'yes',RIG_PRODUCTION_BRIDGE_ORIGIN:'https://rig-api.shortcut-computerguy.workers.dev',RIG_PRODUCTION_SITES_BRIDGE_KEY:'b'.repeat(64)};
 const wrongRealm=createRigSitesApp({fetchImpl:async()=>Response.json({userId:owner,balanceCents:500,mode:'test',currency:'EUR',purchasesEnabled:false})});
 assert.equal((await wrongRealm.fetch(request('/api/payments/balance',{headers:identity}),configured)).status,503);
});
test('payment route allowlist excludes webhook, queries and reconciliation by GET',()=>{
 for(const [path,method] of [['/api/payments/packages','GET'],['/api/payments/orders/request-intent-0001','GET'],['/api/payments/create','POST'],['/api/payments/orders/request-intent-0001/reconcile','POST']])assert.equal(sitesPaymentPath(path,method),true);
 for(const [path,method] of [['/api/payments/webhook','POST'],['/api/payments/create','GET'],['/api/payments/orders/request-intent-0001','POST'],['/api/payments/orders/request-intent-0001/reconcile','GET'],['/api/payments/packages?mode=live','GET'],['/api/payments/orders/short/reconcile','POST']])assert.equal(sitesPaymentPath(path,method),false);
});
test('Mollie return query opens the studio without accepting payment claims or arbitrary queries',async()=>{
 const {app,calls}=fixture();const response=await app.fetch(request('/?payment=return'),env);assert.equal(response.status,200);assert.equal(await response.text(),'<h1>RIG</h1>');assert.equal(calls.length,0);
 for(const path of ['/?payment=paid','/?payment=return&amount=500','/?payment=return&payment=return','/multiuser/?payment=return','/api/payments/balance?payment=return'])assert.equal((await app.fetch(request(path),env)).status,404);
 assert.equal(calls.length,0);
});
test('Facebook share links and inert campaign tags open the same studio without backend dispatch',async()=>{
 const {app,calls}=fixture();
 const fbclid='synthetic_facebook_click_'+ 'A'.repeat(180)+'_aem_test_only';
 for(const path of [
  '/?fbclid='+fbclid,
  '/multiuser/?fbclid='+fbclid+'&utm_source=facebook',
  '/?utm_source=facebook&utm_medium=social&utm_campaign=dog_band&utm_term=music&utm_content=shared_reel',
  '/?fbclid=first&fbclid=second&utm_source=facebook&utm_source=shared',
  '/?fbclid=%3Cscript%3Ealert(1)%3C%2Fscript%3E'
 ]){
  const response=await app.fetch(request(path),env);
  assert.equal(response.status,200,path);assert.equal(await response.text(),'<h1>RIG</h1>');
 }
 assert.equal(calls.length,0);
});
test('Mollie return remains an inert hint when a shared link also has tracking tags',async()=>{
 const {app,calls}=fixture();
 for(const path of ['/?payment=return&fbclid=shared&utm_source=facebook','/?fbclid=shared&payment=return&utm_campaign=rig']){
  const response=await app.fetch(request(path),env);assert.equal(response.status,200,path);assert.equal(await response.text(),'<h1>RIG</h1>');
 }
 for(const path of ['/?fbclid=shared&payment=paid','/?payment=return&payment=return&fbclid=shared','/?payment=return&amount=500&fbclid=shared','/multiuser/?payment=return&fbclid=shared','/?fbclid=shared&unknown=anything'])assert.equal((await app.fetch(request(path),env)).status,404,path);
 assert.equal(calls.length,0);
});
test('share tags never broaden API, MCP or asset query routing',async()=>{
 const {app,calls}=fixture();
 assert.equal((await app.fetch(request('/multiuser/app.js'),env)).status,200);
 assert.equal((await app.fetch(request('/multiuser/style.css'),env)).status,200);
 for(const path of ['/api/session?fbclid=shared','/api/video-config?fbclid=shared','/api/payments/packages?fbclid=shared','/api/payments/balance?utm_source=facebook','/mcp?fbclid=shared','/multiuser/app.js?fbclid=shared','/multiuser/style.css?utm_source=facebook'])assert.equal((await app.fetch(request(path,{headers:identity}),env)).status,404,path);
 assert.equal(calls.length,0);
});
test('share query processing stays bounded while ordinary tracking links remain inert',async()=>{
 const {app,calls}=fixture();
 for(const path of ['/?fbclid='+ 'A'.repeat(4096),'/?'+Array(16).fill('fbclid=shared').join('&')])assert.equal((await app.fetch(request(path),env)).status,200,path.slice(0,80));
 for(const path of ['/?fbclid='+ 'A'.repeat(4097),'/?'+Array(17).fill('fbclid=shared').join('&')])assert.equal((await app.fetch(request(path),env)).status,404,path.slice(0,80));
 assert.equal((await app.fetch(request('/?fbclid=shared',{method:'POST',body:'{}'}),env)).status,404);
 assert.equal(calls.length,0);
});
test('ChatGPT advertises fixed Studio products, keeps private invitations and isolates the read-only directory',async()=>{
 const {app,calls}=fixture();
 const directory='/mcp?profile=chatgpt-directory';
 const fetchRpc=(path,method,params={})=>app.fetch(request(path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:1,method,params})}),env);
 const rpc=async(method,params={})=>(await fetchRpc(directory,method,params)).json();
 const privateTools=(await(await fetchRpc('/mcp','tools/list')).json()).result.tools;
 assert.deepEqual(privateTools.map(t=>t.name).sort(),['rig_activate_invitation','rig_get_account','rig_get_capabilities','rig_get_generation','rig_get_recent_generation','rig_open_studio']);
 assert.ok(privateTools.find(tool=>tool.name==='rig_get_account').outputSchema.required.includes('userId'));
 assert.equal(privateTools.find(tool=>tool.name==='rig_get_account')._meta,undefined);
 assert.deepEqual((await(await fetchRpc('/mcp','resources/list')).json()).result.resources,[]);
 for(const name of ['rig_prepare_files','rig_create_quote','rig_confirm_generation']){
  assert.equal((await(await fetchRpc('/mcp','tools/call',{name,arguments:{}})).json()).error.code,-32602);
 }
 for(const extra of ['?profile=mistyped','?profile=chatgpt-directory&profile=chatgpt-directory','?profile=chatgpt-directory&x=y','?profile=chatgpt%2Ddirectory']){
  assert.equal((await fetchRpc('/mcp'+extra,'tools/list')).status,404);
 }
 const listing=await rpc('tools/list');
 assert.deepEqual(listing.result.tools.map(t=>t.name).sort(),['rig_get_account','rig_get_capabilities','rig_get_generation','rig_get_recent_generation','rig_open_studio']);
 assert.ok(listing.result.tools.every(tool=>tool.annotations.readOnlyHint));
 for(const tools of [privateTools,listing.result.tools]){
  const cap=tools.find(t=>t.name==='rig_get_capabilities');
  assert.deepEqual(cap.outputSchema.properties.workflows.items.properties.id.enum,['photo-standard','photo-pro','video-swap']);
  assert.doesNotMatch(JSON.stringify(tools),/edit-standard|motion_control|orchestra_edit|"pro"|"standard"/);
 }
 for(const tool of listing.result.tools)assert.deepEqual(tool._meta,{securitySchemes:[{type:'oauth2',scopes:['resource.invoke']}]});
 assert.ok(listing.result.tools.find(tool=>tool.name==='rig_get_generation').outputSchema.properties.failureCode);

 assert.deepEqual((await rpc('resources/list')).result.resources,[]);
 assert.equal((await rpc('resources/read',{uri:rigMcpTesting.resourceUri})).error.code,-32602);
 for(const name of ['rig_confirm_generation','rig_create_quote','rig_activate_invitation','rig_prepare_files']){
  assert.equal((await rpc('tools/call',{name,arguments:{}})).error.code,-32602);
 }
 assert.equal((await rpc('tools/call',{name:'rig_open_studio',arguments:{}})).result.isError,true);
 assert.equal(calls.length,0);
});

const applePath='/.well-known/apple-app-site-association';
const testAppleApps=['A1B2C3D4E5.example.studio.ios','A1B2C3D4E5.example.studio.mac'];
const appleEnv={RIG_SITES_PRODUCER_ORIGIN:origin,RIG_APPLE_WEBCREDENTIALS_APPS:JSON.stringify(testAppleApps)};

test('Apple association is anonymous, identical with an identity and independent of secrets or backend access',async()=>{
 const {app,calls}=fixture();
 const anonymous=await app.fetch(request(applePath),appleEnv);
 assert.equal(anonymous.status,200);
 assert.equal(anonymous.headers.get('content-type'),'application/json');
 assert.equal(anonymous.headers.get('cache-control'),'public, max-age=300');
 assert.equal(anonymous.headers.get('x-content-type-options'),'nosniff');
 for(const name of ['location','set-cookie','www-authenticate','authorization'])assert.equal(anonymous.headers.get(name),null);
 const document=await anonymous.text();
 assert.deepEqual(JSON.parse(document),{webcredentials:{apps:testAppleApps}});
 const head=await app.fetch(request(applePath,{method:'HEAD'}),appleEnv);
 assert.equal(head.status,200);assert.equal(head.body,null);assert.deepEqual([...head.headers],[...anonymous.headers]);
 const headers={...identity,cookie:'private=fixture',authorization:'Bearer fixture','oai-authenticated-user-email':'test@example.invalid'};
 const signedIn=await app.fetch(request(applePath,{headers}),{...env,...appleEnv,RIG_OPENAI_APPS_CHALLENGE:'other-proof'});
 assert.equal(signedIn.status,200);assert.deepEqual([...signedIn.headers],[...anonymous.headers]);assert.equal(await signedIn.text(),document);
 assert.equal(calls.length,0);
});

test('Apple association is off without an exact explicit list and fails closed on any invalid member',async()=>{
 const {app,calls}=fixture(),first=testAppleApps[0];
 const invalid=[undefined,'','not json','[]','null',testAppleApps,JSON.stringify(first),JSON.stringify({apps:testAppleApps}),
  ...[first,null,42,{},[first],'*','A1B2C3D4E5.example.*','ABC.example.studio','a1b2c3d4e5.example.studio',
   'A1B2C3D4E5..studio','A1B2C3D4E5.example.stu_dio',first+'\n',first+'/path',first+'?data=1',' '+first,
   'A1B2C3D4E5.example.'+'x'.repeat(256)].map(value=>JSON.stringify([first,value]))];
 for(const value of invalid){
  const response=await app.fetch(request(applePath),{...env,RIG_APPLE_WEBCREDENTIALS_APPS:value});
  assert.equal(response.status,404);assert.equal(response.body,null);assert.equal(response.headers.get('cache-control'),'no-store');
 }
 const off=await app.fetch(request(applePath,{method:'HEAD'}),env);
 assert.equal(off.status,404);assert.equal(off.body,null);
 const single=await app.fetch(request(applePath),{...env,RIG_APPLE_WEBCREDENTIALS_APPS:JSON.stringify([first])});
 assert.deepEqual(await single.json(),{webcredentials:{apps:[first]}});
 assert.equal(calls.length,0);
});

test('Apple association accepts only the callback site and exact public GET or HEAD path',async()=>{
 const {app,calls}=fixture(),preview='https://preview.example.invalid';
 for(const method of ['POST','PUT','PATCH','DELETE','OPTIONS'])assert.equal((await app.fetch(request(applePath,{method}),appleEnv)).status,404);
 for(const suffix of ['?','?apps=other','#fragment','/','.json'])assert.equal((await app.fetch(request(applePath+suffix),appleEnv)).status,404);
 assert.equal((await app.fetch(request('/apple-app-site-association'),appleEnv)).status,404);
 assert.equal((await app.fetch(new Request(preview+applePath),appleEnv)).status,403);
 assert.equal((await app.fetch(new Request(preview+applePath),{...appleEnv,RIG_SITES_PRODUCER_ORIGIN:preview})).status,404);
 assert.equal(calls.length,0);
});

test('Apple association leaves Android, plugin verification, Studio and account guards unchanged',async()=>{
 const {app,calls}=fixture();
 const baseline={...env,RIG_NATIVE_ANDROID_SIGNING_SHA256:Array(32).fill('AB').join(':'),RIG_OPENAI_APPS_CHALLENGE:'separate-proof'};
 for(const path of ['/.well-known/assetlinks.json','/android/manifest.webmanifest','/.well-known/openai-apps-challenge','/','/api/session','/native/signin']){
  const expected=await app.fetch(request(path),baseline),actual=await app.fetch(request(path),{...baseline,...appleEnv});
  assert.equal(actual.status,expected.status,path);assert.deepEqual([...actual.headers],[...expected.headers],path);
  assert.equal(await actual.text(),await expected.text(),path);
 }
 assert.equal(calls.length,0);
});

test('plugin domain challenge returns only the configured public proof',async()=>{
 const {app,calls}=fixture(),path='/.well-known/openai-apps-challenge';
 assert.equal((await app.fetch(request(path),env)).status,404);
 const configured={...env,RIG_OPENAI_APPS_CHALLENGE:'example-domain-proof'};
 const response=await app.fetch(request(path),configured);
 assert.equal(response.status,200);
 assert.equal(await response.text(),'example-domain-proof');
 assert.match(response.headers.get('content-type'),/^text\/plain/);
 assert.equal((await app.fetch(request(path+'?token=another'),configured)).status,404);
 assert.equal(await (await app.fetch(request(path,{method:'HEAD'}),configured)).text(),'');
 assert.equal(calls.length,0);
});

test('standalone studio cannot be framed and permits passkeys only at its own origin',async()=>{
 const f=fixture(),response=await f.app.fetch(new Request(origin+'/'),env);
 assert.equal(response.status,200);
 assert.match(response.headers.get('content-security-policy'),/frame-ancestors 'none'/);
 assert.equal(response.headers.get('x-frame-options'),'DENY');
 assert.equal(response.headers.get('permissions-policy'),'publickey-credentials-create=(self), publickey-credentials-get=(self)');
});

test('only the four branding assets allow anonymous binary GET and HEAD without backend dispatch',async()=>{
 const bytes=Uint8Array.from([0,0,1,0,255,137,80,78,71,0,128]),paths=[['/favicon.ico','image/x-icon'],['/favicon.svg','image/svg+xml'],['/apple-touch-icon.png','image/png'],['/social/rig-share-v1.png','image/png']];
 const uiFiles=Object.fromEntries(paths.map(([path])=>[path,{kind:'public-brand-asset',base64:Buffer.from(bytes).toString('base64'),contentType:'text/html'}]));
 let calls=0;const app=createRigSitesApp({uiFiles,fetchImpl:async()=>{calls++;throw Error('Branding cannot reach the backend')}});
 for(const [path,type]of paths){
  const get=await app.fetch(request(path),env);assert.equal(get.status,200);assert.equal(get.headers.get('content-type'),type);assert.equal(get.headers.get('content-length'),String(bytes.length));assert.equal(get.headers.get('x-content-type-options'),'nosniff');assert.equal(get.headers.get('set-cookie'),null);
  assert.equal(get.headers.get('cache-control'),path.startsWith('/social/')?'public, max-age=31536000, immutable':'public, max-age=3600');
  assert.deepEqual(new Uint8Array(await get.arrayBuffer()),bytes);
  const head=await app.fetch(request(path,{method:'HEAD'}),env);assert.equal(head.status,200);assert.deepEqual([...head.headers],[...get.headers]);assert.equal((await head.arrayBuffer()).byteLength,0);
 }
 assert.equal(calls,0);
});

test('example videos answer byte ranges so Safari can play them',async()=>{
 const bytes=Uint8Array.from({length:100},(_,i)=>i),path='/examples/rig-voorbeeld-op-je-foto-v1.mp4';
 const app=createRigSitesApp({uiFiles:{[path]:{kind:'public-brand-asset',base64:Buffer.from(bytes).toString('base64')}},fetchImpl:async()=>{throw Error('Examples cannot reach the backend')}});
 const full=await app.fetch(request(path),env);assert.equal(full.status,200);assert.equal(full.headers.get('content-type'),'video/mp4');assert.equal(full.headers.get('accept-ranges'),'bytes');assert.equal((await full.arrayBuffer()).byteLength,100);
 const part=await app.fetch(request(path,{headers:{range:'bytes=0-1'}}),env);assert.equal(part.status,206);assert.equal(part.headers.get('content-range'),'bytes 0-1/100');assert.deepEqual([...new Uint8Array(await part.arrayBuffer())],[0,1]);
 const tail=await app.fetch(request(path,{headers:{range:'bytes=-3'}}),env);assert.equal(tail.status,206);assert.deepEqual([...new Uint8Array(await tail.arrayBuffer())],[97,98,99]);
 const open=await app.fetch(request(path,{headers:{range:'bytes=98-'}}),env);assert.equal(open.headers.get('content-range'),'bytes 98-99/100');
 assert.equal((await app.fetch(request(path,{headers:{range:'bytes=200-'}}),env)).status,416);
 assert.equal((await app.fetch(request('/examples/other.mp4'),env)).status,404);
});

test('public branding keeps origin, method and query restrictions and cannot publish arbitrary typed entries',async()=>{
 const entry={kind:'public-brand-asset',base64:Buffer.from([0,255,1]).toString('base64')};
 const app=createRigSitesApp({uiFiles:{'/favicon.ico':entry,'/social/rig-share-v1.png':entry,'/social/private.png':entry,'/multiuser/private.png':entry},fetchImpl:async()=>{throw Error('Unexpected backend dispatch')}});
 for(const path of ['/favicon.ico?fbclid=shared','/social/rig-share-v1.png?utm_source=facebook','/social/private.png','/multiuser/private.png','/social/rig-share-v2.png'])assert.equal((await app.fetch(request(path),env)).status,404,path);
 for(const method of ['POST','PUT','DELETE','OPTIONS'])assert.equal((await app.fetch(request('/favicon.ico',{method}),env)).status,404,method);
 assert.equal((await app.fetch(new Request('https://untrusted.invalid/favicon.ico'),env)).status,403);
 assert.equal((await app.fetch(request('/',{method:'HEAD'}),env)).status,404,'branding does not add HEAD to studio routing');
 assert.equal((await app.fetch(request('/api/session'),env)).status,401);assert.equal((await app.fetch(request('/api/session?fbclid=shared'),env)).status,404);assert.equal((await app.fetch(request('/mcp?fbclid=shared'),env)).status,404);
});

test('missing or malformed branding payloads fail closed instead of falling back to JavaScript or active HTML',async()=>{
 for(const entry of [undefined,'<script>unsafe()</script>',{kind:'other',base64:'AQ=='},{kind:'public-brand-asset',base64:'not%base64'},{kind:'public-brand-asset',base64:''}]){
  const app=createRigSitesApp({uiFiles:{'/favicon.svg':entry},fetchImpl:async()=>{throw Error('Unexpected backend dispatch')}});
  assert.equal((await app.fetch(request('/favicon.svg'),env)).status,404);
 }
});

test('studio HTML renders fixed share metadata before login and never reflects tracking or proxy headers',async()=>{
 const html=readFileSync(new URL('./frontend/multiuser/index.html',import.meta.url),'utf8'),calls=[];
 const app=createRigSitesApp({uiFiles:{'/multiuser/index.html':html},fetchImpl:async req=>{calls.push(req);throw Error('Public HTML cannot require a session')}});
 const preview='https://preview.rig.invalid',configured={...env,RIG_SITES_PRODUCER_ORIGIN:preview},canonical=origin+'/',image=origin+'/social/rig-share-v1.png';
 for(const path of ['/','/multiuser/','/?fbclid=%22%3E%3Cscript%3Euntrusted-marker%3C%2Fscript%3E&utm_source=facebook','/multiuser/?utm_campaign=untrusted-marker','/?payment=return&fbclid=untrusted-marker']){
  const response=await app.fetch(new Request(preview+path,{headers:{host:'attacker.invalid','x-forwarded-host':'attacker.invalid'}}),configured);assert.equal(response.status,200,path);const output=await response.text();
  assert.equal(output,html);assert.equal((output.match(/<link rel="canonical" /g)||[]).length,1);assert.ok(output.includes('<link rel="canonical" href="'+canonical+'">'));assert.ok(output.includes('<meta property="og:url" content="'+canonical+'">'));
  assert.ok(output.includes('<meta property="og:image" content="'+image+'">'));assert.ok(output.includes('<meta name="twitter:image" content="'+image+'">'));assert.match(output,/<meta name="twitter:card" content="summary_large_image">/);
  assert.doesNotMatch(output,/untrusted-marker|attacker\.invalid|preview\.rig\.invalid/);assert.equal(response.headers.get('cache-control'),'no-store');assert.match(response.headers.get('content-security-policy'),/frame-ancestors 'none'/);
 }
 assert.equal(calls.length,0);
});

test('both ChatGPT profiles use the signed Studio configuration and display only enabled fixed products',async()=>{
 const fixedProducts={'photo-standard':{maxDurationSeconds:9,currency:'EUR',priceCents:250},'photo-pro':{maxDurationSeconds:10,currency:'EUR',priceCents:500},'video-swap':{maxDurationSeconds:10,currency:'EUR',priceCents:500}};
 const config={enabled:true,mode:'live',funding:'credits',currency:'EUR',qualities:['standard','pro','edit-standard',...Object.keys(fixedProducts)],fixedProducts};
 for(const path of ['/mcp','/mcp?profile=chatgpt-directory']){
  let value=config,status=200;
  const calls=[];
  const app=createRigSitesApp({uiFiles:{},fetchImpl:async req=>{
   const url=new URL(req.url);
   assert.equal(req.method,'GET');assert.equal(url.origin,bridge);
   calls.push(url.pathname+url.search);
   if(url.pathname==='/api/session')return Response.json({userId:owner,currency:'EUR',balanceCents:500,frozen:false});
   if(url.search==='?referencePair=1'&&status!==200)return Response.json({}, {status});
   assert.equal(url.pathname,'/api/video-config');
   return Response.json(value);
  }});
  const read=async()=>{
   calls.length=0;
   const response=await app.fetch(request(path,{method:'POST',headers:{...identity,'content-type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'rig_get_capabilities',arguments:{}}})}),env);
   const {result}=await response.json();
   assert.deepEqual(calls,['/api/session','/api/video-config?referencePair=1',...([400,404].includes(status)?['/api/video-config?promptEdit=1']:[])]);
   return result;
  };
  const full=await read();
  assert.deepEqual(full.structuredContent.workflows.map(w=>[w.id,w.minDurationSeconds,w.maxDurationSeconds,w.costVideos]),[['photo-standard',3,9,1],['photo-pro',3,10,2],['video-swap',3,10,2]]);
  assert.equal(full.structuredContent.videoEnabled,true);
  assert.equal(full.structuredContent.directFilePreparation,false);
  assert.equal(full.structuredContent.explicitPriceConfirmation,false);
  assert.match(full.content[0].text,/Op je foto/);assert.match(full.content[0].text,/In de video/);
  assert.doesNotMatch(JSON.stringify(full),/€|EUR|priceCents|fal-ai|edit-standard/);
  status=404;value={...config,qualities:['standard','video-swap']};
  assert.deepEqual((await read()).structuredContent.workflows.map(w=>w.id),['video-swap']);
  status=400;value={...config,funding:'owner-provider',providerCurrency:'USD',fixedProducts:{'photo-pro':{maxDurationSeconds:10}}};
  const own=await read();
  assert.deepEqual(own.structuredContent.workflows.map(w=>w.id),['photo-pro']);
  assert.doesNotMatch(JSON.stringify(own),/costVideos|priceCents|€|EUR/);
  status=403;assert.equal((await read()).isError,true);
  status=200;
  for(const unavailable of [{enabled:false},{...config,invitationLimits:{remainingAttempts:1}},{...config,qualities:['pro','standard']},{...config,fixedProducts:undefined},
   {...config,fixedProducts:{'photo-standard':{...fixedProducts['photo-standard'],priceCents:500},'video-swap':{...fixedProducts['video-swap'],maxDurationSeconds:30}}}]){
   value=unavailable;const result=await read();
   assert.equal(result.structuredContent.videoEnabled,false);
   assert.deepEqual(result.structuredContent.workflows,[]);
  }
 }
});
