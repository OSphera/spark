import type { RoomId, RoomSettings } from "@ember/protocol";
import type { RoomOwners } from "@ember/protocol/room-owners";
import { beforeEach, describe, expect, it } from "vitest";
import { api, createRoom, freshDeploy, signIn, workspaceSql, type Session } from "./support";

// Room co-owners (OSphera/spark#26): members named to change a room as its creator can.

beforeEach(freshDeploy);

const as = (session: Session) => ({ headers: { Cookie: session.cookie } });

const ownersOf = (roomId: RoomId, session: Session) => api(`/api/rooms/${roomId}/owners`, as(session));

const name = (roomId: RoomId, session: Session, owners: unknown) =>
  api(`/api/rooms/${roomId}/owners`, { method: "PUT", headers: { Cookie: session.cookie }, body: JSON.stringify({ owners }) });

/** Names `owners` the room's co-owners as `session`'s person, expecting it to work, and answers its owners then. */
async function named(roomId: RoomId, session: Session, owners: string[]): Promise<RoomOwners> {
  const response = await name(roomId, session, owners);
  expect(response.status, await response.clone().text()).toBe(200);
  return (await response.json()) as RoomOwners;
}

const rename = (roomId: RoomId, session: Session, newName: string) =>
  api(`/api/rooms/${roomId}`, { method: "PATCH", headers: { Cookie: session.cookie }, body: JSON.stringify({ name: newName }) });

const changeMembers = (roomId: RoomId, session: Session, body: unknown) =>
  api(`/api/rooms/${roomId}/members`, { method: "PATCH", headers: { Cookie: session.cookie }, body: JSON.stringify(body) });

const canAdminister = async (roomId: RoomId, session: Session) => ((await (await api(`/api/rooms/${roomId}/settings`, as(session))).json()) as RoomSettings).canAdminister;

/** Moves when everyone was named a co-owner of a room a minute back, as if it happened before anything since. */
const ageOwners = (roomId: RoomId) =>
  workspaceSql("UPDATE room_owners SET created_at = strftime('%Y-%m-%dT%H:%M:%fZ', created_at, '-60 seconds') WHERE room_id = ?", roomId);

describe("Room co-owners", () => {
  it("starts with the creator and no co-owners, which anyone in the room can see", async () => {
    const ada = await signIn("Ada");
    const grace = await signIn("Grace");
    const room = await createRoom("Launch crew", { as: ada });

    // Whoever can change the room hears who can be named: everyone in it but its creator, and no bots.
    await workspaceSql("UPDATE users SET role = 2 WHERE id = ?", (await signIn("A bot")).user.id);
    expect(await (await ownersOf(room.id, ada)).json()).toEqual({ creatorId: ada.user.id, owners: [], canChange: true, nameable: [grace.user.id] } satisfies RoomOwners);
    expect(await (await ownersOf(room.id, grace)).json()).toEqual({ creatorId: ada.user.id, owners: [], canChange: false } satisfies RoomOwners);
  });

  it("lets the creator name a member, who can then change the room as the creator can", async () => {
    const ada = await signIn("Ada");
    const grace = await signIn("Grace");
    const linus = await signIn("Linus");
    const room = await createRoom("Launch crew", { as: ada, closedTo: [ada.user.id, grace.user.id] });

    expect(await canAdminister(room.id, grace)).toBe(false);
    expect((await rename(room.id, grace, "Taken over")).status).toBe(403);

    expect(await named(room.id, ada, [grace.user.id])).toEqual({ creatorId: ada.user.id, owners: [grace.user.id], canChange: true, nameable: [grace.user.id] });
    expect(await canAdminister(room.id, grace)).toBe(true);
    expect((await rename(room.id, grace, "Launch crew, co-led")).status).toBe(200);
    expect((await changeMembers(room.id, grace, { addedIds: [linus.user.id] })).status).toBe(200);

    // A co-owner has the same hand over co-owners as the creator, and Linus, only a member, has none.
    expect(await named(room.id, grace, [grace.user.id, linus.user.id])).toMatchObject({ owners: [grace.user.id, linus.user.id].sort() });
    expect((await name(room.id, (await signIn("Mary")), [])).status).toBe(404);
  });

  it("refuses anyone who can't change the room", async () => {
    const ada = await signIn("Ada");
    const grace = await signIn("Grace");
    const room = await createRoom("Launch crew", { as: ada });

    const response = await name(room.id, grace, [grace.user.id]);
    expect(response.status).toBe(403);
    expect(await workspaceSql("SELECT * FROM room_owners")).toEqual([]);
  });

  it("names only people in the room, and leaves the creator as they are", async () => {
    const ada = await signIn("Ada");
    const grace = await signIn("Grace");
    const outsider = await signIn("Linus");
    const room = await createRoom("Launch crew", { as: ada, closedTo: [ada.user.id, grace.user.id] });

    const refused = await name(room.id, ada, [grace.user.id, outsider.user.id, "nobody"]);
    expect(refused.status).toBe(422);
    expect(await refused.json()).toEqual({ error: "Only people in the room can be its co-stewards.", refused: [outsider.user.id, "nobody"] });
    expect(await workspaceSql("SELECT * FROM room_owners")).toEqual([]);

    expect(await named(room.id, ada, [ada.user.id, grace.user.id])).toMatchObject({ creatorId: ada.user.id, owners: [grace.user.id] });
    expect((await name(room.id, ada, "everyone")).status).toBe(422);
  });

  it("takes a co-owner off, who then can't change the room", async () => {
    const ada = await signIn("Ada");
    const grace = await signIn("Grace");
    const room = await createRoom("Launch crew", { as: ada });

    await named(room.id, ada, [grace.user.id]);
    expect(await named(room.id, ada, [])).toMatchObject({ owners: [] });
    expect(await canAdminister(room.id, grace)).toBe(false);
  });

  it("ends when they leave the room, and isn't renewed by coming back", async () => {
    const ada = await signIn("Ada");
    const grace = await signIn("Grace");
    const room = await createRoom("Launch crew", { as: ada, closedTo: [ada.user.id, grace.user.id] });

    await named(room.id, ada, [grace.user.id]);
    await ageOwners(room.id);
    expect((await changeMembers(room.id, ada, { removedIds: [grace.user.id] })).status).toBe(200);
    expect((await changeMembers(room.id, ada, { addedIds: [grace.user.id] })).status).toBe(200);

    expect(await canAdminister(room.id, grace)).toBe(false);
    expect(await (await ownersOf(room.id, ada)).json()).toMatchObject({ owners: [] });

    // Named again, they are one again.
    expect(await named(room.id, ada, [grace.user.id])).toMatchObject({ owners: [grace.user.id] });
    expect(await canAdminister(room.id, grace)).toBe(true);
  });

  it("lets an administrator name them in any room they're in", async () => {
    const ada = await signIn("Ada");
    const grace = await signIn("Grace");
    const admin = await signIn("Admin");
    await workspaceSql("UPDATE users SET role = 1 WHERE id = ?", admin.user.id);
    const room = await createRoom("Launch crew", { as: ada });

    expect(await named(room.id, admin, [grace.user.id])).toMatchObject({ owners: [grace.user.id], canChange: true });
  });

  it("lets a co-owner delete the room, as its creator can", async () => {
    const ada = await signIn("Ada");
    const grace = await signIn("Grace");
    const room = await createRoom("Launch crew", { as: ada });
    await named(room.id, ada, [grace.user.id]);

    expect((await api(`/api/rooms/${room.id}`, { method: "DELETE", ...as(grace) })).status).toBe(204);
    expect(await workspaceSql("SELECT * FROM room_owners")).toEqual([]);
  });

  it("asks who's signed in, and knows no room that isn't one", async () => {
    const ada = await signIn("Ada");
    expect((await api("/api/rooms/nowhere/owners")).status).toBe(401);
    expect((await ownersOf("nowhere", ada)).status).toBe(404);
    expect((await api("/api/rooms/BAD!/owners", as(ada))).status).toBe(404);
  });
});
