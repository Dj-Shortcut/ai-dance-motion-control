import test from 'node:test';
import {connectorPolicy} from './social-policy.mjs';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import relay from './production-ingress.mjs';
import {productionTenantTesting} from './production-tenant.mjs';
import {handleConnectorSiteLogin,connectorAuthorizationRequest} from './connector-sites-login.mjs';
import {connectorRedirectKind,connectorClientRedirect,connectorPkceChallenge} from './connector-oauth.mjs';
import {connectorPath,connectorReadPath} from './connector-api.mjs';
import {sitesPath} from './sites-bridge-protocol.mjs';
import {createRigMcp} from './rig-mcp.mjs';
const {BRIDGE_ORIGIN:BRIDGE,SITE_ORIGIN:SITE}=productionTenantTesting;
const CALLBACK='https://claude.ai/api/mcp/auth_callback',HOSTED='rig-connector-hosted',challenge=await connectorPkceChallenge('v'.repeat(43)),state='st.ate-1';
const query='?response_type=code&client_id='+HOSTED+'&redirect_uri='+encodeURIComponent(CALLBACK)+'&code_challenge='+challenge+'&code_challenge_method=S256&state='+state+'&scope=rig.read&resource='+encodeURIComponent(BRIDGE+'/mcp');
const form='client_id='+HOSTED+'&redirect_uri='+encodeURIComponent(CALLBACK)+'&code_challenge='+challenge+'&state='+state;
const env={RIG_SITES_PRODUCER_ORIGIN:SITE,RIG_CONNECTOR_ENABLED:'yes',RIG_PRODUCTION_PAYMENTS_ENABLED:'yes',RIG_PRODUCTION_BRIDGE_ORIGIN:BRIDGE};
const readBytes=async(stream,max)=>{const value=new Uint8Array(await new Response(stream).arrayBuffer());if(value.length>max)throw Error('size');return value;};
const req=(path,body,headers={})=>new Request(SITE+path,{method:body===undefined?'GET':'POST',headers:body===undefined?headers:{origin:SITE,'content-type':'application/x-www-form-urlencoded',...headers},...(body===undefined?{}:{body})});
const USER='u-12345678-1234-4123-8123-123456789abc';

test('only Claude callbacks and loopback redirects of the matching client can receive a code',()=>{
 assert.equal(connectorRedirectKind(CALLBACK),'hosted');assert.equal(connectorRedirectKind('https://claude.com/api/mcp/auth_callback'),'hosted');
 for(const value of ['http://localhost:3118/callback','http://127.0.0.1:9/callback','http://localhost/callback'])assert.equal(connectorRedirectKind(value),'local',value);
 for(const value of ['https://claude.ai/api/mcp/auth_callback/','https://claude.ai/api/mcp/auth_callback?next=x','https://CLAUDE.ai/api/mcp/auth_callback','http://claude.ai/api/mcp/auth_callback','https://localhost:3118/callback','http://localhost:3118/callback/x','http://localhost.attacker.invalid/callback','http://user@localhost:3118/callback','http://[::1]:3118/callback','rig://callback',undefined,''])assert.equal(connectorRedirectKind(value),null,String(value));
 assert.equal(connectorClientRedirect(HOSTED,CALLBACK),true);assert.equal(connectorClientRedirect(HOSTED,'http://localhost:3118/callback'),false);assert.equal(connectorClientRedirect('rig-connector-local',CALLBACK),false);assert.equal(connectorClientRedirect('other',CALLBACK),false);
});

test('the consent page keeps the transaction through platform login and requires explicit same-origin consent',async()=>{
 const anonymous=await handleConnectorSiteLogin(req('/connect/authorize'+query),env,{context:async()=>null,readBytes}),html=await anonymous.text();
 assert.equal(anonymous.status,200);assert.match(html,/>Aanmelden<\/a>/);assert.doesNotMatch(html,/met ChatGPT/);assert.ok(html.includes(encodeURIComponent('/connect/authorize'+query)));assert.equal(anonymous.headers.get('cache-control'),'private, no-store');assert.match(anonymous.headers.get('content-security-policy'),/frame-ancestors 'none'/);
 const calls=[],context=async()=>({userId:USER,session:{mode:'live'},request:async(path,options)=>{calls.push({path,options});return Response.json({code:'c'.repeat(43),expiresAt:Date.now()+300000},{status:201});}});
 const consent=await handleConnectorSiteLogin(req('/connect/authorize'+query),env,{context,readBytes}),page=await consent.text();
 assert.match(page,/RIG koppelen met Claude/);assert.match(page,/niets kopen/);assert.match(page,/claude\.ai/);assert.match(page,/RIG-12345678-1234-4123-8123-123456789ABC/);assert.equal(calls.length,0,'showing the page issues nothing');
 assert.ok(page.includes(CALLBACK+'?error=access_denied&amp;state='+state));assert.match(consent.headers.get('content-security-policy'),/form-action 'self'/);
 const done=await handleConnectorSiteLogin(req('/connect/approve',form),env,{context,readBytes}),body=await done.text();
 assert.equal(done.status,200);assert.equal(done.headers.get('referrer-policy'),'no-referrer');assert.ok(body.includes(CALLBACK+'?code='+'c'.repeat(43)+'&amp;state='+state));assert.doesNotMatch(body,/rig_connector_|access_token/);
 assert.equal(calls.length,1);assert.equal(calls[0].path,'/api/internal/connector-auth/authorize');assert.deepEqual(JSON.parse(calls[0].options.body),{challenge,clientId:HOSTED,redirectUri:CALLBACK});
 const english=await handleConnectorSiteLogin(req('/connect/authorize'+query,undefined,{'accept-language':'en-GB,en;q=0.9'}),env,{context,readBytes});assert.match(await english.text(),/Connect RIG to Claude/);
 const french=await handleConnectorSiteLogin(req('/connect/authorize'+query,undefined,{'accept-language':'fr'}),env,{context,readBytes});assert.match(await french.text(),/Connecter RIG à Claude/);
 const local=query.replace(HOSTED,'rig-connector-local').replace(encodeURIComponent(CALLBACK),encodeURIComponent('http://localhost:3118/callback'));
 assert.match(await(await handleConnectorSiteLogin(req('/connect/authorize'+local),env,{context,readBytes})).text(),/class="warning"[^>]*>[^<]*localhost:3118/);
});

test('redirect substitution, cross-site consent, extra fields, test mode and a disabled switch are refused',async()=>{
 let calls=0;const context=async()=>({userId:USER,session:{mode:'live'},request:async()=>{calls++;return Response.json({code:'c'.repeat(43),expiresAt:Date.now()+300000},{status:201});}});
 const swap=(from,to)=>'/connect/authorize'+query.replace(from,to);
 for(const path of [swap(encodeURIComponent(CALLBACK),encodeURIComponent('https://attacker.invalid/cb')),swap(HOSTED,'rig-connector-local'),swap('response_type=code','response_type=token'),swap('S256','plain'),swap(challenge,'short'),'/connect/authorize'+query+'&redirect_uri='+encodeURIComponent(CALLBACK),swap(encodeURIComponent(BRIDGE+'/mcp'),encodeURIComponent('https://attacker.invalid/mcp'))]){
  const response=await handleConnectorSiteLogin(req(path),env,{context,readBytes});assert.equal(response.status,400,path);assert.equal(response.headers.get('location'),null);
 }
 for(const headers of [{origin:'https://attacker.invalid'},{origin:'null'},{'sec-fetch-site':'cross-site'},{'content-type':'application/json'}])assert.equal((await handleConnectorSiteLogin(req('/connect/approve',form,headers),env,{context,readBytes})).status,400,JSON.stringify(headers));
 assert.equal((await handleConnectorSiteLogin(req('/connect/approve',form+'&userId='+USER),env,{context,readBytes})).status,400);
 assert.equal((await handleConnectorSiteLogin(req('/connect/approve',form.replace(encodeURIComponent(CALLBACK),encodeURIComponent('https://attacker.invalid/cb'))),env,{context,readBytes})).status,400);
 assert.equal((await handleConnectorSiteLogin(req('/connect/approve?x=1',form),env,{context,readBytes})).status,400);
 assert.equal((await handleConnectorSiteLogin(req('/connect/approve',form),env,{context:async()=>({userId:USER,session:{mode:'test'},request:async()=>{calls++;}}),readBytes})).status,400);
 assert.equal((await handleConnectorSiteLogin(req('/connect/approve',form),env,{context:async()=>null,readBytes})).status,400);
 for(const disabled of [{...env,RIG_CONNECTOR_ENABLED:'no'},{...env,RIG_PRODUCTION_PAYMENTS_ENABLED:'no'}]){
  assert.equal((await handleConnectorSiteLogin(req('/connect/authorize'+query),disabled,{context,readBytes})).status,404);assert.equal((await handleConnectorSiteLogin(req('/connect/approve',form),disabled,{context,readBytes})).status,404);
 }
 assert.equal(calls,0);assert.equal(await handleConnectorSiteLogin(req('/connect/other'),env,{context,readBytes}),null);
 assert.equal(connectorAuthorizationRequest(new URLSearchParams(query.slice(1)+'&utm_source=x'),{bridgeOrigin:BRIDGE}).redirectUri,CALLBACK,'unknown parameters are ignored, not trusted');
});

test('path sets stay exact: read-only connector reads, no browser route to the internal authorization',()=>{
 assert.equal(connectorPath('/mcp','POST'),'mcp');assert.equal(connectorPath('/oauth/token','POST'),'form');assert.equal(connectorPath('/oauth/token','GET'),null);assert.equal(connectorPath('/oauth/token?x=1','POST'),null);assert.equal(connectorPath('/.well-known/oauth-authorization-server','GET'),'metadata');assert.equal(connectorPath('/.well-known/assetlinks.json','GET'),null);assert.equal(connectorPath('/mcp/other','POST'),null);
 for(const path of ['/api/video-config','/api/session','/api/chatgpt/job-status','/api/chatgpt/job-status/abc_1-2'])assert.equal(connectorReadPath(path,'GET'),true,path);
 for(const [path,method] of [['/api/generations','POST'],['/api/generation-quotes','POST'],['/api/payments/create','POST'],['/api/video-config','POST'],['/api/generations/recent','GET'],['/api/generations/abc_1-2','GET'],['/api/payments/orders','GET'],['/api/owner/finance','GET'],['/api/generations/a/video','GET'],['/api/generations/a?x=1','GET'],['/api/payments/balance','GET'],['/api/chatgpt/quote-approvals','POST'],['/api/sponsor-invitations/redeem','POST']])assert.equal(connectorReadPath(path,method),false,path);
 assert.equal(sitesPath('/api/internal/connector-auth/authorize','POST'),true);assert.equal(sitesPath('/api/internal/connector-auth/authorize','GET'),false);
});

test('the public relay forwards only a connector bearer and answers 401 itself when it is missing',async()=>{
 const calls=[],make=(extra={})=>({RIG_PRODUCTION_RELAY_ENABLED:'yes',RIG_PRODUCTION_BRIDGE_ORIGIN:BRIDGE,RIG_CONNECTOR_ENABLED:'yes',RIG_PUBLIC_LIMITER:{limit:async()=>({success:true})},CLOSED_VIDEO_SERVICE:{async fetch(request){calls.push(request);return Response.json({ok:true},{status:401,headers:{'www-authenticate':'Bearer x','set-cookie':'a=b'}});}},...extra});
 const send=(path,init={},environment=make())=>relay.fetch(new Request(BRIDGE+path,{...init,headers:{'cf-connecting-ip':'192.0.2.4',...init.headers}}),environment);
 const body=JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/list'}),token='rig_connector_'+'a'.repeat(43);
 for(const authorization of [undefined,'Bearer rig_native_'+'a'.repeat(43),'Bearer rig_connector_refresh_'+'a'.repeat(43),'Basic abc','Bearer '+token+'x']){
  const response=await send('/mcp',{method:'POST',body,headers:{'content-type':'application/json',...(authorization?{authorization}:{})}});
  assert.equal(response.status,401,String(authorization));assert.match(response.headers.get('www-authenticate'),/^Bearer resource_metadata="https:\/\/rig-api\.shortcut-computerguy\.workers\.dev\/\.well-known\/oauth-protected-resource"/);
 }
 assert.equal((await send('/mcp',{method:'POST',body,headers:{origin:'https://other.example','content-type':'application/json'}})).status,403);
 assert.equal(calls.length,0);
 const forwarded=await send('/mcp',{method:'POST',body,headers:{'content-type':'application/json',authorization:'Bearer '+token,cookie:'session=forged','oai-authenticated-user-id':'forged',origin:BRIDGE,'x-rig-sites-subject':'b'.repeat(64)}});
 assert.equal(forwarded.status,401);assert.equal(forwarded.headers.get('www-authenticate'),'Bearer x');assert.equal(forwarded.headers.get('set-cookie'),null);
 const forwardedNames=request=>[...request.headers.keys()].filter(name=>name!=='content-length').sort();
 assert.deepEqual(forwardedNames(calls[0]),['authorization','content-type']);assert.equal(calls[0].headers.get('authorization'),'Bearer '+token);
 await send('/oauth/token',{method:'POST',body:'grant_type=refresh_token',headers:{'content-type':'application/x-www-form-urlencoded',authorization:'Bearer '+token,cookie:'x=y'}});
 assert.deepEqual(forwardedNames(calls[1]),['content-type']);
 assert.equal((await send('/mcp',{method:'POST',body:'x'.repeat(40000),headers:{'content-type':'application/json','content-length':'40000',authorization:'Bearer '+token}})).status,413);
 const before=calls.length,off=make({RIG_CONNECTOR_ENABLED:undefined});
 for(const [path,init] of [['/mcp',{method:'POST',body,headers:{'content-type':'application/json',authorization:'Bearer '+token}}],['/.well-known/oauth-protected-resource',{}],['/oauth/register',{method:'POST',body:'{}',headers:{'content-type':'application/json'}}]])assert.equal((await send(path,init,off)).status,404,path);
 assert.equal(calls.length,before);
});

test('the ChatGPT Site keeps its existing MCP behaviour; connector options only narrow it',async()=>{
 const context={userId:USER,request:async()=>Response.json({job:null})};
 const site=createRigMcp({authenticate:async()=>context,appOrigin:SITE}),call=(handler,origin,message)=>handler(new Request(origin+'/mcp',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',...message})}));
 const names=(await(await call(site,SITE,{id:1,method:'tools/list'})).json()).result.tools.map(tool=>tool.name);
 assert.ok(names.includes('rig_create_quote')&&names.includes('rig_activate_invitation'));
 assert.equal((await(await call(site,SITE,{id:1,method:'initialize',params:{protocolVersion:'2025-06-18'}})).json()).result.protocolVersion,'2026-07-28');
 assert.equal((await call(site,SITE,{method:'notifications/initialized'})).status,204);assert.equal((await(await call(site,SITE,{id:1,method:'resources/list'})).json()).result.resources.length,1);
 for(const options of [{toolNames:['rig_unknown']},{toolNames:[]},{studioOrigin:'http://rig.invalid'},{assistantName:'<b>'},{protocolVersions:['latest']}])assert.throws(()=>createRigMcp({authenticate:async()=>context,appOrigin:SITE,...options}),JSON.stringify(options));
});

test('the Studio page offers the secondary Claude action only while the switch is on, before and after sign-in',async()=>{
 const {createRigSitesApp}=await import('./rig-sites-app.mjs'),{readFileSync}=await import('node:fs');
 const html=readFileSync(new URL('./frontend/multiuser/index.html',import.meta.url),'utf8');
 const app=createRigSitesApp({uiFiles:{'/multiuser/index.html':html},fetchImpl:()=>{throw Error('A public page must not reach private services')}});
 const get=(path,environment,headers={})=>app.fetch(new Request(SITE+path,{headers}),environment);
 const on=await(await get('/',env)).text(),link='href="/connect/claude"';
 assert.equal(on.split(link).length,3,'sign-in card and Start screen');
 for(const [language,label] of [['nl','Koppel met Claude'],['en','Connect to Claude'],['fr','Connecter à Claude']]){
  const page=await(await get('/',env,{'accept-language':language})).text();
  const anchor=`<a class="rig-connect-link" href="/connect/claude" lang="${language}">${label}</a>`;
  assert.equal(page,html.replace('<!--rig-connect-signin-->',anchor).replace('<!--rig-connect-home-->',anchor));
 }
 const listing='https://chatgpt.com/apps/rig-motion-studio';
 const both=createRigSitesApp({uiFiles:{'/multiuser/index.html':html},verifiedPluginListings:[listing]});
 const dual=await(await both.fetch(new Request(SITE+'/',{headers:{'accept-language':'en'}}),env)).text();
 assert.equal(dual.split('href="'+listing+'"').length,3);
 assert.equal(dual.split('href="/connect/claude"').length,3);
 for(const off of [{...env,RIG_CONNECTOR_ENABLED:undefined},{...env,RIG_PRODUCTION_PAYMENTS_ENABLED:'no'}])assert.equal(await(await get('/',off)).text(),html);
 const changed=createRigSitesApp({uiFiles:{'/multiuser/index.html':'<h1>RIG</h1>'}});assert.equal(await(await changed.fetch(new Request(SITE+'/'),env)).text(),'<h1>RIG</h1>');
 const guide=await get('/connect/claude',env),text=await guide.text();
 assert.equal(guide.status,200);assert.match(text,/Koppel RIG met Claude/);assert.ok(text.includes(BRIDGE+'/mcp'));assert.match(text,/Add custom connector/);assert.match(text,/niets kopen/);assert.match(guide.headers.get('content-security-policy'),/default-src 'none'/);
 assert.match(await(await get('/connect/claude?lang=en',env)).text(),/Connect RIG to Claude/);assert.match(await(await get('/connect/claude',env,{'accept-language':'fr-BE'})).text(),/Connecter RIG à Claude/);
 assert.equal((await get('/connect/claude?lang=de',env)).status,404);assert.equal((await get('/connect/claude',{...env,RIG_CONNECTOR_ENABLED:'no'})).status,404);assert.equal((await get('/connect/unknown',env)).status,404);
});

test('Claude immediately offers the configured RIG sign-in methods in each language for the original transaction',async()=>{
 const configured={...env,RIG_SOCIAL_LOGIN_ENABLED:'yes',RIG_GOOGLE_CLIENT_ID:'fixture.apps.googleusercontent.com',
  RIG_GOOGLE_CLIENT_SECRET:'fixture-only',RIG_SOCIAL_COOKIE_KEY:'ab'.repeat(32),
  RIG_SITES_PROJECT_ID:'appgprj_6aeec13b50448191b88da670dac8aa98',RIG_PRODUCTION_SITES_BRIDGE_KEY:'ab'.repeat(32)};
 const path='/connect/authorize'+query;
 for(const [lang,signIn] of [['nl','Inloggen met'],['en','Sign in with'],['fr','Se connecter avec']]){
  const response=await handleConnectorSiteLogin(req(path,undefined,{'accept-language':lang}),configured,{context:async()=>null,readBytes});
  assert.equal(response.status,200);
  assert.equal(response.headers.get('referrer-policy'),'same-origin');
  const dom=new JSDOM(await response.text(),{url:SITE+path});
  try{
   const doc=dom.window.document;
   assert.equal(doc.documentElement.lang,lang);
   const hosted=doc.querySelector('a');
   assert.equal(hosted.textContent,signIn+' ChatGPT');
   assert.equal(new URL(hosted.href).pathname,'/signin-with-chatgpt');
   assert.equal(new URL(hosted.href).searchParams.get('return_to'),path);
   assert.equal(doc.forms.length,1);
   const google=doc.forms[0];
   assert.equal(google.method,'post');assert.equal(google.action,SITE+'/auth/start/google');
   assert.equal(google.elements.namedItem('return_to').value,path);
   assert.equal(google.querySelector('button').textContent,signIn+' Google');
  }finally{dom.window.close();}
 }
});

test('a partially configured connector pilot never becomes public',()=>{
 const customer='u-aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
 const pilot={RIG_CONNECTOR_ENABLED:'pilot',RIG_SOCIAL_LOGIN_ENABLED:'pilot',RIG_SOCIAL_PILOT_USER_ID:customer};
 assert.deepEqual(connectorPolicy(pilot),{mode:'pilot',pilotUserId:customer});
 for(const patch of [{RIG_CONNECTOR_ENABLED:'yes'},{RIG_SOCIAL_LOGIN_ENABLED:'yes'},{RIG_CONNECTOR_ENABLED:undefined},
   {RIG_SOCIAL_PILOT_USER_ID:undefined},{RIG_SOCIAL_PILOT_USER_ID:'invalid'},{RIG_PRODUCTION_OWNER_USER_ID:customer},
   {RIG_PLAY_REVIEW_USER_ID:customer},{RIG_PRIVATE_SERVICE_ONLY:'yes'},{RIG_PRIVATE_SERVICE_ONLY:'yes',RIG_PLAY_REVIEW_ENABLED:'yes',RIG_PRODUCTION_OWNER_USER_ID:'u-bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'}]){
  assert.equal(connectorPolicy({...pilot,...patch}).mode,'off');
 }
 assert.equal(connectorPolicy({RIG_CONNECTOR_ENABLED:'yes'}).mode,'public');
});
