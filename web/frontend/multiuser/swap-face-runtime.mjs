import * as tf from '@tensorflow/tfjs-core';
import '@tensorflow/tfjs-backend-cpu';
// The pinned TFJS-only entry excludes MediaPipe's unused JS/WASM runtime.
import {load} from '@tensorflow-models/face-detection/dist/tfjs/detector.js';
import {assessDetectedFaces,SWAP_FACE_CHECK_SIDE} from './swap-face-math.mjs';

export const FACE_MODEL_ASSETS=Object.freeze([
  Object.freeze({name:'model.json',bytes:196835,sha256:'23efcb74f315004e28ae19c19f08cb2cc35837dd6b5f1f18462b54384bec5448'}),
  Object.freeze({name:'group1-shard1of1.bin',bytes:1026192,sha256:'5c3f885a2fd36cb36a6e8bf96a902d9702d486dc76454536e7c15ba73c4e5b42'})
]);
const MODEL_BASE='/multiuser/face/v1/';
const unavailable=()=>Error('De foto kon niet worden gecontroleerd. Probeer opnieuw.');

async function localAsset(asset) {
  const response=await fetch(MODEL_BASE+asset.name,{credentials:'omit',redirect:'error',cache:'force-cache'});
  if (!response.ok || !response.body) throw unavailable();
  const reader=response.body.getReader(),parts=[];let total=0;
  try {
    while(true){
      const {done,value}=await reader.read();if(done)break;
      total+=value.byteLength;if(total>asset.bytes)throw unavailable();parts.push(value);
    }
  } catch(error) {await reader.cancel().catch(()=>{});throw error;}
  finally {reader.releaseLock();}
  if(total!==asset.bytes)throw unavailable();
  const data=new Uint8Array(total);let offset=0;
  for(const part of parts){data.set(part,offset);offset+=part.byteLength;}
  const digest=new Uint8Array(await crypto.subtle.digest('SHA-256',data));
  if(Array.from(digest,byte=>byte.toString(16).padStart(2,'0')).join('')!==asset.sha256)throw unavailable();
  return data;
}

export async function readLocalFaceModel() {
  const [jsonBytes,weights]=await Promise.all(FACE_MODEL_ASSETS.map(localAsset));
  const json=JSON.parse(new TextDecoder().decode(jsonBytes));
  // Never follow a manifest-provided URL, including if this file is replaced.
  if(json.weightsManifest?.length!==1 || json.weightsManifest[0].paths?.length!==1 || json.weightsManifest[0].paths[0]!==FACE_MODEL_ASSETS[1].name)throw unavailable();
  return {modelTopology:json.modelTopology,weightSpecs:json.weightsManifest[0].weights,weightData:weights.buffer};
}

/** Runs in a dedicated Worker. The CPU backend does not need eval, WASM or WebGL. */
export async function createLocalFaceDetector(loadModel=readLocalFaceModel) {
  await tf.setBackend('cpu');await tf.ready();
  const detector=await load({runtime:'tfjs',modelType:'full',maxFaces:10,detectorModelUrl:{load:loadModel}});
  return {
    async check(rgba,width,height) {
      if(!(rgba instanceof Uint8ClampedArray) || !Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width<1 || height<1 || width>SWAP_FACE_CHECK_SIDE || height>SWAP_FACE_CHECK_SIDE || rgba.length!==width*height*4)throw unavailable();
      const rgb=new Int32Array(width*height*3);
      for(let pixel=0;pixel<width*height;pixel++){rgb[pixel*3]=rgba[pixel*4];rgb[pixel*3+1]=rgba[pixel*4+1];rgb[pixel*3+2]=rgba[pixel*4+2];}
      const input=tf.tensor3d(rgb,[height,width,3],'int32');
      try {return assessDetectedFaces(await detector.estimateFaces(input,{flipHorizontal:false}),rgba,width,height);}
      finally {input.dispose();}
    },
    dispose(){detector.dispose();}
  };
}
