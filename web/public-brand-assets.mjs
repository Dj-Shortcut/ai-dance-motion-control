export const EXAMPLE_ASSETS=Object.freeze({
 // Two fixed example videos for the start screen. Versioned names, so immutable.
 '/examples/rig-voorbeeld-op-je-foto-v1.mp4':{type:'video/mp4',cache:'public, max-age=31536000, immutable',range:true},
 '/examples/rig-voorbeeld-op-je-foto-v1.jpg':{type:'image/jpeg',cache:'public, max-age=31536000, immutable'},
 '/examples/rig-voorbeeld-in-de-video-v1.mp4':{type:'video/mp4',cache:'public, max-age=31536000, immutable',range:true},
 '/examples/rig-voorbeeld-in-de-video-v1.jpg':{type:'image/jpeg',cache:'public, max-age=31536000, immutable'}
});
export const PUBLIC_BRAND_ASSETS=Object.freeze({
 '/favicon.ico':{type:'image/x-icon',cache:'public, max-age=3600'},
 '/favicon.svg':{type:'image/svg+xml',cache:'public, max-age=3600'},
 '/apple-touch-icon.png':{type:'image/png',cache:'public, max-age=3600'},
 '/social/rig-share-v1.png':{type:'image/png',cache:'public, max-age=31536000, immutable'},
 ...EXAMPLE_ASSETS
});
// Safari only plays video that answers single byte-range requests.
function byteRange(header,size){
 const match=/^bytes=(\d*)-(\d*)$/.exec(header??'');if(!match||(match[1]===''&&match[2]===''))return null;
 let start,end;
 if(match[1]===''){const suffix=Number(match[2]);if(!suffix)return false;start=Math.max(0,size-suffix);end=size-1}
 else{start=Number(match[1]);end=match[2]===''?size-1:Math.min(Number(match[2]),size-1)}
 return start<=end&&start<size?{start,end}:false;
}

export function publicBrandResponse(req,asset,config,cacheControl=config.cache){
 if(!['GET','HEAD'].includes(req.method)||new URL(req.url).search)return null;
 if(asset?.kind!=='public-brand-asset'||typeof asset.base64!=='string')return null;
 let bytes;try{bytes=Uint8Array.from(atob(asset.base64),char=>char.charCodeAt(0))}catch{return null}
 if(!bytes.byteLength)return null;
 const headers={'content-type':config.type,'content-length':String(bytes.byteLength),'cache-control':cacheControl,'x-content-type-options':'nosniff','referrer-policy':'no-referrer','content-security-policy':"default-src 'none'; style-src 'unsafe-inline'; sandbox"};
 if(config.range){
  headers['accept-ranges']='bytes';
  const range=byteRange(req.headers.get('range'),bytes.byteLength);
  if(range===false)return new Response(null,{status:416,headers:{...headers,'content-length':'0','content-range':`bytes */${bytes.byteLength}`}});
  if(range){
   const part=bytes.subarray(range.start,range.end+1);
   return new Response(req.method==='HEAD'?null:part,{status:206,headers:{...headers,'content-length':String(part.byteLength),'content-range':`bytes ${range.start}-${range.end}/${bytes.byteLength}`}});
  }
 }
 return new Response(req.method==='HEAD'?null:bytes,{headers});
}
