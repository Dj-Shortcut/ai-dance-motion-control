import test from 'node:test';
import assert from 'node:assert/strict';
import {
  REFERENCE_MODEL_IDS, referenceAdapter, referenceModelAccepts,
  buildSelectedReferencePayload, estimateReferenceModel,
} from './reference-model-adapters.mjs';
import {getFalPricePreflight} from './price-preflight.mjs';

const {kling4, seedance25, dreamActor, klingMotion} = REFERENCE_MODEL_IDS;
const image = {kind: 'image', url: 'fixture-image-a', width: 1280, height: 720, mime: 'image/jpeg', size: 165000};
const video = {kind: 'video', url: 'fixture-video-b', width: 1280, height: 720, mime: 'video/mp4', size: 820000,
  durationSeconds: 6, durationVerified: true, fps: 30};

function preflight(model, unit, unit_price, override = {}) {
  const options = {includeReferencePair: true, quality: 'reference-pair', referenceModel: model};
  return getFalPricePreflight('fixture', async (url, req) => {
    assert.equal(url, 'https://api.fal.ai/v1/models/pricing?endpoint_id=' + encodeURIComponent(model));
    assert.equal(req.method, 'GET');
    assert.equal(req.body, undefined);
    return Response.json({prices: [{endpoint_id: model, currency: 'USD', unit, unit_price, ...override}]});
  }, options);
}

test('each adapter reads the exact billing row and uses its own queue and contract', async () => {
  const contracts = new Set();
  for (const [model, queue, unit, rate] of [
    [kling4, 'kling/v4', 'seconds', 0.157],
    [seedance25, 'bytedance/seedance-2.5', '1000 tokens', 0.0214],
    [dreamActor, 'fal-ai/bytedance', 'seconds', 0.05],
    [klingMotion, 'fal-ai/kling-video', 'seconds', 0.112],
  ]) {
    const result = await preflight(model, unit, rate);
    assert.equal(result.billingContracts['reference-pair'], referenceAdapter(model).contract);
    assert.equal(referenceAdapter(model).queue, queue);
    contracts.add(referenceAdapter(model).contract);
    await assert.rejects(preflight(model, unit, rate, {endpoint_id: 'different'}));
    await assert.rejects(preflight(model, unit, rate, {currency: 'EUR'}));
    await assert.rejects(preflight(model, 'requests', rate));
  }
  assert.equal(contracts.size, 4);
  const failIfCalled = () => assert.fail('unknown model must not send credentials or read pricing');
  assert.equal(referenceAdapter('__proto__'), undefined);
  await assert.rejects(getFalPricePreflight('fixture', failIfCalled, {includeReferencePair: true, quality: 'reference-pair', referenceModel: 'https://example.com/model'}));
  await assert.rejects(getFalPricePreflight('fixture', failIfCalled, {quality: 'pro', referenceModel: kling4}));
});

test('generic families keep the same prompt and ordered source labels for all input pairings', () => {
  const pairs = [
    [image, {...image, url: 'second-image'}], [video, image], [image, video],
    [video, {...video, url: 'second-video'}],
  ];
  for (const sources of pairs) {
    const prompt = 'Use the lighting from B for the subject in A.';
    const args = {sources, prompt, durationSeconds: 6};
    const kling = buildSelectedReferencePayload(kling4, args);
    const seedance = buildSelectedReferencePayload(seedance25, args);
    const {image_urls, video_urls} = kling;
    assert.deepEqual(seedance.image_urls, image_urls);
    assert.deepEqual(seedance.video_urls, video_urls);
    assert.equal(seedance.prompt, kling.prompt);
    assert.ok(seedance.prompt.endsWith('\n' + prompt));
    assert.equal(seedance.task, 'reference');
    assert.equal(seedance.duration, '6');
    assert.equal(seedance.resolution, '1080p');
    assert.equal(seedance.output_format, 'mp4');
    assert.equal(seedance.hdr, undefined);
  }
});

test('Seedance estimates 1080p tokens, both clips and short-reference billing; refuses catalog drift', async () => {
  const seedance = await preflight(seedance25, '1000 tokens', 0.0214);
  const cost = (sources, seconds = 6) => estimateReferenceModel(seedance25, seedance, seconds, sources);
  assert.equal(cost([image, image]), 7020000);
  assert.equal(cost([image, video]), 8400000);
  assert.equal(cost([video, {...video, durationSeconds: 4}]), 11200000);
  assert.equal(cost([{...video, durationSeconds: 3}, image]), 7000000);
  assert.equal(cost([{...video, durationSeconds: 3}, image], 5), 6300000);
  assert.equal(cost([{...video, durationSeconds: 3}, image], 30), 35000000);
  await assert.rejects(preflight(seedance25, '1000 tokens', 0.0215));
  assert.throws(() => estimateReferenceModel(seedance25, seedance, 3, [image, image]));
  assert.throws(() => estimateReferenceModel(kling4, seedance, 6, [image, image]));
});

test('motion adapters preserve role independent of order and reject incompatible timelines', async () => {
  const prompt = 'Let the character in the picture copy the dance from the video.';
  for (const sources of [[image, video], [video, image]]) {
    const args = {sources, prompt, durationSeconds: 6};
    const dream = buildSelectedReferencePayload(dreamActor, args);
    assert.deepEqual(dream, {image_url: image.url, video_url: video.url, trim_first_second: true});
    const kling = buildSelectedReferencePayload(klingMotion, args);
    assert.deepEqual(kling, {image_url: image.url, video_url: video.url, prompt, character_orientation: 'video', keep_original_sound: true});
    for (const model of [dreamActor, klingMotion]) {
      assert.equal(referenceModelAccepts(model, {...args, durationSeconds: 5}), false);
      assert.equal(referenceModelAccepts(model, {...args, sources: [image, image]}), false);
      assert.equal(referenceModelAccepts(model, {...args, sources: [video, video]}), false);
      assert.throws(() => buildSelectedReferencePayload(model, {...args, durationSeconds: 7}));
    }
  }
  const current = await preflight(klingMotion, 'seconds', 0.112);
  assert.equal(estimateReferenceModel(klingMotion, current, 6, [image, video]), 672000);
  const changed = await preflight(klingMotion, 'seconds', 0.1);
  assert.equal(estimateReferenceModel(klingMotion, changed, 6, [image, video]), 600000);
  const dream = await preflight(dreamActor, 'seconds', 0.05);
  assert.equal(estimateReferenceModel(dreamActor, dream, 6, [image, video]), 350000);
  assert.throws(() => estimateReferenceModel(dreamActor, current, 6, [image, video]));
});

test('provider input restrictions are evaluated against prepared media metadata', () => {
  const accepts = (model, photo, clip) => referenceModelAccepts(model, {sources: [photo, clip], durationSeconds: 6});
  for (const patch of [{fps: 12}, {height: 250}, {width: 720, height: 480}, {width: 4000}, {mime: 'video/webm'}, {fps: undefined}]) {
    assert.equal(accepts(seedance25, image, {...video, ...patch}), false);
  }
  assert.equal(accepts(seedance25, {...image, width: 3200, height: 720}, video), false);
  assert.equal(accepts(dreamActor, {...image, size: 4700001}, video), false);
  assert.equal(accepts(dreamActor, {...image, height: 479}, video), false);
  assert.equal(accepts(dreamActor, {...image, mime: 'image/webp'}, video), false);
  assert.equal(accepts(dreamActor, image, {...video, width: 3840}), false);
  assert.equal(accepts(dreamActor, image, {...video, width: 720, height: 1280}), true);
  assert.equal(accepts(klingMotion, {...image, mime: 'image/webp'}, video), false);
  assert.equal(accepts(klingMotion, {...image, width: 300, height: 1000}, video), false);
  assert.equal(accepts(klingMotion, image, {...video, width: 3851}), false);
  assert.equal(accepts(klingMotion, image, {...video, size: 100_000_001}), false);
  assert.equal(accepts(klingMotion, image, {...video, mime: 'video/webm'}), false);
  assert.equal(accepts(klingMotion, image, {...video, durationSeconds: 5.98}), true);
  assert.equal(accepts(klingMotion, image, {...video, durationSeconds: 5.95}), false);
  assert.equal(accepts(klingMotion, image, {...video, durationSeconds: 6.01}), false);
  for (const model of Object.values(REFERENCE_MODEL_IDS)) {
    assert.equal(accepts(model, image, {...video, durationVerified: false}), false);
  }
});
