import {
  REFERENCE_PAIR, REFERENCE_PAIR_MODEL, REFERENCE_PAIR_QUEUE, REFERENCE_PAIR_CONTRACT,
  REFERENCE_PAIR_CATALOG_USD, buildReferencePairPayload, referencePairEstimateUsdMicros,
  validReferencePairDuration, validReferencePairMedia,
} from './reference-pair-contract.mjs';

export const REFERENCE_MODEL_IDS = Object.freeze({
  kling4: REFERENCE_PAIR_MODEL,
  seedance25: 'bytedance/seedance-2.5/reference-to-video',
  klingMotion: 'fal-ai/kling-video/v2.6/pro/motion-control',
  dreamActor: 'fal-ai/bytedance/dreamactor/v2',
});
const {kling4, seedance25, klingMotion, dreamActor} = REFERENCE_MODEL_IDS;

// Queue status/results use the model owner + application alias, not the inference subpath.
// https://github.com/fal-ai/fal-js/blob/main/libs/client/src/queue.ts
const models = new Map([
  [kling4, [REFERENCE_PAIR_QUEUE, REFERENCE_PAIR_CONTRACT, 'Kling 4']],
  [seedance25, ['bytedance/seedance-2.5', 'seedance-2.5-pair-1080p-reference-v1', 'Seedance 2.5']],
  [klingMotion, ['fal-ai/kling-video', 'kling-2.6-pro-video-motion-pair-v1', 'Kling 2.6 Pro Motion Control']],
  [dreamActor, ['fal-ai/bytedance', 'dreamactor-v2-motion-pair-trim-v1', 'DreamActor v2']],
].map(([model, [queue, contract, label]]) => [model, Object.freeze({model, queue, contract, label})]));

export function referenceAdapter(model) {
  return models.get(model);
}

function validSize(source, maxBytes) {
  return Number.isSafeInteger(source.size) && source.size > 0 && source.size <= maxBytes;
}

function seedanceAccepts(source) {
  const {width, height, fps, mime} = source;
  const dimensionsOK = [width, height].every(n => Number.isInteger(n) && n >= 300 && n <= 6000);
  if (!dimensionsOK || width / height < 0.4 || width / height > 2.5) return false;
  if (source.kind === 'image') return ['image/jpeg', 'image/png', 'image/webp'].includes(mime) && validSize(source, 30_000_000 - 1);
  return ['video/mp4', 'video/quicktime'].includes(mime) && validSize(source, 200_000_000) &&
    Number.isFinite(fps) && fps >= 24 && fps <= 60 && width * height >= 407696 && width * height <= 8847360;
}

function dreamActorAccepts(image, video) {
  return ['image/jpeg', 'image/png'].includes(image.mime) && validSize(image, 4_700_000) &&
    [image.width, image.height].every(n => Number.isInteger(n) && n >= 480) &&
    ['video/mp4', 'video/quicktime', 'video/webm'].includes(video.mime) &&
    [video.width, video.height].every(n => Number.isInteger(n) && n >= 200) &&
    Math.max(video.width, video.height) <= 2048 && Math.min(video.width, video.height) <= 1440;
}

// https://kling.ai/document-api/api/video/motion-control/2-6
function klingMotionAccepts(image, video) {
  const ratio = image.width / image.height;
  return ['image/jpeg', 'image/png'].includes(image.mime) && validSize(image, 50_000_000) &&
    [image.width, image.height].every(n => Number.isInteger(n) && n >= 300) && ratio >= 0.4 && ratio <= 2.5 &&
    ['video/mp4', 'video/quicktime'].includes(video.mime) && validSize(video, 100_000_000) &&
    [video.width, video.height].every(n => Number.isInteger(n) && n >= 340 && n <= 3850);
}

export function referenceModelAccepts(model, {sources, durationSeconds} = {}) {
  if (!validReferencePairDuration(durationSeconds) || !validReferencePairMedia(sources)) return false;
  if (model === kling4) return true;
  if (model === seedance25) return durationSeconds >= 4 && sources.every(seedanceAccepts);
  const image = sources.find(s => s.kind === 'image');
  const video = sources.find(s => s.kind === 'video');
  // Motion endpoints take the driving clip's duration. A clip shortened to the
  // selected preview may be up to one video frame short due to encoder timing.
  // Never send a longer clip or a materially different duration.
  if (!image || !video || video.durationSeconds > durationSeconds) return false;
  const frameSeconds = Number.isFinite(video.fps) && video.fps >= 1 ? 1 / video.fps : 0;
  if (durationSeconds - video.durationSeconds > Math.min(frameSeconds, 1 / 24)) return false;
  if (model === dreamActor) return dreamActorAccepts(image, video);
  return model === klingMotion && klingMotionAccepts(image, video);
}

// These are the exact public Fal catalog rows, checked 2026-11-28. For
// tiered families the generic rate alone does not identify the 1080p cost.
export function referenceBilling(model, row) {
  const adapter = referenceAdapter(model);
  if (!adapter || row?.endpoint_id !== model || row.currency !== 'USD' ||
      !Number.isFinite(row.unit_price) || row.unit_price <= 0 || row.unit_price > 1000) {
    throw Error('Reference pair billing unavailable');
  }
  if (model === seedance25) {
    if (row.unit !== '1000 tokens' || row.unit_price !== 0.0214) throw Error('Seedance billing unavailable');
  } else {
    if (!['second', 'seconds'].includes(row.unit)) throw Error('Reference pair billing unavailable');
    if (model === kling4 && row.unit_price !== REFERENCE_PAIR_CATALOG_USD) throw Error('Kling billing unavailable');
  }
  return adapter.contract;
}

// Fal quotes $0.0234/1k tokens for 1080p, $0.0140 with video and charges
// input + output duration. Its approximate 16:9 ceiling is $1.164/s.
// The six 1080p output shapes reach at most 2206x946 pixels (24fps).
// Budget 50,000 tokens/s, rounding above both the largest shape and Fal's
// published approximation. BytePlus' full 1080p minimum-consumption table
// lists the minimum input seconds for each supported output from 4s to 30s:
// 3,4,4,5,6,6,...,20,20. This is ceil(2 * outputSeconds / 3). Use that
// floor with Fal's USD rates; do not convert BytePlus points into a price.
// https://docs.byteplus.com/en/docs/dramagic/ResourcePackages
// https://fal.ai/models/bytedance/seedance-2.5/reference-to-video/llms.txt
// https://docs.byteplus.com/en/docs/ModelArk/seedance-2-5
// https://docs.byteplus.com/en/docs/modelark/model-pricing
function estimateSeedance(durationSeconds, sources) {
  const inputSeconds = sources.reduce((sum, source) => sum + (source.kind === 'video' ? source.durationSeconds : 0), 0);
  const minimumInput = Math.ceil(2 * durationSeconds / 3);
  const chargedSeconds = inputSeconds ? durationSeconds + Math.max(inputSeconds, minimumInput) : durationSeconds;
  const perThousandMicros = inputSeconds ? 14000 : 23400;
  return Math.ceil(50 * chargedSeconds * perThousandMicros);
}

export function estimateReferenceModel(model, preflight, durationSeconds, sources) {
  const adapter = referenceAdapter(model);
  if (!adapter || preflight?.provider !== 'fal' || preflight.currency !== 'USD' || preflight.unit !== 'second' ||
      preflight.billingContracts?.[REFERENCE_PAIR] !== adapter.contract ||
      !referenceModelAccepts(model, {sources, durationSeconds})) throw Error('Reference pair pricing unavailable');
  if (model === kling4) return referencePairEstimateUsdMicros(preflight, durationSeconds, sources);
  if (model === seedance25) return estimateSeedance(durationSeconds, sources);
  const rate = preflight.prices?.[REFERENCE_PAIR];
  if (!Number.isFinite(rate) || rate <= 0 || rate > 1000) throw Error('Motion billing unavailable');
  // DreamActor generates an introductory transition which is cropped from the
  // deliverable. Include that extra second in the spending estimate.
  const budgetSeconds = model === dreamActor ? durationSeconds + 1 : durationSeconds;
  const nanoDollars = Math.round(rate * 1e9);
  if (!nanoDollars || nanoDollars / 1e9 !== rate) throw Error('Unsupported price precision');
  return Math.ceil(budgetSeconds * nanoDollars / 1000);
}

export function buildSelectedReferencePayload(model, {sources, prompt, durationSeconds}) {
  // One shared typed-source mapping ensures A and B are preserved in all combinations.
  const typed = buildReferencePairPayload({sources, prompt, durationSeconds});
  if (model === kling4) return typed;
  if (!referenceModelAccepts(model, {sources, durationSeconds})) throw Error('Incompatible reference sources');
  if (model === seedance25) {
    // "editing"/"auto" can override the billed duration. The reference task accepts
    // the quoted duration and follows the customer's prompt for each reference.
    return {
      prompt: typed.prompt, ...(typed.image_urls && {image_urls: typed.image_urls}),
      ...(typed.video_urls && {video_urls: typed.video_urls}),
      task: 'reference', duration: String(durationSeconds), resolution: '1080p',
      aspect_ratio: 'auto', bitrate_mode: 'high', codec: 'H264', output_format: 'mp4',
    };
  }
  const image_url = typed.image_urls[0];
  const video_url = typed.video_urls[0];
  if (model === klingMotion) return {prompt, image_url, video_url, character_orientation: 'video', keep_original_sound: true};
  // The selector admits DreamActor only for pure motion transfer. This API
  // accepts no text prompt and cannot apply arbitrary further instructions.
  return {image_url, video_url, trim_first_second: true};
}
