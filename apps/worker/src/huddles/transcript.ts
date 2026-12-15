import type { RoomId, User, UserId } from "@ember/protocol";

// A huddle's transcript. What each person's own tab captions of them (./room.ts) is kept, once a
// phrase is whole, as replies in the huddle's thread, in their name and marked as captions
// (`CAPTIONS_VIA`), so that everyone in the room can read what was said, the agents in it among them,
// as they read any thread. A reply is a turn: what someone said, phrase after phrase, until they
// paused for `TURN_PAUSE_MS`, someone else's phrase came, or it got as long as `TURN_LENGTH`. A turn
// waits in memory until then, which a room with a timer to come stays awake for.

/** How long after someone's last phrase their turn is written. */
export const TURN_PAUSE_MS = 5_000;
/** How many characters a turn is written from, however its person goes on. */
export const TURN_LENGTH = 600;

/** What someone said in a huddle, for its thread: who, in which room, the huddle's message, whose thread it is, and the words. */
export interface Turn {
  user: User;
  roomId: RoomId;
  messageId: string;
  text: string;
}

/** A turn that waits to be written, and what writes it once its person has paused. */
interface Waiting {
  turn: Turn;
  timer: ReturnType<typeof setTimeout>;
}

export class Transcript {
  private readonly waiting = new Map<UserId, Waiting>();

  /** `write` keeps a turn in its huddle's thread. */
  constructor(private readonly write: (turn: Turn) => void) {}

  /**
   * Takes a phrase `user` said, whole, into their turn. Whatever anyone else's turn has is written
   * first, so the thread has what was said in the order it was.
   */
  said(user: User, roomId: RoomId, messageId: string, phrase: string): void {
    for (const userId of [...this.waiting.keys()]) if (userId !== user.id) this.end(userId);
    const before = this.waiting.get(user.id);
    if (before) clearTimeout(before.timer);
    // A huddle that went on as another, as one resumed has another message, starts another turn.
    const text = before && before.turn.messageId === messageId ? `${before.turn.text} ${phrase}` : phrase;
    if (before && before.turn.messageId !== messageId) this.write(before.turn);
    const turn: Turn = { user, roomId, messageId, text };
    this.waiting.set(user.id, { turn, timer: setTimeout(() => this.end(user.id), TURN_PAUSE_MS) });
    if (text.length >= TURN_LENGTH) this.end(user.id);
  }

  /** Writes what `userId`'s turn has, as when they stop being captioned, or leave. */
  end(userId: UserId): void {
    const waiting = this.waiting.get(userId);
    if (!waiting) return;
    clearTimeout(waiting.timer);
    this.waiting.delete(userId);
    this.write(waiting.turn);
  }

  /** Writes what everyone's turn has. */
  endAll(): void {
    for (const userId of [...this.waiting.keys()]) this.end(userId);
  }

  /** Forgets what `userId`'s turn has, unwritten, as of someone the room took out of the huddle itself. */
  drop(userId: UserId): void {
    const waiting = this.waiting.get(userId);
    if (!waiting) return;
    clearTimeout(waiting.timer);
    this.waiting.delete(userId);
  }
}
