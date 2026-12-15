import type { Reread } from "./huddle-caption-log";

// The second reading of a huddle's captions. The model that keeps up with someone as they speak is a
// small one (huddle-caption-worker.ts), so once a phrase is whole, a larger one reads it again, in a
// worker of its own, and its text takes the place of the first. The first shows meanwhile, so nobody
// waits on the second, and it stands whenever the second doesn't come, comes late, or is worse.

/** How long a phrase's second reading has to come before its first stands. Shorter than the room waits (`BETTER_WAIT_MS` in the worker's huddles/transcript.ts). */
export const REREAD_WAIT_MS = 4_000;
/** The most words that count as one thing said over and over. */
const MOST_REPEATED_WORDS = 4;
/** How many times in a row a model says something before it's taken to be stuck. */
const STUCK_AFTER = 3;

/**
 * Whether `text` says the same few words over and over, as the larger model does when it gets stuck.
 * People do too ("no, no, no"), which the first reading has as well, so it's the one to keep.
 */
export function isStuck(text: string): boolean {
  const words = text.toLowerCase().match(/[\p{L}\p{N}'’]+/gu) ?? [];
  for (let long = 1; long <= MOST_REPEATED_WORDS; long++) {
    let same = 0;
    for (let at = long; at < words.length; at++) {
      same = words[at] === words[at - long] ? same + 1 : 0;
      if (same >= long * (STUCK_AFTER - 1)) return true;
    }
  }
  return false;
}

/** The whole phrases whose second reading is to come. */
export interface Rereads {
  /** Phrase `line` is whole, reads `text`, and is being read again. */
  wait(line: number, text: string): void;
  /** The second reading of phrase `line`, or null when there's none, which takes the first's place unless it's no better: answers what became of it. */
  read(line: number, text: string | null): Reread;
  /** No second reading is to come of any of them. */
  giveUp(): void;
  /** Forgets them all. */
  stop(): void;
}

/** Has `settled` hear the last text of each phrase: its second reading if that comes in time, and otherwise its first. */
export function rereads(settled: (line: number, text: string) => void): Rereads {
  const waiting = new Map<number, { text: string; timer: ReturnType<typeof setTimeout> }>();
  const read = (line: number, text: string | null): Reread => {
    const first = waiting.get(line);
    if (!first) return "late";
    clearTimeout(first.timer);
    waiting.delete(line);
    const fate = !text ? "nothing" : isStuck(text) ? "stuck" : text === first.text ? "same" : "better";
    settled(line, fate === "better" ? text! : first.text);
    return fate;
  };
  return {
    wait(line, text) {
      waiting.set(line, { text, timer: setTimeout(() => read(line, null), REREAD_WAIT_MS) });
    },
    read,
    giveUp() {
      for (const line of [...waiting.keys()]) read(line, null);
    },
    stop() {
      for (const { timer } of waiting.values()) clearTimeout(timer);
      waiting.clear();
    },
  };
}
