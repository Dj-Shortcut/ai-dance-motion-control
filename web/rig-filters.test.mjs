import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {
  FILTER_BASE, FILTER_ORIGIN, FILTER_CATALOG_CACHE_KEY, MAX_CATALOG_BYTES, MAX_POSTER_BYTES, MAX_CLIP_BYTES,
  validateFilter, parseFilterCatalog, filterName, filterAssetPolicy,
  loadFilterCatalog, loadFilterPoster, loadFilterClip,
} from './frontend/multiuser/rig-filters.mjs';

const clip = new Uint8Array([0, 0, 0, 20, 102, 116, 121, 112, 109, 112, 52, 50]);
const digest = createHash('sha256').update(clip).digest('hex');
const entry = (patch = {}) => ({
  id: 'gitaar', name: {nl: 'Gitaar', en: 'Guitar', fr: 'Guitare'}, seconds: 10, mode: 'video',
  video: `clips/gitaar-${digest.slice(0, 12)}.mp4`, poster: 'posters/gitaar-123456abcdef.jpg',
  bytes: clip.byteLength, sha256: digest, maker: 'Los Muertos Crew',
  source: 'https://www.pexels.com/video/a-man-playing-guitar-8280057/', ...patch,
});
const code = expected => error => error?.code === expected;
const offline = async () => { throw new TypeError('offline'); };
const storage = (initial) => {
  const values = new Map(initial ? [[FILTER_CATALOG_CACHE_KEY, initial]] : []);
  return {getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value)};
};

test('filters preserve the attributed clip, localized names and required placement', () => {
  const filter = validateFilter(entry({name: {nl: ' Gitaar ', en: 'Guitar'}}));
  assert.equal(filterName(filter, 'nl-BE'), 'Gitaar');
  assert.equal(filterName(filter, 'fr'), 'Guitar');
  assert.equal(filter.bestInVideo, true);
  assert.equal(filter.source, entry().source);
  assert.equal(filter.maker, entry().maker);
  assert.equal(validateFilter(entry({mode: 'any'})).bestInVideo, false);
  assert.equal(validateFilter(entry({mode: 'future-mode'})).mode, 'any');
  assert.equal(Object.isFrozen(filter.name), true);
});

test('invalid destinations, sizes and absent credit cannot enter a gallery or saved draft', () => {
  for (const patch of [
    {id: '../gitaar'}, {name: {nl: 'Gitaar'}}, {name: {en: 'x'.repeat(41)}}, {seconds: 2}, {seconds: 31}, {seconds: 3.5},
    {video: 'https://evil.example/clip.mp4'}, {video: '../clips/gitaar-123456abcdef.mp4'},
    {video: 'clips/gitaar-123456abcdef.mp4?token=secret'}, {poster: 'posters/gitaar-123456abcdef.svg'},
    {bytes: 0}, {bytes: MAX_CLIP_BYTES + 1}, {bytes: 1.5}, {sha256: 'z'.repeat(64)},
    {maker: ''}, {maker: ' '.repeat(5)}, {source: 'https://pexels.com/video/example/'},
    {source: 'https://www.pexels.com.evil.example/video/example/'},
    {source: 'https://www.pexels.com/video/example/?next=https://evil.example'},
    {source: 'https://user@www.pexels.com/video/example/'}, {source: 'javascript:alert(1)'},
  ]) assert.equal(validateFilter(entry(patch)), null, JSON.stringify(patch));
});

test('catalog keeps valid entries, drops duplicates and ignores unrelated fields', () => {
  const filters = parseFilterCatalog({filters: [null, entry(), entry({maker: 'Second'}), entry({id: 'dans', mode: 'any'}), entry({maker: ''})], secret: 'unused'});
  assert.deepEqual(filters.map(filter => filter.id), ['gitaar', 'dans']);
  assert.equal(filters[0].maker, 'Los Muertos Crew');
  assert.equal('secret' in filters[0], false);
  assert.deepEqual(parseFilterCatalog({filters: {}}), []);
  assert.throws(() => parseFilterCatalog('{bad'), code('invalid_catalog'));
  assert.throws(() => parseFilterCatalog(' '.repeat(MAX_CATALOG_BYTES + 1)), code('too_large'));
});

test('proxy policies only admit the fixed catalog and content-addressed media paths', () => {
  assert.deepEqual(filterAssetPolicy('filters.json'), {kind: 'catalog', maxBytes: MAX_CATALOG_BYTES, contentType: 'application/json; charset=utf-8'});
  assert.equal(filterAssetPolicy(entry().video).maxBytes, MAX_CLIP_BYTES);
  assert.equal(filterAssetPolicy(entry().poster).maxBytes, MAX_POSTER_BYTES);
  for (const path of ['//evil.example/', '../filters.json', '/filters.json', 'filters.json?secret=x', 'clips/%2e%2e/test.mp4', 'clips/not-hashed.mp4']) {
    assert.equal(filterAssetPolicy(path), null);
  }
});

test('requests use the same-origin proxy without credentials, redirects or referrer', async () => {
  let request;
  const list = await loadFilterCatalog({storage: null, fetchImpl: async (url, options) => {
    request = {url, options};
    return Response.json({filters: [entry()]});
  }});
  assert.equal(list.length, 1);
  assert.equal(request.url, FILTER_BASE + 'filters.json');
  assert.equal(request.options.method, 'GET');
  assert.equal(request.options.credentials, 'omit');
  assert.equal(request.options.redirect, 'error');
  assert.equal(request.options.referrerPolicy, 'no-referrer');
  assert.equal('headers' in request.options, false);
  assert.ok(request.options.signal instanceof AbortSignal);
  let called = false;
  await assert.rejects(loadFilterCatalog({base: 'https://evil.example/', storage: null, fetchImpl: async () => { called = true; }}), code('invalid_base'));
  assert.equal(called, false);
});

test('the only direct cross-origin alternative is the same public host', async () => {
  await loadFilterCatalog({base: FILTER_ORIGIN, storage: null, fetchImpl: async url => {
    assert.equal(url, FILTER_ORIGIN + '/filters.json');
    return Response.json({filters: [entry()]});
  }});
});

test('catalog fallback revalidates cached public metadata and survives denied storage', async () => {
  const cache = storage();
  const list = await loadFilterCatalog({storage: cache, fetchImpl: async () => Response.json({filters: [entry()]})});
  assert.deepEqual(await loadFilterCatalog({storage: cache, fetchImpl: offline}), list);
  const poisoned = storage(JSON.stringify({filters: [entry({source: 'https://evil.example/'}), entry({id: 'dans'})]}));
  assert.deepEqual((await loadFilterCatalog({storage: poisoned, fetchImpl: offline})).map(filter => filter.id), ['dans']);
  const blocked = {getItem() { throw Error('denied'); }, setItem() { throw Error('quota'); }};
  assert.equal((await loadFilterCatalog({storage: blocked, fetchImpl: async () => Response.json({filters: [entry()]})})).length, 1);
  await assert.rejects(loadFilterCatalog({storage: storage('bad JSON'), fetchImpl: offline}), /offline/);
});

test('an aborted gallery load never falls back to cached data or makes a request', async () => {
  const controller = new AbortController();
  controller.abort();
  let called = false;
  await assert.rejects(loadFilterCatalog({signal: controller.signal, storage: storage(JSON.stringify({filters: [entry()]})), fetchImpl: async () => {called = true;}}), error => error.name === 'AbortError');
  assert.equal(called, false);
});

test('declared oversize catalog is refused before its stream is consumed', async () => {
  let pulls = 0;
  let cancelled = false;
  const body = new ReadableStream({pull() { pulls++; }, cancel() { cancelled = true; }}, {highWaterMark: 0});
  await assert.rejects(loadFilterCatalog({storage: null, fetchImpl: async () => new Response(body, {headers: {'content-length': String(MAX_CATALOG_BYTES + 1)}})}), code('too_large'));
  assert.equal(pulls, 0);
  assert.equal(cancelled, true);
});

test('a stream exceeding its limit is cancelled even when Content-Length lies', async () => {
  let cancelled = false;
  let count = 0;
  const body = new ReadableStream({
    pull(controller) { controller.enqueue(new Uint8Array(64 * 1024)); if (++count === 8) controller.close(); },
    cancel() { cancelled = true; },
  }, {highWaterMark: 0});
  await assert.rejects(loadFilterCatalog({storage: null, fetchImpl: async () => new Response(body, {headers: {'content-length': '1'}})}), code('too_large'));
  assert.equal(cancelled, true);
  assert.equal(count, 5);
});

test('a filter clip becomes a File only after exact size and SHA-256 verification', async () => {
  const filter = entry();
  const file = await loadFilterClip(filter, {fetchImpl: async url => {
    assert.equal(url, FILTER_BASE + filter.video);
    return new Response(clip);
  }});
  assert.ok(file instanceof File);
  assert.equal(file.name, 'gitaar.mp4');
  assert.equal(file.type, 'video/mp4');
  assert.deepEqual(new Uint8Array(await file.arrayBuffer()), clip);
  const changed = Uint8Array.from(clip); changed[8] ^= 1;
  await assert.rejects(loadFilterClip(filter, {fetchImpl: async () => new Response(changed)}), code('integrity'));
  await assert.rejects(loadFilterClip(filter, {fetchImpl: async () => new Response(clip.slice(0, -1))}), code('integrity'));
  await assert.rejects(loadFilterClip(filter, {fetchImpl: async () => new Response(new Uint8Array(clip.length + 1))}), code('too_large'));
});

test('posters are bounded raster JPEG blobs and cannot carry active markup', async () => {
  const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0]);
  const blob = await loadFilterPoster(entry(), {fetchImpl: async () => new Response(jpeg)});
  assert.equal(blob.type, 'image/jpeg');
  assert.deepEqual(new Uint8Array(await blob.arrayBuffer()), jpeg);
  await assert.rejects(loadFilterPoster(entry(), {fetchImpl: async () => new Response('<svg onload="alert(1)"></svg>')}), code('invalid_image'));
  await assert.rejects(loadFilterPoster(entry(), {fetchImpl: async () => new Response(new Uint8Array(MAX_POSTER_BYTES + 1))}), code('too_large'));
});

test('HTTP errors and a followed redirect never reach preview or selection', async () => {
  await assert.rejects(loadFilterClip(entry(), {fetchImpl: async () => new Response('gone', {status: 404})}), code('unavailable'));
  const redirected = new Response(clip);
  Object.defineProperty(redirected, 'redirected', {value: true});
  await assert.rejects(loadFilterClip(entry(), {fetchImpl: async () => redirected}), code('unavailable'));
});
