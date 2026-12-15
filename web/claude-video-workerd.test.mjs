import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {build} from 'esbuild';
import {Miniflare} from 'miniflare';
import {signSitesBridgeRequest,sitesDigest} from './sites-bridge-protocol.mjs';
import {connectorPkceChallenge} from './connector-oauth.mjs';
import {seedVerifiedPaidCredit} from './funding-test-support.mjs';
import {CLAUDE_PHOTO_PROMPT,CLAUDE_VIDEO_RESOURCE,CLAUDE_OPEN_UPLOADS,CLAUDE_UPLOADS_PER_HOUR} from './claude-video.mjs';
const SITE='https://rig-motion-studio.shortcutcomputerguy.chatgpt.site',BRIDGE='https://rig-api.shortcut-computerguy.workers.dev',PROJECT='appgprj_6aeec13b50448191b88da670dac8aa98',KEY='ad'.repeat(32),OWNER='u-32345678-1234-4123-8123-123456789abc';
const CALLBACK='https://claude.ai/api/mcp/auth_callback',HOSTED='rig-connector-hosted';
const IMAGE_ID='11111111-1111-4111-8111-111111111111',VIDEO_ID='22222222-2222-4222-8222-222222222222',QUOTE_ID='33333333-3333-4333-8333-333333333333';
const base={RIG_PRIVATE_SERVICE_ONLY:'yes',RIG_PRODUCTION_PAYMENTS_ENABLED:'yes',RIG_PRODUCTION_VIDEO_ENABLED:'yes',MOLLIE_LIVE_API_KEY:'live_FIXTURE',RIG_PRODUCTION_MOLLIE_PROFILE:'pfl_NATIVE',RIG_PRODUCTION_ENVIRONMENT_ID:'native-fixture',RIG_PRODUCTION_SITE_ID:PROJECT,RIG_PRODUCTION_SITE_ORIGIN:SITE,RIG_PRODUCTION_BRIDGE_ORIGIN:BRIDGE,RIG_PRODUCTION_WEBHOOK_URL:BRIDGE+'/api/payments/webhook',RIG_PRODUCTION_PACKAGES:'[]',RIG_PRODUCTION_SITES_BRIDGE_KEY:KEY,RIG_PRODUCTION_OWNER_USER_ID:OWNER,RIG_CONNECTOR_ENABLED:'yes',RIG_CLAUDE_VIDEO_ENABLED:'yes'};
const producer={RIG_SITES_PROJECT_ID:PROJECT,RIG_SITES_PRODUCER_ORIGIN:SITE,RIG_SITES_BRIDGE_ORIGIN:BRIDGE,RIG_SITES_BRIDGE_KEY:KEY};
// The private video handlers are replaced by a recorder: it proves which
// signed RIG routes the panel reaches, as whom, and with which file bytes.
const bundled=await build({stdin:{contents:`import {createProductionCommerceWorker} from './production-commerce-worker.mjs';
const seen=[];
const hex=async bytes=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');
const worker=createProductionCommerceWorker({videoFactory:async(env,{trustedUserId})=>async req=>{
 const url=new URL(req.url),entry={route:req.method+' '+url.pathname+url.search,user:trustedUserId};seen.push(entry);
 if(url.pathname==='/api/video-config')return Response.json({enabled:true,funding:'credits',mode:'live',currency:'EUR',qualities:['photo-standard','photo-pro','video-swap'],fixedProducts:{'photo-standard':{priceCents:250,currency:'EUR',maxDurationSeconds:9},'photo-pro':{priceCents:500,currency:'EUR',maxDurationSeconds:10},'video-swap':{priceCents:500,currency:'EUR',maxDurationSeconds:10}}});
 if(url.pathname==='/api/assets'){
  const bytes=await req.arrayBuffer();Object.assign(entry,{sha:await hex(bytes),size:bytes.byteLength,kind:req.headers.get('x-rig-asset-kind'),type:req.headers.get('content-type'),seconds:req.headers.get('x-rig-duration-seconds'),start:req.headers.get('x-rig-start-seconds'),sound:req.headers.get('x-rig-keep-sound')});
  const kind=req.headers.get('x-rig-asset-kind');
  return Response.json({id:kind==='image'?'${IMAGE_ID}':'${VIDEO_ID}',status:'ready',kind,...(kind==='video'?{durationSeconds:Number(req.headers.get('x-rig-duration-seconds'))}:{})},{status:201});
 }
 if(url.pathname==='/api/generation-quotes'){
  entry.body=await req.json();
  const cents=entry.body.quality==='photo-pro'?500:250;
  return Response.json({id:'${QUOTE_ID}',quality:entry.body.quality,durationSeconds:6,billedSeconds:6,priceCents:cents,currency:'EUR',expiresAt:Date.now()+600000},{status:201});
 }
 return Response.json({userId:trustedUserId});
}});
export default {fetch(req,env,ctx){const p=new URL(req.url).pathname;if(p==='/__seen')return Response.json(seen);return worker.fetch(req,env,ctx);}};`,resolveDir:new URL('.',import.meta.url).pathname},bundle:true,platform:'browser',format:'esm',write:false,logLevel:'silent'});

async function fixture(bindings={}){
 const mf=new Miniflare({cf:false,modules:true,script:bundled.outputFiles[0].text,compatibilityDate:'2026-01-01',d1Databases:{DB:'old',PRODUCTION_DB:'prod'},bindings:{...base,...bindings}});
 const db=await mf.getD1Database('PRODUCTION_DB');
 for(const file of ['production-schema.sql','production-migrations/0019_native_auth.sql','production-migrations/0029_connector_oauth.sql','production-migrations/0032_connector_uploads.sql']){const sql=(await readFile(new URL(file,import.meta.url),'utf8')).replace(/^\s*--.*$/gm,'');for(const statement of sql.split(';').map(x=>x.trim()).filter(Boolean))await db.prepare(statement).run();}
 await db.prepare("INSERT INTO rig_payment_environment VALUES(1,'live')").run();await db.prepare('INSERT INTO rig_production_tenant VALUES(1,?,?,?,?,?,?,?)').bind('native-fixture','live',PROJECT,SITE,BRIDGE,'pfl_NATIVE',BRIDGE+'/api/payments/webhook').run();
 async function signed(path,body,subject='alice'){const r=await signSitesBridgeRequest({env:producer,subject,path,method:'POST',headers:{'content-type':'application/json'},body:new TextEncoder().encode(JSON.stringify(body))});return mf.dispatchFetch(BRIDGE+path,{method:'POST',headers:r.headers,body:JSON.stringify(body)});}
 async function connect(subject='alice',{fund=true}={}){
  const verifier='v'.repeat(43);
  const code=await(await signed('/api/internal/connector-auth/authorize',{challenge:await connectorPkceChallenge(verifier),clientId:HOSTED,redirectUri:CALLBACK},subject)).json();
  const r=await mf.dispatchFetch(BRIDGE+'/oauth/token',{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams({grant_type:'authorization_code',code:code.code,code_verifier:verifier,client_id:HOSTED,redirect_uri:CALLBACK}).toString()});
  assert.equal(r.status,200,await r.clone().text());
  // RIG only prepares files for a funded account, as in production.
  const {user_id:user}=await db.prepare('SELECT user_id FROM rig_connector_grants ORDER BY created_at DESC LIMIT 1').first();
  if(fund&&!(await db.prepare('SELECT 1 FROM rig_ledger WHERE user_id=? LIMIT 1').bind(user).first()))await seedVerifiedPaidCredit(db,user,750);
  return {...await r.json(),user};
 }
 let id=1;
 const mcp=async(token,method,params)=>(await mf.dispatchFetch(BRIDGE+'/mcp',{method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+token},body:JSON.stringify({jsonrpc:'2.0',id:id++,method,...(params?{params}:{})})})).json();
 const call=async(token,name,args={})=>(await mcp(token,'tools/call',{name,arguments:args})).result;
 const put=(url,bytes,type,headers={})=>mf.dispatchFetch(url,{method:'POST',headers:{'content-type':type,'content-length':String(bytes.length),origin:'https://abc.claudemcpcontent.com',...headers},body:bytes});
 const seen=async()=>(await mf.dispatchFetch(BRIDGE+'/__seen')).json();
 return {mf,db,connect,mcp,call,put,seen,dispose:()=>mf.dispose()};
}
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const IMAGE=new Uint8Array([255,216,255,224,1,2,3,4,5]),CLIP=new Uint8Array(4096).fill(7);

test('the feature is off by default: no extra tools, resource or upload route',async()=>{
 const f=await fixture({RIG_CLAUDE_VIDEO_ENABLED:'no'});try{
  const {access_token:token}=await f.connect();
  const names=(await f.mcp(token,'tools/list')).result.tools.map(t=>t.name);
  assert.ok(!names.includes('rig_make_video')&&!names.includes('rig_prepare_upload')&&!names.includes('rig_quote_video'));
  assert.ok(!(await f.mcp(token,'resources/read',{uri:CLAUDE_VIDEO_RESOURCE})).result);
  assert.equal((await f.put(BRIDGE+'/connector/uploads/'+'a'.repeat(43),IMAGE,'image/jpeg')).status,404);
 }finally{await f.dispose();}
});

test('Claude sees one visible tool and an MCP App panel; the upload and quote tools are panel-only',async()=>{
 const f=await fixture();try{
  const {access_token:token}=await f.connect();
  const init=await f.mcp(token,'initialize',{protocolVersion:'2025-11-25',capabilities:{},clientInfo:{name:'claude',version:'1'}});
  assert.deepEqual(init.result.capabilities.extensions['io.modelcontextprotocol/ui'].mimeTypes,['text/html;profile=mcp-app']);
  assert.match(init.result.instructions,/rig_make_video/);assert.doesNotMatch(init.result.instructions,/read-only/);
  const tools=Object.fromEntries((await f.mcp(token,'tools/list')).result.tools.map(t=>[t.name,t]));
  assert.ok(tools.rig_get_recent_generation&&tools.rig_get_account);
  assert.deepEqual(tools.rig_make_video._meta.ui,{resourceUri:CLAUDE_VIDEO_RESOURCE,visibility:['model','app']});
  assert.deepEqual(tools.rig_prepare_upload._meta.ui.visibility,['app']);assert.deepEqual(tools.rig_quote_video._meta.ui.visibility,['app']);
  for(const name of ['rig_create_quote','rig_confirm_generation','rig_prepare_files'])assert.ok(!tools[name],name);
  const list=(await f.mcp(token,'resources/list')).result.resources;assert.equal(list.length,1);assert.equal(list[0].uri,CLAUDE_VIDEO_RESOURCE);assert.ok(!('text' in list[0]));
  const [page]=(await f.mcp(token,'resources/read',{uri:CLAUDE_VIDEO_RESOURCE})).result.contents;
  assert.equal(page.mimeType,'text/html;profile=mcp-app');assert.deepEqual(page._meta.ui.csp.connectDomains,[BRIDGE]);
  assert.match(page.text,/"site":"https:\/\/rig-motion-studio/);assert.match(page.text,/window\.rigMedia=/);assert.doesNotMatch(page.text,/\{\{/);
  assert.equal((await f.mcp(token,'resources/read',{uri:'ui://rig/other.html'})).error.code,-32602);
  const offer=await f.call(token,'rig_make_video');
  assert.equal(offer.structuredContent.available,true);assert.equal(offer.structuredContent.balanceVideos,3);
  assert.deepEqual(offer.structuredContent.products.map(p=>[p.id,p.maxSeconds,p.costVideos]),[['photo-standard',9,1],['photo-pro',10,2]]);
 }finally{await f.dispose();}
});

test('a panel upload is single-use, bound to its file and owner, and a quote never starts a video',async()=>{
 const f=await fixture();try{
  const {access_token:token,user}=await f.connect();
  const photo=(await f.call(token,'rig_prepare_upload',{kind:'image',contentType:'image/jpeg',size:IMAGE.length,sha256:sha(IMAGE)})).structuredContent;
  assert.match(photo.uploadUrl,new RegExp('^'+BRIDGE+'/connector/uploads/[A-Za-z0-9_-]{43}$'));
  const preflight=await f.mf.dispatchFetch(photo.uploadUrl,{method:'OPTIONS',headers:{origin:'https://abc.claudemcpcontent.com','access-control-request-method':'POST'}});
  assert.equal(preflight.status,204);assert.equal(preflight.headers.get('access-control-allow-origin'),'*');assert.equal(preflight.headers.get('access-control-allow-credentials'),null);
  // Wrong bytes are refused and burn the ticket; nothing reaches RIG's asset route.
  const tampered=await f.put(photo.uploadUrl,new Uint8Array([...IMAGE].reverse()),'image/jpeg');
  assert.notEqual(tampered.status,201);
  assert.equal((await f.put(photo.uploadUrl,IMAGE,'image/jpeg')).status,410);
  const fresh=(await f.call(token,'rig_prepare_upload',{kind:'image',contentType:'image/jpeg',size:IMAGE.length,sha256:sha(IMAGE)})).structuredContent;
  assert.equal((await f.put(fresh.uploadUrl,IMAGE,'image/png')).status,400);
  const again=(await f.call(token,'rig_prepare_upload',{kind:'image',contentType:'image/jpeg',size:IMAGE.length,sha256:sha(IMAGE)})).structuredContent;
  const image=await f.put(again.uploadUrl,IMAGE,'image/jpeg');assert.equal(image.status,201);assert.equal(image.headers.get('access-control-allow-origin'),'*');
  assert.deepEqual(await image.json(),{id:IMAGE_ID,kind:'image'});
  assert.equal((await f.put(again.uploadUrl,IMAGE,'image/jpeg')).status,410);
  const clip=(await f.call(token,'rig_prepare_upload',{kind:'video',contentType:'video/mp4',size:CLIP.length,sha256:sha(CLIP),seconds:6,startSeconds:1.25,keepSound:true})).structuredContent;
  const video=await f.put(clip.uploadUrl,CLIP,'video/mp4');assert.equal(video.status,201);assert.equal((await video.json()).durationSeconds,6);
  const uploads=(await f.seen()).filter(s=>s.route==='POST /api/assets');
  assert.equal(uploads.length,2);
  assert.deepEqual(uploads.map(u=>[u.user,u.kind,u.type,u.sha,u.size]),[[user,'image','image/jpeg',sha(IMAGE),IMAGE.length],[user,'video','video/mp4',sha(CLIP),CLIP.length]]);
  assert.deepEqual([uploads[1].seconds,uploads[1].start,uploads[1].sound],['6','1.25','true']);
  const quote=(await f.call(token,'rig_quote_video',{product:'photo-standard',imageId:IMAGE_ID,videoId:VIDEO_ID,keepSound:true})).structuredContent;
  assert.deepEqual({id:quote.quoteId,cost:quote.costVideos,balance:quote.balanceVideos,enough:quote.enough},{id:QUOTE_ID,cost:1,balance:3,enough:true});
  assert.equal(quote.confirmUrl,SITE+'/#rig-claude-quote='+QUOTE_ID);
  const routes=await f.seen();
  const asked=routes.find(s=>s.route==='POST /api/generation-quotes');
  assert.deepEqual(asked.body,{imageId:IMAGE_ID,videoId:VIDEO_ID,faceId:null,angleIds:[],quality:'photo-standard',keepSound:true,prompt:CLAUDE_PHOTO_PROMPT,steadyCamera:false});
  assert.ok(!routes.some(s=>/^POST \/api\/generations|quote-approvals|payments\/create/.test(s.route)),'nothing is started, approved or bought');
  // The real session wallet is read: spend down to €1, less than one video.
  await f.db.prepare("INSERT INTO rig_ledger(event_id,user_id,delta) VALUES('fixture-spend',?,-650)").bind(user).run();
  const short=(await f.call(token,'rig_quote_video',{product:'photo-pro',imageId:IMAGE_ID,videoId:VIDEO_ID,keepSound:false})).structuredContent;
  assert.deepEqual([short.costVideos,short.balanceVideos,short.enough],[2,0,false]);
 }finally{await f.dispose();}
});

test('tickets are refused when expired, over the open limit, malformed or after the connection is revoked',async()=>{
 const f=await fixture();try{
  const {access_token:token,refresh_token:refresh}=await f.connect();
  const ask=()=>f.call(token,'rig_prepare_upload',{kind:'image',contentType:'image/jpeg',size:IMAGE.length,sha256:sha(IMAGE)});
  for(const bad of [{kind:'image',contentType:'video/mp4',size:9,sha256:sha(IMAGE)},{kind:'image',contentType:'image/jpeg',size:16*1024*1024+1,sha256:sha(IMAGE)},{kind:'video',contentType:'video/mp4',size:9,sha256:sha(IMAGE),seconds:11,keepSound:true},{kind:'video',contentType:'video/mp4',size:9,sha256:sha(IMAGE),seconds:5,startSeconds:0.0004,keepSound:true},{kind:'image',contentType:'image/jpeg',size:9,sha256:'x'}])
   assert.equal((await f.call(token,'rig_prepare_upload',bad)).isError,true,JSON.stringify(bad));
  const tickets=[];for(let i=0;i<CLAUDE_OPEN_UPLOADS;i++)tickets.push((await ask()).structuredContent);
  assert.match((await ask()).content[0].text,/te veel uploads/);
  await f.db.prepare('UPDATE rig_connector_uploads SET expires_at=created_at+1').run();
  assert.equal((await f.put(tickets[0].uploadUrl,IMAGE,'image/jpeg')).status,410);
  const live=(await ask()).structuredContent;
  await f.mf.dispatchFetch(BRIDGE+'/oauth/revoke',{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams({token:refresh}).toString()});
  assert.equal((await f.put(live.uploadUrl,IMAGE,'image/jpeg')).status,410);
  assert.equal((await f.put(BRIDGE+'/connector/uploads/'+'b'.repeat(43),IMAGE,'image/jpeg')).status,410);
  assert.equal((await f.seen()).filter(s=>s.route==='POST /api/assets').length,0);
 }finally{await f.dispose();}
});

test('parallel upload preparations cannot exceed the open or hourly ticket quotas',async()=>{
 const f=await fixture();try{
  const {access_token:token,user}=await f.connect();
  const ask=()=>f.call(token,'rig_prepare_upload',{kind:'image',contentType:'image/jpeg',size:IMAGE.length,sha256:sha(IMAGE)});
  const race=async attempts=>Promise.all(Array.from({length:attempts},ask));
  const openRace=await race(CLAUDE_OPEN_UPLOADS+8);
  assert.equal(openRace.filter(x=>x.structuredContent).length,CLAUDE_OPEN_UPLOADS);
  assert.ok(openRace.filter(x=>x.isError).every(x=>/te veel uploads/.test(x.content[0].text)));
  assert.equal((await f.db.prepare('SELECT COUNT(*) AS n FROM rig_connector_uploads WHERE user_id=? AND used_at IS NULL').bind(user).first()).n,CLAUDE_OPEN_UPLOADS);
  await f.db.prepare('UPDATE rig_connector_uploads SET used_at=created_at WHERE user_id=? AND used_at IS NULL').bind(user).run();
  for(let count=CLAUDE_OPEN_UPLOADS;count<CLAUDE_UPLOADS_PER_HOUR-1;){
   const size=Math.min(CLAUDE_OPEN_UPLOADS,CLAUDE_UPLOADS_PER_HOUR-1-count),batch=await race(size);
   assert.equal(batch.filter(x=>x.structuredContent).length,size);count+=size;
   await f.db.prepare('UPDATE rig_connector_uploads SET used_at=created_at WHERE user_id=? AND used_at IS NULL').bind(user).run();
  }
  const hourRace=await race(8);
  assert.equal(hourRace.filter(x=>x.structuredContent).length,1);
  assert.ok(hourRace.filter(x=>x.isError).every(x=>/te veel uploads/.test(x.content[0].text)));
  assert.equal((await f.db.prepare('SELECT COUNT(*) AS n FROM rig_connector_uploads WHERE user_id=?').bind(user).first()).n,CLAUDE_UPLOADS_PER_HOUR);
 }finally{await f.dispose();}
});

test('an account without RIG credit hears why its file was not prepared, and nothing reaches RIG\'s files',async()=>{
 const f=await fixture();try{
  const {access_token:token}=await f.connect('nocredit',{fund:false});
  const ticket=(await f.call(token,'rig_prepare_upload',{kind:'image',contentType:'image/jpeg',size:IMAGE.length,sha256:sha(IMAGE)})).structuredContent;
  const refused=await f.put(ticket.uploadUrl,IMAGE,'image/jpeg');
  assert.equal(refused.status,402);assert.equal(refused.headers.get('access-control-allow-origin'),'*');
  assert.deepEqual(await refused.json(),{error:'Koop eerst RIG-tegoed om bestanden voor te bereiden.'});
  assert.equal((await f.seen()).filter(s=>s.route==='POST /api/assets').length,0);
 }finally{await f.dispose();}
});
