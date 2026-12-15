import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { logReading, logStart, WORDS_ON } from "./huddle-caption-log";

describe("The captions' log", () => {
  let lines: string[];
  beforeEach(() => {
    lines = [];
    localStorage.clear();
    vi.spyOn(console, "info").mockImplementation((line: string) => void lines.push(line));
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { headers: { "X-Version": "1.8.0" } })));
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    localStorage.clear();
  });

  it("says how each phrase was read, and what became of a second reading, and nothing of what was said", () => {
    logReading(3, { seconds: 7.94, ms: 412 }, "The fristrol");
    logReading(3, { seconds: 7.94, ms: 861 }, "The first rule", "better");
    logReading(4, undefined, "", "late");
    expect(lines).toEqual([
      "[captions] phrase 3: 7.9 s of speech read in 0.41 s",
      "[captions] phrase 3 again: 7.9 s of speech read in 0.86 s, took the first's place",
      "[captions] phrase 4 again: not read, too late, so the first stands",
    ]);
  });

  it("has the words once its person asks for them as it says to", async () => {
    logStart(false);
    await vi.waitFor(() => expect(lines).toContain("[captions] server version 1.8.0"));
    expect(lines.some((line) => line.endsWith(WORDS_ON))).toBe(true);
    const [, key, value] = /setItem\("(.+)", "(.+)"\)/.exec(WORDS_ON)!;
    localStorage.setItem(key!, value!);
    logReading(0, { seconds: 2, ms: 100 }, "Hello");
    expect(lines.at(-1)).toBe("[captions] phrase 0: 2.0 s of speech read in 0.10 s “Hello”");
  });
});
