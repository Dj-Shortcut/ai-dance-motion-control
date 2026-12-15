import test from 'node:test';
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {CLEANUP_STATIC_ASSETS} from './cleanup-static-assets.mjs';
import {FACE_STATIC_ASSETS} from './face-static-assets.mjs';
import {createHash} from 'node:crypto';
import {Script} from 'node:vm';
import {readReleaseManifest} from './release-manifest.mjs';
const exec=promisify(execFile),root=fileURLToPath(new URL('./',import.meta.url));
test('a fresh portable build creates its metadata and serves current UI without changing source bundles',async()=>{
 const directory=await mkdtemp(join(root,'.rig-build-test-')),output=join(directory,'site output');
 const sourceFiles=['rig-sites-ui-bundle.mjs','frontend/multiuser/native-site-auth-bundle.js'];
 const before=await Promise.all(sourceFiles.map(path=>readFile(join(root,path))));
 const expectedRelease=await readReleaseManifest(join(root,'..'));
 try{
  await exec(process.execPath,[join(root,'build-rig-sites.mjs'),'--out-dir',output],{cwd:root,timeout:30000});
  const server=await readFile(join(output,'dist/server/index.js'),'utf8'),metadata=JSON.parse(await readFile(join(output,'.openai/hosting.json'),'utf8'));
  assert.deepEqual(metadata,{capabilities:['mcp']});
  const {default:worker,createRigSitesApp}=await import('data:text/javascript;base64,'+Buffer.from(server).toString('base64'));
  const origin='https://rig.example.chatgpt.site',env={RIG_SITES_PRODUCER_ORIGIN:origin};
  const release=await worker.fetch(new Request(origin+'/rig-release.json'),env);
  assert.equal(release.status,200);assert.equal(release.headers.get('content-type'),'application/json; charset=utf-8');assert.equal(release.headers.get('cache-control'),'no-store');assert.equal(release.headers.get('x-content-type-options'),'nosniff');assert.deepEqual(await release.json(),expectedRelease);
  const releaseHead=await worker.fetch(new Request(origin+'/rig-release.json',{method:'HEAD'}),env);
  assert.equal(releaseHead.status,200);assert.equal(releaseHead.body,null);assert.equal(releaseHead.headers.get('cache-control'),'no-store');assert.equal(releaseHead.headers.get('content-type'),'application/json; charset=utf-8');
  for(const path of ['/rig-release.json?','/rig-release.json?version=old','/rig-release.json#old'])assert.equal((await worker.fetch(new Request(origin+path),env)).status,404,path);
  assert.equal((await worker.fetch(new Request(origin+'/rig-release.json',{method:'POST'}),env)).status,404);
  const page=await worker.fetch(new Request(origin+'/'),env);assert.equal(page.status,200);const html=await page.text();
  assert.doesNotMatch(html,/name="rig-app-channel"/,'ordinary website must keep its existing checkout channel');
  const androidPage=await worker.fetch(new Request(origin+'/android/'),env);assert.equal(androidPage.status,200);const androidHtml=await androidPage.text();
  assert.match(androidHtml,/<meta name="rig-app-channel" content="google-play">/);assert.match(androidHtml,/signin-with-chatgpt\?return_to=%2Fandroid%2F/);assert.match(androidHtml,/signout-with-chatgpt\?return_to=%2Fandroid%2F/);
  assert.equal((await worker.fetch(new Request(origin+'/android/index.html'),env)).status,404);
  const site='https://rig-motion-studio.shortcutcomputerguy.chatgpt.site';
  const socialEnv={RIG_SITES_PRODUCER_ORIGIN:site,RIG_PRODUCTION_SITE_ORIGIN:site,RIG_SOCIAL_LOGIN_ENABLED:'yes',RIG_PRODUCTION_PAYMENTS_ENABLED:'yes',
   RIG_SITES_PROJECT_ID:'appgprj_6aeec13b50448191b88da670dac8aa98',RIG_PRODUCTION_BRIDGE_ORIGIN:'https://rig-api.shortcut-computerguy.workers.dev',
   RIG_PRODUCTION_SITES_BRIDGE_KEY:'ab'.repeat(32),RIG_SOCIAL_COOKIE_KEY:'cd'.repeat(32),
   RIG_GOOGLE_CLIENT_ID:'fixture.apps.googleusercontent.com',RIG_GOOGLE_CLIENT_SECRET:'fixture-only'};
  for(const entry of ['/','/android/']){
   const enabled=await worker.fetch(new Request(site+entry,{headers:{'accept-language':'fr'}}),socialEnv);
   assert.equal(enabled.status,200);
   const rendered=await enabled.text();
   assert.match(rendered,/id="rigDirectLogin"/);
   assert.match(rendered,/method="post" target="_top" action="\/auth\/start\/google"/);
   assert.ok(rendered.includes('name="return_to" value="'+entry+'"'));
   assert.match(rendered,/Se connecter avec Google/);
   assert.match(rendered,/href="\/auth\/methods"/);
   assert.doesNotMatch(rendered,/\/auth\/start\/apple|fixture-only/);
  }
  const googlePayments=await worker.fetch(new Request(origin+'/multiuser/google-play-payments.js'),env);assert.equal(googlePayments.status,200);const googleClient=await googlePayments.text();
  assert.match(googleClient,/getDigitalGoodsService/);assert.match(googleClient,/obfuscatedAccountId/);assert.doesNotMatch(googleClient,/\/api\/payments\/create|mollie\.com/);
  const molliePayments=await worker.fetch(new Request(origin+'/multiuser/payments.js'),env);assert.equal(await molliePayments.text(),await readFile(join(root,'frontend/multiuser/payments.js'),'utf8'),'Android prep must not rewrite the website payment script');
  assert.match(html,/Op je foto/);assert.match(html,/In de video/);assert.match(html,/id="qualitySlider"/);assert.match(html,/id="privacyConsent"/);assert.doesNotMatch(html,/id="briefDialog"|id="tryShortVideo"|proefje/);assert.match(html,/signin-with-chatgpt/);assert.doesNotMatch(html,/Inloggen met Google/);
  assert.match(html,/id="filterGallery"/);assert.match(html,/id="filterDialog"/);assert.match(html,/id="faceCheck"/);assert.equal(html.match(/class="example-card"/g)?.length,2);
  const canonical='https://rig-motion-studio.shortcutcomputerguy.chatgpt.site/';
  assert.match(html,/<title>RIG — Zet je foto in beweging<\/title>/);assert.ok(html.includes('<link rel="canonical" href="'+canonical+'">'));assert.ok(html.includes('<meta property="og:image" content="'+canonical+'social/rig-share-v1.png">'));assert.match(html,/<meta property="og:image:width" content="1200">/);assert.match(html,/<meta property="og:image:height" content="630">/);assert.match(html,/<meta name="twitter:card" content="summary_large_image">/);
  for(const path of ['/multiuser/','/?fbclid=untrusted-build-marker&utm_source=facebook','/multiuser/?utm_campaign=untrusted-build-marker']){
   const shared=await worker.fetch(new Request(origin+path),env);assert.equal(shared.status,200);assert.equal(await shared.text(),html,'sharing metadata must be present before browser scripts run');
  }
  for(const [path,name,type]of [['/favicon.ico','favicon.ico','image/x-icon'],['/favicon.svg','favicon.svg','image/svg+xml'],['/apple-touch-icon.png','apple-touch-icon.png','image/png'],['/social/rig-share-v1.png','rig-share-v1.png','image/png']]){
   const source=await readFile(join(root,'branding',name)),response=await worker.fetch(new Request(origin+path),env);assert.equal(response.status,200,path);assert.equal(response.headers.get('content-type'),type);assert.equal(response.headers.get('content-length'),String(source.byteLength));assert.equal(response.headers.get('x-content-type-options'),'nosniff');assert.equal(response.headers.get('cache-control'),path.startsWith('/social/')?'public, max-age=31536000, immutable':'public, max-age=3600');
   assert.deepEqual(Buffer.from(await response.arrayBuffer()),source,'portable build must preserve original image bytes');
   const head=await worker.fetch(new Request(origin+path,{method:'HEAD'}),env);assert.equal(head.status,200);assert.equal(head.headers.get('content-type'),type);assert.equal(head.headers.get('content-length'),String(source.byteLength));assert.equal((await head.arrayBuffer()).byteLength,0);
   if(name.endsWith('.png')){assert.deepEqual(source.subarray(0,8),Buffer.from([137,80,78,71,13,10,26,10]));assert.equal(source.readUInt32BE(16),name==='rig-share-v1.png'?1200:180);assert.equal(source.readUInt32BE(20),name==='rig-share-v1.png'?630:180);}
   if(name.endsWith('.ico'))assert.deepEqual(source.subarray(0,4),Buffer.from([0,0,1,0]));
  }
  const finance=await worker.fetch(new Request(origin+'/multiuser/finance.js'),env);assert.equal(finance.status,200);assert.match(await finance.text(),/\/api\/owner\/finance/);
  const flow=await worker.fetch(new Request(origin+'/multiuser/flow.js'),env);assert.equal(flow.status,200);assert.match(await flow.text(),/rigFlow/);
  for(const name of ['rig-filters.mjs','rig-filter-gallery.mjs']){
   const response=await worker.fetch(new Request(origin+'/multiuser/'+name),env);
   assert.equal(response.status,200,name);assert.equal(response.headers.get('content-type'),'text/javascript; charset=utf-8');assert.equal(response.headers.get('x-content-type-options'),'nosniff');
   assert.equal(await response.text(),await readFile(join(root,'frontend/multiuser',name),'utf8'),'filter modules must preserve reviewed source');
  }
  const faceMain=await worker.fetch(new Request(origin+'/multiuser/swap-face-check.mjs'),env);
  assert.equal(faceMain.status,200);assert.equal(faceMain.headers.get('content-type'),'text/javascript; charset=utf-8');
  const faceCode=await faceMain.text(),faceModule=await import('data:text/javascript;base64,'+Buffer.from(faceCode).toString('base64'));
  assert.equal(typeof faceModule.checkSwapFace,'function');assert.equal(faceModule.SWAP_FACE_WORKER_URL,'/multiuser/swap-face-worker.js');
  const faceWorker=await worker.fetch(new Request(origin+faceModule.SWAP_FACE_WORKER_URL),env);
  assert.equal(faceWorker.status,200);assert.equal(faceWorker.headers.get('content-type'),'text/javascript; charset=utf-8');assert.equal(faceWorker.headers.get('x-content-type-options'),'nosniff');
  const workerCode=await faceWorker.text();assert.doesNotThrow(()=>new Script(workerCode), 'the dedicated face worker must run as a self-contained classic script');
  assert.match(workerCode,/\/multiuser\/face\/v1\//);assert.match(workerCode,/group1-shard1of1\.bin/);
  const modelHashes={'model.json':'23efcb74f315004e28ae19c19f08cb2cc35837dd6b5f1f18462b54384bec5448','group1-shard1of1.bin':'5c3f885a2fd36cb36a6e8bf96a902d9702d486dc76454536e7c15ba73c4e5b42'};
  for(const [path,config]of Object.entries(FACE_STATIC_ASSETS)){
   const response=await worker.fetch(new Request(origin+path),env),source=await readFile(join(root,'vendor/face/v1',config.name));
   assert.equal(response.status,200,path);assert.equal(response.headers.get('content-type'),config.type);assert.equal(response.headers.get('content-length'),String(source.length));assert.equal(response.headers.get('cache-control'),'public, max-age=3600');
   assert.equal(response.headers.get('x-content-type-options'),'nosniff');assert.equal(response.headers.get('referrer-policy'),'no-referrer');assert.equal(response.headers.get('cross-origin-resource-policy'),'same-origin');assert.equal(response.headers.get('content-security-policy'),"default-src 'none'; sandbox");
   const bytes=Buffer.from(await response.arrayBuffer());assert.deepEqual(bytes,source);assert.ok(bytes.length>0&&bytes.length<=config.max);
   if(modelHashes[config.name])assert.equal(createHash('sha256').update(bytes).digest('hex'),modelHashes[config.name]);
   if(config.name==='model.json')assert.deepEqual(JSON.parse(bytes).weightsManifest.map(group=>group.paths),[['group1-shard1of1.bin']]);
   const head=await worker.fetch(new Request(origin+path,{method:'HEAD'}),env);assert.equal(head.status,200);assert.equal(head.headers.get('content-length'),String(source.length));assert.equal(head.body,null);
   assert.equal((await worker.fetch(new Request(origin+path+'?account=private'),env)).status,404);assert.equal((await worker.fetch(new Request(origin+path,{method:'POST'}),env)).status,404);
  }
  assert.equal((await worker.fetch(new Request(origin+'/multiuser/face/v1/private-photo.jpg'),env)).status,404);
  assert.doesNotMatch(page.headers.get('content-security-policy'),/unsafe-eval|wasm-unsafe-eval/);
  const filterCalls=[],filterResponses=new Map([
   ['/rig-filters/filters.json',{type:'application/json',body:'{"filters":[]}'}],
   ['/rig-filters/posters/dance-123456abcdef.jpg',{type:'image/jpeg',body:'public-poster'}],
   ['/rig-filters/clips/dance-123456abcdef.mp4',{type:'video/mp4',body:'public-clip'}]
  ]);
  const publicFilters=createRigSitesApp({fetchImpl:async(url,request)=>{
   filterCalls.push({url,request});const config=filterResponses.get('/rig-filters'+new URL(url).pathname);
   assert.equal(new URL(url).origin,'https://rig-filters.shortcut-computerguy.workers.dev');assert.ok(config,'only a public catalog asset may be fetched');
   assert.deepEqual(request.headers,{accept:config.type});assert.equal(request.credentials,'omit');assert.equal(request.redirect,'manual');assert.equal(request.referrerPolicy,'no-referrer');assert.equal(request.body,undefined);
   return new Response(config.body,{headers:{'content-type':config.type,'set-cookie':'upstream-private=value'}});
  }});
  for(const [path,config]of filterResponses){
   const response=await publicFilters.fetch(new Request(origin+path,{headers:{authorization:'Bearer test-account',cookie:'session=test-account','oai-authenticated-user-id':'test-subject','x-rig-expected-user':'test-user'}}),env);
   assert.equal(response.status,200,path);assert.equal(response.headers.get('content-type'),config.type);assert.equal(response.headers.get('set-cookie'),null);assert.equal(response.headers.get('x-content-type-options'),'nosniff');assert.equal(response.headers.get('referrer-policy'),'no-referrer');assert.equal(await response.text(),config.body);
  }
  assert.equal((await publicFilters.fetch(new Request(origin+'/rig-filters/filters.json?account=private'),env)).status,400);
  assert.equal((await publicFilters.fetch(new Request(origin+'/rig-filters/filters.json',{method:'POST'}),env)).status,405);
  assert.equal((await publicFilters.fetch(new Request(origin+'/rig-filters/clips/private.mp4'),env)).status,404);
  assert.equal(filterCalls.length,3,'invalid requests and account headers must not trigger account lookup or upstream fetch');
  const security=await worker.fetch(new Request(origin+'/multiuser/owner-security.js'),env);assert.equal(security.status,200);assert.match(await security.text(),/rigOwnerVerification/);
  const customerSecurity=await worker.fetch(new Request(origin+'/multiuser/customer-security.js'),env);assert.equal(customerSecurity.status,200);const customerClient=await customerSecurity.text();assert.match(customerClient,/rigCustomerVerification/);assert.match(customerClient,/customer-generation/);assert.doesNotMatch(customerClient,/from ["']@simplewebauthn/);
  const cleanup=await worker.fetch(new Request(origin+'/multiuser/cleanup-client.js'),env);assert.equal(cleanup.status,200);const client=await cleanup.text();assert.match(client,/createCleanupClient/);assert.doesNotMatch(client,/from ["']mediabunny["']/,'the lazy entry must be portable without node_modules');
  for(const [path,config]of Object.entries(CLEANUP_STATIC_ASSETS)){
   const response=await worker.fetch(new Request(origin+path),env);assert.equal(response.status,200,path);assert.equal(response.headers.get('content-type'),config.type);const bytes=Buffer.from(await response.arrayBuffer());assert.ok(bytes.length>0&&bytes.length<=config.max);
   if(path.endsWith('eng.traineddata.gz'))assert.equal(createHash('sha256').update(bytes).digest('hex'),'4134b1377ebbc95404e581d9d0dc8b5b7e9c4c75a13a62ea897d27971de2ef24');
   if(path.endsWith('.wasm'))assert.deepEqual(bytes.subarray(0,4),Buffer.from([0,97,115,109]));
  }
  const toolsAt=async(path)=>{
   const discovery=await worker.fetch(new Request(origin+path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/list'})}),env);
   return (await discovery.json()).result.tools.map(tool=>tool.name).sort();
  };
  assert.deepEqual(await toolsAt('/mcp'),['rig_activate_invitation','rig_get_account','rig_get_capabilities','rig_get_generation','rig_get_recent_generation','rig_open_studio']);
  assert.deepEqual(await toolsAt('/mcp?profile=chatgpt-directory'),['rig_get_account','rig_get_capabilities','rig_get_generation','rig_get_recent_generation','rig_open_studio']);
  for(let index=0;index<sourceFiles.length;index++)assert.deepEqual(await readFile(join(root,sourceFiles[index])),before[index]);
 }finally{await rm(directory,{recursive:true,force:true});}
});
