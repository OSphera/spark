import type { RoomId, UserId } from "@ember/protocol";
import { beforeEach, describe, expect, it } from "vitest";
import { api, createRoom, freshDeploy, signIn, startDirect, workspaceSql, type Session } from "./support";

// One room to a name (OSphera/spark#28): workspace-wide, closed rooms included, ASCII letters in either case alike.

beforeEach(freshDeploy);

const TAKEN = { error: "There's a room with that name already" };

const create = (session: Session, room: unknown) => api("/api/rooms", { method: "POST", headers: { Cookie: session.cookie }, body: JSON.stringify(room) });

const rename = (roomId: RoomId, session: Session, name: string) =>
  api(`/api/rooms/${roomId}`, { method: "PATCH", headers: { Cookie: session.cookie }, body: JSON.stringify({ name }) });

const nameOf = async (roomId: RoomId) => ((await workspaceSql("SELECT name FROM rooms WHERE id = ?", roomId)) as Array<{ name: string }>)[0]!.name;

describe("Room names", () => {
  it("refuses a new room named as another, in any case, and makes nothing", async () => {
    const ada = await signIn("Ada");
    await createRoom("Build Room - 002", { as: ada });

    for (const name of ["Build Room - 002", "build room - 002", "BUILD ROOM - 002"]) {
      const response = await create(ada, { kind: "open", name });
      expect(response.status).toBe(409);
      expect(await response.json()).toEqual(TAKEN);
    }
    expect(await workspaceSql("SELECT count(*) AS n FROM rooms WHERE name = 'Build Room - 002' COLLATE NOCASE")).toEqual([{ n: 1 }]);
  });

  it("refuses the name of a private room the creator can't see", async () => {
    const ada = await signIn("Ada");
    const andrew = await signIn("Andrew");
    await createRoom("Build Room - 002", { as: ada, closedTo: [ada.user.id] });

    const response = await create(andrew, { kind: "closed", name: "Build Room - 002", memberIds: [andrew.user.id] });
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual(TAKEN);
    // Another name works.
    expect((await create(andrew, { kind: "closed", name: "Build Room - AFL", memberIds: [andrew.user.id] })).status).toBe(201);
  });

  it("refuses renaming a room to another's name, keeping its own", async () => {
    const ada = await signIn("Ada");
    await createRoom("Design", { as: ada });
    const ops = await createRoom("Ops", { as: ada });

    const response = await rename(ops.id, ada, "design");
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual(TAKEN);
    expect(await nameOf(ops.id)).toBe("Ops");
  });

  it("lets a room keep its name, or change only its case", async () => {
    const ada = await signIn("Ada");
    const ops = await createRoom("Ops", { as: ada });

    expect((await rename(ops.id, ada, "Ops")).status).toBe(200);
    expect((await rename(ops.id, ada, "OPS")).status).toBe(200);
    expect(await nameOf(ops.id)).toBe("OPS");
  });

  it("frees a name once its room is renamed", async () => {
    const ada = await signIn("Ada");
    const first = await createRoom("Build Room - 002", { as: ada });
    expect((await rename(first.id, ada, "Build Room - AFL")).status).toBe(200);
    expect((await create(ada, { kind: "open", name: "Build Room - 002" })).status).toBe(201);
  });

  it("leaves DMs alone, which have no names", async () => {
    const ada = await signIn("Ada");
    const grace = await signIn("Grace");
    const linus = await signIn("Linus");
    await startDirect(ada, [grace.user.id as UserId]);
    await startDirect(ada, [linus.user.id as UserId]);
    expect(await workspaceSql("SELECT count(*) AS n FROM rooms WHERE kind = 'direct'")).toEqual([{ n: 2 }]);
  });

  it("refuses a duplicate in the database too, but lets rooms already sharing a name change otherwise", async () => {
    const ada = await signIn("Ada");
    const room = await createRoom("Design", { as: ada });
    await expect(workspaceSql("INSERT INTO rooms (id, kind, name, created_at, updated_at) VALUES ('dup', 'open', 'DESIGN', 'now', 'now')")).rejects.toThrow(
      /room name taken/,
    );

    // A workspace that had two rooms of one name before this: they keep it, and can still be changed.
    await workspaceSql("DROP TRIGGER rooms_unique_name_on_insert");
    await workspaceSql("INSERT INTO rooms (id, kind, name, created_at, updated_at) VALUES ('dup', 'open', 'Design', 'now', 'now')");
    await workspaceSql("UPDATE rooms SET icon = 'x', updated_at = 'later' WHERE id = ?", room.id);
    await expect(workspaceSql("UPDATE rooms SET name = 'Design' WHERE id = 'dup'")).resolves.toBeDefined();
    expect((await rename(room.id, ada, "Design")).status).toBe(200);
  });
});
