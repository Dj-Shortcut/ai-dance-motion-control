// Fixed-price products. One shared table for the server, the UI and tests.
// Prices are flat integer euro cents (1 credit cent = 1 paid cent) and are
// never raised by the margin guard: an unprofitable quote is refused instead.
export const PHOTO_STANDARD='photo-standard';
export const PHOTO_PRO='photo-pro';
export const VIDEO_SWAP='video-swap';
export const FIXED_MIN_SECONDS=3;
export const FIXED_PRODUCTS=Object.freeze({
 // "Op je foto", Standaard: the photo moves like the person in the video.
 [PHOTO_STANDARD]:Object.freeze({model:'fal-ai/kling-video/v2.6/pro/motion-control',priceCents:250,maxSeconds:9}),
 // "Op je foto", Pro.
 [PHOTO_PRO]:Object.freeze({model:'fal-ai/kling-video/v3/pro/motion-control',priceCents:500,maxSeconds:10}),
 // "In de video": the person from the photo replaces the subject in the video.
 [VIDEO_SWAP]:Object.freeze({model:'fal-ai/kling-video/o3/standard/video-to-video/edit',priceCents:500,maxSeconds:10})
});
export const FIXED_QUALITIES=Object.freeze(Object.keys(FIXED_PRODUCTS));
export const isFixedQuality=quality=>typeof quality==='string'&&Object.hasOwn(FIXED_PRODUCTS,quality);
export const fixedDurationAllowed=(quality,seconds)=>isFixedQuality(quality)&&Number.isFinite(seconds)&&seconds>=FIXED_MIN_SECONDS&&seconds<=FIXED_PRODUCTS[quality].maxSeconds;
