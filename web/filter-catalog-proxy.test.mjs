import test from 'node:test';
import assert from 'node:assert/strict';
import {handleFilterCatalogRequest} from './filter-catalog-proxy.mjs';

const HOST = 'https://rig-filters.shortcut-computerguy.workers.dev';
const SITE = 'https://rig.example';
const CLIP = 'clips/dance-123456abcdef.mp4';
const POSTER = 'posters/dance-123456abcdef.jpg';
const request = (path, init) => new Request(SITE + '/rig-filters/' + path, init);
const response = (body, type = 'application/json', extra = {}) => new Response(body, {headers: {'content-type': type, ...extra}});

test('only the exact fixed catalog and hash-named media paths are proxied', async () => {
  for (const [path, type, body] of [['filters.json', 'application/json', '{"filters":[]}'], [CLIP, 'video/mp4', 'video'], [POSTER, 'image/jpeg', 'poster']]) {
    let received;
    const result = await handleFilterCatalogRequest(request(path), {fetchImpl: async (url, init) => {
      received = {url, init};
      return response(body, type + '; charset=binary', {'set-cookie': 'private=value', 'x-provider-secret': 'never-copy', location: 'https://example.test/'});
    }});
    assert.equal(result.status, 200);
    assert.equal(received.url, HOST + '/' + path);
    assert.equal(result.headers.get('content-type'), type);
    assert.equal(result.headers.get('content-length'), String(new TextEncoder().encode(body).length));
    assert.equal(await result.text(), body);
    assert.equal(result.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(result.headers.get('referrer-policy'), 'no-referrer');
    assert.equal(result.headers.get('set-cookie'), null);
    assert.equal(result.headers.get('x-provider-secret'), null);
    assert.equal(result.headers.get('location'), null);
    assert.equal(result.headers.get('cache-control'), path === 'filters.json' ? 'public, max-age=300' : 'public, max-age=31536000, immutable');
  }
});

test('unrelated routes are left to the application, never fetched', async () => {
  let calls = 0;
  for (const path of ['/', '/api/assets', '/rig-filters-extra/filters.json']) {
    assert.equal(await handleFilterCatalogRequest(new Request(SITE + path), {fetchImpl: async () => { calls++; }}), null);
  }
  assert.equal(calls, 0);
});

test('invalid methods, query parameters and unsupported paths fail before external fetch', async () => {
  let calls = 0;
  const options = {fetchImpl: async () => { calls++; }};
  for (const method of ['POST', 'PUT', 'DELETE', 'HEAD', 'OPTIONS']) {
    const result = await handleFilterCatalogRequest(request('filters.json', {method}), options);
    assert.equal(result.status, 405);
    assert.equal(result.headers.get('allow'), 'GET');
  }
  for (const path of ['filters.json?', 'filters.json?url=https://example.test/', 'filters.json?token=private', 'filters.json#fragment']) {
    assert.equal((await handleFilterCatalogRequest(request(path), options)).status, 400);
  }
  for (const path of ['', 'anything.json', 'clips/dance.mp4', 'clips/dance-ABCDEF123456.mp4', 'posters/dance-123456abcdef.png', 'clips/dance-123456abcdef.mp4/more', 'https://example.test/clip.mp4', '//example.test/clip.mp4']) {
    assert.equal((await handleFilterCatalogRequest(request(path), options)).status, 404, path);
  }
  assert.equal((await handleFilterCatalogRequest(new Request(SITE + '/rig-filters'), options)).status, 404);
  assert.equal(calls, 0);
});

test('encoded traversal, encoded separators and encoded filenames never reach the upstream', async () => {
  let calls = 0;
  const options = {fetchImpl: async () => { calls++; }};
  for (const path of ['%2e%2e/private', '%252e%252e/private', 'clips/%2e%2e/filters.json', 'clips%2fdance-123456abcdef.mp4', 'clips/dance-123456abcdef%2emp4', '%66ilters.json', 'clips\\dance-123456abcdef.mp4', 'clips/%2f%2fexample.test/x.mp4']) {
    // Keep the original URL intact, as an ingress Request may do. Constructing
    // a WHATWG Request here would erase the traversal before this test ran.
    const result = await handleFilterCatalogRequest({url: SITE + '/rig-filters/' + path, method: 'GET'}, options);
    assert.equal(result.status, 404, path);
  }
  assert.equal(calls, 0);
});

test('a URL normalized before routing can still request only an exact fixed-origin asset', async () => {
  const incoming = request('clips/%2e%2e/filters.json');
  assert.equal(new URL(incoming.url).pathname, '/rig-filters/filters.json');
  const result = await handleFilterCatalogRequest(incoming, {fetchImpl: async url => {
    assert.equal(url, HOST + '/filters.json');
    return response('{}');
  }});
  assert.equal(result.status, 200);
});

test('incoming cookies, authorization, range and request metadata are never forwarded', async () => {
  const result = await handleFilterCatalogRequest(request('filters.json', {headers: {
    cookie: 'session=private', authorization: 'Bearer private', range: 'bytes=0-9',
    'x-user-id': 'private', referer: 'https://private.example/account',
  }}), {fetchImpl: async (url, init) => {
    assert.equal(url, HOST + '/filters.json');
    assert.deepEqual(init.headers, {accept: 'application/json'});
    assert.equal(init.method, 'GET');
    assert.equal(init.credentials, 'omit');
    assert.equal(init.redirect, 'manual');
    assert.equal(init.referrerPolicy, 'no-referrer');
    assert.equal(Object.hasOwn(init, 'body'), false);
    assert.ok(init.signal instanceof AbortSignal);
    return response('{}');
  }});
  assert.equal(result.status, 200);
});

test('redirects and upstream errors expose no location or upstream body', async () => {
  for (const status of [301, 302, 307, 308, 401, 403, 404, 429, 500, 503]) {
    let calls = 0;
    const result = await handleFilterCatalogRequest(request('filters.json'), {fetchImpl: async () => {
      calls++;
      return new Response('private upstream body', {status, headers: {location: 'https://different.example/secret', 'set-cookie': 'private=value'}});
    }});
    assert.equal(result.status, status === 404 ? 404 : 502);
    assert.equal(calls, 1);
    assert.equal(result.headers.get('cache-control'), 'no-store');
    assert.equal(result.headers.get('location'), null);
    assert.equal(result.headers.get('set-cookie'), null);
    assert.doesNotMatch(await result.text(), /private|different\.example/);
  }
  const failed = await handleFilterCatalogRequest(request('filters.json'), {fetchImpl: async () => { throw Error('secret upstream error'); }});
  assert.equal(failed.status, 502);
  assert.doesNotMatch(await failed.text(), /secret/);
});

test('unexpected media types and missing or empty bodies are refused', async () => {
  for (const value of [response('<html>bad</html>', 'text/html'), new Response('{}'), response(''), new Response(null, {headers: {'content-type': 'application/json'}})]) {
    const result = await handleFilterCatalogRequest(request('filters.json'), {fetchImpl: async () => value});
    assert.equal(result.status, 502);
  }
});

test('Content-Length bounds are checked before reading the body for each resource type', async () => {
  for (const [path, type, limit] of [['filters.json', 'application/json', 256 * 1024], [CLIP, 'video/mp4', 16 * 1024 * 1024], [POSTER, 'image/jpeg', 1024 * 1024]]) {
    for (const length of [String(limit + 1), '-1', 'invalid', '9007199254740993', '0']) {
      let canceled = false;
      const stream = new ReadableStream({cancel() { canceled = true; }});
      const result = await handleFilterCatalogRequest(request(path), {fetchImpl: async () => new Response(stream, {headers: {'content-type': type, 'content-length': length}})});
      assert.equal(result.status, 502, path + ' ' + length);
      assert.equal(canceled, true);
    }
  }
});

test('an undeclared body is bounded while streaming and an oversized stream is cancelled', async () => {
  let canceled = false, chunks = 0;
  const stream = new ReadableStream({
    pull(controller) { chunks++; controller.enqueue(new Uint8Array(64 * 1024)); },
    cancel() { canceled = true; },
  });
  const result = await handleFilterCatalogRequest(request('filters.json'), {fetchImpl: async () => new Response(stream, {headers: {'content-type': 'application/json'}})});
  assert.equal(result.status, 502);
  assert.equal(canceled, true);
  assert.ok(chunks <= 6);
});

test('split streams succeed at the limit and incorrect declared lengths fail', async () => {
  const limit = 256 * 1024;
  const stream = new ReadableStream({start(controller) {
    controller.enqueue(new Uint8Array(limit / 2));
    controller.enqueue(new Uint8Array(limit / 2));
    controller.close();
  }});
  const result = await handleFilterCatalogRequest(request('filters.json'), {fetchImpl: async () => new Response(stream, {headers: {'content-type': 'application/json', 'content-length': String(limit)}})});
  assert.equal(result.status, 200);
  assert.equal((await result.arrayBuffer()).byteLength, limit);
  for (const length of ['1', '3']) {
    const mismatch = await handleFilterCatalogRequest(request('filters.json'), {fetchImpl: async () => response('{}', 'application/json', {'content-length': length})});
    assert.equal(mismatch.status, 502);
  }
});

test('an already-aborted request makes no external request', async () => {
  const controller = new AbortController();
  controller.abort();
  let calls = 0;
  const result = await handleFilterCatalogRequest(request('filters.json', {signal: controller.signal}), {fetchImpl: async () => { calls++; }});
  assert.equal(result.status, 502);
  assert.equal(calls, 0);
});
