// The catalogue and the technical constraints are shared with the actual Fal transports.
import {REFERENCE_MODEL_IDS as models, referenceModelAccepts} from './reference-model-adapters.mjs';

const cellCog = 'https://cellcog.ai/blog/seedance-2-5-vs-kling-4-0/';
const awBench = 'https://arxiv.org/html/2601.21716v1#S5.SS2';
const omniVBench = 'https://wxliii.github.io/OmniVBench/benchmark.html';

// Only compare marks within one row. CellCog used one take, mostly 720p, Seedance
// through its own agent and Kling through Fal. These are task analogues, not RIG tests.
function scorecard(test, seedance, kling) {
  return {
    source: cellCog, test, scale: 70,
    scores: {[models.seedance25]: seedance, [models.kling4]: kling},
  };
}
export const REFERENCE_MODEL_EVIDENCE = Object.freeze({
  'source-video-edit': {source: 'https://fal.ai/models/kling/v4/video-to-video/edit/api', scope: 'documented-source-video-edit-with-image'},
  'source-person-recast': {source: 'https://fal.ai/models/minimax/h3-max/recast/api', scope: 'documented-person-replacement-preserving-performance'},
  'cellcog-motion': scorecard(10, 47, 44),
  'cellcog-exact-text': scorecard(4, 39, 43),
  'cellcog-ballistic-motion': scorecard(3, 36, 40),
  'cellcog-painted-character': scorecard(5, 41, 40),
  'cellcog-tracking-shot': scorecard(7, 38, 40),
  'awbench-motion': {
    source: awBench, scope: 'author-study-human-and-cartoon-motion',
    dreamActorHumanMotion: 4.24, scale: 5,
    comparison: 'Study reports comparable overall motion-model performance; the Kling 2.6 service tier is unspecified.',
  },
  'kling-o3-reference': {
    source: 'https://fal.ai/models/fal-ai/kling-video/o3/pro/reference-to-video/api',
    scope: 'documented-two-image-reference',
    comparison: 'Supports ordered image references. No paired RIG quality measurement.',
  },
  'dreamactor-character': {
    source: 'https://fal.ai/models/fal-ai/bytedance/dreamactor/v2', scope: 'documented-character-animation',
    comparison: 'Pet animation is documented. The AW Bench human scores are not measurements on pets.',
  },
  'omnivbench-reference': {
    source: omniVBench, scope: 'multicontent-and-cross-aspect',
    pairedExamples: 'https://fal.ai/learn/devs/kling-4-0-vs-seedance-2-5',
    examplesScope: 'Fal published both outputs for reference shots, including a still plus an orbit clip, without scoring a winner. The Seedance example uses the US endpoint.',
    comparison: 'Evaluated Seedance 2.5 and earlier Kling versions. No matched Kling 4 comparison.',
  },
});

function normalized(prompt) {
  return prompt.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
    .replace(/[’']/g, ' ').replace(/\s+/g, ' ').trim();
}

const photoWord = '(?:photo|foto|image|afbeelding|picture|still)';
const videoWord = '(?:video|clip|filmpje|film|reel)';
const ordinal = '(?:first|second|eerste|tweede|premier|premiere|deuxieme|seconde?)';

function referenceWord(text, kind, label, index) {
  const word = kind === 'image' ? photoWord : videoWord;
  const position = index === 0 ? '(?:first|eerste|premier|premiere)' : '(?:second|tweede|deuxieme|seconde?)';
  // Collapse typed labels before generic words. Leave contradictory labels intact:
  // the anchored grammar then cannot assign an image role to a labelled video.
  return text.replace(new RegExp('\\b(?:' + word + ' ' + label + '|' + position + ' ' + word + '|' + word + ' ' + position + ')\\b', 'g'), kind)
    .replace(new RegExp('\\b' + word + '\\b(?! [ab]\\b| ' + ordinal + '\\b)', 'g'), kind);
}
function motionRoles(text, sources) {
  const photoIndex = sources.findIndex(source => source.kind === 'image');
  const clipIndex = sources.findIndex(source => source.kind === 'video');
  if (photoIndex < 0 || clipIndex < 0) return null;
  const labels = ['a', 'b'];
  let bound = referenceWord(text, 'image', labels[photoIndex], photoIndex);
  bound = referenceWord(bound, 'video', labels[clipIndex], clipIndex);
  bound = bound.replace(/\b(?:source|bron|bestand|file|fichier|reference) ([ab])\b/g,
    (_, label) => label === labels[photoIndex] ? 'image' : 'video');
  // Bare A/B after a preposition are common in the two-file composer.
  bound = bound.replace(/\b(from|in|on|of|uit|van|op|de|dans|sur) ([ab])(?= |[.,!?]|$)/g,
    (whole, prep, label, offset, input) => {
      const next = input.slice(offset + whole.length).trimStart().split(/\s/, 1)[0];
      if (label === 'a' && /^(?:person|scene|band|dog|concert|video|photo|dance)$/.test(next)) return whole;
      return prep + ' ' + (label === labels[photoIndex] ? 'image' : 'video');
    });
  bound = bound.replace(/^(?:please |alsjeblieft |s il te plait )/, '').replace(/[.!?]+$/, '').trim();
  const subject = '(?:(?:the |de |het |le |la |mon |ma |my |mijn )?(?:person|persoon|personne|man|woman|vrouw|dancer|danser|danseur|danseuse|character|personage|personnage|dog|hond|chien|cat|kat|chat|pet|mascot|robot)|me|mij|moi)';
  const fromImage = '(?:in|on|from|op|uit|van|sur|dans|de) (?:the |de |het |la |l )?image';
  const fromVideo = '(?:in|on|from|of|as in|op|uit|van|de|dans|du|sur) (?:the |de |het |la |le |l )?video';
  const action = '(?:dance|dances|moves|movements|motion|choreography|dans|dansje|beweging|bewegingen|choreografie|danse|mouvements|choregraphie)';
  const person = '(?<animatedSubject>' + subject + ')' + '(?: ' + fromImage + ')?';
  const degree = '(?:(?:exactly |exactement |precies |exact )?(?:the |de |het |la |le |les )?(?:same |dezelfde |hetzelfde |meme |memes )?)';
  const driver = '(?:(?:as|like|comme) ' + subject + ' )?' + fromVideo;
  // DreamActor has no prompt field. Match the entire instruction; a second scene,
  // camera or soundtrack instruction must reach a model that can receive it.
  const patterns = [
    '(?:make|let|have) ' + person + ' (?:do|perform|copy|follow|repeat) ' + degree + action + ' ' + driver,
    '(?:make|let|have) ' + person + ' dance (?:exactly )?(?:like|as) (?:(?:the )?(?:person|dancer) )?' + fromVideo,
    '(?:make|let|have) ' + person + ' (?:reproduce|mimic|match) ' + degree + action + ' ' + driver,
    '(?:have|make|let) ' + person + ' (?:dance|move) (?:to|with) ' + degree + action + ' ' + fromVideo,
    '(?:laat|doe) ' + person + ' ' + degree + action + ' (?:doen|uitvoeren|nadoen) (?:zoals|als) (?:(?:de )?(?:persoon|danser) )?' + fromVideo,
    '(?:laat|doe) ' + person + ' ' + degree + action + ' ' + fromVideo + ' (?:nadoen|na doen|overnemen|volgen|herhalen|uitvoeren|kopieren)',
    '(?:laat|doe) ' + person + ' (?:precies )?(?:dansen|bewegen) (?:zoals|als) (?:(?:de )?(?:persoon|danser) )?' + fromVideo,
    '(?:fais|faire) (?:danser|bouger) ' + person + ' (?:exactement )?comme (?:(?:la |le )?(?:personne|danseur) )?' + fromVideo,
    '(?:fais|faire) (?:reproduire|imiter) (?:a )?' + person + ' ' + degree + action + ' ' + fromVideo,
    '(?:transfer|copy|apply|zet|kopieer|transfere|copie|applique) ' + degree + action + ' ' + fromVideo +
      ' (?:to|onto|op|over op|naar|sur|a) ' + person + '(?: over)?',
  ];
  for (const pattern of patterns) {
    const match = new RegExp('^' + pattern + '$').exec(bound);
    if (match) {
      return {
        roles: {appearance: photoIndex, motion: clipIndex},
        humanPerformer: likelyRealSubject.test(match.groups.animatedSubject),
      };
    }
  }
  return null;
}

const likelyRealSubject = /\b(me|mij|mezelf|myself|moi|person|persoon|personne|man|woman|vrouw|dancer|danser|danseur|danseuse|people|mensen)\b/;
function likelyHumanReference(text) {
  if (/\b(person|persoon|personne|man|woman|vrouw|dancer|danser|danseur|danseuse|people|mensen|selfie|headshot|mezelf|myself)\b/.test(text)) return true;
  if (/\b(my face|mijn gezicht|mon visage|photo of me|foto van mij|photo de moi)\b/.test(text)) return true;
  return /\b(?:put|place|show|insert|make|let|have|laat|doe|zet|plaats|toon|mets|montre|fais) (?:me|mij|moi)\b(?! (?:a|an|een|un|une) (?:clip|video|film|filmpje|scene|animatie|animation)\b)/.test(text);
}

const negation = /\b(?:no|never|not|don t|geen|niet|zonder|pas|sans|jamais)\b/;
const creativeTasks = [
  ['exact-text', 'cellcog-exact-text', /\b(text|tekst|texte|letters?|lettres?|words?|woorden|mots?)\b/, /\b(exact\w*|spell\w*|writ\w*|legib\w*|leesbaar|spellen|schrijf\w*|lisible|ecris|ecrire)\b/],
  ['physics', 'cellcog-ballistic-motion', /\b(throw\w*|toss\w*|flip\w*|gooi\w*|werp\w*|lanc\w*|jongl\w*|jugg\w*|ballistic|ballistisch|balistique|bounce\w*|stuiter\w*|rebondi\w*)\b/, /\b(arc|land\w*|vall?en|boog|zwaartekracht|physics|trajectory|trajectoire|gravite|retombe\w*|gravity|air|lucht)\b/],
  ['painted-character', 'cellcog-painted-character', /\b(painted|painterly|gouache|paint\w*|aquarel\w*|geschilder\w*|peint\w*|watercolou?r)\b/, /\b(cartoon|mascot\w*|character|personage|personnage|tekenfilm|animation|animatie|anime)\b/],
  ['tracking-shot', 'cellcog-tracking-shot', /\b(camera|drone|shot|plan)\b/, /\b(track\w*|travelling|suivi|dolly|volgshot|volgt|volg|achtervolgt)\b/],
];

function error(code) {
  return Object.assign(new Error(code), {code});
}

// Extra audio requirements are actionable only when the chosen adapter actually
// retains the driving video's audio. A prompt field alone cannot do that.
const soundWords = /\b(audio|soundtrack|sound|music|geluid|muziek|bande son|piste sonore|son)\b/;
const audioOnly = /^(?:keep|retain|preserve|use|behoud|bewaar|gebruik|garde|garder|conserve|conserver|utilise) (?:the |het |de |le |la |l )?(?:(?:original|existing|current|recorded|originele?|oorspronkelijke?|bestaande?|huidige?|opgenomen) )?(?:audio|soundtrack|sound|music|geluid|muziek|bande son|piste sonore|son)(?: original| d origine| existant| actuel| enregistre)?(?: (?:from|of|van|uit|de|du) (?:the |de |het |le |la )?(?:source |bron |bestand |file |fichier |driving )?(?:(?:video|clip|filmpje) ?)?(?<source>[ab])?)?(?: unchanged| verbatim| onveranderd| a l identique| inchange)?$/;
const exactWords = /\b(unchanged|verbatim|identical|onveranderd|identiek|a l identique|inchange\w*)\b/;

// Express a negated change to the audio itself as a preservation instruction.
// Keep the object, including any source label, for the same checks as "keep".
function canonicalAudioClause(clause) {
  const beforeObject = /^(?:(?:do not|don t|never) (?:change|alter|replace|remove|mute)|ne (?:changez?|modifiez?|supprimez?|remplacez?) pas|ne pas (?:changer|modifier|supprimer|remplacer)) (.+)$/;
  const afterObject = /^(?:verander|verwijder|vervang|wijzig|demp) (.+) niet$/;
  const object = beforeObject.exec(clause)?.[1] ?? afterObject.exec(clause)?.[1];
  if (!object) return clause;
  const noun = object.replace(/^(?:(?:the|het|de|le|la|l) )?(?:(?:original|existing|current|recorded|originele?|oorspronkelijke?|bestaande?|huidige?|opgenomen) )?/, '');
  return soundWords.exec(noun)?.index === 0 ? 'keep ' + object + ' unchanged' : clause;
}

function originalAudioRequest(clause) {
  if (negation.test(clause) || !soundWords.test(clause)) return false;
  if (exactWords.test(clause) || audioOnly.exec(clause)?.groups.source) return true;
  if (!/^(?:keep|retain|preserve|use|behoud|bewaar|gebruik|garde|garder|conserve|conserver|utilise)\b/.test(clause)) return false;
  return /\b(original\w*|existing|current|recorded|oorspronkelijk\w*|bestaand\w*|huidig\w*|opgenomen|d origine|existant\w*|actuel\w*|enregistr\w*)\b/.test(clause) ||
    /\b(?:from|of|van|uit|de|du) (?:the |de |het |le |la )?(?:source |bron |bestand |driving )?(?:video|clip|filmpje|[ab])\b/.test(clause);
}

// The silent O3 contract requires an explicit instruction about the whole output.
// A prompt which merely omits audio (or asks for silence only in one shot) is
// not permission to discard its other requirements.
function asksForSilentOutput(text) {
  const clauses = text.split(/[.,;!?]+/).map(clause => clause.trim()).filter(Boolean);
  const silent = /^(?:no (?:audio|sound)|without (?:any )?(?:audio|sound)|(?:keep|make) (?:it|the (?:output|video|clip)) (?:completely )?silent|(?:a )?silent (?:video|clip)|zonder (?:geluid|audio)|geen (?:geluid|audio)|(?:maak|houd) (?:de |het )?(?:video|clip|filmpje|resultaat) (?:stil|zonder geluid)|sans (?:son|audio)|(?:video|clip) (?:muet|muette)|(?:garde|rends) (?:la video muette|le clip muet))$/;
  if (!clauses.some(clause => silent.test(clause))) return false;
  const other = clauses.filter(clause => !silent.test(clause)).join(' ');
  return !soundWords.test(other) && !/\b(chirp\w*|tweet\w*|sing\w*|say\w*|speak\w*|dialog\w*|ringing|voice\w*|narrat\w*|whistl\w*|chant\w*|parl\w*|gazouill\w*|fluit\w*|zing\w*|spre(e)?k\w*)\b/.test(other);
}

function describe(text, sources) {
  const parts = text.split(/\s*(?:[.,;!?]+|\b(?:and|en|et)\b)\s*/).filter(Boolean).map(canonicalAudioClause);
  // Reference images guide appearance; none of the current adapters binds the
  // prepared photos as exact start/end frames or an exact source frame.
  const boundaryFrame = /\b(?:(?:first|last|initial|final|opening|closing|start|end) (?:frame|keyframe)|(?:eerste|laatste|initiele|finale) (?:frame|beeld|afbeelding)|(?:premier|premiere|dernier|derniere) (?:frame|image)|image (?:initiale|finale))\b/;
  const orderedAnchors = /\b(?:start|begin|open|end|finish|close) (?:with|on|at) (?:source |file |photo |image |clip |video )?[ab]\b|\b(?:begin|start|eindig|eindigt) met (?:bron |bestand |foto |clip |video )?[ab]\b|\b(?:commence|commencer|termine|terminer|finit|finir) (?:avec|par|sur) (?:(?:la |le |l )?(?:source |fichier |photo |clip |image |video ))?[ab]\b/;
  if (parts.some(clause => !negation.test(clause) && (boundaryFrame.test(clause) || orderedAnchors.test(clause)))) {
    return {intent: 'exact-source-frame', unsupported: true};
  }
  const audioPart = parts.find(originalAudioRequest);
  if (audioPart) {
    const remainder = parts.filter(part => part !== audioPart).join('. ');
    const motion = motionRoles(remainder, sources);
    const audioMatch = audioOnly.exec(audioPart);
    const namedSource = audioMatch?.groups.source;
    if (motion?.humanPerformer && audioMatch && (!namedSource || (namedSource === 'a' ? 0 : 1) === motion.roles.motion)) return {intent: 'motion-transfer', ...motion, originalAudio: true, evidenceId: 'awbench-motion'};
    return {intent: 'original-audio', unsupported: true};
  }
  const motion = motionRoles(text, sources);
  if (motion) return {intent: 'motion-transfer', ...motion, evidenceId: 'cellcog-motion'};
  const clauses = text.split(/[.,;!?\n]|\b(?:but|maar|mais)\b/).flatMap(clause => {
    if (!negation.test(clause)) return [clause];
    // Dutch 'en' joins commands; French 'en' introduces a format ('exporter en 4K').
    const conjunction = /\b(?:geen|niet|zonder)\b/.test(clause) ? /\b(?:and|en|et)\b/ : /\b(?:and|et)\b/;
    return clause.split(conjunction).filter(command => !negation.test(command));
  });
  const positive = clauses.join('. ');
  // The reference adapters used here generate video; prompt-only audio or
  // pixel identity is not a source-preserving compositor/remux.
  if (clauses.some(clause => /\b(?:export|output|render|exporteer|uitvoer|rendu|sortie)\w*\b/.test(clause) &&
      /\b(?:4k|8k|2160p|4320p)\b/.test(clause))) return {intent: 'unsupported-resolution', unsupported: true};
  if (/\b(?:pixel[- ]perfect|pixel voor pixel|au pixel pres|bit[- ]identical|bit voor bit|bit a bit)\b/.test(positive) ||
      clauses.some(clause => originalAudioRequest(clause.trim()))) {
    return {intent: 'exact-preservation', unsupported: true};
  }
  const scene = /\b(scene|scenes|decor|stage|podium|background|achtergrond|concert|dance video|dansvideo|dansclip|video|clip|film|orchestra|orkest|orchestre)\b/;
  const replacement = /\b(replace|recast|swap|vervang\w*|remplac\w*)\b/;
  const insertion = /\b(place|put|insert|zet|plaats\w*|mets|mettre|inser\w*)\b/;
  const placement = /\b(into|onto|in|on|at|op|dans|sur)\b/;
  const edit = clauses.some(clause => scene.test(clause) &&
    (replacement.test(clause) || (insertion.test(clause) && placement.test(clause))));
  if (edit) return {intent: 'scene-replacement', evidenceId: 'omnivbench-reference'};
  const composition = /\b(make|combine|merge|create|maak|combineer|voeg|creer|cree|combine|reunis|fusionne)\b/;
  if (scene.test(positive) && composition.test(positive)) {
    return {intent: 'scene-composition', evidenceId: 'omnivbench-reference'};
  }
  const matches = creativeTasks.filter(([, , subject, effect]) => clauses.some(clause => subject.test(clause) && effect.test(clause)));
  if (matches.length === 1) return {intent: matches[0][0], evidenceId: matches[0][1]};
  return {intent: 'general-reference', evidenceId: 'omnivbench-reference'};
}

// A source editor keeps the existing shot as the base. If the user explicitly
// puts something into a still image, preserve both references for composition.
function videoIsBase(text, sources) {
  const photoIndex = sources.findIndex(source => source.kind === 'image');
  if (photoIndex < 0 || !sources.some(source => source.kind === 'video')) return false;
  if (purePersonSwap(text)) return true;
  const article = '(?:(?:the|my|de|het|mijn|la|le|ma|mon) )?';
  const preposition = '\\b(?:in|into|onto|on|op|dans|sur) ';
  const byLabel = index => '(?:source|bron|bestand|file|fichier) ' + ['a','b'][index];
  const photoDestination = new RegExp(preposition + article + '(?:' + photoWord + '|' + byLabel(photoIndex) + ')\\b').exec(text);
  if (!photoDestination) return true;
  // In "put the person in the photo into the scene", the first preposition
  // describes the subject. The next destination is the actual video setting.
  const clause = text.slice(photoDestination.index + photoDestination[0].length).split(/[.,;!?]/, 1)[0];
  return new RegExp('^\\s+' + preposition + article + '(?:scene|' + videoWord + '|' + byLabel(1 - photoIndex) + ')\\b').test(clause);
}

// Only pure identity swaps can use an editor which preserves the performance.
// Requests for a new action, a different setting or an additional character
// require an instruction-following video editor.
function purePersonSwap(text) {
  return [
    /^(?:replace|swap) (?:the )?(?:person|dancer|performer) in (?:the )?(?:video|clip)(?: [ab])? with (?:me|the person (?:in|from) (?:the )?(?:photo|image)(?: [ab])?)[.!]?$/,
    /^vervang (?:de )?(?:persoon|danser|acteur) in (?:de |het )?(?:video|clip|filmpje|dansvideo)(?: [ab])? door (?:mij|de persoon (?:op|uit) (?:de )?foto(?: [ab])?)[.!]?$/,
    /^remplace (?:la |le )?(?:personne|danseur|danseuse) (?:de|dans) la video(?: [ab])? par (?:moi|la personne (?:de|sur) la photo(?: [ab])?)[.!]?$/,
  ].some(pattern => pattern.test(text));
}

export function referenceModelCandidates({prompt, sources, durationSeconds, sceneEditors = {}, seedanceReviewedHashes}) {
  if (typeof prompt !== 'string' || !prompt.trim() || prompt.length > 1900) throw error('invalid_reference_prompt');
  if (!Array.isArray(sources) || sources.length !== 2 || sources.some(source => !['image', 'video'].includes(source?.kind))) {
    throw error('reference_model_unsupported');
  }
  // Catch an explicit file label/type contradiction before it becomes instructions
  // to the provider. A lowercase English 'a' or French 'à' can be an article.
  for (const [, type, label] of prompt.matchAll(new RegExp('\\b(' + photoWord + '|' + videoWord + ')\\s+([ab])\\b', 'gi'))) {
    if (label !== label.toUpperCase()) continue;
    const claimedKind = new RegExp('^' + photoWord + '$', 'i').test(type) ? 'image' : 'video';
    if (sources[label === 'A' ? 0 : 1].kind !== claimedKind) throw error('reference_model_unsupported');
  }
  const text = normalized(prompt);
  const {intent, evidenceId, roles, humanPerformer, originalAudio, unsupported} = describe(text, sources);
  const candidates = [];
  function add(model, qualityRank, evidence) {
    if (referenceModelAccepts(model, {sources, durationSeconds, seedanceReviewedHashes})) {
      candidates.push({model, qualityRank, evidenceId: evidence});
    }
  }
  if (!unsupported) {
    const measured = REFERENCE_MODEL_EVIDENCE[evidenceId].scores;
    for (const model of originalAudio ? [] : [models.kling4, models.seedance25]) {
      // BytePlus' real-human-face restriction also applies to motion references.
      // https://docs.byteplus.com/en/docs/ModelArk/seedance-2-5
      if (model === models.seedance25 && (humanPerformer || likelyHumanReference(text))) continue;
      const winsMatchedTest = measured && measured[model] === Math.max(...Object.values(measured));
      add(model, winsMatchedTest ? 1 : 0, evidenceId);
    }
    // O3 accepts ordered stills and has no paired benchmark against Kling 4
    // here. Offer it for otherwise-unmeasured silent two-photo requests only.
    const explicitMediaDirection = /\b(portrait|landscape|vertical\w*|horizont\w*|vierkant|square|carre|breedbeeld|widescreen|sing\w*|zing\w*|zingt|chant\w*|narrat\w*|voice|stem|voix|dialo\w*|speech|bark\w*)\b|(?:16[:/]9|9[:/]16|1[:/]1)/;
    if (intent === 'general-reference' && asksForSilentOutput(text) && !explicitMediaDirection.test(text) && !candidates.some(c => c.model === models.seedance25)) {
      add(models.klingO3, 0, 'kling-o3-reference');
    }
    if (intent === 'scene-replacement' && videoIsBase(text, sources) && !soundWords.test(text)) {
      if (sceneEditors.klingEdit === true) add(models.klingEdit, 2, 'source-video-edit');
      if (sceneEditors.recast === true && purePersonSwap(text)) add(models.recast, 3, 'source-person-recast');
    }
    if (roles) {
      // Policy tier 2: purpose-built motion transfer, with a comparative
      // human study. Rank is a suitability decision, never a benchmark score.
      if (!originalAudio) add(models.dreamActor, 2, humanPerformer ? 'awbench-motion' : 'dreamactor-character');
      if (humanPerformer) add(models.klingMotion, 2, 'awbench-motion');
    }
  }
  if (!candidates.length) throw error('reference_model_unsupported');
  return {intent, ...(roles ? {roles} : {}), candidates};
}

// `sellable(model, estimateUsdMicros)` is the caller's account-specific ceiling:
// the provider cost limit and, for a customer, a retail price with margin that
// fits the per-video cap. The best suitable tier is tried first. Only when none
// of its models can be sold to this account does the next tier get a turn, so a
// customer is offered a model that fits instead of a refusal. With nothing
// sellable the original best choice is returned and the caller's own limit
// check reports it, exactly as before.
export function selectReferenceModel({prompt, sources, durationSeconds, prices, sceneEditors, seedanceReviewedHashes, sellable}) {
  if (sellable !== undefined && typeof sellable !== 'function') throw TypeError('Invalid sellable check');
  const {intent, candidates} = referenceModelCandidates({prompt, sources, durationSeconds, sceneEditors, seedanceReviewedHashes});
  const priced = candidate => {
    const price = prices && Object.hasOwn(prices, candidate.model) ? prices[candidate.model] : null;
    return Number.isSafeInteger(price) && price > 0 ? {...candidate, intent, estimateUsdMicros: price} : null;
  };
  const ranks = [...new Set(candidates.map(candidate => candidate.qualityRank))].sort((a, b) => b - a);
  // An unknown price in the best tier still blocks the quote: a temporary price
  // outage must not silently downgrade the request.
  const best = candidates.filter(candidate => candidate.qualityRank === ranks[0]).map(candidate => {
    const offer = priced(candidate);
    if (!offer) throw error('reference_model_pricing_unavailable');
    return offer;
  });
  let offers = best;
  if (sellable) {
    for (const rank of ranks) {
      const tier = rank === ranks[0] ? best : candidates.filter(candidate => candidate.qualityRank === rank).map(priced).filter(Boolean);
      const within = tier.filter(offer => sellable(offer.model, offer.estimateUsdMicros) === true);
      if (within.length) { offers = within; break; }
    }
  }
  const chosen = offers.sort((a, b) => a.estimateUsdMicros - b.estimateUsdMicros || a.model.localeCompare(b.model))[0];
  let selectionReason = offers.length > 1 ? 'price-among-suitable' : 'compatible-inputs';
  if (chosen.evidenceId === 'source-video-edit' || chosen.evidenceId === 'source-person-recast') selectionReason = 'scene-replacement';
  else if (chosen.intent === 'motion-transfer' && chosen.qualityRank === 2) selectionReason = 'specialist-motion';
  else if (chosen.qualityRank === 1 && candidates.some(candidate => candidate.qualityRank < chosen.qualityRank)) selectionReason = 'comparative-quality';
  return {...chosen, selectionReason};
}
