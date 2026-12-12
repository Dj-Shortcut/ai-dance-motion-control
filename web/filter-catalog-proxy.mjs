// Public filter media comes from one fixed host. This route never forwards a
// signed-in request, account headers, cookies, query parameters or redirects.
import {FILTER_BASE as PREFIX, FILTER_ORIGIN as ORIGIN, filterAssetPolicy} from './frontend/multiuser/rig-filters.mjs';

const safeHeaders = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'content-security-policy': "default-src 'none'; sandbox",
};

function refused(status, extra = {}) {
  return new Response('Deze filter is tijdelijk niet beschikbaar.', {
    status,
    headers: {...safeHeaders, 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', ...extra},
  });
}

function rule(path) {
  const policy = filterAssetPolicy(path);
  return policy && {...policy, type: policy.contentType.split(';', 1)[0], cache: policy.kind === 'catalog' ? 'public, max-age=300' : 'public, max-age=31536000, immutable'};
}

async function discard(response) {
  try { await response?.body?.cancel(); } catch { /* Rejected content is never exposed. */ }
}

async function boundedBody(response, maxBytes, signal) {
  const rawLength = response.headers.get('content-length');
  const declared = rawLength === null ? null : Number(rawLength);
  if (rawLength !== null && (!/^\d+$/.test(rawLength) || !Number.isSafeInteger(declared) || declared < 1 || declared > maxBytes)) {
    await discard(response);
    throw Error('Filter size refused');
  }
  if (!response.body) throw Error('Filter body missing');
  const reader = response.body.getReader(), chunks = [];
  let total = 0;
  const abort = () => { void reader.cancel().catch(() => {}); };
  signal.addEventListener('abort', abort, {once: true});
  try {
    for (;;) {
      if (signal.aborted) throw Error('Filter request interrupted');
      const {value, done} = await reader.read();
      if (signal.aborted) throw Error('Filter request interrupted');
      if (done) break;
      if (!(value instanceof Uint8Array) || total + value.byteLength > maxBytes) throw Error('Filter size refused');
      total += value.byteLength;
      chunks.push(value);
    }
    if (total < 1 || declared !== null && total !== declared) throw Error('Filter size mismatch');
    const bytes = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    return bytes;
  } catch (error) {
    try { await reader.cancel(); } catch { /* No partial response is returned. */ }
    throw error;
  } finally {
    signal.removeEventListener('abort', abort);
    reader.releaseLock();
  }
}

export async function handleFilterCatalogRequest(req, {fetchImpl = fetch} = {}) {
  const url = new URL(req.url);
  // Inspect the original path too when the runtime retains it: URL parsing
  // normalizes dot segments and backslashes, which must not widen this route.
  const rawPath = /^https?:\/\/[^/?#]*(\/[^?#]*)?/i.exec(req.url)?.[1] || '/';
  const scoped = path => path === '/rig-filters' || path.startsWith(PREFIX);
  if (!scoped(rawPath) && !scoped(url.pathname)) return null;
  if (req.method !== 'GET') return refused(405, {allow: 'GET'});
  if (/[?#]/.test(req.url)) return refused(400);
  if (rawPath !== url.pathname || /[%\\]/.test(rawPath)) return refused(404);
  const path = url.pathname.slice(PREFIX.length), config = rule(path);
  if (!url.pathname.startsWith(PREFIX) || !config) return refused(404);

  const controller = new AbortController();
  const abort = () => controller.abort();
  req.signal?.addEventListener('abort', abort, {once: true});
  if (req.signal?.aborted) controller.abort();
  const timer = setTimeout(abort, 20_000);
  try {
    if (controller.signal.aborted) return refused(502);
    const response = await fetchImpl(ORIGIN + '/' + path, {
      method: 'GET',
      headers: {accept: config.type},
      credentials: 'omit',
      redirect: 'manual',
      referrerPolicy: 'no-referrer',
      signal: controller.signal,
    });
    if (response.status !== 200 || response.redirected) {
      await discard(response);
      return refused(response.status === 404 ? 404 : 502);
    }
    const type = (response.headers.get('content-type') || '').split(';', 1)[0].trim().toLowerCase();
    if (type !== config.type) { await discard(response); return refused(502); }
    const bytes = await boundedBody(response, config.maxBytes, controller.signal);
    return new Response(bytes, {
      headers: {...safeHeaders, 'content-type': config.type, 'content-length': String(bytes.byteLength), 'cache-control': config.cache},
    });
  } catch {
    return refused(502);
  } finally {
    clearTimeout(timer);
    req.signal?.removeEventListener('abort', abort);
  }
}
