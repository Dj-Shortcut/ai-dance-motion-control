import {checkedFaceCrop,FULL_FACE_CROP,SWAP_FACE_CHECK_SIDE,swapFaceCloseUp} from './swap-face-math.mjs';
export {SWAP_FACE_MIN_SHARPNESS} from './swap-face-math.mjs';

export const SWAP_FACE_WORKER_URL='/multiuser/swap-face-worker.js';
const failure=()=>Error('De foto kon niet worden gecontroleerd. Probeer opnieuw.');
function cancelled(){return new DOMException('Fotocontrole geannuleerd.','AbortError');}
function checkCancelled(signal){if(signal?.aborted)throw cancelled();}

/** Owns a Worker and its request lifecycle; invalidated results cannot be reused. */
export function createFaceCheckTransport(WorkerClass=Worker) {
  let worker=null,sequence=0;
  const pending=new Map();
  const finish=(id,error,value)=>{
    const task=pending.get(id);if(!task)return;
    pending.delete(id);clearTimeout(task.timer);task.signal?.removeEventListener('abort',task.abort);
    if(error)task.reject(error);else task.resolve(value);
  };
  function dispose(){
    worker?.terminate();worker=null;
    for(const id of pending.keys())finish(id,failure());
  }
  function connect(){
    if(worker)return worker;
    const active=new WorkerClass(SWAP_FACE_WORKER_URL);worker=active;
    active.addEventListener('message',({data})=>{
      if(worker!==active)return;
      if(!Number.isSafeInteger(data?.id)||!pending.has(data.id))return;
      const result=data.result;
      if(data.error || !result || !['usable','no-face','blurry'].includes(result.status))finish(data.id,failure());
      else finish(data.id,null,result);
    });
    const failed=()=>{if(worker===active)dispose();};
    active.addEventListener('error',failed);active.addEventListener('messageerror',failed);
    return worker;
  }
  return {
    run({pixels,width,height},signal){
      checkCancelled(signal);
      const target=connect(),id=++sequence;
      return new Promise((resolve,reject)=>{
        const abort=()=>{finish(id,cancelled());try{target.postMessage({type:'cancel',id});}catch{}};
        const timer=setTimeout(()=>{dispose();},60000);
        pending.set(id,{resolve,reject,signal,abort,timer});signal?.addEventListener('abort',abort,{once:true});
        try {target.postMessage({type:'check',id,width,height,pixels:pixels.buffer},[pixels.buffer]);}
        catch {finish(id,failure());}
        if(signal?.aborted)abort();
      });
    },
    dispose
  };
}

let transport=null;
export function disposeSwapFaceChecker(){transport?.dispose();transport=null;}

async function decodePhoto(file,signal) {
  const mime=typeof file?.type==='string'?file.type.split(';',1)[0].trim().toLowerCase():'';
  if(!['image/jpeg','image/png','image/webp'].includes(mime))throw Error('Kies een JPG-, PNG- of WebP-afbeelding.');
  checkCancelled(signal);
  const image=new Image(),url=URL.createObjectURL(new Blob([file],{type:mime}));
  const cleanup=()=>{image.onload=null;image.onerror=null;image.src='';URL.revokeObjectURL(url);};
  try{
    await new Promise((resolve,reject)=>{
      const finish=error=>{clearTimeout(timer);image.onload=null;image.onerror=null;signal?.removeEventListener('abort',abort);if(error)reject(error);else resolve();};
      const abort=()=>finish(cancelled());
      const timer=setTimeout(()=>finish(failure()),30000);
      image.onload=()=>finish();image.onerror=()=>finish(Error('Deze foto kan niet worden geopend in je browser.'));
      signal?.addEventListener('abort',abort,{once:true});image.src=url;
      if(signal?.aborted)abort();
    });
    checkCancelled(signal);
    if(!image.naturalWidth||!image.naturalHeight)throw failure();
    return {image,cleanup};
  }catch(error){cleanup();throw error;}
}

/**
 * Check the selected upright crop before uploads, quotes or payment.
 * Photo pixels are only transferred to a local Worker. Static detector/model
 * downloads come from this same Site; no photo, face or account is sent out.
 * Input/closeUp coordinates use percentages {x,y,w,h}, as rigMedia does.
 */
export async function checkSwapFace({file,crop=FULL_FACE_CROP,signal}={}) {
  const selected=checkedFaceCrop(crop);checkCancelled(signal);
  const {image,cleanup}=await decodePhoto(file,signal);
  let canvas;
  try{
    const width=image.naturalWidth,height=image.naturalHeight;
    const sourceWidth=width*selected.w/100,sourceHeight=height*selected.h/100;
    const scale=Math.min(1,SWAP_FACE_CHECK_SIDE/Math.max(sourceWidth,sourceHeight));
    canvas=document.createElement('canvas');canvas.width=Math.max(1,Math.round(sourceWidth*scale));canvas.height=Math.max(1,Math.round(sourceHeight*scale));
    const context=canvas.getContext('2d',{willReadFrequently:true});if(!context)throw failure();
    context.fillStyle='#fff';context.fillRect(0,0,canvas.width,canvas.height);
    context.drawImage(image,width*selected.x/100,height*selected.y/100,sourceWidth,sourceHeight,0,0,canvas.width,canvas.height);
    const pixels=context.getImageData(0,0,canvas.width,canvas.height).data;
    checkCancelled(signal);if(!transport)transport=createFaceCheckTransport();
    const result=await transport.run({pixels,width:canvas.width,height:canvas.height},signal);checkCancelled(signal);
    if(result.status==='usable'){
      if(!Number.isFinite(result.sharpness)||!result.box)throw failure();
      return {status:result.status,sharpness:result.sharpness,closeUp:swapFaceCloseUp(canvas.width,canvas.height,result.box,width,height,selected),width,height};
    }
    return {status:result.status,...(Number.isFinite(result.sharpness)?{sharpness:result.sharpness}:{}),width,height};
  }finally{cleanup();if(canvas){canvas.width=1;canvas.height=1;}}
}
