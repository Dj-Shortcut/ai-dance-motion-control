import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';
import {Miniflare} from 'miniflare';
import {applySql, USER, OTHER} from './google-play-fulfillment-fixture.mjs';
import {googlePlayAccountId} from './google-play-purchases.mjs';

test('private RPC checks its own tester and D1 policy; HTTP cannot reach it', async () => {
  const bundle = await build({
    entryPoints: [fileURLToPath(new URL('google-play-license-worker.mjs', import.meta.url))],
    bundle: true, write: false, format: 'esm', external: ['cloudflare:workers'],
  });
  const testDbId = '11111111-1111-4111-8111-111111111111';
  const liveDbId = '22222222-2222-4222-8222-222222222222';
  const productId = 'rig_credit_5';
  const prices = {version: 'rig-play-prices-v1', currency: 'EUR', products: [
    {productId, creditsCents: 500, priceCents: 749},
    {productId: 'rig_credit_10', creditsCents: 1000, priceCents: 1449},
    {productId: 'rig_credit_25', creditsCents: 2500, priceCents: 3599},
  ]};
  const accountKey = 'fixture-account-key-for-license-rpc-only';
  const siteId = 'appgprj_fixture_rig';
  const fakeKey = generateKeyPairSync('rsa', {modulusLength: 2048}).privateKey;
  const email = 'test@fixture-project.iam.gserviceaccount.com';
  const providerCalls = [];
  const mf = new Miniflare({cf: false, workers: [
    {
      name: 'caller', modules: true, compatibilityDate: '2026-01-01',
      serviceBindings: {TEST: {name: 'private', entrypoint: 'PlayLicenseTest'}},
      script: 'export default {async fetch(req, env) {return env.TEST.requestPurchase(await req.json())}}',
    },
    {
      name: 'private', modules: true, compatibilityDate: '2026-01-01',
      script: bundle.outputFiles[0].text, d1Databases: {RIG_PLAY_TEST_DB: testDbId},
      outboundService(request) {
        const url = new URL(request.url);
        providerCalls.push(url.pathname);
        if (url.origin === 'https://oauth2.googleapis.com' && url.pathname === '/token') {
          return Response.json({access_token: 'fixture_rpc_access_token', token_type: 'Bearer', expires_in: 3600});
        }
        if (url.origin === 'https://androidpublisher.googleapis.com' && url.pathname.endsWith('/purchases/voidedpurchases')) {
          return Response.json({voidedPurchases: []});
        }
        return new Response(null, {status: 503});
      },
      bindings: {
        RIG_PLAY_TEST_USER_ID: USER, RIG_PLAY_TEST_DB_ID: testDbId, RIG_PLAY_PRODUCTION_DB_ID: liveDbId,
        RIG_GOOGLE_PLAY_PROCESSING_ENABLED: 'yes', RIG_GOOGLE_PLAY_SALES_ENABLED: 'yes',
        RIG_PRODUCTION_SITE_ID: siteId, RIG_GOOGLE_PLAY_PRICES: JSON.stringify(prices),
        GOOGLE_PLAY_SERVICE_ACCOUNT_JSON: JSON.stringify({type: 'service_account', client_email: email,
          private_key_id: '1234567890abcdef', private_key: fakeKey.export({type: 'pkcs8', format: 'pem'})}),
        RIG_GOOGLE_PLAY_ACCOUNT_HMAC_KEY: accountKey, RIG_GOOGLE_PLAY_TOKEN_KEY_ID: 'fixture1',
        RIG_GOOGLE_PLAY_TOKEN_KEYS_JSON: JSON.stringify({fixture1: Buffer.alloc(32, 1).toString('base64url')}),
      },
    },
  ]});
  try {
    const base = '/api/payments/google-play/';
    const config = {userId: USER, path: base + 'config', method: 'GET'};
    const caller = await mf.getWorker('caller');
    const invoke = object => caller.fetch('https://caller.invalid/', {method: 'POST', body: JSON.stringify(object)});
    const privateWorker = await mf.getWorker('private');
    assert.equal((await privateWorker.fetch('https://private.invalid' + config.path)).status, 404);
    assert.equal((await invoke({...config, userId: OTHER})).status, 403);
    assert.equal((await invoke({...config, path: base + 'rtdn', method: 'POST'})).status, 404);

    const db = await mf.getD1Database('RIG_PLAY_TEST_DB', 'private');
    for (const schema of ['./production-schema.sql', './production-migrations/0015_funding_coverage.sql',
      './production-migrations/0018_google_play_fulfillment.sql']) await applySql(db, schema);
    await db.prepare("INSERT INTO rig_payment_environment VALUES(1, 'test')").run();
    assert.equal((await invoke(config)).status, 503);
    assert.equal((await privateWorker.scheduled()).outcome, 'ok');
    assert.equal(providerCalls.length, 0);
    await db.prepare('UPDATE rig_google_play_test_policy SET enabled=1, budget_credit_cents=500, allowed_users_json=?, expires_at=? WHERE id=1')
      .bind(JSON.stringify([USER]), Date.now() + 60000).run();
    const actual = await (await invoke(config)).json();
    assert.equal(actual.mode, 'test');
    assert.equal(actual.enabled, true);
    assert.equal(actual.accountId, await googlePlayAccountId({key: accountKey, userId: USER, siteId, mode: 'test'}));

    const requestId = crypto.randomUUID();
    const intent = {...config, path: base + 'intents', method: 'POST', body: {productId, requestId}};
    assert.equal((await invoke(intent)).status, 201);
    const status = await (await invoke({...config, path: base + 'status?intentId=' + requestId})).json();
    assert.equal(status.intent.intentId, requestId);
    assert.equal((await invoke({...config, path: base + 'confirm', method: 'POST', body: {}})).status, 400);

    assert.equal(providerCalls.length, 0);
    assert.equal((await privateWorker.scheduled()).outcome, 'ok');
    assert.deepEqual(providerCalls, ['/token', '/androidpublisher/v3/applications/dev.andyarijs.rig/purchases/voidedpurchases']);
    assert.equal((await db.prepare('SELECT mode FROM rig_google_play_voided_cursor WHERE id=1').first()).mode, 'test');

    await db.prepare("UPDATE rig_payment_environment SET mode='live' WHERE id=1").run();
    assert.equal((await invoke(config)).status, 503);
    assert.equal(providerCalls.length, 2);
  } finally {
    await mf.dispose();
  }
});
