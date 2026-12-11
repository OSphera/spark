import type { RoomId } from "@ember/protocol";
import type { Db } from "./db";

// One room to a name (OSphera/spark#28): no two rooms but DMs share a name, compared as SQLite's NOCASE
// compares, ASCII letters in either case alike, as sections already are. Workspace-wide, closed rooms
// included, so someone not in a private room hears that its name is taken: chosen on purpose, as Slack
// chooses, since names like numbered build rooms only work when they're unique. The trigger in
// migrations/pk-0005_unique_room_names.sql refuses the same in the database; this answers first, so
// people hear why.

/** What someone hears when another room has the name they asked for. */
export const ROOM_NAME_TAKEN = "There's a room with that name already";

/** Whether a room but ?1, and not a DM, is named ?2. */
const ROOM_NAME_TAKEN_SQL = `SELECT EXISTS (SELECT 1 FROM rooms WHERE id IS NOT ?1 AND kind <> 'direct' AND name = ?2 COLLATE NOCASE) AS taken`;

/** Whether a room other than `exceptId`, if any, has `name`. */
export async function roomNameTaken(db: Db, name: string, exceptId: RoomId | null): Promise<boolean> {
  const [row] = await db.all<{ taken: number }>(ROOM_NAME_TAKEN_SQL, exceptId, name);
  return row?.taken === 1;
}
