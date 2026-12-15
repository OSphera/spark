import type { RoomId, User, UserId } from "@ember/protocol";

// A huddle's transcript. What each person's own tab captions of them (./room.ts) is kept, once a
// phrase is whole, as replies in the huddle's thread, in their name and marked as captions
// (`CAPTIONS_VIA`), so that everyone in the room can read what was said, the agents in it among them,
// as they read any thread. A reply is a turn: what someone said, phrase after phrase, until they
// paused for `TURN_PAUSE_MS`, someone else's phrase came, or it got as long as `TURN_LENGTH`. A turn
// waits in memory until then, which a room with a timer to come stays awake for.
//
// A tab can read a whole phrase again with a better model, and say it's whole before it has. The turn
// then has the phrase's place, and its first text, and waits for the better one `BETTER_WAIT_MS` at
// most before it's written. It keeps the first text beside the better one, where they differ, for the
// agents in the room, who tell what was said better from the two than from either. Turns are written in the order they began, so one that waits holds up
// those after it, and the thread has what was said in the order it was.

/** How long after someone was last heard, in a whole phrase or in one they're still saying, their turn is over. */
export const TURN_PAUSE_MS = 5_000;
/** How many characters a turn is over from, however its person goes on. */
export const TURN_LENGTH = 600;
/** How long a whole phrase's better text has to come before the turn is written with its first: longer than the tab itself waits for it (`REREAD_WAIT_MS` in the web app's huddle-caption-rereads.ts). */
export const BETTER_WAIT_MS = 8_000;

/** What someone said in a huddle, for its thread: who, in which room, the huddle's message, whose thread it is, the words, and the words as they first read, where that's otherwise. */
export interface Turn {
  user: User;
  roomId: RoomId;
  messageId: string;
  text: string;
  firstReading?: string;
}

/** A phrase in a turn: its number, its text so far, its first text, and while a better one is to come, what stops waiting for it. */
interface Phrase {
  line: number;
  text: string;
  first: string;
  waiting: ReturnType<typeof setTimeout> | null;
}

/** A turn that isn't written yet, and while its person may go on with it, what ends it once they've paused. */
interface Unwritten extends Omit<Turn, "text" | "firstReading"> {
  phrases: Phrase[];
  pause: ReturnType<typeof setTimeout> | null;
}

const textOf = ({ phrases }: Unwritten) => phrases.flatMap(({ text }) => text || []).join(" ");
const firstOf = ({ phrases }: Unwritten) => phrases.map(({ first }) => first).join(" ");

export class Transcript {
  /** The turns not written yet, in the order they began. Only the last of them can still be going on. */
  private turns: Unwritten[] = [];
  /** The phrases of each person's whose better text didn't come in time, which are done with: it mustn't be taken for another phrase if it comes after all. */
  private readonly late = new Map<UserId, Set<number>>();

  /** `write` keeps a turn in its huddle's thread. */
  constructor(private readonly write: (turn: Turn) => void) {}

  /**
   * Takes phrase `line` that `user` said, whole, into their turn. With `better` to come, the turn
   * waits for that, which is the same phrase said again, without. Anyone else's turn is over.
   */
  said(user: User, roomId: RoomId, messageId: string, line: number, text: string, better = false): void {
    const known = this.waitingFor(user.id, line);
    if (known) {
      known.text = text;
      if (!better) this.settle(known);
      return this.writeReady();
    }
    if (this.late.get(user.id)?.has(line) || text === "") return;
    let turn = this.turns.at(-1);
    // A huddle that went on as another, as one resumed has another message, starts another turn.
    if (!turn || turn.pause === null || turn.user.id !== user.id || turn.messageId !== messageId) {
      if (turn) this.over(turn);
      turn = { user, roomId, messageId, phrases: [], pause: null };
      this.turns.push(turn);
    }
    const phrase: Phrase = { line, text, first: text, waiting: null };
    if (better) phrase.waiting = setTimeout(() => this.giveUp(user.id, phrase), BETTER_WAIT_MS);
    turn.phrases.push(phrase);
    const going = turn;
    if (textOf(going).length < TURN_LENGTH) this.goOn(going);
    else this.over(going);
    this.writeReady();
  }

  /** Has `userId`'s turn go on, as they're heard saying a phrase that isn't whole yet, which can take longer than a pause does. */
  speaking(userId: UserId): void {
    const turn = this.turns.at(-1);
    if (turn && turn.user.id === userId && turn.pause !== null) this.goOn(turn);
  }

  /** Writes what `userId` has said, as when they stop being captioned, or leave: no better text of it is to come. */
  end(userId: UserId): void {
    for (const turn of this.turnsOf(userId)) {
      this.over(turn);
      turn.phrases.forEach((phrase) => this.settle(phrase));
    }
    this.late.delete(userId);
    this.writeReady();
  }

  /** Forgets what `userId` has said that isn't written, as of someone the room took out of the huddle itself. */
  drop(userId: UserId): void {
    const dropped = this.turnsOf(userId);
    for (const turn of dropped) {
      this.over(turn);
      turn.phrases.forEach((phrase) => this.settle(phrase));
    }
    this.turns = this.turns.filter((turn) => !dropped.includes(turn));
    this.late.delete(userId);
    this.writeReady();
  }

  private turnsOf(userId: UserId): Unwritten[] {
    return this.turns.filter(({ user }) => user.id === userId);
  }

  /** The phrase `line` of `userId`'s that waits for a better text, if it does. */
  private waitingFor(userId: UserId, line: number): Phrase | undefined {
    return this.turnsOf(userId)
      .flatMap(({ phrases }) => phrases)
      .find((phrase) => phrase.line === line && phrase.waiting !== null);
  }

  /** Has `turn` go on until its person has paused from now. */
  private goOn(turn: Unwritten): void {
    this.over(turn);
    turn.pause = setTimeout(() => {
      this.over(turn);
      this.writeReady();
    }, TURN_PAUSE_MS);
  }

  /** Has `turn` go on no longer. */
  private over(turn: Unwritten): void {
    if (turn.pause !== null) clearTimeout(turn.pause);
    turn.pause = null;
  }

  /** Has `phrase` wait for a better text no longer. */
  private settle(phrase: Phrase): void {
    if (phrase.waiting !== null) clearTimeout(phrase.waiting);
    phrase.waiting = null;
  }

  private giveUp(userId: UserId, phrase: Phrase): void {
    this.settle(phrase);
    this.late.set(userId, (this.late.get(userId) ?? new Set()).add(phrase.line));
    this.writeReady();
  }

  /** Writes the turns that are over and wait for nothing, up to the first that isn't or does. */
  private writeReady(): void {
    for (let turn = this.turns[0]; turn && turn.pause === null && turn.phrases.every(({ waiting }) => waiting === null); turn = this.turns[0]) {
      this.turns.shift();
      const { user, roomId, messageId } = turn;
      const [text, first] = [textOf(turn), firstOf(turn)];
      if (text !== "") this.write({ user, roomId, messageId, text, ...(first !== text && { firstReading: first }) });
    }
  }
}
