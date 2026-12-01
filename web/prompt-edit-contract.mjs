// Fal's public commercial editor accepts one reference image and a base video.
// https://fal.ai/models/kling/v4/video-to-video/edit/api
export const PROMPT_EDIT = 'prompt-edit';
export const PROMPT_EDIT_MODEL = 'kling/v4/video-to-video/edit';
export const PROMPT_EDIT_QUEUE = 'kling/v4';
export const PROMPT_EDIT_CONTRACT = 'kling-v4-prompt-edit-1080p-sdr-v1';
export const PROMPT_EDIT_CONFIG_PATH = '/api/video-config?promptEdit=1';

export function promptEditEnabled(env) {
  return env.RIG_PROMPT_EDIT_ENABLED === 'yes' &&
    /^[1-9][0-9]*$/.test(env.RIG_PRICE_EDIT ?? '') && Number(env.RIG_PRICE_EDIT) <= 250;
}

export function validPromptEditVideo(video) {
  if (!video || video.durationVerified !== true) return false;
  const {width, height, durationSeconds, fps} = video;
  const ratio = width / height;
  return Number.isInteger(width) && width >= 700 && width <= 4553 &&
    Number.isInteger(height) && height >= 700 && height <= 4553 &&
    ratio >= 0.40 && ratio <= 2.50 &&
    Number.isFinite(durationSeconds) && durationSeconds >= 3 && durationSeconds <= 30 &&
    Number.isFinite(fps) && fps >= 23.9 && fps <= 60.05;
}

export function promptEditInstruction(text) {
  return 'The supplied photo is @Image1. The supplied video is @Video1.\n' + text;
}

// The catalog API has one generic unit price for all resolutions. The published
// 1080p SDR schedule charges $0.141 per input plus output second, with a
// minimum of twice the output. We request exactly ceil(source duration) output
// seconds, so this minimum covers both. Review any change in the catalog entry.
// https://fal.ai/models/kling/v4/video-to-video/edit
export const PROMPT_EDIT_CATALOG_USD = 0.157;
export const PROMPT_EDIT_USD_MICROS_PER_SECOND = 282000;
