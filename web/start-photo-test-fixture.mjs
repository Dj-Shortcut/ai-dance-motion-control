import encodeJpeg from 'jpeg-js/lib/encoder.js';

// An opaque grey square for the normal edit flow. Other sizes exercise the pixel limit.
export function makeStartPhotoJpeg(width=16,height=16) {
 const pixels=new Uint8Array(width*height*4).fill(160);
 for (let i=3;i<pixels.length;i+=4) pixels[i]=255;
 return new Uint8Array(encodeJpeg({data:pixels,width,height},80).data);
}
