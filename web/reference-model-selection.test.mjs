import test from 'node:test';
import assert from 'node:assert/strict';
import {REFERENCE_MODEL_IDS as model, buildSelectedReferencePayload} from './reference-model-adapters.mjs';
import {referenceModelCandidates, selectReferenceModel, REFERENCE_MODEL_EVIDENCE} from './reference-model-selection.mjs';

const photo = {kind: 'image', verified: true, mime: 'image/jpeg', width: 1920, height: 1080, size: 500_000};
const clip = {kind: 'video', verified: true, durationVerified: true, durationSeconds: 6,
  fps: 30, width: 1920, height: 1080, mime: 'video/mp4', size: 3_000_000};
const prices = {[model.kling4]: 200, [model.seedance25]: 2000, [model.klingMotion]: 100, [model.dreamActor]: 200};
const plan = (prompt, sources = [photo, clip], durationSeconds = 6) => referenceModelCandidates({prompt, sources, durationSeconds});
const select = (prompt, sources = [photo, clip], rates = prices, durationSeconds = 6) =>
  selectReferenceModel({prompt, sources, durationSeconds, prices: rates});
const ids = result => result.candidates.map(candidate => candidate.model);
const exactText = 'Keep the text on the sign from A exactly legible, using the street from B.';
const painted = 'Keep the cartoon mascot from A in a painterly gouache style from B.';
const dance = 'Make the person in photo A do exactly the same dance as the person in video B.';

test('looks up the matching review case before comparing prices for the same uploaded files', () => {
  const sources = [photo, photo];
  assert.equal(select(exactText, sources).model, model.kling4);
  const winner = select(painted, sources);
  assert.equal(winner.model, model.seedance25);
  assert.equal(winner.intent, 'painted-character');
  assert.equal(winner.estimateUsdMicros, prices[model.seedance25]);
  const evidence = REFERENCE_MODEL_EVIDENCE[winner.evidenceId];
  assert.equal(evidence.scores[model.kling4], 40);
  assert.equal(evidence.scores[model.seedance25], 41);
  assert.match(evidence.source, /^https:/);
});

test('unmeasured or compound tasks preserve both ordered references, and use price among tied candidates', () => {
  for (const sources of [[photo, photo], [clip, photo], [photo, clip], [clip, clip]]) {
    const prompt = 'Use the light of the second file to illuminate the object in the first.';
    assert.deepEqual(ids(plan(prompt, sources)), [model.kling4, model.seedance25]);
    assert.equal(select(prompt, sources).model, model.kling4);
    assert.equal(select(prompt, sources, {...prices, [model.seedance25]: 1}).model, model.seedance25);
  }
  const mixed = plan('Make the sign text exactly legible. Keep the cartoon mascot painterly.');
  assert.equal(mixed.intent, 'general-reference');
});

test('resolves pure motion in both orders and three languages before admitting fixed-role models', () => {
  for (const [prompt, sources, appearance, motion] of [
    [dance, [photo, clip], 0, 1],
    ['Laat mij de dans uit de video nadoen.', [photo, clip], 0, 1],
    ['Doe mij dezelfde dans doen als de persoon uit de clip.', [photo, clip], 0, 1],
    ['Make the person in photo B do exactly the same dance as the person in video A.', [clip, photo], 1, 0],
    ['Laat de persoon in foto B de bewegingen van video A overnemen.', [clip, photo], 1, 0],
    ['Fais danser la personne sur la photo comme la personne dans la vidéo.', [photo, clip], 0, 1],
    ['Copy the motion from source A to the person in source B.', [clip, photo], 1, 0],
  ]) {
    const result = plan(prompt, sources);
    assert.equal(result.intent, 'motion-transfer', prompt);
    assert.deepEqual(result.roles, {appearance, motion});
    assert.ok(ids(result).includes(model.klingMotion), prompt);
    assert.ok(!ids(result).includes(model.seedance25), prompt);
  }
});

test('role direction, negation, and additional instructions prevent a specialist from dropping part of the prompt', () => {
  for (const prompt of [
    'Copy the motion from source A to the person in source B.', // A is the still here
    'Make the person in photo A copy the dance from video B, then add an orchestra.',
    'Laat de persoon in de foto de dans uit de video niet overnemen.',
    'Ne fais pas danser la personne sur la photo comme la personne dans la vidéo.',
    "Don't copy the dance from B. Place the person from A in the scene from B.",
    'Make my dog sing in the orchestra from B, replace every appearance and keep the stage.',
  ]) {
    const {candidates} = plan(prompt);
    assert.ok(candidates.every(c => c.model === model.kling4 || c.model === model.seedance25), prompt);
  }
  assert.throws(() => plan('Make the person in photo B copy the dance from video A.'), {code: 'reference_model_unsupported'});
  assert.equal(plan('Place the person from A in the concert scene from B, keep the original stage and camera.').intent, 'scene-replacement');
  const animal = plan('Make the dog in photo A do the same dance as the person in video B.');
  assert.ok(!ids(animal).includes(model.klingMotion));
});

test('Dutch dance, scene placement, orchestral performance and objects keep distinct source roles', () => {
  const placed = plan('Zet me in de dansvideo.');
  assert.equal(placed.intent, 'scene-replacement');
  assert.deepEqual(ids(placed), [model.kling4]);
  const orchestra = plan('Maak de foto en het filmpje één scène met de hond als zanger.');
  assert.equal(orchestra.intent, 'scene-composition');
  assert.deepEqual(ids(orchestra), [model.kling4, model.seedance25]);
  const apple = plan('Laat de appel uit de foto de bewegingen van het filmpje overnemen.');
  assert.deepEqual(ids(apple), [model.kling4, model.seedance25]);
  assert.equal(plan('Put the rubber band around the apple from A.').intent, 'general-reference');
  assert.ok(ids(plan('Make me a video of the watch face in A reflected in the mirror from B.')).includes(model.seedance25));
  const pet = plan('Laat mijn hond de dans uit de video nadoen.');
  assert.equal(pet.candidates.find(c => c.model === model.dreamActor).evidenceId, 'dreamactor-character');
  assert.ok(!ids(pet).includes(model.klingMotion));
});

test('filters technical incompatibility before price and declines unsupported output fidelity', () => {
  const result = plan(dance, [photo, clip], 12);
  assert.deepEqual(ids(result), [model.kling4]); // specialist would silently return six seconds
  const originalSound = plan(dance + ' Keep the original audio.');
  assert.deepEqual(ids(originalSound), [model.klingMotion]);
  assert.deepEqual(ids(plan(dance + ' Use the original soundtrack from B.')), [model.klingMotion]);
  assert.throws(() => plan(dance + ' Use the original soundtrack from A.'), {code: 'reference_model_unsupported'});
  assert.equal(plan('Use music. Make the logo shimmer.').intent, 'general-reference');
  assert.throws(() => plan(dance + ' Keep the original audio while replacing the scene.'), {code: 'reference_model_unsupported'});
  assert.throws(() => plan('Export both clips as native 4K.'), {code: 'reference_model_unsupported'});
  assert.equal(plan('Use the colors in my 4K source.').intent, 'general-reference');
  assert.throws(() => plan(dance + ' Keep the original audio.', [photo, clip], 12), {code: 'reference_model_unsupported'});
  for (const prompt of ['Copy both clips pixel-perfect.', 'Keep the original audio unchanged.']) {
    assert.throws(() => plan(prompt, [clip, clip]), {code: 'reference_model_unsupported'});
  }
});

test('a request not to change the driving audio quotes only the source-audio motion model', () => {
  const sources = [{...photo, url: 'photo-A'}, {...clip, url: 'video-B'}];
  for (const instruction of [
    'Do not change the original audio.', "Don't remove the original soundtrack from B.",
    'Verander het originele geluid niet.', 'Ne modifie pas le son original.',
  ]) {
    const prompt = dance + ' ' + instruction;
    assert.deepEqual(ids(plan(prompt, sources)), [model.klingMotion], instruction);
    const quoted = select(prompt, sources);
    assert.equal(quoted.model, model.klingMotion);
    const payload = buildSelectedReferencePayload(quoted.model, {prompt, sources, durationSeconds: 6});
    assert.equal(payload.keep_original_sound, true);
    assert.equal(payload.video_url, 'video-B');
    assert.equal(payload.prompt, prompt);
  }
  for (const instruction of ['Remove the original audio.', 'Replace the original soundtrack.', 'Do not keep the original music.']) {
    assert.equal(select(dance + ' ' + instruction).model, model.kling4, instruction);
  }
  assert.throws(() => plan(dance + ' Do not remove the original soundtrack from A.'), {code: 'reference_model_unsupported'});
  assert.throws(() => plan(dance + ' Do not change the original audio while replacing the scene.'), {code: 'reference_model_unsupported'});
  assert.throws(() => plan('Do not change the original audio.', [clip, clip]), {code: 'reference_model_unsupported'});
});

test('an audio source label with an article must match the driving video', () => {
  const reverseDance = 'Make the person in photo B do exactly the same dance as the person in video A.';
  for (const [instruction, sources, still, driving] of [[dance, [photo, clip], 'A', 'B'], [reverseDance, [clip, photo], 'B', 'A']]) {
    for (const request of ['Keep the original audio from the source', 'Keep audio from the file', 'Behoud het originele geluid van de bron', 'Garde le son original de la source']) {
      assert.throws(() => plan(instruction + ' ' + request + ' ' + still + '.', sources), {code: 'reference_model_unsupported'}, request);
      assert.deepEqual(ids(plan(instruction + ' ' + request + ' ' + driving + '.', sources)), [model.klingMotion], request);
    }
  }
});

test('an instruction to avoid music cannot cancel a separate native resolution requirement', () => {
  for (const prompt of ['Export native 4K and do not add music.', 'Do not add music and export native 4K.',
    'Exporteer in 4K en voeg geen muziek toe.', 'Exporter en 4K et ne pas ajouter de musique.']) {
    assert.throws(() => plan(prompt, [photo, photo]), {code: 'reference_model_unsupported'}, prompt);
  }
  for (const prompt of ['Do not export 4K.', 'Do not export in 4K and 8K.', 'Exporteer niet in 4K.', 'Ne pas exporter en 4K.']) {
    assert.equal(plan(prompt, [photo, photo]).intent, 'general-reference', prompt);
  }
});

test('price failures never silently lower the quality tier or allow invalid quotes', () => {
  for (const price of [0, null, undefined, -1, NaN, 0.5, Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => select(painted, [photo, photo], {...prices, [model.seedance25]: price}), {code: 'reference_model_pricing_unavailable'});
  }
  assert.equal(select(painted, [photo, photo], {[model.seedance25]: 123}).estimateUsdMicros, 123);
  assert.throws(() => select('Light A with B.', [photo, photo], {[model.kling4]: 55}), {code: 'reference_model_pricing_unavailable'});
  assert.throws(() => select(painted, [photo, photo], Object.create(prices)), {code: 'reference_model_pricing_unavailable'});
  assert.throws(() => plan(' '.repeat(1901)), {code: 'invalid_reference_prompt'});
});
