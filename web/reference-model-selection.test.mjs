import test from 'node:test';
import assert from 'node:assert/strict';
import {REFERENCE_MODEL_IDS as model, buildSelectedReferencePayload} from './reference-model-adapters.mjs';
import {referenceModelCandidates, selectReferenceModel, REFERENCE_MODEL_EVIDENCE} from './reference-model-selection.mjs';

const photo = {kind: 'image', sha256: 'a'.repeat(64), verified: true, mime: 'image/jpeg', width: 1920, height: 1080, size: 500_000};
const clip = {kind: 'video', sha256: 'b'.repeat(64), verified: true, durationVerified: true, durationSeconds: 6,
  fps: 30, width: 1920, height: 1080, mime: 'video/mp4', size: 3_000_000};
const seedanceReviewedHashes = new Set([photo.sha256, clip.sha256]);
const prices = {[model.kling4]: 200, [model.seedance25]: 2000, [model.klingMotion]: 100, [model.dreamActor]: 200};
const plan = (prompt, sources = [photo, clip], durationSeconds = 6) => referenceModelCandidates({prompt, sources, durationSeconds, seedanceReviewedHashes});
const select = (prompt, sources = [photo, clip], rates = prices, durationSeconds = 6) =>
  selectReferenceModel({prompt, sources, durationSeconds, prices: rates, seedanceReviewedHashes});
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

test('a video outside Kling 4 limits has no generic fallback unless another model accepts both sources', () => {
  const prompt = 'Use the lighting from the video on the object in the photo.';
  const narrow = {...clip, width: 640, height: 640};
  const args = {prompt, sources: [photo, narrow], durationSeconds: 6};
  assert.throws(() => referenceModelCandidates(args), {code:'reference_model_unsupported'});
  assert.deepEqual(ids(referenceModelCandidates({...args, seedanceReviewedHashes})), [model.seedance25]);
  for (const video of [{...clip, fps: 22}, {...clip, fps: undefined}]) {
    assert.throws(() => plan(prompt, [photo, video]), {code:'reference_model_unsupported'});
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

test('a generic instruction cannot certify faces in either source and still has a two-image choice', () => {
  const prompt = 'Use B for the colors and A for the scene. No audio.';
  const fake = {...photo, faceFree: true, seedanceFaceReview: 'no faces'};
  for (const sources of [[fake, fake], [fake, clip], [clip, fake], [clip, clip]]) {
    const args = {prompt, sources, durationSeconds: 6};
    const available = ids(referenceModelCandidates(args));
    assert.ok(!available.includes(model.seedance25));
    if (sources.every(s => s.kind === 'image')) {
      assert.deepEqual(available, [model.kling4, model.klingO3]);
      const choice = selectReferenceModel({...args, prices: {[model.kling4]: 1410000, [model.klingO3]: 672000}});
      assert.equal(choice.model, model.klingO3);
      assert.equal(choice.selectionReason, 'price-among-suitable');
    } else {
      assert.deepEqual(available, [model.kling4]);
    }
  }
  for (const prompt of ['Give A a voice using B.', 'Make a square composition with A and B. No audio.',
    'Use the background from A with birds chirping.', 'Use the colors from A to decorate B.',
    'Paint B as in A. No sound in the first five seconds.', 'Combine A and B with birds chirping. No audio.']) {
    assert.ok(!ids(referenceModelCandidates({prompt, sources:[photo, photo], durationSeconds:6})).includes(model.klingO3));
  }
});

test('a new action in a source scene and a pure identity swap do not share the same model', () => {
  const source = {...clip, durationSeconds: 13 - 1 / 30, fps: 30};
  const sceneEditors = {klingEdit: true, recast: true};
  const newActions = [
    'Zet me in de scène buiten en laat me met beide handen tegen het raam naar binnen kijken.',
    'Put me into the scene from the video and have me look through the window.',
    'Place la personne sur la photo dans la scène de la vidéo, les mains contre la fenêtre.',
  ];
  const costs = {[model.kling4]: 3666000, [model.klingEdit]: 3666000, [model.recast]: 5850000};
  for (const sources of [[photo, source], [source, photo]]) {
    for (const prompt of newActions) {
      const input = {prompt, sources, durationSeconds: 13, prices: costs, sceneEditors};
      assert.ok(!ids(referenceModelCandidates(input)).includes(model.recast));
      assert.equal(selectReferenceModel(input).model, model.klingEdit);
    }
    const swap = {prompt: 'Vervang de persoon in de video door mij.', sources, durationSeconds: 13, prices: costs, sceneEditors};
    assert.equal(selectReferenceModel(swap).model, model.recast);
    for (const prompt of ['Replace the person in the video with the person in the photo.', 'Vervang de persoon in de video door de persoon op de foto.']) {
      assert.equal(selectReferenceModel({...swap, prompt}).model, model.recast);
    }
    for (const prompt of ['Place the performer from the video in the photo.', 'Zet de persoon uit de video op de foto.']) {
      assert.ok(!ids(referenceModelCandidates({...swap, prompt})).includes(model.klingEdit));
    }
    assert.equal(selectReferenceModel({...swap, sceneEditors: {...sceneEditors, recast: false}}).model, model.klingEdit);
  }
});

test('unimplemented frame bindings and requests for original sound cannot become generic prompts', () => {
  for (const prompt of ['Use A as the first frame and B as the last frame.', 'Start with image A and end on B.',
    'Gebruik A als eerste beeld en B als laatste frame.', 'Begin met foto A en eindig met foto B.',
    'Utilise A comme première image et B comme dernière image.', 'Commence par la photo A et termine par B.']) {
    assert.throws(() => plan(prompt, [photo, photo]), {code:'reference_model_unsupported'}, prompt);
  }
  for (const suffix of ['Keep the existing sound.', 'Retain the recorded soundtrack.',
    'Behoud het bestaande geluid.', 'Conserve le son existant.']) {
    assert.throws(() => plan('Change the colors from A to match B. ' + suffix), {code:'reference_model_unsupported'},suffix);
    assert.deepEqual(ids(plan(dance + ' ' + suffix)), [model.klingMotion],suffix);
  }
  for (const suffix of ['No audio.', 'Zonder geluid.', 'Sans son.']) {
    assert.ok(ids(referenceModelCandidates({prompt:'Use A for the colors in B. ' + suffix,
      sources:[photo, photo],durationSeconds:6})).includes(model.klingO3));
  }
});

test('an account ceiling moves the choice to the best tier that can be sold, never to a refusal while one fits', () => {
  const source = {...clip, durationSeconds: 13 - 1 / 30, fps: 30};
  const sceneEditors = {klingEdit: true, recast: true};
  const costs = {[model.kling4]: 3666000, [model.klingEdit]: 3666000, [model.recast]: 5850000};
  const swap = {prompt: 'Vervang de persoon in de video door mij.', sources: [photo, source], durationSeconds: 13, prices: costs, sceneEditors};
  const ranked = Object.fromEntries(referenceModelCandidates(swap).candidates.map(c => [c.model, c.qualityRank]));
  assert.ok(ranked[model.recast] > ranked[model.klingEdit] && ranked[model.klingEdit] > ranked[model.kling4]);
  // No ceiling, and a ceiling everything fits under, both keep the best tier.
  assert.equal(selectReferenceModel(swap).model, model.recast);
  assert.equal(selectReferenceModel({...swap, sellable: () => true}).model, model.recast);
  // A ceiling below the best tier's estimate offers the next tier that fits.
  const seen = [];
  const under = limit => (id, estimate) => { seen.push([id, estimate]); return estimate <= limit; };
  const next = selectReferenceModel({...swap, sellable: under(4000000)});
  assert.equal(next.model, model.klingEdit);
  assert.equal(next.estimateUsdMicros, 3666000);
  assert.equal(next.selectionReason, 'scene-replacement');
  assert.deepEqual(seen, [[model.recast, 5850000], [model.klingEdit, 3666000]], 'lower tiers are not consulted once one fits');
  // The reason stays one the released apps already know.
  const known = new Set(['specialist-motion', 'scene-replacement', 'comparative-quality', 'price-among-suitable', 'compatible-inputs']);
  for (const limit of [1, 3666000, 4000000, 6000000]) assert.ok(known.has(selectReferenceModel({...swap, sellable: under(limit)}).selectionReason));
  // Only the generic model fits: it is offered, with an honest reason.
  const generic = selectReferenceModel({...swap, sellable: id => id === model.kling4});
  assert.equal(generic.model, model.kling4);
  assert.notEqual(generic.selectionReason, 'scene-replacement');
  // Nothing fits: the original best choice comes back for the caller's limit check to refuse.
  assert.deepEqual(selectReferenceModel({...swap, sellable: () => false}), selectReferenceModel(swap));
  // Anything but an explicit true is not a permission.
  for (const answer of [undefined, null, 1, 'yes', {}]) {
    assert.deepEqual(selectReferenceModel({...swap, sellable: () => answer}), selectReferenceModel(swap));
  }
  assert.throws(() => selectReferenceModel({...swap, sellable: true}), TypeError);
});

test('a ceiling never hides a price outage in the best tier and never offers an unpriced lower tier', () => {
  const source = {...clip, durationSeconds: 13 - 1 / 30, fps: 30};
  const sceneEditors = {klingEdit: true, recast: true};
  const swap = {prompt: 'Vervang de persoon in de video door mij.', sources: [photo, source], durationSeconds: 13, sceneEditors};
  const pricingError = error => error?.code === 'reference_model_pricing_unavailable';
  // Best tier unpriced: still blocked, with or without a ceiling.
  for (const sellable of [undefined, () => true, () => false]) {
    assert.throws(() => selectReferenceModel({...swap, prices: {[model.klingEdit]: 3666000, [model.kling4]: 3666000}, sellable}), pricingError);
  }
  // Best tier over the ceiling and the next tier unpriced: skip it, offer the priced tier below.
  const lower = selectReferenceModel({...swap, prices: {[model.recast]: 5850000, [model.kling4]: 3666000}, sellable: (id, estimate) => estimate <= 4000000});
  assert.equal(lower.model, model.kling4);
  // Two models in the chosen tier within the ceiling: the cheaper one, as before.
  const tied = {prompt: exactText, sources: [photo, clip], durationSeconds: 6, seedanceReviewedHashes};
  const both = referenceModelCandidates(tied).candidates;
  if (both.filter(c => c.qualityRank === Math.max(...both.map(x => x.qualityRank))).length === 1) {
    const top = both.find(c => c.qualityRank === Math.max(...both.map(x => x.qualityRank))).model;
    const other = both.find(c => c.model !== top).model;
    const rates = {[top]: 5000000, [other]: 1000000};
    assert.equal(selectReferenceModel({...tied, prices: rates}).model, top);
    assert.equal(selectReferenceModel({...tied, prices: rates, sellable: (id, estimate) => estimate <= 2000000}).model, other);
  }
});
