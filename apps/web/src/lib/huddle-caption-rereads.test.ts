import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isStuck, REREAD_WAIT_MS, rereads } from "./huddle-caption-rereads";

describe("The second reading of a huddle's captions", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("takes the first's place when it comes in time, and the first stands when it doesn't, or there's none", () => {
    const settled = vi.fn();
    const again = rereads(settled);
    again.wait(0, "By a solid spout");
    again.wait(1, "Hello");
    again.wait(2, "Goodbye");
    expect(again.read(0, "By ourselves")).toBe("better");
    expect(again.read(1, null)).toBe("nothing");
    expect(settled.mock.calls).toEqual([[0, "By ourselves"], [1, "Hello"]]);
    vi.advanceTimersByTime(REREAD_WAIT_MS);
    expect(again.read(2, "Too late")).toBe("late");
    expect(settled.mock.calls.slice(2)).toEqual([[2, "Goodbye"]]);
  });

  it("leaves the first where it's stuck, or says the same", () => {
    const settled = vi.fn();
    const again = rereads(settled);
    again.wait(0, "the tool, the mirror");
    again.wait(1, "Hello");
    expect([again.read(0, "the tool, the mirror, the mirror, the mirror"), again.read(1, "Hello")]).toEqual(["stuck", "same"]);
    expect(settled.mock.calls).toEqual([[0, "the tool, the mirror"], [1, "Hello"]]);
  });

  it("is given up for every phrase at once, in the order they were said, or forgotten", () => {
    const settled = vi.fn();
    const again = rereads(settled);
    again.wait(3, "Three");
    again.wait(4, "Four");
    again.giveUp();
    expect(settled.mock.calls).toEqual([[3, "Three"], [4, "Four"]]);
    again.wait(5, "Five");
    again.stop();
    vi.advanceTimersByTime(REREAD_WAIT_MS);
    expect(settled).toHaveBeenCalledTimes(2);
  });

  it("is stuck when it says the same few words three times in a row", () => {
    for (const text of ["because the tool, the mirror, the mirror, the mirror, the", "agents learn to learn to learn to", "Go, go, GO", "one two three four one two three four one two three four"]) expect(isStuck(text), text).toBe(true);
    for (const text of ["", "that that", "as we go through the the meeting", "It's not a, it's not like a separate thing", "the tool, the mirror, the other", "one two three four one two three four one two three"]) expect(isStuck(text), text).toBe(false);
  });
});
