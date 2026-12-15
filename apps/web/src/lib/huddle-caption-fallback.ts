import type { RoomId } from "@ember/protocol";

// Captions for someone whose own computer can't keep up with them (huddle-caption-pace.ts). There are
// none yet: this is where they'd come from, and nothing here is built.
//
// What's meant is a server that hears that one person's voice and captions it: the room has
// Cloudflare's Realtime SFU send their track to a speech service, which gives the room the same
// captions their tab would have (`huddle.captioned`), so that nobody else's tab can tell the
// difference. It's another thing than a tab's own captions in one way that matters. Their voice
// leaves the huddle for a service that reads it, where a tab's captions send only words. So it would
// take an administrator to set up, as huddles themselves do, and everyone in the huddle would have to
// see that it's on, and not only whoever it captions.

/** Captions made somewhere else than the tab of the person they're of. */
export interface CaptionsElsewhere {
  /** Stops them. */
  stop(): void;
}

/**
 * Has someone else caption what the tab's person says in room `roomId`'s huddle, their own computer
 * having fallen behind, and answers how to stop it, or null where there's nobody to: as everywhere,
 * until this is built.
 */
export function captionsElsewhere(_roomId: RoomId): CaptionsElsewhere | null {
  return null;
}
