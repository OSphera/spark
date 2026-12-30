import type { Bootstrap, DirectRoom, Invited, Me, NewWorkspace, Sidebar } from "@ember/protocol";
import { evictDurableObject } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { api, cookieOf, direct, freshDeploy, openWorkspaceSocket, shown, signIn, workspaceSql, workspaceStub, type Session } from "./support";

// Spark: whether someone who joins gets a DM with everyone here, which an administrator can turn off in
// Workspace settings. Joining with single sign-on is in sso.test.ts, beside what signs in with it.

const ada = { name: "Ada Lovelace", emailAddress: "ada@example.com", password: "analytical engine" };
const grace = { name: "Grace Hopper", emailAddress: "grace@example.com", password: "compiler" };
const hal = { name: "Hal", password: "heuristically" };

async function setUp(): Promise<Session> {
  const response = await api("/api/first_run", { method: "POST", body: JSON.stringify(ada) });
  expect(response.status).toBe(201);
  return { user: shown(((await response.json()) as NewWorkspace).user), cookie: cookieOf(response) };
}

const as = (session: Session): Record<string, string> => ({ Cookie: session.cookie });
const change = (session: Session, settings: Record<string, unknown>) => api("/api/account", { method: "PATCH", headers: as(session), body: JSON.stringify({ settings }) });

/** Switches `settings` as `administrator`, which has to work. */
async function turn(administrator: Session, settings: Record<string, boolean>): Promise<void> {
  const response = await change(administrator, settings);
  expect(response.status, await response.clone().text()).toBe(200);
}

const shownAccount = async () => ((await (await api("/api/bootstrap")).json()) as Bootstrap).account;
const storedSettings = async () => JSON.parse(((await workspaceSql("SELECT settings FROM accounts")) as Array<{ settings: string }>)[0]!.settings) as Record<string, unknown>;
const directs = () => workspaceSql("SELECT id FROM rooms WHERE kind = 'direct'");

/** Who joined, from the answer to a join form, which has to have let them in. */
async function joined(response: Response): Promise<Session> {
  expect(response.status, await response.clone().text()).toBe(201);
  return { user: shown(((await response.json()) as { user: Me }).user), cookie: cookieOf(response) };
}

async function joinWithLink(form: unknown): Promise<Session> {
  const [account] = (await workspaceSql("SELECT join_code FROM accounts")) as Array<{ join_code: string }>;
  return joined(await api(`/api/join/${account!.join_code}`, { method: "POST", body: JSON.stringify(form) }));
}

/** Signs up at `/join`, while Open lets anyone. */
const signUp = async (_administrator: Session) => joined(await api("/api/join", { method: "POST", headers: { "CF-Connecting-IP": "203.0.113.9" }, body: JSON.stringify(grace) }));

/** Joins with an invitation `administrator` sends. */
async function joinWithInvitation(administrator: Session): Promise<Session> {
  const response = await api("/api/invitations", { method: "POST", headers: as(administrator), body: JSON.stringify({ emailAddresses: ["hal@example.com"] }) });
  const [outcome] = ((await response.json()) as Invited).outcomes;
  if (!outcome || "member" in outcome) throw new Error("Hal wasn't invited");
  const token = new URL(outcome.link!).hash.slice("#token=".length);
  return joined(await api("/api/join/invitation", { method: "POST", body: JSON.stringify({ ...hal, token }) }));
}

beforeEach(freshDeploy);

describe("Start a conversation with everyone when someone joins (setting)", () => {
  it("is on until an administrator turns it off, when pages hear of it", async () => {
    expect(await shownAccount()).not.toHaveProperty("welcomeConversations");
    const administrator = await setUp();
    expect(await shownAccount()).not.toHaveProperty("welcomeConversations");
    expect(await storedSettings()).not.toHaveProperty("welcome_conversations");
    await joinWithLink(grace);
    expect(await directs()).toHaveLength(1);

    const socket = await openWorkspaceSocket(administrator);
    await turn(administrator, { welcomeConversations: false });
    expect(await socket.next()).toMatchObject({ type: "account.updated", account: { welcomeConversations: false } });
    expect(await storedSettings()).toMatchObject({ welcome_conversations: false });
    // A Workspace that starts afresh reads it again.
    await evictDurableObject(workspaceStub());
    expect((await shownAccount()).welcomeConversations).toBe(false);

    await turn(administrator, { welcomeConversations: true });
    expect(await shownAccount()).not.toHaveProperty("welcomeConversations");
  });

  it.each([
    ["the join link", () => joinWithLink(grace)],
    ["an invitation", joinWithInvitation],
    ["open sign-up", signUp],
  ])("starts none with someone who joins by %s while it's off, and tells nobody of any", async (_, join) => {
    const administrator = await setUp();
    await turn(administrator, { welcomeConversations: false, openSignUp: true });
    const socket = await openWorkspaceSocket(administrator);

    const newcomer = await join(administrator);
    expect(await directs()).toEqual([]);
    expect(((await (await api("/api/sidebar", { headers: as(newcomer) })).json()) as Sidebar).rooms.map((room) => room.kind)).not.toContain("direct");

    // What the administrator's tab hears next after them is the next change, with no DM between.
    await turn(administrator, { welcomeConversations: true });
    const heard = [];
    do heard.push(await socket.next());
    while (heard.at(-1)!.type !== "account.updated");
    expect(heard.map((frame) => frame.type)).toContain("user.updated");
    expect(heard.map((frame) => frame.type)).not.toContain("room.saved");
  });

  it("leaves people to start DMs themselves while it's off, and welcomes whoever joins once it's on again", async () => {
    const administrator = await setUp();
    await turn(administrator, { welcomeConversations: false });
    const newcomer = await joinWithLink(grace);
    const room: DirectRoom = await direct(newcomer, administrator);
    expect(await directs()).toEqual([{ id: room.id }]);
    expect(room).not.toHaveProperty("joined");

    await turn(administrator, { welcomeConversations: true });
    await joinWithLink({ ...grace, name: "Katherine Johnson", emailAddress: "katherine@example.com" });
    expect(await directs()).toHaveLength(3);
  });

  it("is an administrator's to change, to true or false", async () => {
    const administrator = await setUp();
    expect((await change(await signIn("Grace"), { welcomeConversations: false })).status).toBe(403);
    const refused = await change(administrator, { welcomeConversations: "no" });
    expect(refused.status).toBe(422);
    expect(await refused.json()).toMatchObject({ error: "Start a conversation with everyone when someone joins must be true or false" });
    expect(await storedSettings()).not.toHaveProperty("welcome_conversations");
  });
});
