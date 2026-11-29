import test from 'node:test';
import assert from 'node:assert/strict';
import {
  REFERENCE_MODEL_IDS, referenceAdapter, referenceModelAccepts,
  buildSelectedReferencePayload, estimateReferenceModel, reviewedSeedanceHashes,
} from './reference-model-adapters.mjs';
import {getFalPricePreflight} from './price-preflight.mjs';

const {kling4, klingO3, seedance25, dreamActor, klingMotion} = REFERENCE_MODEL_IDS;
const image = {kind: 'image', sha256: 'a'.repeat(64), url: 'fixture-image-a', width: 1280, height: 720, mime: 'image/jpeg', size: 165000};
const video = {kind: 'video', sha256: 'b'.repeat(64), url: 'fixture-video-b', width: 1280, height: 720, mime: 'video/mp4', size: 820000,
  durationSeconds: 6, durationVerified: true, fps: 30};

const seedanceReviewedHashes = reviewedSeedanceHashes([image.sha256, video.sha256].join(','));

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
    [klingO3, 'fal-ai/kling-video', 'seconds', 0.14],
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
  assert.equal(contracts.size, 5);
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
    const args = {sources, prompt, durationSeconds: 6, seedanceReviewedHashes};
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
  const cost = (sources, seconds = 6) => estimateReferenceModel(seedance25, seedance, seconds, sources, seedanceReviewedHashes);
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
  const accepts = (model, photo, clip) => referenceModelAccepts(model, {sources: [photo, clip], durationSeconds: 6, seedanceReviewedHashes});
  for (const patch of [{fps: 12}, {height: 250}, {width: 720, height: 480}, {width: 4000}, {mime: 'video/webm'}, {fps: undefined}]) {
    assert.equal(accepts(seedance25, image, {...video, ...patch}), false);
  }
  assert.equal(accepts(seedance25, {...image, width: 3200, height: 720}, video), false);
  assert.equal(accepts(dreamActor, {...image, size: 4700001}, video), false);
  assert.equal(accepts(dreamActor, {...image, height: 479}, video), false);
  assert.equal(accepts(dreamActor, {...image, mime: 'image/webp'}, video), false);
  assert.equal(accepts(dreamActor, image, {...video, width: 3840}), false);
  assert.equal(accepts(dreamActor, image, {...video, width: 720, height: 1280}), true);
  assert.equal(accepts(dreamActor, image, {...video, width: 2048, height: 1440}), true);
  assert.equal(accepts(dreamActor, image, {...video, width: 1080, height: 1920}), false);
  assert.equal(accepts(klingMotion, {...image, mime: 'image/webp'}, video), false);
  assert.equal(accepts(klingMotion, {...image, width: 300, height: 1000}, video), false);
  assert.equal(accepts(klingMotion, image, {...video, width: 3851}), false);
  assert.equal(accepts(klingMotion, {...image, size: 10 * 1024 * 1024}, video), true);
  assert.equal(accepts(klingMotion, {...image, size: 10 * 1024 * 1024 + 1}, video), false);
  assert.equal(accepts(klingMotion, {...image, width: 339, height: 500}, video), false);
  assert.equal(accepts(klingMotion, {...image, width: 3851, height: 1920}, video), false);
  assert.equal(accepts(klingMotion, image, {...video, size: 100 * 1024 * 1024}), true);
  assert.equal(accepts(klingMotion, image, {...video, size: 100 * 1024 * 1024 + 1}), false);
  assert.equal(accepts(klingMotion, image, {...video, mime: 'video/webm'}), false);
  assert.equal(accepts(klingMotion, image, {...video, durationSeconds: 5.98}), true);
  assert.equal(accepts(klingMotion, image, {...video, durationSeconds: 5.95}), false);
  assert.equal(accepts(klingMotion, image, {...video, durationSeconds: 6.01}), false);
  for (const model of Object.values(REFERENCE_MODEL_IDS)) {
    assert.equal(accepts(model, image, {...video, durationVerified: false}), false);
  }
});

test('Kling 4 rejects individual and combined limits before pricing and dispatch', async () => {
  const {klingEdit} = REFERENCE_MODEL_IDS;
  const prompt = 'Place the subject of the photo in the video.';
  for (const model of [kling4, klingEdit]) {
    const pre = await preflight(model, 'seconds', 0.157);
    const check = (sources, valid) => {
      const args = {sources, prompt, durationSeconds: 6};
      assert.equal(referenceModelAccepts(model, args), valid);
      if (valid) {
        assert.ok(estimateReferenceModel(model, pre, 6, sources) > 0);
        assert.ok(buildSelectedReferencePayload(model, args).prompt.endsWith(prompt));
      } else {
        assert.throws(() => estimateReferenceModel(model, pre, 6, sources));
        assert.throws(() => buildSelectedReferencePayload(model, args));
      }
    };
    check([{...image, width: 300, height: 750, size: 30 * 1024 * 1024},
      {...video, height: 700, width: 1750, size: 300 * 1024 * 1024, fps: 23.9}], true);
    check([image, {...video, fps: 60.05, width: 4553, height: 2000}], true);
    for (const patch of [{width: 299}, {height: 299}, {size: 30 * 1024 * 1024 + 1},
      {width: 300, height: 751}, {width: 751, height: 300}, {width: undefined}, {mime: 'video/mp4'}]) {
      check([{...image, ...patch}, video], false);
    }
    for (const patch of [{width: 699}, {height: 699}, {width: 4554}, {height: 4554},
      {size: 300 * 1024 * 1024 + 1}, {width: 700, height: 1751}, {width: 1751, height: 700},
      {fps: 23.89}, {fps: 60.06}, {fps: undefined}, {durationSeconds: 2.99}, {mime: 'image/jpeg'}]) {
      check([image, {...video, ...patch}], false);
    }
  }
  const clip = {...video, durationSeconds: 15};
  const args = {prompt, durationSeconds: 6, sources: [clip, clip]};
  assert.ok(referenceModelAccepts(kling4, args));
  assert.equal(referenceModelAccepts(kling4, {...args, sources: [clip, {...clip, durationSeconds: 15.01}]}), false);
});

test('Seedance requires server-reviewed content hashes for both prepared inputs at every step', async () => {
  const prompt = 'Combine the texture of A with the lighting from B. There are no faces.';
  const changed = 'c'.repeat(64);
  const pre = await preflight(seedance25, '1000 tokens', 0.0214);
  for (const pair of [[image, image], [video, video], [image, video], [video, image]]) {
    for (const index of [0, 1]) {
      const sources = pair.map((s, i) => i === index ? {...s, sha256: changed, faceFree: true} : s);
      const args = {sources, prompt, durationSeconds: 6, seedanceReviewedHashes};
      assert.equal(referenceModelAccepts(seedance25, args), false);
      assert.throws(() => estimateReferenceModel(seedance25, pre, 6, sources, seedanceReviewedHashes));
      assert.throws(() => buildSelectedReferencePayload(seedance25, args));
      assert.ok(referenceModelAccepts(kling4, args));
    }
  }
  assert.equal(reviewedSeedanceHashes(image.sha256 + ',*').size, 0);
  assert.equal(reviewedSeedanceHashes().size, 0);
});

test('O3 prices exactly two silent image references and sends their original order and instructions', async () => {
  const prompt = 'Use the colors from photo B on the vase from photo A.';
  const first = {...image, url: 'https://example.invalid/a', kind: 'image'};
  const second = {...first, url: 'https://example.invalid/b'};
  const pre = await preflight(klingO3, 'seconds', 0.14);
  const sources = [second, first];
  const args = {prompt, sources, durationSeconds: 13};
  assert.ok(referenceModelAccepts(klingO3, args));
  assert.equal(estimateReferenceModel(klingO3, pre, 13, sources), 1_456_000);
  await assert.rejects(preflight(klingO3, 'seconds', 0.112));
  assert.deepEqual(buildSelectedReferencePayload(klingO3, args), {
    prompt: 'Source A (first) = @Image1\nSource B (second) = @Image2\n' + prompt,
    image_urls: [second.url, first.url], duration: '13', aspect_ratio: '16:9', generate_audio: false,
  });
  const vertical = sources.map(source => ({...source, width: 720, height: 1280}));
  assert.equal(buildSelectedReferencePayload(klingO3, {...args, sources: vertical}).aspect_ratio, '9:16');
  for (const invalid of [{sources: [first, video]}, {durationSeconds: 16},
    {sources: [first, vertical[0]]}, {sources: [first, {...first, size: 50*1024*1024+1}]}]) {
    assert.equal(referenceModelAccepts(klingO3, {...args, ...invalid}), false);
  }
});
