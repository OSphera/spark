import { describe, expect, it } from "vitest";
import { atCaptionRate, CAPTION_RATE, LEAD_IN_S, LEAST_S, MOST_S, PAUSE_S, phrasesOf, READ_EVERY_S, SPEECH_LEVEL, type Phrase } from "./huddle-caption-phrases";

/** A tenth of a second of a microphone at 48 kHz, as loud as `level` throughout. */
const RATE = 48_000;
const FRAME_S = 0.1;
const frame = (level: number) => new Float32Array(RATE * FRAME_S).fill(level);
const [speech, quiet] = [() => frame(SPEECH_LEVEL * 5), () => frame(0)];

/** Hears `seconds` of `sound`, and answers the phrases that ended in it. */
function hearing(phrases: ReturnType<typeof phrasesOf>, sound: () => Float32Array, seconds: number): Phrase[] {
  const ended: Phrase[] = [];
  for (let nth = 0; nth < Math.round(seconds / FRAME_S); nth++) {
    const phrase = phrases.hear(sound());
    if (phrase) ended.push(phrase);
  }
  return ended;
}

describe("A microphone's phrases", () => {
  it("start as it gets as loud as speech, with the moment before, and end once it has been quiet for a pause", () => {
    const phrases = phrasesOf(RATE);
    expect(hearing(phrases, quiet, 2)).toEqual([]);
    expect(phrases.soFar()).toBeNull();
    expect(hearing(phrases, speech, 1)).toEqual([]);
    expect(hearing(phrases, quiet, PAUSE_S - FRAME_S)).toEqual([]);
    const [ended, ...more] = hearing(phrases, quiet, FRAME_S);
    expect(more).toEqual([]);
    expect(ended!.line).toBe(0);
    expect(ended!.brief).toBeUndefined();
    // The lead-in, the speech and the pause, at the rate the model hears.
    expect(ended!.seconds).toBeCloseTo(LEAD_IN_S + 1 + PAUSE_S);
    expect(ended!.samples.length).toBe(Math.round(ended!.seconds * CAPTION_RATE));
    // Quiet at its start, loud once the speech began.
    expect(ended!.samples[0]).toBe(0);
    expect(ended!.samples[Math.round((LEAD_IN_S + 0.5) * CAPTION_RATE)]).toBeCloseTo(SPEECH_LEVEL * 5);

    // The next has the next number, and a gap between words shorter than a pause doesn't end one.
    hearing(phrases, speech, 0.5);
    hearing(phrases, quiet, PAUSE_S - FRAME_S);
    hearing(phrases, speech, 0.5);
    expect(hearing(phrases, quiet, PAUSE_S)[0]!.line).toBe(1);
  });

  it("are cut once they've gone on as long as one does, and the speech goes on in the next", () => {
    const phrases = phrasesOf(RATE, 7);
    const ended = hearing(phrases, speech, MOST_S * 2 + 1);
    expect(ended.map(({ line }) => line)).toEqual([7, 8]);
    expect(ended[0]!.seconds).toBeCloseTo(MOST_S);
    expect(ended[1]!.seconds).toBeCloseTo(MOST_S);
  });

  it("say when there was too little speech in one to be a phrase, as with a cough", () => {
    const phrases = phrasesOf(RATE);
    hearing(phrases, speech, LEAST_S - FRAME_S);
    expect(hearing(phrases, quiet, PAUSE_S)).toMatchObject([{ line: 0, brief: true }]);
    hearing(phrases, speech, LEAST_S);
    expect(hearing(phrases, quiet, PAUSE_S)[0]!.brief).toBeUndefined();
  });

  it("are given as far as they've been said only once they've grown by enough to read again", () => {
    const phrases = phrasesOf(RATE);
    hearing(phrases, quiet, 1);
    hearing(phrases, speech, FRAME_S);
    // The lead-in and a moment of speech are short of it.
    expect(phrases.soFar()).toBeNull();
    hearing(phrases, speech, READ_EVERY_S);
    const first = phrases.soFar()!;
    expect(first.line).toBe(0);
    expect(first.seconds).toBeCloseTo(LEAD_IN_S + FRAME_S + READ_EVERY_S);
    expect(phrases.soFar()).toBeNull();
    hearing(phrases, speech, READ_EVERY_S);
    expect(phrases.soFar()!.seconds).toBeCloseTo(first.seconds + READ_EVERY_S);
    // Once it has ended there's nothing being said.
    hearing(phrases, quiet, PAUSE_S);
    expect(phrases.soFar()).toBeNull();
  });

  it("are heard at the model's rate whatever the microphone's, each sample the mean of those it stands for", () => {
    expect(atCaptionRate([new Float32Array([1, 2, 3]), new Float32Array([4, 5, 6])], CAPTION_RATE)).toEqual(new Float32Array([1, 2, 3, 4, 5, 6]));
    expect(atCaptionRate([new Float32Array([1, 2, 3, 4, 5, 6])], CAPTION_RATE * 3)).toEqual(new Float32Array([2, 5]));
    // A rate that isn't a whole multiple, as 44.1 kHz isn't.
    expect(atCaptionRate([new Float32Array(44_100)], 44_100).length).toBe(CAPTION_RATE);
  });
});
