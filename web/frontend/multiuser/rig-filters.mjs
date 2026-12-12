// Public ready-made clips shared with the Android app. Personal media and RIG
// account headers never enter this transport. The Site exposes the fixed public
// origin through /rig-filters/ because that origin does not offer browser CORS.
export const FILTER_ORIGIN = 'https://rig-filters.shortcut-computerguy.workers.dev';
export const FILTER_BASE = '/rig-filters/';
export const MAX_CATALOG_BYTES = 256 * 1024;
export const MAX_POSTER_BYTES = 1024 * 1024;
export const MAX_CLIP_BYTES = 16 * 1024 * 1024;
export const FILTER_CATALOG_CACHE_KEY = 'rig-public-filters:v1';

const ID = /^[a-z0-9]{1,24}$/;
const VIDEO = /^clips\/[a-z0-9]{1,24}-[a-f0-9]{12}\.mp4$/;
const POSTER = /^posters\/[a-z0-9]{1,24}-[a-f0-9]{12}\.jpg$/;
const DIGEST = /^[a-f0-9]{64}$/;
const SOURCE = /^https:\/\/www\.pexels\.com\/video\/[a-z0-9-]{1,160}\/$/;
const encoder = new TextEncoder();

export class RigFilterError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'RigFilterError';
    this.code = code;
  }
}

const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const cleanText = (value, max) => typeof value === 'string' && value.trim().length >= 1 && value.trim().length <= max ? value.trim() : null;

/** Invalid or unattributed entries disappear without breaking the other clips. */
export function validateFilter(value) {
  if (!record(value) || !record(value.name)) return null;
  const name = {};
  for (const language of ['nl', 'en', 'fr']) {
    const text = cleanText(value.name[language], 40);
    if (text) name[language] = text;
  }
  const maker = cleanText(value.maker, 60);
  if (!name.en || typeof value.id !== 'string' || !ID.test(value.id) ||
      !Number.isInteger(value.seconds) || value.seconds < 3 || value.seconds > 30 ||
      typeof value.video !== 'string' || !VIDEO.test(value.video) ||
      typeof value.poster !== 'string' || !POSTER.test(value.poster) ||
      !Number.isSafeInteger(value.bytes) || value.bytes < 1 || value.bytes > MAX_CLIP_BYTES ||
      typeof value.sha256 !== 'string' || !DIGEST.test(value.sha256) ||
      !maker || typeof value.source !== 'string' || !SOURCE.test(value.source)) return null;
  // Android treats modes other than "video" as a normal motion clip.
  return Object.freeze({
    id: value.id, name: Object.freeze(name), seconds: value.seconds,
    mode: value.mode === 'video' ? 'video' : 'any', bestInVideo: value.mode === 'video',
    video: value.video, poster: value.poster, bytes: value.bytes,
    sha256: value.sha256, maker, source: value.source,
  });
}

/** Parse a public catalog or a previously saved, still untrusted catalog. */
export function parseFilterCatalog(value) {
  if (typeof value === 'string') {
    if (encoder.encode(value).byteLength > MAX_CATALOG_BYTES) {
      throw new RigFilterError('too_large', 'De lijst met filters is te groot.');
    }
    try { value = JSON.parse(value); }
    catch { throw new RigFilterError('invalid_catalog', 'De lijst met filters kan niet worden gelezen.'); }
  }
  if (!record(value) || !Array.isArray(value.filters)) return [];
  const seen = new Set(), filters = [];
  for (const entry of value.filters) {
    const filter = validateFilter(entry);
    if (!filter || seen.has(filter.id)) continue;
    seen.add(filter.id);
    filters.push(filter);
  }
  return filters;
}

export function filterName(filter, language = 'nl') {
  const code = String(language).toLowerCase().split(/[-_]/, 1)[0];
  return filter?.name?.[code] || filter?.name?.en || '';
}

/** Also usable by the fixed-origin Site proxy; never accepts a URL or query. */
export function filterAssetPolicy(path) {
  if (path === 'filters.json') return {kind: 'catalog', maxBytes: MAX_CATALOG_BYTES, contentType: 'application/json; charset=utf-8'};
  if (typeof path === 'string' && VIDEO.test(path)) return {kind: 'clip', maxBytes: MAX_CLIP_BYTES, contentType: 'video/mp4'};
  if (typeof path === 'string' && POSTER.test(path)) return {kind: 'poster', maxBytes: MAX_POSTER_BYTES, contentType: 'image/jpeg'};
  return null;
}

function assetUrl(path, base) {
  if (!filterAssetPolicy(path)) throw new RigFilterError('invalid_filter', 'Deze filter kan niet worden geopend.');
  // A caller may use the public origin when CORS is provided later. It cannot
  // accidentally send a clip request or the current page referrer elsewhere.
  if (![FILTER_BASE, FILTER_ORIGIN, FILTER_ORIGIN + '/'].includes(base)) {
    throw new RigFilterError('invalid_base', 'De filterbron is niet beschikbaar.');
  }
  return base.replace(/\/$/, '') + '/' + path;
}

function throwIfAborted(signal) {
  if (signal?.aborted) throw signal.reason || new DOMException('Aborted', 'AbortError');
}

async function fetchBytes(path, maxBytes, {base = FILTER_BASE, fetchImpl = globalThis.fetch, signal} = {}) {
  throwIfAborted(signal);
  const url = assetUrl(path, base);
  const controller = new AbortController();
  const abort = () => controller.abort(signal.reason);
  signal?.addEventListener('abort', abort, {once: true});
  const timer = setTimeout(() => controller.abort(new DOMException('Filter request timed out', 'TimeoutError')), path.startsWith('clips/') ? 90000 : 30000);
  let response;
  let reader;
  let complete = false;
  try {
    response = await fetchImpl(url, {
      method: 'GET', credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer',
      signal: controller.signal,
    });
    throwIfAborted(controller.signal);
    if (response.status !== 200 || response.redirected || !response.body || ['opaque', 'opaqueredirect'].includes(response.type)) {
      throw new RigFilterError('unavailable', 'Deze filter is tijdelijk niet beschikbaar.');
    }
    const declared = response.headers.get('content-length');
    if (declared !== null && (!/^\d+$/.test(declared) || !Number.isSafeInteger(Number(declared)) || Number(declared) > maxBytes)) {
      throw new RigFilterError('too_large', 'Het filterbestand is te groot.');
    }
    reader = response.body.getReader();
    const chunks = [];
    let length = 0;
    while (true) {
      throwIfAborted(controller.signal);
      const {done, value} = await reader.read();
      throwIfAborted(controller.signal);
      if (done) break;
      length += value.byteLength;
      if (length > maxBytes) throw new RigFilterError('too_large', 'Het filterbestand is te groot.');
      chunks.push(value);
    }
    if (!length) throw new RigFilterError('unavailable', 'Deze filter is tijdelijk niet beschikbaar.');
    complete = true;
    const bytes = new Uint8Array(length);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    return bytes;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
    if (reader) {
      if (!complete) { try { await reader.cancel(); } catch {} }
      reader.releaseLock();
    } else if (response?.body) { try { await response.body.cancel(); } catch {} }
  }
}

function browserStorage() {
  try { return globalThis.localStorage; } catch { return null; }
}

function cachedCatalog(storage) {
  try {
    const text = storage?.getItem(FILTER_CATALOG_CACHE_KEY);
    return typeof text === 'string' ? parseFilterCatalog(text) : [];
  } catch { return []; }
}

/** Cached data is public catalog metadata only; no account or personal media. */
export async function loadFilterCatalog(options = {}) {
  const storage = options.storage === undefined ? browserStorage() : options.storage;
  try {
    const bytes = await fetchBytes('filters.json', MAX_CATALOG_BYTES, options);
    let text;
    try { text = new TextDecoder('utf-8', {fatal: true}).decode(bytes); }
    catch { throw new RigFilterError('invalid_catalog', 'De lijst met filters kan niet worden gelezen.'); }
    const filters = parseFilterCatalog(text);
    if (!filters.length) throw new RigFilterError('invalid_catalog', 'Er zijn momenteel geen filters beschikbaar.');
    try { storage?.setItem(FILTER_CATALOG_CACHE_KEY, JSON.stringify({version: 1, filters})); } catch {}
    return filters;
  } catch (error) {
    throwIfAborted(options.signal);
    const filters = cachedCatalog(storage);
    if (filters.length) return filters;
    throw error;
  }
}

function checkedFilter(filter) {
  const valid = validateFilter(filter);
  if (!valid) throw new RigFilterError('invalid_filter', 'Deze filter kan niet worden geopend.');
  return valid;
}

export async function loadFilterPoster(filter, options = {}) {
  const valid = checkedFilter(filter);
  const bytes = await fetchBytes(valid.poster, MAX_POSTER_BYTES, options);
  if (bytes.length < 3 || bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) {
    throw new RigFilterError('invalid_image', 'De voorbeeldfoto kan niet worden geopend.');
  }
  return new Blob([bytes], {type: 'image/jpeg'});
}

/** Only the verified original clip is made available to preview or selection. */
export async function loadFilterClip(filter, options = {}) {
  const valid = checkedFilter(filter);
  const bytes = await fetchBytes(valid.video, valid.bytes, options);
  if (bytes.length !== valid.bytes) throw new RigFilterError('integrity', 'De filtervideo is niet volledig aangekomen. Probeer opnieuw.');
  if (!globalThis.crypto?.subtle) throw new RigFilterError('verification_unavailable', 'De filtervideo kan in deze browser niet worden gecontroleerd.');
  const digest = new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', bytes));
  throwIfAborted(options.signal);
  const hex = Array.from(digest, value => value.toString(16).padStart(2, '0')).join('');
  if (hex !== valid.sha256) throw new RigFilterError('integrity', 'De filtervideo komt niet overeen. Probeer opnieuw.');
  return new File([bytes], valid.id + '.mp4', {type: 'video/mp4'});
}
