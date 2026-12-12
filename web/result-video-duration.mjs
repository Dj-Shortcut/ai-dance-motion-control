// ISO-BMFF times are integer ticks. Measure only the timed video samples.
// The existing workflow accepts 125 ms of encoding/trim drift (3 frames at 24 fps).
export const RESULT_DURATION_TOLERANCE_SECONDS = 0.125;

// O3 editing returns whole seconds at its own frame rate, whatever the clip's
// rate was. Losing a paid video over a few frames is worse than that drift.
export const SWAP_RESULT_DURATION_TOLERANCE_SECONDS = 0.5;
const O3_EDIT = 'fal-ai/kling-video/o3/standard/video-to-video/edit';

export class ResultDurationMismatchError extends Error {
  constructor(seconds) {
    super('Returned video duration differs from the confirmed duration');
    this.seconds = seconds;
  }
}

// A mismatch refunds a customer. The owner pays the provider directly and gets
// nothing back, so rejecting their video only loses it: accept any length.
export function resultDurationTolerance(quote) {
  if (quote?.fundingKind === 'owner-provider') return Infinity;
  return quote?.model === O3_EDIT ? SWAP_RESULT_DURATION_TOLERANCE_SECONDS : RESULT_DURATION_TOLERANCE_SECONDS;
}

export function expectedResultDuration(quote) {
  const source = quote?.durationSeconds;
  if (!Number.isFinite(source) || source < 3 || source > 30) throw Error('Missing confirmed clip duration');
  // The v4 edit payload explicitly requests this many whole output seconds.
  // Motion control, O3 reference editing, and Recast edit the selected clip itself.
  return quote.model === 'kling/v4/video-to-video/edit' ? Math.ceil(source) : source;
}

export function fullClipTimeline(timescale) {
  let decodeTime = 0;
  const samples = [];
  return {
    startFragment(time) {
      if (!Number.isSafeInteger(time) || time < 0) throw Error('Invalid fragment decoding time');
      decodeTime = time;
    },
    sample(duration, offset = 0) {
      if (!Number.isSafeInteger(duration) || duration <= 0) throw Error('Missing video sample duration');
      const start = decodeTime + offset, end = start + duration;
      decodeTime += duration;
      if (![start, end, decodeTime].every(Number.isSafeInteger)) throw Error('Invalid sample time');
      samples.push({start, end});
    },
    duration(edit) {
      if (!samples.length) throw Error('Missing timed video samples');
      samples.sort((a, b) => a.start - b.start);
      const first = samples[0].start;
      let end = first;
      for (const sample of samples) {
        if (sample.start > end) throw Error('Gap in video presentation');
        end = Math.max(end, sample.end);
      }
      if (!edit) {
        // Encoders can offset the first presentation timestamp for B-frame ordering.
        if (Math.abs(first) > timescale * RESULT_DURATION_TOLERANCE_SECONDS) throw Error('Unexpected video start');
        return (end - first) / timescale;
      }
      // Empty edits contain no frames and never count towards the delivery.
      // Measure the intersection of each visible edit with real presentation
      // samples. Some muxers round the end of an edit to the nearest frame.
      const rounding = Math.max(timescale / edit.movieTimescale, Math.min(samples.at(-1).end-samples.at(-1).start, timescale*RESULT_DURATION_TOLERANCE_SECONDS));
      let visible = 0, previousEnd = -Infinity;
      for (const segment of edit.segments) {
        const limit = segment.start + segment.seconds * timescale;
        if (segment.start < previousEnd || segment.start < first-rounding || limit > end+rounding) throw Error('Edit exceeds timed video');
        const ticks = Math.min(end,limit)-Math.max(first,segment.start);
        if (ticks <= 0) throw Error('Video edit contains no frames');
        visible += ticks;
        previousEnd = limit;
      }
      return visible / timescale;

    }
  };
}

export function readVideoEdit({track, movie, child, one, need, u32, view}) {
  const edits = track.filter(box => box.type === 'edts');
  if (!edits.length) return null;
  if (edits.length !== 1) throw Error('Ambiguous movie edit');
  const list = one(child(edits[0]), 'elst'), header = one(movie, 'mvhd');
  need(header, 16);
  const movieVersion = view.getUint8(header.start);
  if (movieVersion > 1) throw Error('Invalid movie timescale');
  const scaleOffset = movieVersion === 0 ? 12 : 20;
  need(header, scaleOffset + 4);
  const movieTimescale = u32(header.start + scaleOffset);
  need(list, 8);
  const version = view.getUint8(list.start), wide = version === 1;
  const count = u32(list.start + 4), width = wide ? 20 : 12;
  if (!movieTimescale || version > 1 || count < 1 || count > 32 || list.end !== list.start + 8 + count * width) throw Error('Unsupported video edit list');
  const segments = [];
  let emptySeconds = 0;
  for (let i=0;i<count;i++) {
    const p = list.start + 8 + i*width;
    const ticks = wide ? Number(view.getBigUint64(p)) : u32(p);
    const start = wide ? Number(view.getBigInt64(p + 8)) : view.getInt32(p + 4);
    const rate = view.getInt32(p + (wide ? 16 : 8));
    if (!Number.isSafeInteger(ticks) || !ticks || !Number.isSafeInteger(start) || start < -1 || rate !== 65536) throw Error('Unsupported video edit');
    const seconds = ticks/movieTimescale;
    if (start === -1) emptySeconds += seconds;
    else segments.push({start,seconds});
  }
  if (!segments.length || emptySeconds > RESULT_DURATION_TOLERANCE_SECONDS) throw Error('Excessive blank video time');
  return {movieTimescale,segments};
}
