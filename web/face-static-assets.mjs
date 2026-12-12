// Pinned local face detector. No photographs, credentials or runtime data here.
export const FACE_STATIC_ASSETS=Object.freeze({
 '/multiuser/face/v1/model.json':Object.freeze({name:'model.json',type:'application/json',max:512*1024}),
 '/multiuser/face/v1/group1-shard1of1.bin':Object.freeze({name:'group1-shard1of1.bin',type:'application/octet-stream',max:2*1024*1024}),
 '/multiuser/face/v1/NOTICE.txt':Object.freeze({name:'NOTICE.txt',type:'text/plain; charset=utf-8',max:32*1024})
});

export function faceStaticResponse(request,asset,config) {
 const url=new URL(request.url);
 if(!config||!['GET','HEAD'].includes(request.method)||url.search||asset?.kind!=='public-face-asset'||typeof asset.base64!=='string'||asset.base64.length>Math.ceil(config.max/3)*4)return null;
 let bytes;try{bytes=Uint8Array.from(atob(asset.base64),c=>c.charCodeAt(0));}catch{return null;}
 if(!bytes.length||bytes.length>config.max)return null;
 return new Response(request.method==='HEAD'?null:bytes,{headers:{
  'content-type':config.type,'content-length':String(bytes.length),'cache-control':'public, max-age=3600',
  'x-content-type-options':'nosniff','referrer-policy':'no-referrer','cross-origin-resource-policy':'same-origin',
  'content-security-policy':"default-src 'none'; sandbox"
 }});
}
