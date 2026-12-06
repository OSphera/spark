import type { RoomId, UserId } from "@ember/protocol";
import type { RoomOwners } from "@ember/protocol/room-owners";
import { statement, type Db } from "./db";
import { BOT, ROOM_TO_CHANGE } from "./workspace-store";

// A room's co-owners as the Workspace keeps them (migrations/pk-0004_room_owners.sql, OSphera/spark#26).
// Who can change a room, co-owners among them, is CAN_ADMINISTER in workspace-store.ts, which reads
// IS_ROOM_OWNER (room-owners-sql.ts); everything else about them is here, apart from Ember's files.

/** A room's creator, unless it's a DM. */
const CREATOR = `SELECT creator_id FROM rooms WHERE id = ? AND kind <> 'direct'`;

/** A room's co-owners, by id: those in it now, named since they last came in. */
const OWNERS = `SELECT room_owners.user_id FROM room_owners
  JOIN memberships ON memberships.room_id = room_owners.room_id AND memberships.user_id = room_owners.user_id
  WHERE room_owners.room_id = ? AND room_owners.created_at >= memberships.created_at ORDER BY room_owners.user_id`;

/** Of the ids ?2 lists, those who can be co-owners of room ?1: people in it, not bots, and not its creator, who owns it already. */
const NAMEABLE = `SELECT memberships.user_id FROM memberships JOIN users ON users.id = memberships.user_id JOIN rooms ON rooms.id = memberships.room_id
  WHERE memberships.room_id = ?1 AND memberships.user_id IN (SELECT value FROM json_each(?2)) AND users.role <> ${BOT}
    AND rooms.creator_id IS NOT memberships.user_id`;

/** Everyone who can be a co-owner of room ?, by id, as `NAMEABLE` has it. */
const ALL_NAMEABLE = `SELECT memberships.user_id FROM memberships JOIN users ON users.id = memberships.user_id JOIN rooms ON rooms.id = memberships.room_id
  WHERE memberships.room_id = ? AND users.role <> ${BOT} AND rooms.creator_id IS NOT memberships.user_id ORDER BY memberships.user_id`;

/** Takes off room ?1 every co-owner the ids ?2 lists don't name. */
const UNNAME = `DELETE FROM room_owners WHERE room_id = ?1 AND user_id NOT IN (SELECT value FROM json_each(?2))`;

/**
 * Names the ids ?2 lists co-owners of room ?1, as ?3 at ?4. One already named keeps when they were,
 * unless they've left and come back since, when it's now. (A WHERE comes before ON CONFLICT, which
 * SQLite would otherwise read as part of a join.)
 */
const NAME = `INSERT INTO room_owners (room_id, user_id, named_by, created_at)
  SELECT ?1, value, ?3, ?4 FROM json_each(?2) WHERE true
  ON CONFLICT (room_id, user_id) DO UPDATE SET named_by = excluded.named_by, created_at = excluded.created_at
    WHERE room_owners.created_at < (SELECT created_at FROM memberships WHERE room_id = excluded.room_id AND user_id = excluded.user_id)`;

export class RoomOwnerStore {
  constructor(private readonly db: Db) {}

  /** Room `roomId`'s owners as `userId` sees them, or null unless they're in it and it isn't a DM. */
  async owners(roomId: RoomId, userId: UserId): Promise<RoomOwners | null> {
    const [[room], [creator], owners, nameable] = (await this.db.batch([
      statement(ROOM_TO_CHANGE, roomId, userId),
      statement(CREATOR, roomId),
      statement(OWNERS, roomId),
      statement(ALL_NAMEABLE, roomId),
    ])) as [Array<{ can_administer: number }>, Array<{ creator_id: UserId | null }>, Array<{ user_id: UserId }>, Array<{ user_id: UserId }>];
    if (!room || !creator) return null;
    const canChange = room.can_administer === 1;
    return {
      creatorId: creator.creator_id,
      owners: owners.map((row) => row.user_id),
      canChange,
      ...(canChange && { nameable: nameable.map((row) => row.user_id) }),
    };
  }

  /** Of `ids`, those who can't be co-owners of room `roomId` (`NAMEABLE`), leaving out its creator, who owns it already. */
  async unnameable(roomId: RoomId, ids: UserId[]): Promise<UserId[]> {
    const [creator] = await this.db.all<{ creator_id: UserId | null }>(CREATOR, roomId);
    const nameable = new Set((await this.db.all<{ user_id: UserId }>(NAMEABLE, roomId, JSON.stringify(ids))).map((row) => row.user_id));
    return ids.filter((id) => !nameable.has(id) && id !== creator?.creator_id);
  }

  /** Makes `ids`, less the room's creator, room `roomId`'s co-owners, and nobody else, as `namedBy` at `now`. */
  async setOwners(roomId: RoomId, ids: UserId[], namedBy: UserId, now: string): Promise<void> {
    const [creator] = await this.db.all<{ creator_id: UserId | null }>(CREATOR, roomId);
    const named = JSON.stringify(ids.filter((id) => id !== creator?.creator_id));
    await this.db.batch([statement(UNNAME, roomId, named), statement(NAME, roomId, named, namedBy, now)]);
  }
}
