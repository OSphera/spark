import { describe, expect, it } from "vitest";
import { hasToSpare, JUDGED_AFTER, LEAST_READ_S, LIVE_AGAIN_LOAD, LIVE_LOAD, MOST_LOAD, pacedAfter, UNPACED, type Paced } from "./huddle-caption-pace";

/** How a tab keeps up after `count` more readings of four seconds of speech, each at `load`. */
const after = (paced: Paced, load: number, count = 1): Paced => Array.from({ length: count }).reduce<Paced>((so) => pacedAfter(so, 4, load * 4_000), paced);

describe("How a computer keeps up with captions", () => {
  it("is live while its readings take a small share of what they read", () => {
    expect(UNPACED.pace).toBe("live");
    const paced = after(UNPACED, 0.04, 50);
    expect(paced.pace).toBe("live");
    expect(paced.load).toBeCloseTo(0.04);
  });

  it("isn't judged by its first readings, nor by readings of less than a second", () => {
    expect(after(UNPACED, 2, JUDGED_AFTER - 1).pace).toBe("live");
    expect(after(UNPACED, 2, JUDGED_AFTER).pace).toBe("pauses");
    const short = Array.from({ length: 50 }).reduce<Paced>((so) => pacedAfter(so, LEAST_READ_S - 0.1, 5_000), UNPACED);
    expect(short).toEqual(UNPACED);
  });

  it("comes down to reading each phrase as it ends once its load is past what live takes, and back once it has come well down", () => {
    const slow = after(UNPACED, LIVE_LOAD + 0.02, JUDGED_AFTER);
    expect(slow.pace).toBe("pauses");
    // Just under the load live takes isn't enough to go back, which would have it change back and forth.
    expect(after(slow, LIVE_LOAD - 0.02, 50).pace).toBe("pauses");
    expect(after(slow, LIVE_AGAIN_LOAD - 0.02, 50).pace).toBe("live");
  });

  it("falls behind once reading whole phrases takes too long as well, a step at a time, and stays behind", () => {
    const first = after(UNPACED, MOST_LOAD + 0.2, JUDGED_AFTER);
    expect(first.pace).toBe("pauses");
    // Judged afresh at its new pace, over as many readings again.
    expect(after(first, MOST_LOAD + 0.2, JUDGED_AFTER - 1).pace).toBe("pauses");
    const behind = after(first, MOST_LOAD + 0.2, JUDGED_AFTER);
    expect(behind.pace).toBe("behind");
    expect(after(behind, 0.01, 50)).toBe(behind);
  });

  it("has enough to spare for a second model once it's judged to read well within its time, and not before", () => {
    expect(hasToSpare(after(UNPACED, 0.05, JUDGED_AFTER - 1))).toBe(false);
    expect(hasToSpare(after(UNPACED, 0.05, JUDGED_AFTER))).toBe(true);
    expect(hasToSpare(after(UNPACED, LIVE_AGAIN_LOAD + 0.01, 50))).toBe(false);
    expect(hasToSpare(after(UNPACED, MOST_LOAD + 0.2, 50))).toBe(false);
  });

  it("goes by its latest readings more than by those before, so a slow moment passes", () => {
    const steady = after(UNPACED, 0.05, 20);
    expect(after(steady, 0.5).pace).toBe("live");
    const slowed = after(steady, 0.5, 2);
    expect(slowed.pace).toBe("pauses");
    // And is over once the readings are quick again.
    expect(after(slowed, 0.05, 2 * JUDGED_AFTER).pace).toBe("live");
  });
});
