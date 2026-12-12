import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {runInNewContext} from 'node:vm';
import {assessDetectedFaces,checkedFaceCrop,faceSharpness,laplacianVariance,largestFaceBox,swapFaceCloseUp} from './frontend/multiuser/swap-face-math.mjs';
import {createFaceCheckTransport,SWAP_FACE_WORKER_URL} from './frontend/multiuser/swap-face-check.mjs';
import {createLocalFaceDetector,FACE_MODEL_ASSETS,readLocalFaceModel} from './frontend/multiuser/swap-face-runtime.mjs';

const box=(x,y,w,h)=>({box:{xMin:x,yMin:y,xMax:x+w,yMax:y+h,width:w,height:h}});
function pixels(width,height,fn=()=>128){
  const data=new Uint8ClampedArray(width*height*4);
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    const offset=(y*width+x)*4,value=fn(x,y);data[offset]=data[offset+1]=data[offset+2]=value;data[offset+3]=255;
  }
  return data;
}

test('face quality rejects a detected smooth face and accepts a sharp one',()=>{
  const face=box(0,0,96,96),smooth=pixels(96,96),sharp=pixels(96,96,(x,y)=>(x+y)%2?230:30);
  assert.deepEqual(assessDetectedFaces([],sharp,96,96),{status:'no-face'});
  assert.deepEqual(assessDetectedFaces([face],smooth,96,96),{status:'blurry',sharpness:0});
  const result=assessDetectedFaces([face],sharp,96,96);
  assert.equal(result.status,'usable');assert.ok(result.sharpness>1000);
});

test('sharpness measures the face rather than detail elsewhere in the picture',()=>{
  const data=pixels(160,160,(x,y)=>x>=40&&x<120&&y>=40&&y<120?128:((x+y)%2?255:0));
  const face=largestFaceBox([box(40,40,80,80)],160,160);
  assert.equal(faceSharpness(data,160,160,face),0);
  assert.equal(assessDetectedFaces([box(40,40,80,80)],data,160,160).status,'blurry');
});

test('Laplacian ignores constant brightness and linear illumination gradients',()=>{
  const width=10,height=10;
  assert.equal(laplacianVariance(new Uint8Array(width*height).fill(200),width,height),0);
  assert.equal(laplacianVariance(Uint8Array.from({length:width*height},(_,i)=>(i%width)*4+Math.floor(i/width)*2),width,height),0);
  assert.equal(laplacianVariance(new Uint8Array(4),2,2),0);
  assert.throws(()=>laplacianVariance(new Uint8Array(4),4,4));
});

test('largest visible face wins and invalid or tiny detector boxes cannot pass',()=>{
  const chosen=largestFaceBox([box(0,0,30,30),box(100,30,100,100),box(150,0,10,10),box(NaN,0,100,100),box(400,0,100,100)],300,200);
  assert.deepEqual(chosen,{left:100,top:30,right:200,bottom:130,width:100,height:100});
  assert.equal(largestFaceBox([box(0,0,4,8),box(-20,0,1,1)],300,200),null);
  assert.deepEqual(largestFaceBox([box(-10,20,60,80)],300,200),{left:0,top:20,right:50,bottom:100,width:50,height:80});
});

test('close-up maps the checked crop back to the original photo without crossing it',()=>{
  const crop={x:25,y:10,w:50,h:60},face={left:300,top:150,right:400,bottom:250};
  const selected=swapFaceCloseUp(1000,900,face,4000,3000,crop);
  assert.ok(Math.abs(selected.w*4000-selected.h*3000)<1e-8,'square in source pixels');
  assert.ok(selected.w*4000/100>=340);
  assert.ok(selected.x>=crop.x&&selected.y>=crop.y&&selected.x+selected.w<=crop.x+crop.w&&selected.y+selected.h<=crop.y+crop.h);
  const centerX=(crop.x/100*4000)+350*2;
  assert.ok(Math.abs((selected.x+selected.w/2)/100*4000-centerX)<1e-8);
});

test('close-ups at the edge stay in the selected crop and use the minimum 340 pixels',()=>{
  const chosen=swapFaceCloseUp(1200,1600,{left:0,top:0,right:40,bottom:40},1200,1600);
  assert.equal(chosen.x,0);assert.equal(chosen.y,0);
  assert.ok(Math.abs(chosen.w/100*1200-340)<1e-8);
  assert.ok(Math.abs(chosen.h/100*1600-340)<1e-8);
  const small=swapFaceCloseUp(150,200,{left:120,top:160,right:150,bottom:200},600,800,{x:25,y:25,w:25,h:25});
  assert.ok(small.x+small.w<=50&&small.y+small.h<=50);
  assert.equal(small.w,25);
  assert.throws(()=>checkedFaceCrop({x:90,y:0,w:20,h:100}));
  assert.throws(()=>checkedFaceCrop({x:0,y:0,w:NaN,h:100}));
});

// Execute production prepareImage, including its strict bounds and even-pixel
// rounding. Only canvas drawing/JPEG encoding is stubbed for this geometry test.
const mediaWindow={};
runInNewContext(await readFile(new URL('./frontend/multiuser/media.js',import.meta.url),'utf8'),{
  window:mediaWindow,
  document:{createElement(name){
    assert.equal(name,'canvas');
    return {width:0,height:0,getContext:()=>({drawImage(){}}),toBlob(callback,type){callback(new Blob([],{type}));}};
  }}
});

test('real image preparation preserves the 340px close-up on landscape and portrait phone photos',async()=>{
  for(const [width,height]of [[4032,3024],[3024,4032]]){
    const bitmapWidth=Math.round(width*1600/Math.max(width,height)),bitmapHeight=Math.round(height*1600/Math.max(width,height));
    const crop=swapFaceCloseUp(bitmapWidth,bitmapHeight,{left:300,top:300,right:340,bottom:340},width,height);
    const prepared=await mediaWindow.rigMedia.prepareImage({naturalWidth:width,naturalHeight:height},crop);
    assert.equal(prepared.width,340,`${width}×${height} width`);
    assert.equal(prepared.height,340,`${width}×${height} height`);
    assert.ok(crop.x>=0&&crop.y>=0&&crop.x+crop.w<=100&&crop.y+crop.h<=100);
  }
});

test('real image preparation accepts bottom-edge crops without floating-point bounds overflow',async()=>{
  const crop=swapFaceCloseUp(1280,960,{left:500,top:800,right:600,bottom:900},1280,960);
  assert.ok(crop.y+crop.h<=100);
  const prepared=await mediaWindow.rigMedia.prepareImage({naturalWidth:1280,naturalHeight:960},crop);
  assert.equal(prepared.width,340);assert.equal(prepared.height,340);
});

test('close-ups stay within a selected edge crop and retain the available pixels of a small source',async()=>{
  const selected={x:25,y:10,w:75,h:90};
  const crop=swapFaceCloseUp(960,864,{left:850,top:780,right:940,bottom:860},1280,960,selected);
  assert.ok(crop.x>=selected.x&&crop.y>=selected.y&&crop.x+crop.w<=100&&crop.y+crop.h<=100);
  const prepared=await mediaWindow.rigMedia.prepareImage({naturalWidth:1280,naturalHeight:960},crop);
  assert.equal(prepared.width,340);assert.equal(prepared.height,340);
  const small=swapFaceCloseUp(338,507,{left:300,top:470,right:338,bottom:507},338,507);
  assert.ok(small.x+small.w<=100&&small.y+small.h<=100);
  const smallPrepared=await mediaWindow.rigMedia.prepareImage({naturalWidth:338,naturalHeight:507},small);
  assert.equal(smallPrepared.width,338);assert.equal(smallPrepared.height,338);
});

class WorkerFixture {
  static instances=[];
  constructor(url){this.url=url;this.messages=[];this.handlers=new Map();WorkerFixture.instances.push(this);}
  addEventListener(name,fn){this.handlers.set(name,fn);}
  postMessage(data){this.messages.push(data);}
  terminate(){this.terminated=true;}
  emit(data){this.handlers.get('message')?.({data});}
  fail(){this.handlers.get('error')?.({});}
}
const sample=()=>({pixels:pixels(4,4),width:4,height:4});

test('aborted crop checks cannot resolve a later photo check',async()=>{
  const client=createFaceCheckTransport(WorkerFixture),controller=new AbortController();
  const first=client.run(sample(),controller.signal),worker=WorkerFixture.instances.at(-1),firstId=worker.messages[0].id;
  assert.equal(worker.url,SWAP_FACE_WORKER_URL);
  controller.abort();await assert.rejects(first,{name:'AbortError'});
  const second=client.run(sample()),secondId=worker.messages.at(-1).id;
  worker.emit({id:firstId,result:{status:'usable',sharpness:999}});
  worker.emit({id:secondId,result:{status:'no-face'}});
  assert.deepEqual(await second,{status:'no-face'});client.dispose();
});

test('worker errors are explicit failures, and retry is isolated from stale events',async()=>{
  const client=createFaceCheckTransport(WorkerFixture);
  const first=client.run(sample()),old=WorkerFixture.instances.at(-1);
  old.fail();await assert.rejects(first,/niet worden gecontroleerd/);assert.equal(old.terminated,true);
  const retry=client.run(sample()),active=WorkerFixture.instances.at(-1),id=active.messages.at(-1).id;
  old.fail();assert.notEqual(active.terminated,true);
  active.emit({id,result:{status:'blurry',sharpness:12}});
  assert.deepEqual(await retry,{status:'blurry',sharpness:12});client.dispose();
});

test('checker availability failure cannot be confused with a usable or no-face result',async()=>{
  const client=createFaceCheckTransport(WorkerFixture),result=client.run(sample()),worker=WorkerFixture.instances.at(-1);
  worker.emit({id:worker.messages[0].id,error:true});
  await assert.rejects(result,/Probeer opnieuw/);client.dispose();
});

test('vendored detector assets match the bytes pinned by the offline loader',async()=>{
  for(const asset of FACE_MODEL_ASSETS){
    const bytes=await readFile(new URL('./vendor/face/v1/'+asset.name,import.meta.url));
    assert.equal(bytes.length,asset.bytes);assert.equal(createHash('sha256').update(bytes).digest('hex'),asset.sha256);
  }
});

test('model fetches send no credentials, reject redirects, and enforce fixed integrity',async()=>{
  const original=globalThis.fetch,requests=[];
  globalThis.fetch=async(path,options)=>{
    requests.push({path,options});
    const bytes=await readFile(new URL('./vendor/face/v1/'+path.split('/').at(-1),import.meta.url));
    return new Response(bytes);
  };
  try{
    const model=await readLocalFaceModel();assert.equal(model.weightData.byteLength,1026192);
    assert.equal(requests.length,2);
    for(const request of requests){assert.match(request.path,/^\/multiuser\/face\/v1\//);assert.equal(request.options.credentials,'omit');assert.equal(request.options.redirect,'error');}
    globalThis.fetch=async()=>new Response('invalid model');
    await assert.rejects(readLocalFaceModel(),/niet worden gecontroleerd/);
  }finally{globalThis.fetch=original;}
});

test('real pinned CPU detector runs locally and rejects a blank image',async()=>{
  const json=JSON.parse(await readFile(new URL('./vendor/face/v1/model.json',import.meta.url),'utf8'));
  const weights=await readFile(new URL('./vendor/face/v1/group1-shard1of1.bin',import.meta.url));
  const detector=await createLocalFaceDetector(async()=>({modelTopology:json.modelTopology,weightSpecs:json.weightsManifest[0].weights,weightData:weights.buffer.slice(weights.byteOffset,weights.byteOffset+weights.byteLength)}));
  try{
    assert.deepEqual(await detector.check(pixels(160,120),160,120),{status:'no-face'});
    await assert.rejects(detector.check(new Uint8ClampedArray(4),1601,1));
  }finally{detector.dispose();}
});
