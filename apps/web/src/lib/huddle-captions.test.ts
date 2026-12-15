import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CAPTION_SHOWS_MS, captionsShown, isCaptioning, MOST_CAPTIONS, NO_CAPTIONS, type ShownCaptions } from "./huddle-captions";

describe("The captions a huddle shows", () => {
  let shown: ShownCaptions = NO_CAPTIONS;
  const changed = vi.fn((next: ShownCaptions) => void (shown = next));
  const texts = () => shown.captions.map(({ userId, line, text, final }) => `${userId} ${line}${final ? "." : "…"} ${text}`);

  beforeEach(() => {
    vi.useFakeTimers();
    shown = NO_CAPTIONS;
    changed.mockClear();
  });
  afterEach(() => vi.useRealTimers());

  it("show a phrase's text in place of what they showed of it, in the order the phrases began, each for a while after it last changed", () => {
    const captions = captionsShown(changed);
    captions.show("ada", 0, "Ask", false);
    captions.show("grace", 0, "Well", false);
    captions.show("ada", 0, "Ask not what", false);
    expect(texts()).toEqual(["ada 0… Ask not what", "grace 0… Well"]);
    vi.advanceTimersByTime(CAPTION_SHOWS_MS - 1);
    captions.show("ada", 0, "Ask not what your country can do for you.", true);
    vi.advanceTimersByTime(1);
    // Grace's has gone, and Ada's shows from when it last changed.
    expect(texts()).toEqual(["ada 0. Ask not what your country can do for you."]);
    vi.advanceTimersByTime(CAPTION_SHOWS_MS);
    expect(shown).toEqual(NO_CAPTIONS);
    expect(changed).toHaveBeenCalledTimes(6);
  });

  it("show nothing more of a phrase once they've shown it whole, nor of one before it", () => {
    const captions = captionsShown(changed);
    captions.show("ada", 3, "Hello there.", true);
    captions.show("ada", 3, "Hello", false);
    captions.show("ada", 2, "Earlier", false);
    expect(texts()).toEqual(["ada 3. Hello there."]);
    captions.show("ada", 4, "And", false);
    expect(texts()).toEqual(["ada 3. Hello there.", "ada 4… And"]);
  });

  it("show a whole phrase's better text in its place, and not once the phrase has gone", () => {
    const captions = captionsShown(changed);
    captions.show("ada", 0, "By a solid spout.", false, true);
    captions.show("ada", 1, "And", false);
    expect(texts()).toEqual(["ada 0. By a solid spout.", "ada 1… And"]);
    captions.show("ada", 0, "By ourselves.", true);
    expect(texts()).toEqual(["ada 0. By ourselves.", "ada 1… And"]);
    captions.show("ada", 1, "And then.", false, true);
    vi.advanceTimersByTime(CAPTION_SHOWS_MS);
    captions.show("ada", 1, "And then?", true);
    expect(shown).toEqual(NO_CAPTIONS);
  });

  it("take away a phrase that turned out to have no words in it, and show nothing for one that never did", () => {
    const captions = captionsShown(changed);
    captions.show("ada", 0, "Hm", false);
    captions.show("ada", 0, "", true);
    expect(texts()).toEqual([]);
    captions.show("ada", 1, "", true);
    expect(changed).toHaveBeenCalledTimes(2);
  });

  it("show only so many at once, the oldest going early", () => {
    const captions = captionsShown(changed);
    for (let line = 0; line <= MOST_CAPTIONS; line++) captions.show("ada", line, `Line ${line}`, true);
    expect(shown.captions.map(({ line }) => line)).toEqual(Array.from({ length: MOST_CAPTIONS }, (_, nth) => nth + 1));
  });

  it("forget whoever left or is captioned no longer, whose next captions number as they like", () => {
    const captions = captionsShown(changed);
    captions.show("ada", 5, "Hello there.", true);
    captions.show("grace", 0, "Hi", false);
    captions.forget("ada");
    expect(texts()).toEqual(["grace 0… Hi"]);
    captions.show("ada", 0, "Back again", false);
    expect(texts()).toEqual(["grace 0… Hi", "ada 0… Back again"]);
    const told = changed.mock.calls.length;
    captions.forget("linus");
    expect(changed).toHaveBeenCalledTimes(told);
  });

  it("say how much of the model has come while the tab's own are on their way, and stop for good", () => {
    const captions = captionsShown(changed);
    captions.load(0);
    captions.load(0.4);
    captions.load(0.4);
    expect(shown).toEqual({ captions: [], loading: 0.4 });
    expect(changed).toHaveBeenCalledTimes(2);
    captions.show("ada", 0, "Hi", false);
    captions.stop();
    expect(shown).toEqual(NO_CAPTIONS);
    vi.advanceTimersByTime(CAPTION_SHOWS_MS);
    expect(changed).toHaveBeenCalledTimes(4);
  });

  it("count a tab as captioning its person once the model has loaded", () => {
    expect((["off", "starting", "live", "pauses"] as const).map(isCaptioning)).toEqual([false, false, true, true]);
  });
});
