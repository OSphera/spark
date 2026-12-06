// Whether someone in a room is one of its co-owners (OSphera/spark#26, migrations/pk-0004_room_owners.sql),
// for a statement that has the room as `rooms`, the person as `users` and their membership as
// `memberships`. A co-owner named before their membership began, as when they left and came back, isn't
// one. Kept apart from workspace-store.ts, which adds it to who can change a room (CAN_ADMINISTER), and
// from room-owners-store.ts, which imports workspace-store.ts, so that neither import goes round in a circle.
export const IS_ROOM_OWNER = `EXISTS (SELECT 1 FROM room_owners WHERE room_owners.room_id = rooms.id AND room_owners.user_id = users.id
    AND room_owners.created_at >= memberships.created_at)`;
