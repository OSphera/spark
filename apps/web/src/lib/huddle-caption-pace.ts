// Whether a computer keeps up with captioning its person, judged as it goes, by how long the speech
// model takes over what it's given: its load, the time a reading takes over the length of what it
// read. A reading of eight seconds, the longest phrase there is, at a load of 0.19 takes a second and
// a half, past which words on the screen trail the voice too far to read along with. So a computer
// over that load stops reading a phrase while it's said, and reads each once, as it ends. One over
// 0.3 falls behind even so, and stops captioning. The loads are those the caption check page marked
// computers by before any results came in (2026-12-12), and aren't to move to suit a result.

/** How a tab captions: each phrase again and again while it's said, each once it ends, or not at all, the computer having fallen behind. */
export type CaptionPace = "live" | "pauses" | "behind";

/** The load past which a phrase is read only once it ends. */
export const LIVE_LOAD = 0.19;
/** The load a computer that reads phrases as they end has come down to before it reads them while they're said again. */
export const LIVE_AGAIN_LOAD = 0.12;
/** The load past which a computer has fallen behind. */
export const MOST_LOAD = 0.3;
/** How many readings the load is taken over before it's judged: the first few of a model are its slowest. */
export const JUDGED_AFTER = 4;
/** The least a reading is of, in seconds, to count: a shorter one's time is mostly what every reading costs. */
export const LEAST_READ_S = 1;
/** How much of the load the latest reading is, the rest being the readings before it. */
const LATEST_SHARE = 0.3;

/** How a tab keeps up: its pace, its load over its latest readings, and how many of them have counted. */
export interface Paced {
  pace: CaptionPace;
  load: number;
  readings: number;
}

/** A tab that has read nothing yet. */
export const UNPACED: Paced = { pace: "live", load: 0, readings: 0 };

/** The pace a tab at `pace` goes on at once its load is `load`: a step down, a step up, or the same. */
function paceAt(pace: Exclude<CaptionPace, "behind">, load: number): CaptionPace {
  if (pace === "live") return load > LIVE_LOAD ? "pauses" : "live";
  if (load > MOST_LOAD) return "behind";
  return load < LIVE_AGAIN_LOAD ? "live" : "pauses";
}

/** Whether a computer reads phrases while they're said with enough to spare to read each whole one again, with a model about twice as slow. */
export const hasToSpare = ({ pace, load, readings }: Paced) => pace === "live" && readings >= JUDGED_AFTER && load < LIVE_AGAIN_LOAD;

/**
 * How a tab keeps up once it has read `seconds` of speech in `ms`, having kept up as `paced` until
 * then. It changes pace a step at a time, and is judged afresh at each, over as many readings again,
 * so that a slow moment costs it a step and no more.
 */
export function pacedAfter(paced: Paced, seconds: number, ms: number): Paced {
  if (paced.pace === "behind" || seconds < LEAST_READ_S) return paced;
  const latest = ms / 1000 / seconds;
  const load = paced.readings === 0 && paced.load === 0 ? latest : paced.load * (1 - LATEST_SHARE) + latest * LATEST_SHARE;
  const readings = paced.readings + 1;
  if (readings < JUDGED_AFTER) return { pace: paced.pace, load, readings };
  const pace = paceAt(paced.pace, load);
  return { pace, load, readings: pace === paced.pace ? readings : 0 };
}
