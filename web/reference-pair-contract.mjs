// https://fal.ai/models/kling/v4/reference-to-video/api
// https://fal.ai/models/kling/v4/reference-to-video (1080p, SDR)
export const REFERENCE_PAIR = 'reference-pair';
export const REFERENCE_PAIR_MODEL = 'kling/v4/reference-to-video';
export const REFERENCE_PAIR_QUEUE = 'kling/v4';
export const REFERENCE_PAIR_CONTRACT = 'kling-v4-reference-pair-1080p-sdr-v1';
export const REFERENCE_PAIR_CONFIG_PATH = '/api/video-config?referencePair=1';
export const REFERENCE_PAIR_CATALOG_USD = 0.157;

export function referencePairEnabled(env) {
  return env.RIG_REFERENCE_PAIR_ENABLED === 'yes' &&
    /^[1-9][0-9]*$/.test(env.RIG_PRICE_EDIT ?? '') && Number(env.RIG_PRICE_EDIT) <= 250;
}

export function validReferencePairDuration(seconds) {
  return Number.isInteger(seconds) && seconds >= 3 && seconds <= 30;
}

export function validReferencePairMedia(sources) {
  if (!Array.isArray(sources) || sources.length !== 2) return false;
  let videoSeconds = 0;
  for (const source of sources) {
    if (source?.kind === 'image') continue;
    if (source?.kind !== 'video' || source.durationVerified !== true ||
        !Number.isFinite(source.durationSeconds) || source.durationSeconds < 3 || source.durationSeconds > 30) return false;
    videoSeconds += source.durationSeconds;
  }
  return videoSeconds <= 30;
}

export function referencePairEstimateUsdMicros(preflight, outputSeconds, sources) {
  if (preflight?.provider !== 'fal' || preflight.currency !== 'USD' ||
      preflight.unit !== 'second' || preflight.billingContracts?.[REFERENCE_PAIR] !== REFERENCE_PAIR_CONTRACT ||
      !validReferencePairDuration(outputSeconds) || !validReferencePairMedia(sources)) {
    throw Error('Reference pair pricing unavailable');
  }
  const inputSeconds = sources.reduce((sum, source) => sum + (source.kind === 'video' ? source.durationSeconds : 0), 0);
  if (inputSeconds === 0) return outputSeconds * 235000;
  return Math.ceil(Math.max(inputSeconds + outputSeconds, outputSeconds * 2) * 141000);
}

export function buildReferencePairPayload({sources, prompt, durationSeconds}) {
  if (!Array.isArray(sources) || sources.length !== 2 || typeof prompt !== 'string' || !prompt.trim() ||
      prompt.length > 1900 || !validReferencePairDuration(durationSeconds)) throw Error('Invalid reference pair');
  const images = [];
  const videos = [];
  const labels = sources.map((source, i) => {
    if (!source || typeof source.url !== 'string' || !source.url || !['video', 'image'].includes(source.kind)) throw Error('Invalid reference source');
    const urls = source.kind === 'image' ? images : videos;
    urls.push(source.url);
    const ref = (source.kind === 'image' ? '@Image' : '@Video') + urls.length;
    return 'Source ' + (i === 0 ? 'A (first)' : 'B (second)') + ' = ' + ref;
  });
  return {
    prompt: labels.join('\n') + '\n' + prompt,
    ...(images.length ? {image_urls: images} : {}),
    ...(videos.length ? {video_urls: videos} : {}),
    duration: durationSeconds, resolution: '1080p', hdr: false, aspect_ratio: 'auto',
  };
}
