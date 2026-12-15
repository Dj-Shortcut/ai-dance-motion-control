import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash,webcrypto} from 'node:crypto';
import {JSDOM} from 'jsdom';
import {buildClaudeWidgetSource} from './build-claude-widget.mjs';
import {claudeVideoWidget} from './claude-video-widget.mjs';
import {CLAUDE_VIDEO_TOOLS,claudeUploadPath} from './claude-video.mjs';
import {connectorPath,connectorBodyLimit} from './connector-api.mjs';
const BRIDGE='https://rig-api.shortcut-computerguy.workers.dev',SITE='https://rig-motion-studio.shortcutcomputerguy.chatgpt.site';
const QUOTE='33333333-3333-4333-8333-333333333333';

test('the generated panel module is up to date with its sources',async()=>{
 assert.equal(await readFile(new URL('./claude-video-widget.mjs',import.meta.url),'utf8'),await buildClaudeWidgetSource(),'Run: node build-claude-widget.mjs');
});

test('tool contracts: one model-visible tool; uploads and quotes only from the panel; no start or payment tool',()=>{
 const byName=Object.fromEntries(CLAUDE_VIDEO_TOOLS.map(t=>[t.name,t]));
 assert.deepEqual(Object.keys(byName),['rig_make_video','rig_prepare_upload','rig_quote_video']);
 assert.deepEqual(byName.rig_make_video._meta.ui.visibility,['model','app']);
 for(const name of ['rig_prepare_upload','rig_quote_video'])assert.deepEqual(byName[name]._meta.ui.visibility,['app']);
 assert.equal(byName.rig_prepare_upload.inputSchema.properties.size.maximum,16*1024*1024);
 assert.deepEqual(byName.rig_quote_video.inputSchema.properties.product.enum,['photo-standard','photo-pro']);
 for(const tool of CLAUDE_VIDEO_TOOLS)assert.doesNotMatch(JSON.stringify(tool),/approval|idempotency|verification|payments\/create/i);
 assert.equal(connectorPath('/connector/uploads/'+'A'.repeat(43),'POST'),'upload');
 assert.equal(connectorPath('/connector/uploads/'+'A'.repeat(43),'OPTIONS'),'upload');
 for(const bad of ['/connector/uploads/'+'A'.repeat(42),'/connector/uploads/'+'A'.repeat(43)+'/x','/connector/uploads/'+'A'.repeat(43)+'?a=1'])assert.equal(connectorPath(bad,'POST'),null,bad);
 assert.equal(connectorPath('/connector/uploads/'+'A'.repeat(43),'GET'),null);assert.ok(!claudeUploadPath('/connector/uploads/'+'%'.repeat(43)));
 assert.equal(connectorBodyLimit('upload'),16*1024*1024);assert.equal(connectorBodyLimit('mcp'),32768);
});

// Runs the real panel page against a scripted Claude host.
async function panel(){
 const host=new JSDOM('<!doctype html><p>host</p>').window,sent=[],uploads=[],links=[];
 let respond=()=>{},w;
 host.postMessage=message=>{sent.push(message);if(message.method==='ui/open-link')links.push(message.params.url);setTimeout(()=>respond(message));};
 const dom=new JSDOM(claudeVideoWidget({bridge:BRIDGE,site:SITE}),{runScripts:'dangerously',pretendToBeVisual:true,url:'https://sandbox.claudemcpcontent.com/',beforeParse(w){
  Object.defineProperty(w,'parent',{value:host});
  Object.defineProperty(w,'crypto',{value:webcrypto});
  w.ResizeObserver=class{observe(){}};
  w.URL.createObjectURL=()=>'blob:fixture';w.URL.revokeObjectURL=()=>{};
  Object.defineProperty(w.HTMLImageElement.prototype,'src',{configurable:true,set(v){this._src=v;setTimeout(()=>this.dispatchEvent(new w.Event('load')));},get(){return this._src;}});
  Object.defineProperty(w.HTMLMediaElement.prototype,'src',{configurable:true,set(v){this._src=v;setTimeout(()=>this.dispatchEvent(new w.Event('loadedmetadata')));},get(){return this._src;}});
  Object.defineProperty(w.HTMLMediaElement.prototype,'duration',{configurable:true,get(){return 12.5;}});
  Object.defineProperty(w.HTMLMediaElement.prototype,'currentTime',{configurable:true,set(){},get(){return 0;}});
  w.HTMLMediaElement.prototype.pause=()=>{};
  w.fetch=async(url,init)=>{uploads.push({url,init});return Response.json(url.includes('photo')?{id:'11111111-1111-4111-8111-111111111111',kind:'image'}:{id:'22222222-2222-4222-8222-222222222222',kind:'video',durationSeconds:9},{status:201});};
 }});
 w=dom.window;
 const deliver=data=>w.dispatchEvent(new w.MessageEvent('message',{data,source:host}));
 const settle=()=>new Promise(r=>setTimeout(r,20));
 await settle();
 return {w,doc:w.document,sent,uploads,links,deliver,settle,onRequest:fn=>{respond=fn;for(const m of [...sent])fn(m);}};
}
const file=(name,type,bytes)=>({name,type,size:bytes.length,arrayBuffer:async()=>bytes.buffer.slice(0)});
const choose=(p,id,value)=>{Object.defineProperty(p.doc.getElementById(id),'files',{configurable:true,value:[value]});p.doc.getElementById(id).dispatchEvent(new p.w.Event('change'));};

test('the panel shows the offer, uploads both files with bound tickets, and only links to RIG to confirm',async()=>{
 const p=await panel(),photoBytes=new Uint8Array([1,2,3,4]),clipBytes=new Uint8Array(64).fill(9),calls=[];
 p.onRequest(m=>{
  if(m.method==='ui/initialize')return p.deliver({jsonrpc:'2.0',id:m.id,result:{protocolVersion:'2026-01-26',hostContext:{theme:'dark'}}});
  if(m.method==='tools/call'){
   calls.push(JSON.parse(JSON.stringify(m.params)));
   const result=m.params.name==='rig_prepare_upload'?{uploadUrl:BRIDGE+'/connector/uploads/'+(m.params.arguments.kind==='image'?'photo':'clips').padEnd(43,'x'),expiresAt:Date.now()+600000}
    :{quoteId:QUOTE,product:'photo-standard',durationSeconds:9,funding:'credits',costVideos:1,balanceVideos:3,enough:true,providerEstimateUsdMicros:null,expiresAt:Date.now()+600000,confirmUrl:SITE+'/#rig-claude-quote='+QUOTE};
   return p.deliver({jsonrpc:'2.0',id:m.id,result:{structuredContent:result,content:[]}});
  }
  if(m.id!==undefined)p.deliver({jsonrpc:'2.0',id:m.id,result:{}});
 });
 await p.settle();
 const init=p.sent.find(m=>m.method==='ui/initialize');assert.equal(init.params.protocolVersion,'2026-01-26');
 assert.ok(p.sent.some(m=>m.method==='ui/notifications/initialized'));assert.equal(p.doc.documentElement.dataset.theme,'dark');
 p.deliver({jsonrpc:'2.0',method:'ui/notifications/tool-result',params:{structuredContent:{available:true,funding:'credits',balanceVideos:3,studioUrl:SITE+'/',products:[{id:'photo-standard',label:'Op je foto · Standaard',minSeconds:3,maxSeconds:9,costVideos:1},{id:'photo-pro',label:'Op je foto · Pro',minSeconds:3,maxSeconds:10,costVideos:2}]}}});
 await p.settle();
 assert.match(p.doc.getElementById('intro').textContent,/3 video’s/);
 assert.equal(p.doc.querySelectorAll('input[name=product]').length,2);
 const media=p.w.rigMedia;assert.equal(typeof media.prepareVideo,'function','Studio media preparation is bundled');
 p.w.rigMedia={...media,prepareImage:async()=>({blob:{type:'image/jpeg',size:photoBytes.length,arrayBuffer:async()=>photoBytes.buffer.slice(0)}}),preparationCapability:()=>({supported:false,code:'mp4-recording',message:'x'})};
 choose(p,'photo',file('me.jpg','image/jpeg',photoBytes));choose(p,'motion',file('dance.mp4','video/mp4',clipBytes));await p.settle();
 assert.equal(p.doc.getElementById('length').value,'9');assert.equal(p.doc.getElementById('prepare').disabled,true,'consent is required');
 p.doc.getElementById('consent').click();assert.equal(p.doc.getElementById('prepare').disabled,false);
 p.doc.getElementById('prepare').click();
 for(let i=0;i<20&&p.doc.getElementById('quote').hidden;i++)await p.settle();
 assert.equal(p.doc.getElementById('status').textContent,'');
 const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
 assert.deepEqual(calls.map(c=>c.name),['rig_prepare_upload','rig_prepare_upload','rig_quote_video']);
 assert.deepEqual(calls[0].arguments,{kind:'image',contentType:'image/jpeg',size:4,sha256:sha(photoBytes)});
 assert.deepEqual(calls[1].arguments,{kind:'video',contentType:'video/mp4',size:64,sha256:sha(clipBytes),seconds:9,startSeconds:0,keepSound:true});
 assert.deepEqual(calls[2].arguments,{product:'photo-standard',imageId:'11111111-1111-4111-8111-111111111111',videoId:'22222222-2222-4222-8222-222222222222',keepSound:true});
 assert.equal(p.uploads.length,2);
 for(const u of p.uploads){assert.equal(u.init.method,'POST');assert.equal(u.init.credentials,'omit');assert.ok(u.url.startsWith(BRIDGE+'/connector/uploads/'));}
 assert.equal(p.doc.getElementById('quotePrice').textContent,'Prijs: 1 video.');
 assert.ok(!p.sent.some(m=>m.method==='tools/call'&&!['rig_prepare_upload','rig_quote_video','rig_make_video'].includes(m.params.name)));
 p.doc.getElementById('confirm').click();await p.settle();
 assert.deepEqual(p.links,[SITE+'/#rig-claude-quote='+QUOTE]);
 p.w.close();
});

test('Claude quotes use the same fixed products, prices and photo instruction as RIG Studio',async()=>{
 const {CLAUDE_PHOTO_PROMPT,CLAUDE_VIDEO_PRODUCTS}=await import('./claude-video.mjs');
 const {FIXED_PRODUCTS}=await import('./fixed-products.mjs');
 const app=await readFile(new URL('./frontend/multiuser/app.js',import.meta.url),'utf8');
 assert.ok(app.includes(`PHOTO_PROMPT='${CLAUDE_PHOTO_PROMPT}'`),'Studio and Claude send the same photo instruction');
 assert.deepEqual(CLAUDE_VIDEO_PRODUCTS.map(id=>[id,FIXED_PRODUCTS[id].priceCents,FIXED_PRODUCTS[id].maxSeconds]),[['photo-standard',250,9],['photo-pro',500,10]]);
});

// Shared host script for the recording cases below.
async function readyPanel(){
 const p=await panel(),calls=[];
 p.onRequest(m=>{
  if(m.method==='ui/initialize')return p.deliver({jsonrpc:'2.0',id:m.id,result:{protocolVersion:'2026-01-26'}});
  if(m.method==='tools/call'){
   calls.push(JSON.parse(JSON.stringify(m.params)));
   const result=m.params.name==='rig_prepare_upload'?{uploadUrl:BRIDGE+'/connector/uploads/'+(m.params.arguments.kind==='image'?'photo':'clips').padEnd(43,'x'),expiresAt:Date.now()+600000}
    :{quoteId:QUOTE,product:'photo-pro',durationSeconds:6,funding:'credits',costVideos:2,balanceVideos:1,enough:false,providerEstimateUsdMicros:null,expiresAt:Date.now()+600000,confirmUrl:SITE+'/#rig-claude-quote='+QUOTE};
   return p.deliver({jsonrpc:'2.0',id:m.id,result:{structuredContent:result,content:[]}});
  }
  if(m.id!==undefined)p.deliver({jsonrpc:'2.0',id:m.id,result:{}});
 });
 await p.settle();
 p.deliver({jsonrpc:'2.0',method:'ui/notifications/tool-result',params:{structuredContent:{available:true,funding:'credits',balanceVideos:1,studioUrl:SITE+'/',products:[{id:'photo-pro',label:'Op je foto · Pro',minSeconds:3,maxSeconds:10,costVideos:2}]}}});
 await p.settle();
 return {p,calls};
}
const run=async p=>{p.doc.getElementById('consent').click();p.doc.getElementById('prepare').click();for(let i=0;i<20&&p.doc.getElementById('quote').hidden&&!p.doc.getElementById('status').classList.contains('error');i++)await p.settle();};

test('a locally recorded MP4 is uploaded as the recorded file, and a short balance links to buying videos',async()=>{
 const {p,calls}=await readyPanel(),recorded=new Uint8Array(32).fill(5),photo=new Uint8Array([7,7]);
 const media=p.w.rigMedia;
 p.w.rigMedia={...media,prepareImage:async()=>({blob:new p.w.Blob([photo],{type:'image/jpeg'})}),preparationCapability:()=>({supported:true,mime:'video/mp4'}),
  prepareVideo:async(video,crop,start,seconds,keep)=>{assert.deepEqual([start,seconds,keep],[0,6,true]);return {blob:new p.w.Blob([recorded],{type:'video/mp4;codecs=avc1'}),name:'x.mp4',type:'video/mp4',duration:6,width:720,height:1280};}};
 choose(p,'photo',file('me.png','image/png',photo));choose(p,'motion',file('big.mov','video/quicktime',new Uint8Array(8)));await p.settle();
 p.doc.getElementById('length').value='6';p.doc.getElementById('length').dispatchEvent(new p.w.Event('change'));
 await run(p);
 assert.equal(p.doc.getElementById('status').textContent,'');
 assert.deepEqual(calls[1].arguments,{kind:'video',contentType:'video/mp4',size:32,sha256:createHash('sha256').update(recorded).digest('hex'),seconds:6,startSeconds:0,keepSound:true});
 assert.equal(p.doc.getElementById('confirm').textContent,'Open RIG');
 p.doc.getElementById('confirm').click();await p.settle();assert.deepEqual(p.links,[SITE+'/']);
 p.w.close();
});

test('when the browser cannot keep the sound of a large clip, the panel says so and sends nothing',async()=>{
 const {p,calls}=await readyPanel();
 p.w.rigMedia={...p.w.rigMedia,prepareImage:async()=>({blob:new p.w.Blob([new Uint8Array(2)],{type:'image/jpeg'})}),preparationCapability:({keepSound})=>keepSound?{supported:false,code:'source-audio',message:'x'}:{supported:true,mime:'video/mp4'}};
 choose(p,'photo',file('me.jpg','image/jpeg',new Uint8Array(2)));choose(p,'motion',{name:'long.mp4',type:'video/mp4',size:40*1024*1024,arrayBuffer:async()=>new ArrayBuffer(0)});await p.settle();
 assert.equal(p.doc.getElementById('keepSound').checked,true);
 await run(p);
 assert.match(p.doc.getElementById('status').textContent,/Geluid behouden/);
 assert.deepEqual(calls,[]);assert.equal(p.uploads.length,0);assert.equal(p.doc.getElementById('keepSound').checked,true);
 p.w.close();
});
