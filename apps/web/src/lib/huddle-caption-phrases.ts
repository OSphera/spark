// Cuts what a microphone hears into phrases, for a huddle's captions: the speech model takes a phrase
// at a time, and reads one of a few seconds better and sooner than a longer one. A phrase starts as
// the microphone gets as loud as speech, with the moment before it, so its first sound isn't clipped,
// and ends once it has been quiet for `PAUSE_S`, or has gone on for `MOST_S`. A muted microphone is
// silent, so it's in no phrase.

/** How many samples a second the speech model hears. */
export const CAPTION_RATE = 16_000;
/** How loud the microphone is from when it's speech, as the root mean square of its samples, as the speaking ring has it (huddle-speaking.ts). */
export const SPEECH_LEVEL = 0.01;
/** How much of what came before a phrase got loud is kept as its start, in seconds. */
export const LEAD_IN_S = 0.3;
/** How long a quiet ends a phrase after, in seconds. */
export const PAUSE_S = 0.6;
/** How long a phrase goes on at most, in seconds. A longer one costs more each time it's read while it's said, and is cut here. */
export const MOST_S = 8;
/** How long the speech in a phrase is at least, in seconds: less is a cough, or a key struck. */
export const LEAST_S = 0.4;
/** How much a phrase grows by between two readings of it while it's said, in seconds. */
export const READ_EVERY_S = 0.5;

/** A phrase, or one so far: its number, counted up from the first, what was heard of it, at `CAPTION_RATE`, and how long that is, in seconds. */
export interface Phrase {
  line: number;
  samples: Float32Array;
  seconds: number;
  /** Set of a phrase that ended with too little speech in it to be one. */
  brief?: true;
}

/** What cuts a microphone's sound into phrases. */
export interface Phrases {
  /** Takes in the next the microphone heard, and answers the phrase that ended with it, if one did. */
  hear(frame: Float32Array): Phrase | null;
  /** The phrase being said, as far as it has got, once it has grown by `READ_EVERY_S` since it was last asked for, and otherwise null. */
  soFar(): Phrase | null;
}

/** How loud `frame` is. */
function levelOf(frame: Float32Array): number {
  let squares = 0;
  for (const sample of frame) squares += sample * sample;
  return Math.sqrt(squares / Math.max(1, frame.length));
}

/**
 * `frames`, heard at `rate` samples a second, as one run at `CAPTION_RATE`: each sample the mean of
 * those it stands for, which leaves out what's too high for the slower rate to carry.
 */
export function atCaptionRate(frames: readonly Float32Array[], rate: number): Float32Array {
  const heard = new Float32Array(frames.reduce((length, frame) => length + frame.length, 0));
  let at = 0;
  for (const frame of frames) {
    heard.set(frame, at);
    at += frame.length;
  }
  const step = rate / CAPTION_RATE;
  if (step === 1) return heard;
  const samples = new Float32Array(Math.floor(heard.length / step));
  for (let nth = 0; nth < samples.length; nth++) {
    const from = Math.floor(nth * step);
    const to = Math.max(from + 1, Math.floor((nth + 1) * step));
    let sum = 0;
    for (let each = from; each < to; each++) sum += heard[each]!;
    samples[nth] = sum / (to - from);
  }
  return samples;
}

/** Cuts into phrases what a microphone hears at `rate` samples a second, numbering them from `first`. */
export function phrasesOf(rate: number, first = 0): Phrases {
  /** The last `LEAD_IN_S` heard, while nobody speaks. */
  let before: Float32Array[] = [];
  /** The phrase being said, or none. */
  let said: Float32Array[] = [];
  let line = first;
  /** How long the phrase is so far, how much of it was as loud as speech, how long it has been quiet, and how long it was when it was last read, all in samples, which count exactly. */
  let [long, spoken, quiet, readAt] = [0, 0, 0, 0];
  /** How many samples `seconds` of the microphone is. */
  const samplesIn = (seconds: number) => Math.round(seconds * rate);

  const phrase = (): Phrase => ({ line, samples: atCaptionRate(said, rate), seconds: long / rate });

  return {
    hear(frame) {
      const loud = levelOf(frame) >= SPEECH_LEVEL;
      if (said.length === 0) {
        before.push(frame);
        if (!loud) {
          while (before.length > 1 && (before.length - 1) * frame.length >= samplesIn(LEAD_IN_S)) before.shift();
          return null;
        }
        [said, before] = [before, []];
        [long, spoken, quiet, readAt] = [said.reduce((length, each) => length + each.length, 0), frame.length, 0, 0];
        return null;
      }
      said.push(frame);
      long += frame.length;
      if (loud) spoken += frame.length;
      quiet = loud ? 0 : quiet + frame.length;
      if (quiet < samplesIn(PAUSE_S) && long < samplesIn(MOST_S)) return null;
      const ended: Phrase = { ...phrase(), ...(spoken < samplesIn(LEAST_S) && { brief: true as const }) };
      said = [];
      line++;
      return ended;
    },
    soFar() {
      if (said.length === 0 || long - readAt < samplesIn(READ_EVERY_S)) return null;
      readAt = long;
      return phrase();
    },
  };
}
