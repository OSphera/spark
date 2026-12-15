// What a tab's captions did, line by line in the browser's console, for whoever tries them on a
// computer we haven't: which models came, how long each reading took, what became of the second ones,
// and why captions slowed or stopped. It's for pasting in public, so it says nothing of what was said,
// nor of who or where, unless its person asks for the words, by typing `WORDS_ON` in the console.
// Nothing of it is kept or sent.

/** Where a browser remembers that its person wants their words in the log. */
const WORDS = "ember:huddle-captions-log";
/** What someone types in the console to have their words in the log, from the next phrase. */
export const WORDS_ON = `localStorage.setItem("${WORDS}", "words")`;

/** How long a reading took, in milliseconds, and how long what it read is, in seconds. */
export interface Reading {
  seconds: number;
  ms: number;
}

/** What became of a second reading: it took the first's place, it said the same, or the first stood, as it was stuck, had no words, or came too late. */
export type Reread = "better" | "same" | "stuck" | "nothing" | "late";

const FATES: Record<Reread, string> = {
  better: "took the first's place",
  same: "the same as the first",
  stuck: "stuck repeating itself, so the first stands",
  nothing: "no text, so the first stands",
  late: "too late, so the first stands",
};

const inSeconds = (ms: number) => `${(ms / 1000).toFixed(2)} s`;

function wantsWords(): boolean {
  try {
    return localStorage.getItem(WORDS) === "words";
  } catch {
    return false;
  }
}

/** Says `what` happened to the captions. */
export const logCaptions = (what: string) => console.info(`[captions] ${what}`);

/** Says how phrase `line` was read, and with `fate`, that it was read again, and what became of that. Its `text` only for someone who wants it. */
export function logReading(line: number, reading: Reading | undefined, text: string, fate?: Reread): void {
  const took = reading ? `${reading.seconds.toFixed(1)} s of speech read in ${inSeconds(reading.ms)}` : "not read";
  logCaptions(`phrase ${line}${fate ? " again" : ""}: ${took}${fate ? `, ${FATES[fate]}` : ""}${wantsWords() ? ` “${text}”` : ""}`);
}

/** Says what the captions start on: the server's version, the browser, and what the computer has. Answers what says how long it has been since. */
export function logStart(touch: boolean): () => string {
  const from = performance.now();
  logCaptions(`starting: ${navigator.hardwareConcurrency} cores, touch ${touch ? "yes" : "no"}, ${navigator.userAgent}`);
  void fetch("/api/health").then(
    (answer) => logCaptions(`server version ${answer.headers.get("X-Version") ?? "unknown"}`),
    () => {},
  );
  if (!wantsWords()) logCaptions(`what's said is left out of this. To have your own words in it, type: ${WORDS_ON}`);
  return () => inSeconds(performance.now() - from);
}
