import {createLocalFaceDetector} from './swap-face-runtime.mjs';

let modelPromise=null,chain=Promise.resolve();
const cancelled=new Set();
const pending=new Set();
function detector(){
  if(!modelPromise)modelPromise=createLocalFaceDetector().catch(error=>{modelPromise=null;throw error;});
  return modelPromise;
}
self.addEventListener('message',({data})=>{
  if(!Number.isSafeInteger(data?.id))return;
  if(data.type==='cancel'){if(pending.has(data.id))cancelled.add(data.id);return;}
  if(data.type!=='check')return;
  if(pending.has(data.id))return;
  pending.add(data.id);
  chain=chain.then(async()=>{
    try {
      if(cancelled.has(data.id))return;
      const model=await detector();
      if(cancelled.has(data.id))return;
      const result=await model.check(new Uint8ClampedArray(data.pixels),data.width,data.height);
      if(!cancelled.has(data.id))self.postMessage({id:data.id,result});
    }catch{if(!cancelled.has(data.id)){try{self.postMessage({id:data.id,error:true});}catch{}}}
    finally{cancelled.delete(data.id);pending.delete(data.id);}
  });
});
