import type { PlayGifsChanged, Sidebar, UserId, WorkspaceServerFrame } from "@ember/protocol";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, freshDeploy, openWorkspaceSocket, signIn, workspaceSql, type Session } from "./support";

// Play GIFs automatically, which each person turns on or off on their profile (OSphera/spark#23).

const as = (session: Session | null): Record<string, string> => (session ? { Cookie: session.cookie } : {});

/** Sets Play GIFs automatically as `session`'s person, as the switch on their profile does, or with no session. */
const turn = (session: Session | null, body: unknown) => api("/api/users/me/gifs", { method: "PATCH", headers: as(session), body: JSON.stringify(body) });

/** The same, answering whether GIFs play for them then. */
async function turned(session: Session, playGifs: boolean): Promise<boolean> {
  const response = await turn(session, { playGifs });
  expect(response.status, await response.clone().text()).toBe(200);
  return ((await response.json()) as PlayGifsChanged).playGifs;
}

const sidebarOf = async (session: Session) => (await (await api("/api/sidebar", { headers: as(session) })).json()) as Sidebar;

/** Whether GIFs play for `userId`, as stored. */
const stored = async (userId: UserId) => ((await workspaceSql("SELECT play_gifs FROM users WHERE id = ?", userId)) as Array<{ play_gifs: number }>)[0]!.play_gifs;

beforeEach(freshDeploy);
afterEach(() => vi.restoreAllMocks());

describe("Play GIFs automatically, which each person turns on or off for themselves", () => {
  it("plays GIFs for everyone until they turn it off, with nothing about it in their sidebar", async () => {
    const person = await signIn("Grace Hopper");
    expect(await sidebarOf(person)).not.toHaveProperty("playGifs");
    expect(await stored(person.user.id)).toBe(1);
  });

  it("turns off, which their sidebar says under another ETag, and back on, which it leaves out again", async () => {
    const person = await signIn("Grace Hopper");
    const before = await api("/api/sidebar", { headers: as(person) });

    expect(await turned(person, false)).toBe(false);
    const after = await api("/api/sidebar", { headers: { ...as(person), "If-None-Match": before.headers.get("ETag")! } });
    expect(after.status).toBe(200);
    expect(((await after.json()) as Sidebar).playGifs).toBe(false);
    expect(await stored(person.user.id)).toBe(0);

    expect(await turned(person, true)).toBe(true);
    expect(await sidebarOf(person)).not.toHaveProperty("playGifs");
    expect(await stored(person.user.id)).toBe(1);
  });

  it("keeps each person's to themselves", async () => {
    const grace = await signIn("Grace Hopper");
    const ada = await signIn("Ada Lovelace");
    await turned(grace, false);
    expect(await sidebarOf(ada)).not.toHaveProperty("playGifs");
  });

  it("tells every tab of theirs, and nobody else's", async () => {
    const person = await signIn("Grace Hopper");
    const other = await signIn("Ada Lovelace");
    const tabs = [await openWorkspaceSocket(person), await openWorkspaceSocket(person)];
    const othersTab = await openWorkspaceSocket(other);

    await turned(person, false);
    for (const tab of tabs) expect(await tab.next()).toEqual({ type: "gifs.play", playGifs: false } satisfies WorkspaceServerFrame);
    await turned(person, true);
    for (const tab of tabs) expect(await tab.next()).toEqual({ type: "gifs.play", playGifs: true } satisfies WorkspaceServerFrame);
    expect(await othersTab.answers()).toBe(true);
  });

  it("refuses anything but true or false, and anyone not signed in", async () => {
    const person = await signIn("Grace Hopper");
    for (const body of [{}, { playGifs: "no" }, { playGifs: 0 }, null, []]) expect((await turn(person, body)).status).toBe(422);
    expect(await stored(person.user.id)).toBe(1);
    expect((await turn(null, { playGifs: false })).status).toBe(401);
  });
});
