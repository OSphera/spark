import type { RoomId } from "@ember/protocol";
import type { Db } from "./db";
import type { Env } from "./env";

// One room to a name (OSphera/spark#28): no two rooms but DMs share a name, compared as SQLite's NOCASE
// compares, ASCII letters in either case alike, as sections already are. Workspace-wide, closed rooms
// included, so someone not in a private room hears that its name is taken: chosen on purpose, as Slack
// chooses, since names like numbered build rooms only work when they're unique.
//
// Checked here, in code, and not by the database, so that a workspace that already has two rooms of one
// name still upgrades (they keep it until someone renames one), and so that the e2e suite, whose tests
// all share one server and each make a room called "general", can turn it off with
// SPARK_ALLOW_DUPLICATE_ROOM_NAMES. Creating a room runs one at a time; renaming doesn't, so two renames
// to one name at the same instant could still both pass.

/** What someone hears when another room has the name they asked for. */
export const ROOM_NAME_TAKEN = "There's a room with that name already";

/** Whether a room but ?1, and not a DM, is named ?2. */
const ROOM_NAME_TAKEN_SQL = `SELECT EXISTS (SELECT 1 FROM rooms WHERE id IS NOT ?1 AND kind <> 'direct' AND name = ?2 COLLATE NOCASE) AS taken`;

/** Whether a room other than `exceptId`, if any, has `name`, unless `env` lets rooms share names. */
export async function roomNameTaken(db: Db, env: Env, name: string, exceptId: RoomId | null): Promise<boolean> {
  if (env.SPARK_ALLOW_DUPLICATE_ROOM_NAMES === "true") return false;
  const [row] = await db.all<{ taken: number }>(ROOM_NAME_TAKEN_SQL, exceptId, name);
  return row?.taken === 1;
}
