import test from 'node:test';
import assert from 'node:assert/strict';
import {handleNativeApi} from './native-api.mjs';

const BRIDGE = 'https://bridge.example';
const SITE_ID = 'appgprj_6aeec13b50448191b88da670dac8aa98';
const TESTER = 'u-00000000-0000-4000-8000-000000000001';
const CUSTOMER = 'u-00000000-0000-4000-8000-000000000002';
const TOKEN = 'rig_native_' + 'x'.repeat(43);
const BASE = '/payments/google-play';
const ID = '12345678-1234-4123-8123-123456789abc';

function fixture(userId = TESTER) {
 const env = {
  RIG_PRODUCTION_BRIDGE_ORIGIN: BRIDGE,
  RIG_PRODUCTION_SITE_ORIGIN: 'https://site.example',
  RIG_PRODUCTION_SITE_ID: SITE_ID,
  RIG_PRODUCTION_SITES_BRIDGE_KEY: 'ab'.repeat(32),
  RIG_PLAY_TEST_USER_ID: TESTER,
 };
 const rpc = [], live = [];
 env.RIG_PLAY_LICENSE_TEST = {requestPurchase(input) {
  rpc.push(input);
  return Response.json({mode:'test'});
 }};
 const db = {prepare(sql) {
  assert.match(sql, /FROM rig_native_sessions/);
  return {bind() {return {async first() {return {site_id:SITE_ID, user_id:userId, subject_hash:'a'.repeat(64)};}};}};
 }};
 const dispatch = async request => {
  live.push(request);
  return Response.json({mode:'live'});
 };
 const call = (path, {method = 'GET', body, headers = {}} = {}) => {
  const req = new Request(BRIDGE + '/api/native' + path, {
   method, headers:{authorization:'Bearer ' + TOKEN, 'content-type':'application/json', ...headers}, body,
  });
  return handleNativeApi(req, env, {db, dispatch});
 };
 return {env,rpc,live,call};
}

test('only the four authenticated Play operations reach the selected license wallet', async () => {
 const f = fixture();
 const intent = {productId:'rig_credit_5', requestId:ID};
 const proof = {productId:intent.productId, intentId:ID, purchaseToken:'fixture-test-receipt'};
 for (const [subpath, body] of [['config'], ['intents',intent], ['confirm',proof], ['status'], ['status?intentId=' + ID]]) {
  const path = BASE + '/' + subpath;
  const method = body ? 'POST' : 'GET';
  const response = await f.call(path, {method, body:JSON.stringify(body), headers:{'x-rig-user-id':CUSTOMER}});
  assert.deepEqual(await response.json(), {mode:'test'});
  assert.deepEqual(f.rpc.at(-1), {userId:TESTER, path:'/api' + path, method, ...(body ? {body} : {})});
 }
 assert.equal((await f.call(BASE + '/config', {headers:{authorization:''}})).status, 401);
 assert.equal((await f.call(BASE + '/config?mode=test')).status, 404);
 assert.equal((await f.call(BASE + '/rtdn', {method:'POST',body:'{}'})).status, 404);
 assert.equal(f.rpc.length, 5);
 assert.equal(f.live.length, 0);
 assert.equal((await f.call('/generations/recent')).status, 200);
 assert.equal(new URL(f.live[0].url).pathname, '/api/generations/recent');
});

test('test failures, malformed JSON and oversized receipts cannot fall through to live', async () => {
 const f = fixture();
 const path = BASE + '/confirm';
 for (const [body, headers] of [['[1]'], ['wrong'], [JSON.stringify({receipt:'a'.repeat(8192)})], ['{}',{'content-type':'text/plain'}]]) {
  assert.equal((await f.call(path, {method:'POST',body,headers})).status, 400);
 }
 assert.equal(f.rpc.length, 0);
 for (const binding of [undefined, {requestPurchase() {throw Error('private detail');}}, {requestPurchase() {return null;}}]) {
  f.env.RIG_PLAY_LICENSE_TEST = binding;
  const response = await f.call(BASE + '/config');
  assert.equal(response.status, 503);
  assert.doesNotMatch(await response.text(), /private detail/);
 }
 f.env.RIG_PLAY_TEST_USER_ID = TESTER + ',' + CUSTOMER;
 assert.equal((await f.call(BASE + '/config')).status, 503);
 assert.equal(f.live.length, 0);
});

test('unselected customers and unconfigured installs use existing signed live dispatch', async () => {
 for (const selected of [true, false]) {
  const f = fixture(selected ? CUSTOMER : TESTER);
  if (!selected) delete f.env.RIG_PLAY_TEST_USER_ID;
  const result = await f.call(BASE + '/config', {headers:{'x-rig-play-test-user-id':TESTER}});
  assert.deepEqual(await result.json(), {mode:'live'});
  assert.equal(f.rpc.length, 0);
  assert.ok(f.live[0].headers.get('x-rig-sites-signature'));
  assert.equal(f.live[0].headers.has('authorization'), false);
 }
});
