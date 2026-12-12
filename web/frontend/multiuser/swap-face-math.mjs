// Keep the measurement and close-up geometry in step with Android SwapFaceGate.
// Detection is local; this is a photo-quality check, not an identity decision.
export const SWAP_FACE_MIN_SHARPNESS = 40;
export const SWAP_FACE_CHECK_SIDE = 1600;
export const SWAP_FACE_SHARPNESS_WIDTH = 96;
export const FULL_FACE_CROP = Object.freeze({x:0,y:0,w:100,h:100});

export function checkedFaceCrop(crop=FULL_FACE_CROP) {
  if (!crop || !['x','y','w','h'].every(key=>Number.isFinite(crop[key]))) throw new TypeError('Ongeldige uitsnede.');
  const {x,y,w,h}=crop;
  if (x<0 || y<0 || w<=0 || h<=0 || x+w>100.000001 || y+h>100.000001) throw new RangeError('Ongeldige uitsnede.');
  return {x,y,w:Math.min(w,100-x),h:Math.min(h,100-y)};
}

export function largestFaceBox(faces,width,height) {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width<1 || height<1) throw new RangeError('Ongeldige foto.');
  let largest=null;
  for (const face of Array.isArray(faces)?faces:[]) {
    const box=face?.box;
    if (!box || ![box.xMin,box.yMin,box.xMax,box.yMax].every(Number.isFinite)) continue;
    const left=Math.max(0,Math.min(width,Math.floor(box.xMin)));
    const top=Math.max(0,Math.min(height,Math.floor(box.yMin)));
    const right=Math.max(0,Math.min(width,Math.ceil(box.xMax)));
    const bottom=Math.max(0,Math.min(height,Math.ceil(box.yMax)));
    // Android asks its detector for a minimum face width of 4% of the image.
    if (right-left<Math.max(3,width*0.04) || bottom-top<3) continue;
    const candidate={left,top,right,bottom,width:right-left,height:bottom-top};
    if (!largest || candidate.width*candidate.height>largest.width*largest.height) largest=candidate;
  }
  return largest;
}

export function laplacianVariance(gray,width,height) {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width<0 || height<0 || gray?.length!==width*height) throw new RangeError('Ongeldige fotopixels.');
  if (width<3 || height<3) return 0;
  let sum=0,squares=0,count=0;
  for (let y=1;y<height-1;y++) for (let x=1;x<width-1;x++) {
    const i=y*width+x,value=gray[i-width]+gray[i+width]+gray[i-1]+gray[i+1]-4*gray[i];
    sum+=value;squares+=value*value;count++;
  }
  const mean=sum/count;
  return Math.max(0,squares/count-mean*mean);
}

/** Bilinear downsampling avoids device-specific canvas sharpening in the score. */
export function faceSharpness(rgba,width,height,box) {
  if (!rgba || rgba.length!==width*height*4 || !box || box.left<0 || box.top<0 || box.right>width || box.bottom>height || box.width<1 || box.height<1) throw new RangeError('Ongeldige fotopixels.');
  const outputWidth=Math.min(box.width,SWAP_FACE_SHARPNESS_WIDTH);
  const outputHeight=Math.max(1,Math.round(box.height*outputWidth/box.width));
  const gray=new Uint8Array(outputWidth*outputHeight);
  for (let y=0;y<outputHeight;y++) for (let x=0;x<outputWidth;x++) {
    const sx=Math.max(0,Math.min(box.width-1,(x+0.5)*box.width/outputWidth-0.5));
    const sy=Math.max(0,Math.min(box.height-1,(y+0.5)*box.height/outputHeight-0.5));
    const x0=Math.floor(sx),y0=Math.floor(sy),x1=Math.min(box.width-1,x0+1),y1=Math.min(box.height-1,y0+1);
    const ax=sx-x0,ay=sy-y0;
    const indices=[((box.top+y0)*width+box.left+x0)*4,((box.top+y0)*width+box.left+x1)*4,((box.top+y1)*width+box.left+x0)*4,((box.top+y1)*width+box.left+x1)*4];
    const channel=c=>Math.round((rgba[indices[0]+c]*(1-ax)+rgba[indices[1]+c]*ax)*(1-ay)+(rgba[indices[2]+c]*(1-ax)+rgba[indices[3]+c]*ax)*ay);
    gray[y*outputWidth+x]=Math.floor((channel(0)*299+channel(1)*587+channel(2)*114)/1000);
  }
  return laplacianVariance(gray,outputWidth,outputHeight);
}

// Move one representable step without adding a visible margin to the crop.
// These values are positive percentages; decreasing zero is never needed.
function adjacentPercent(value,increase) {
  const view=new DataView(new ArrayBuffer(8));
  view.setFloat64(0,value);
  view.setBigUint64(0,view.getBigUint64(0)+(increase?1n:-1n));
  return view.getFloat64(0);
}

function closeUpAxis(pixelStart,pixelSide,sourceSide,minimum,span) {
  const end=Math.min(100,minimum+span);
  let limit=span;
  while (minimum+limit>end) limit=adjacentPercent(limit,false);
  if (!(limit>0)) throw new RangeError('Ongeldige uitsnede.');
  let size=Math.min(limit,pixelSide/sourceSide*100);
  // prepareImage multiplies source * percentage / 100, then floors to even
  // pixels. A rounded 339.99999999999994 must not turn a 340px crop into 338px.
  const evenPixels=Math.floor(pixelSide/2)*2;
  while (sourceSide*size/100<evenPixels && size<limit) size=Math.min(limit,adjacentPercent(size,true));
  let start=Math.max(minimum,Math.min(pixelStart/sourceSide*100,end-size));
  // Bound the exact sum checked by rigMedia.bounds, including at the far edge.
  while (start+size>end) start=Math.max(minimum,adjacentPercent(start,false));
  return {start,size};
}

/** Returns the same percentage coordinates used by rigMedia.prepareImage. */
export function swapFaceCloseUp(bitmapWidth,bitmapHeight,box,sourceWidth,sourceHeight,crop=FULL_FACE_CROP) {
  const selected=checkedFaceCrop(crop);
  if (![bitmapWidth,bitmapHeight,sourceWidth,sourceHeight].every(v=>Number.isFinite(v)&&v>0) || !box || ![box.left,box.top,box.right,box.bottom].every(Number.isFinite)) throw new RangeError('Ongeldige foto.');
  const cropWidth=selected.w*sourceWidth/100,cropHeight=selected.h*sourceHeight/100;
  const minX=selected.x*sourceWidth/100,minY=selected.y*sourceHeight/100;
  const scaleX=cropWidth/bitmapWidth,scaleY=cropHeight/bitmapHeight;
  const faceSide=Math.max((box.right-box.left)*scaleX,(box.bottom-box.top)*scaleY);
  const side=Math.min(Math.max(faceSide*2.2,340),cropWidth,cropHeight);
  const centerX=minX+(box.left+box.right)/2*scaleX;
  const centerY=minY+(box.top+box.bottom)/2*scaleY;
  const horizontal=closeUpAxis(centerX-side/2,side,sourceWidth,selected.x,selected.w);
  const vertical=closeUpAxis(centerY-side*0.45,side,sourceHeight,selected.y,selected.h);
  return {x:horizontal.start,y:vertical.start,w:horizontal.size,h:vertical.size};
}

export function assessDetectedFaces(faces,rgba,width,height) {
  const box=largestFaceBox(faces,width,height);
  if (!box) return {status:'no-face'};
  const sharpness=faceSharpness(rgba,width,height,box);
  return sharpness<SWAP_FACE_MIN_SHARPNESS?{status:'blurry',sharpness}:{status:'usable',sharpness,box};
}
