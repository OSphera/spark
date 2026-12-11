import type { UserId } from "./index";

// Room co-owners (OSphera/spark#26): members a room's creator, an administrator or another co-owner
// names, who can then change the room as its creator can. Spark's own, kept apart from Ember's files so
// that taking Ember's changes to room settings stays easy.

/** What `GET` and `PUT /api/rooms/<id>/owners` answer: who owns the room, and whether you can change that. */
export interface RoomOwners {
  /** Who made the room, who always owns it, or null for a room made before rooms kept their creator. */
  creatorId: UserId | null;
  /** Its co-owners, by id: people in the room now, named since they last came in. */
  owners: UserId[];
  /** Whether you can name co-owners and take them off, as whoever can change the room can. */
  canChange: boolean;
  /** For whoever can change the room, who can be its co-owners, by id: the people in it but its creator, and no bots. */
  nameable?: UserId[];
}

/** What `PUT /api/rooms/<id>/owners` takes: the room's co-owners as they should be, which replaces them. */
export interface RoomOwnersChange {
  owners: UserId[];
}

/** Whether `value` could be someone's id, which, like a room's, is lowercase letters, digits and hyphens. */
const isUserId = (value: unknown): value is UserId => typeof value === "string" && /^[a-z0-9][a-z0-9-]{0,62}$/.test(value);

/** The most co-owners a room can have. */
export const MAX_ROOM_OWNERS = 50;

/** Said when a co-owner named isn't a person in the room. */
export const NOT_IN_ROOM = "Only people in the room can be its co-stewards.";

/** The body of `PUT /api/rooms/<id>/owners`, or why it can't be one. */
export function parseRoomOwnersChange(data: unknown): RoomOwnersChange | string {
  const owners = typeof data === "object" && data !== null ? (data as { owners?: unknown }).owners : undefined;
  if (!Array.isArray(owners) || !owners.every(isUserId)) return "owners must be a list of people's ids";
  const unique = [...new Set(owners as UserId[])];
  if (unique.length > MAX_ROOM_OWNERS) return `A room can have at most ${MAX_ROOM_OWNERS} co-stewards.`;
  return { owners: unique };
}
