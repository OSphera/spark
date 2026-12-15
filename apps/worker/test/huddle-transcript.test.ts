import type { RoomId, User } from "@ember/protocol";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BETTER_WAIT_MS, Transcript, TURN_LENGTH, TURN_PAUSE_MS } from "../src/huddles/transcript";

describe("A huddle's transcript", () => {
  const [ada, grace] = ["ada", "grace"].map((id) => ({ id, name: id }) as User) as [User, User];
  let written: string[];
  let transcript: Transcript;
  /** `who` says phrase `line`, with a better text of it to come or without. */
  const say = (who: User, line: number, text: string, better = false) => transcript.said(who, "room" as RoomId, "huddle", line, text, better);

  beforeEach(() => {
    vi.useFakeTimers();
    written = [];
    transcript = new Transcript(({ user, text }) => void written.push(`${user.id}: ${text}`));
  });
  afterEach(() => vi.useRealTimers());

  it("has a better text in its phrase's place, whatever was said since", () => {
    say(ada, 0, "Won", true);
    say(ada, 1, "two", true);
    say(ada, 2, "three");
    say(ada, 1, "Two");
    say(ada, 0, "One");
    expect(written).toEqual([]);
    vi.advanceTimersByTime(TURN_PAUSE_MS);
    expect(written).toEqual(["ada: One Two three"]);
  });

  it("goes on with a turn while its person is heard saying a phrase, however long that takes, and ends it once they've paused", () => {
    say(ada, 0, "I found a basket");
    for (let heard = 0; heard < 3; heard++) {
      vi.advanceTimersByTime(TURN_PAUSE_MS - 1);
      transcript.speaking(ada.id);
    }
    say(ada, 1, "on the passenger seat.");
    vi.advanceTimersByTime(TURN_PAUSE_MS - 1);
    expect(written).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(written).toEqual(["ada: I found a basket on the passenger seat."]);
    // Someone heard with no turn going on begins none, and goes on with nobody else's.
    transcript.speaking(ada.id);
    say(grace, 0, "Zucchini?");
    transcript.speaking(ada.id);
    vi.advanceTimersByTime(TURN_PAUSE_MS);
    expect(written.slice(1)).toEqual(["grace: Zucchini?"]);
  });

  it("writes turns in the order they began, though a later one is ready first", () => {
    say(ada, 0, "Won", true);
    say(grace, 0, "Yes.");
    say(ada, 1, "Good.");
    transcript.end(grace.id);
    expect(written).toEqual([]);
    say(ada, 0, "One");
    expect(written).toEqual(["ada: One", "grace: Yes."]);
    vi.advanceTimersByTime(TURN_PAUSE_MS);
    expect(written).toEqual(["ada: One", "grace: Yes.", "ada: Good."]);
  });

  it("waits for a better text only so long, and takes one that comes after that for no other phrase", () => {
    say(ada, 0, "Won", true);
    vi.advanceTimersByTime(BETTER_WAIT_MS - 1);
    expect(written).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(written).toEqual(["ada: Won"]);
    say(ada, 0, "One");
    vi.advanceTimersByTime(TURN_PAUSE_MS);
    expect(written).toEqual(["ada: Won"]);
  });

  it("writes what someone who leaves said as it reads, and forgets what someone taken out did", () => {
    say(ada, 0, "Won", true);
    transcript.end(ada.id);
    expect(written).toEqual(["ada: Won"]);
    // Numbered afresh, as by another tab of hers.
    say(ada, 0, "Back.");
    transcript.end(ada.id);
    say(ada, 1, "Gone", true);
    say(grace, 0, "Oh.");
    transcript.drop(ada.id);
    vi.advanceTimersByTime(BETTER_WAIT_MS);
    expect(written).toEqual(["ada: Won", "ada: Back.", "grace: Oh."]);
  });

  it("has the turn as it first read beside it, where that's otherwise, the phrases read once among them", () => {
    const turns: Array<[string, string | undefined]> = [];
    transcript = new Transcript(({ text, firstReading }) => void turns.push([text, firstReading]));
    say(ada, 0, "on the server side,", true);
    say(ada, 1, "so I'll");
    say(ada, 0, "on the suicide,");
    transcript.end(ada.id);
    say(ada, 2, "The same.", true);
    say(ada, 2, "The same.");
    transcript.end(ada.id);
    say(ada, 3, "Unread again.", true);
    transcript.end(ada.id);
    expect(turns).toEqual([["on the suicide, so I'll", "on the server side, so I'll"], ["The same.", undefined], ["Unread again.", undefined]]);
  });

  it("writes nothing of a phrase whose better text has no words, and a long turn once its last phrase is better", () => {
    say(ada, 0, "Hm", true);
    say(ada, 0, "");
    vi.advanceTimersByTime(TURN_PAUSE_MS);
    expect(written).toEqual([]);
    const long = "a".repeat(TURN_LENGTH);
    say(ada, 1, long, true);
    say(ada, 2, "Next.");
    expect(written).toEqual([]);
    say(ada, 1, `${long}!`);
    expect(written).toEqual([`ada: ${long}!`]);
  });
});
