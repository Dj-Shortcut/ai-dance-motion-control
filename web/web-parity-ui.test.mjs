import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';
import {fixedFlow, settle} from './fixed-flow-ui-test-helper.mjs';

const usable = () => ({status:'usable',sharpness:400,closeUp:{x:10,y:10,w:60,h:80},width:1280,height:960});
const deferred = () => {let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});return {promise,resolve,reject};};
const idle = () => new Promise(resolve=>setTimeout(resolve,10));
const chooseSwap = async f => {await f.pick();f.next();f.el('editModeButton').click();};
const noOutboundMedia = f => {assert.equal(f.uploads.length,0);assert.equal(f.quotes.length,0);assert.equal(f.starts.length,0);assert.equal(f.prepared.length,0);};

for(const [result,title,message] of [
 [{status:'no-face'},'Geen gezicht',/Geen gezicht gevonden/],
 [{status:'blurry',sharpness:18.7},'Gezicht te wazig',/te wazig/],
]) test(`a ${result.status} face blocks advancing and sends no photo, quote or paid request`,async()=>{
 const f=await fixedFlow({faceCheck:async()=>result});
 try{
  await chooseSwap(f);await settle(()=>f.el('faceCheck').dataset.state==='bad');
  assert.equal(f.el('faceCheckTitle').textContent,title);assert.match(f.el('faceCheckMessage').textContent,message);
  assert.equal(f.el('prepare').disabled,true);assert.equal(f.el('faceCheckRetry').hidden,false);
  f.el('prepare').click();assert.ok(f.showing('choose'));noOutboundMedia(f);
  if(result.sharpness){assert.equal(f.el('faceCheckScore').hidden,false);assert.equal(f.el('faceCheckScore').textContent,'Scherpte: 18 van 100');}
  // Even a direct UI transition cannot bypass the local gate at preparation.
  f.w.rigFlow.show('confirm');f.consent();f.fire(f.el('prepare'),'click');await idle();
  assert.equal(f.el('prepare').disabled,true);noOutboundMedia(f);
 }finally{f.close();}
});

test('changing to an unusable photo on step 2 never says the customer can continue',async()=>{
 const f=await fixedFlow({faceCheck:async(input,attempt)=>attempt===1?usable():{status:'blurry',sharpness:15}});
 try{
  await chooseSwap(f);await settle(()=>f.el('faceCheck').dataset.state==='good');
  f.file('personInput','blurry.jpg','image/jpeg');await settle(()=>f.el('faceCheck').dataset.state==='bad');
  assert.ok(f.showing('choose'));assert.equal(f.el('prepare').disabled,true);assert.equal(f.el('status').textContent,'');
 }finally{f.close();}
});

test('a detector failure blocks the swap and the visible retry checks the same photo again',async()=>{
 const f=await fixedFlow({faceCheck:async(input,attempt)=>{if(attempt===1)throw Error('model unavailable');return usable();}});
 try{
  await chooseSwap(f);await settle(()=>f.el('faceCheck').dataset.state==='bad');
  assert.equal(f.el('faceCheckTitle').textContent,'Niet te controleren');assert.match(f.el('faceCheckMessage').textContent,/kon niet worden gecontroleerd/);
  assert.equal(f.el('prepare').disabled,true);noOutboundMedia(f);
  f.el('faceCheckRetry').click();await settle(()=>f.el('faceCheck').dataset.state==='good');
  assert.equal(f.faceChecks.length,2);assert.equal(f.faceChecks[0].file,f.faceChecks[1].file);
  assert.equal(f.el('prepare').disabled,false);noOutboundMedia(f);
 }finally{f.close();}
});

test('a pending face check cannot advance and only a usable result enables confirmation',async()=>{
 const gate=deferred(),f=await fixedFlow({faceCheck:()=>gate.promise});
 try{
  await chooseSwap(f);await settle(()=>f.faceChecks.length===1);
  assert.equal(f.el('faceCheck').dataset.state,'checking');assert.equal(f.el('prepare').disabled,true);
  f.el('prepare').click();assert.ok(f.showing('choose'));noOutboundMedia(f);
  gate.resolve(usable());await settle(()=>f.el('prepare').disabled===false);
  assert.equal(f.el('faceCheck').dataset.state,'good');assert.equal(f.el('faceCheckScore').textContent,'Scherpte: 82 van 100');
  f.next();assert.ok(f.showing('confirm'));noOutboundMedia(f);
 }finally{gate.resolve(usable());f.close();}
});

test('a successful swap quote uploads the checked full photo, face close-up and video in order',async()=>{
 const f=await fixedFlow();
 try{
  await f.quote({mode:'video'});
  assert.equal(f.faceChecks.length,1);
  assert.deepEqual(f.imagePreparations.map(item=>item.crop),[{x:0,y:0,w:100,h:100},{x:10,y:10,w:60,h:80}]);
  assert.deepEqual(f.uploads.map(item=>item.kind),['image','image','video']);
  assert.equal(f.quotes[0].imageId,'asset-1');assert.equal(f.quotes[0].faceId,'asset-2');assert.equal(f.quotes[0].videoId,'asset-3');
  assert.equal(f.quotes[0].transferPolicy,'fal-temporary-links-v1');assert.equal(f.starts.length,0);
  f.el('confirmGeneration').click();await settle(()=>f.starts.length===1&&!f.w.rigGenerationBusy());
  assert.equal(f.starts[0].transferConsent,'fal-temporary-links-v1');
 }finally{f.close();}
});

for(const tier of ['standard','pro'])test(`photo ${tier} has no face check or close-up and keeps its two-upload quote`,async()=>{
 const f=await fixedFlow({faceCheck:async()=>{throw Error('Photo products must not call this');}});
 try{
  await f.quote({tier});assert.equal(f.faceChecks.length,0);
  assert.equal(f.el('faceCheck').hidden,true);assert.equal(f.imagePreparations.length,1);
  assert.deepEqual(f.uploads.map(item=>item.kind),['image','video']);assert.equal(f.quotes[0].faceId,null);
 }finally{f.close();}
});

test('an accepted result for a replaced photo cannot approve the newer photo',async()=>{
 const checks=[],f=await fixedFlow({faceCheck:input=>{const wait=deferred();checks.push({input,...wait});return wait.promise;}});
 try{
  await chooseSwap(f);await settle(()=>checks.length===1);
  f.el('flowBack').click();f.file('personInput','new-photo.jpg','image/jpeg');
  await settle(()=>checks.length===2);f.next();
  assert.equal(checks[0].input.signal.aborted,true);assert.notEqual(checks[0].input.file,checks[1].input.file);
  checks[0].resolve(usable());await idle();
  assert.equal(f.el('faceCheck').dataset.state,'checking');assert.equal(f.el('prepare').disabled,true);noOutboundMedia(f);
  checks[1].resolve({status:'no-face'});await settle(()=>f.el('faceCheck').dataset.state==='bad');
  assert.equal(f.el('faceCheckTitle').textContent,'Geen gezicht');assert.equal(f.el('prepare').disabled,true);noOutboundMedia(f);
 }finally{checks.forEach(check=>check.resolve(usable()));f.close();}
});

test('an accepted result for an earlier crop cannot approve a changed crop',async()=>{
 const checks=[],f=await fixedFlow({faceCheck:input=>{const wait=deferred();checks.push({input,...wait});return wait.promise;}});
 try{
  await chooseSwap(f);await settle(()=>checks.length===1);
  f.el('flowBack').click();f.el('personCropButton').click();assert.equal(f.el('cropDialog').open,true);
  for(const [key,value]of Object.entries({X:10,Y:10,W:80,H:80})){f.el('crop'+key).value=String(value);f.fire(f.el('crop'+key),'input');}
  assert.equal(f.el('applyCrop').disabled,false);f.el('applyCrop').click();await settle(()=>checks.length===2);f.next();
  assert.equal(checks[0].input.signal.aborted,true);
  assert.deepEqual({...checks[1].input.crop},{x:10,y:10,w:80,h:80});
  checks[0].resolve(usable());await idle();assert.equal(f.el('faceCheck').dataset.state,'checking');assert.equal(f.el('prepare').disabled,true);
  checks[1].resolve({status:'blurry',sharpness:20});await settle(()=>f.el('faceCheck').dataset.state==='bad');
  assert.equal(f.el('faceCheckTitle').textContent,'Gezicht te wazig');noOutboundMedia(f);
 }finally{checks.forEach(check=>check.resolve(usable()));f.close();}
});

// Bundle the real module into this jsdom window so EventTarget/AbortController,
// Blob URLs and transport use the same realm as the actual production UI.
const galleryBundle=(await build({entryPoints:[fileURLToPath(new URL('./frontend/multiuser/rig-filter-gallery.mjs',import.meta.url))],bundle:true,format:'iife',globalName:'RigGalleryFixture',write:false,platform:'browser',target:'es2022',logLevel:'silent'})).outputFiles[0].text;
const clip=new Uint8Array([0,0,0,20,102,116,121,112,109,112,52,50]);
const digest=createHash('sha256').update(clip).digest('hex');
const filter=(id,mode='any')=>({id,name:{nl:id==='gitaar'?'Gitaar':'Dansen',en:id==='gitaar'?'Guitar':'Dance'},seconds:9,mode,
 video:`clips/${id}-${digest.slice(0,12)}.mp4`,poster:`posters/${id}-123456abcdef.jpg`,bytes:clip.length,sha256:digest,
 maker:'Voorbeeldmaker',source:'https://www.pexels.com/video/original-video-12345/'});

async function galleryFlow({catalog={filters:[filter('dans'),filter('gitaar','video')]},clipResponse,qualities,storage,available=true}={}){
 const network=[],selected=[],f=await fixedFlow({qualities,storage,filterGallery(options,w){
  w.rigVideoEnabled=available;
  w.TextEncoder=TextEncoder;w.TextDecoder=TextDecoder;
  w.fetch=async(url,request)=>{
   network.push({url,request});
   if(url==='/rig-filters/filters.json'){if(catalog instanceof Error)throw catalog;return Response.json(catalog);}
   if(url.startsWith('/rig-filters/posters/'))return new Response(new Uint8Array([0xff,0xd8,0xff,0xe0,0,0]));
   if(url.startsWith('/rig-filters/clips/'))return clipResponse?clipResponse(url,request):new Response(clip);
   throw Error('Unexpected public filter URL: '+url);
  };
  w.eval(galleryBundle);
  return w.RigGalleryFixture.createFilterGallery({...options,select(file,item,selection){selected.push({file,item,selection});return options.select(file,item,selection);}});
 }});
 return Object.assign(f,{network,selected,filterButton:id=>f.d.querySelector(`[data-filter-id="${id}"]`)});
}

test('the real gallery previews verified video with maker credit and selects the same file without starting work',async()=>{
 const f=await galleryFlow();
 try{
  await settle(()=>f.d.querySelectorAll('.filter-card').length===2);
  assert.equal(f.el('filterGallery').hidden,false);
  for(const card of f.d.querySelectorAll('.filter-card')){assert.match(card.querySelector('a').textContent,/Voorbeeldmaker/);assert.match(card.querySelector('a').href,/^https:\/\/www\.pexels\.com\/video\//);}
  f.filterButton('gitaar').click();assert.equal(f.el('filterDialog').open,true);
  await settle(()=>f.el('filterUse').disabled===false);
  assert.match(f.el('filterCredit').textContent,/Voorbeeldmaker/);assert.equal(f.el('filterCredit').rel,'noopener noreferrer');
  assert.match(f.el('filterHint').textContent,/Je foto komt in deze video/);noOutboundMedia(f);
  f.el('filterUse').click();assert.equal(f.el('filterDialog').open,false);assert.equal(f.selected.length,1);
  assert.equal(f.selected[0].file.name,'gitaar.mp4');assert.equal(f.selected[0].file.size,clip.length);
  assert.equal(f.w.rigGenerationQuality(),'video-swap');assert.equal(f.el('selectedFilterCredit').hidden,false);assert.match(f.el('selectedFilterCredit').textContent,/Voorbeeldmaker/);
  assert.equal(f.filterButton('gitaar').getAttribute('aria-pressed'),'true');noOutboundMedia(f);
  f.fire(f.el('motionVideo'),'loadedmetadata');f.file('personInput','photo.jpg','image/jpeg');await settle(()=>!f.el('prepare').disabled);f.next();await settle(()=>!f.el('prepare').disabled);
  assert.ok(f.showing('choose'));noOutboundMedia(f);
  f.el('flowBack').click();f.file('motionInput','personal-video.mp4','video/mp4');f.fire(f.el('motionVideo'),'loadedmetadata');
  assert.equal(f.el('selectedFilterCredit').hidden,true);assert.equal(f.filterButton('gitaar').getAttribute('aria-pressed'),'false');
  assert.ok(f.network.every(({request})=>request.credentials==='omit'&&request.redirect==='error'&&request.referrerPolicy==='no-referrer'&&!request.headers));
 }finally{f.close();}
});

test('bad filter attribution disappears and an unavailable catalog leaves personal uploads working',async()=>{
 const f=await galleryFlow({catalog:{filters:[filter('dans'),{...filter('gitaar','video'),maker:''}]}});
 try{await settle(()=>f.d.querySelectorAll('.filter-card').length===1);assert.equal(f.filterButton('gitaar'),null);}finally{f.close();}
 const offline=await galleryFlow({catalog:Error('offline')});
 try{await offline.pick();assert.equal(offline.el('filterGallery').hidden,true);offline.next();assert.ok(offline.showing('choose'));noOutboundMedia(offline);}finally{offline.close();}
});

test('a clip that fails its hash cannot be selected and offers a visible retry',async()=>{
 let attempts=0;
 const changed=Uint8Array.from(clip);changed[8]^=1;
 const f=await galleryFlow({clipResponse:async()=>{attempts++;return new Response(changed);}});
 try{
  await settle(()=>f.filterButton('gitaar'));f.filterButton('gitaar').click();await settle(()=>f.el('filterUse').textContent==='Opnieuw proberen');
  assert.match(f.el('filterStatus').textContent,/kon niet worden geladen/);assert.equal(f.el('filterVideo').getAttribute('src'),null);
  assert.equal(f.selected.length,0);assert.equal(f.el('selectedFilterCredit').hidden,true);noOutboundMedia(f);
  f.el('filterUse').click();await settle(()=>attempts===2&&f.el('filterUse').textContent==='Opnieuw proberen');
  assert.equal(f.selected.length,0);noOutboundMedia(f);
 }finally{f.close();}
});

test('closing a loading filter preview cancels it and a late clip cannot replace the customer video',async()=>{
 const gate=deferred();let request;
 const f=await galleryFlow({clipResponse:async(url,options)=>{request=options;return gate.promise;}});
 try{
  await settle(()=>f.filterButton('gitaar'));f.filterButton('gitaar').click();await settle(()=>request);
  assert.equal(f.el('filterUse').disabled,true);f.el('filterClose').click();assert.equal(request.signal.aborted,true);
  f.file('motionInput','mine.mp4','video/mp4');f.fire(f.el('motionVideo'),'loadedmetadata');
  const personalSource=f.el('motionVideo').src;gate.resolve(new Response(clip));await idle();
  assert.equal(f.el('filterDialog').open,false);assert.equal(f.el('filterVideo').getAttribute('src'),null);
  assert.equal(f.el('motionVideo').src,personalSource);assert.equal(f.selected.length,0);noOutboundMedia(f);
 }finally{gate.resolve(new Response(clip));f.close();}
});

test('a video-only filter cannot select a product the server does not offer',async()=>{
 const f=await galleryFlow({qualities:['photo-standard','photo-pro']});
 try{
  await settle(()=>f.filterButton('gitaar'));f.filterButton('gitaar').click();await settle(()=>!f.el('filterUse').disabled);f.el('filterUse').click();
  assert.equal(f.el('filterDialog').open,true);assert.match(f.el('filterStatus').textContent,/voor je account nog niet beschikbaar/);assert.equal(f.el('filterDialog').contains(f.el('filterStatus')),true);
  assert.equal(f.w.rigGenerationQuality(),'photo-standard');assert.equal(f.w.rigMotionSelected(),false);assert.equal(f.el('selectedFilterCredit').hidden,true);noOutboundMedia(f);
 }finally{f.close();}
});

const selectionKey='rig-selected-filter:v1';
const savedFilter=(item=filter('gitaar','video'))=>new Map([[selectionKey,JSON.stringify({version:1,filter:item})]]);

test('a selected filter saves only public metadata and restores a newly verified clip after reload',async()=>{
 const storage=new Map(),f=await galleryFlow({storage});
 try{
  await settle(()=>f.filterButton('gitaar'));f.file('personInput','my-private-photo.jpg','image/jpeg');
  f.filterButton('gitaar').click();await settle(()=>!f.el('filterUse').disabled);f.el('filterUse').click();
  const saved=JSON.parse(storage.get(selectionKey));assert.equal(saved.version,1);assert.equal(saved.filter.id,'gitaar');
  assert.deepEqual(Object.keys(saved).sort(),['filter','version']);assert.equal(storage.size,1);
  assert.doesNotMatch(storage.get(selectionKey),/my-private-photo|blob:|prepared-image|pixels/);noOutboundMedia(f);
 }finally{f.close();}
 const resumed=await galleryFlow({storage});
 try{
  await settle(()=>!resumed.el('selectedFilterCredit').hidden);
  assert.equal(resumed.network.filter(({url})=>url.startsWith('/rig-filters/clips/')).length,1);
  assert.equal(resumed.selected[0].file.name,'gitaar.mp4');assert.equal(resumed.selected[0].file.size,clip.length);assert.equal(resumed.selected[0].selection.restored,true);
  assert.equal(resumed.w.rigGenerationQuality(),'video-swap');assert.match(resumed.el('selectedFilterCredit').textContent,/Voorbeeldmaker/);
  assert.equal(resumed.el('personFrame').hidden,true);assert.equal(resumed.el('prepare').disabled,true);noOutboundMedia(resumed);
  resumed.file('motionInput','personal-video.mp4','video/mp4');resumed.fire(resumed.el('motionVideo'),'loadedmetadata');
  assert.equal(storage.has(selectionKey),false);assert.equal(resumed.el('selectedFilterCredit').hidden,true);
 }finally{resumed.close();}
});

test('saved filter restoration waits for video capability and still performs no upload or paid work',async()=>{
 const f=await galleryFlow({storage:savedFilter(),available:false});
 try{
  await settle(()=>f.filterButton('gitaar'));assert.equal(f.network.some(({url})=>url.startsWith('/rig-filters/clips/')),false);assert.equal(f.selected.length,0);
  f.w.rigVideoEnabled=true;f.d.dispatchEvent(new f.w.Event('rig-video-availability'));
  await settle(()=>!f.el('selectedFilterCredit').hidden);assert.equal(f.selected.length,1);noOutboundMedia(f);
 }finally{f.close();}
});

test('choosing a personal video cancels saved-filter restoration and a late clip cannot replace it',async()=>{
 const gate=deferred();let request;
 const storage=savedFilter(),f=await galleryFlow({storage,clipResponse:async(url,options)=>{request=options;return gate.promise;}});
 try{
  await settle(()=>request);f.file('motionInput','my-new-video.mp4','video/mp4');f.fire(f.el('motionVideo'),'loadedmetadata');
  const personalSource=f.el('motionVideo').src;assert.equal(request.signal.aborted,true);assert.equal(storage.has(selectionKey),false);
  gate.resolve(new Response(clip));await idle();assert.equal(f.el('motionVideo').src,personalSource);assert.equal(f.selected.length,0);assert.equal(f.el('selectedFilterCredit').hidden,true);noOutboundMedia(f);
 }finally{gate.resolve(new Response(clip));f.close();}
});

test('a late saved-filter download cannot cross a changed session or scoped storage binding',async()=>{
 for(const change of ['session','storage']){
  const gate=deferred();let request;
  const f=await galleryFlow({storage:savedFilter(),clipResponse:async(url,options)=>{request=options;return gate.promise;}});
  try{
   await settle(()=>request);
   if(change==='session')f.w.rigSessionActive=()=>true;
   else f.w.rigScopedStorage={getItem:()=>null,setItem:()=>assert.fail('Old filter must not write new account storage'),removeItem:()=>assert.fail('Old filter must not clear new account storage')};
   gate.resolve(new Response(clip));await idle();
   assert.equal(f.selected.length,0,change);assert.equal(f.el('motionVideo').getAttribute('src'),null);assert.equal(f.el('selectedFilterCredit').hidden,true);noOutboundMedia(f);
  }finally{gate.resolve(new Response(clip));f.close();}
 }
});

test('invalid saved attribution and changed clip bytes cannot restore a filter or interrupt personal media selection',async()=>{
 const invalid=await galleryFlow({storage:savedFilter({...filter('gitaar','video'),source:'https://private.example/account'})});
 try{
  await settle(()=>invalid.filterButton('gitaar'));assert.equal(invalid.network.some(({url})=>url.startsWith('/rig-filters/clips/')),false);assert.equal(invalid.selected.length,0);noOutboundMedia(invalid);
 }finally{invalid.close();}
 const changed=Uint8Array.from(clip);changed[8]^=1;
 const mismatched=await galleryFlow({storage:savedFilter(),clipResponse:async()=>new Response(changed)});
 try{
  await settle(()=>mismatched.network.some(({url})=>url.startsWith('/rig-filters/clips/')));await idle();
  assert.equal(mismatched.selected.length,0);assert.equal(mismatched.el('selectedFilterCredit').hidden,true);
  await mismatched.pick();mismatched.next();assert.ok(mismatched.showing('choose'));assert.equal(mismatched.storage.has(selectionKey),false);noOutboundMedia(mismatched);
 }finally{mismatched.close();}
});
