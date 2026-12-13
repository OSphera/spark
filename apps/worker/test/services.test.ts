import type { Bootstrap, Me, NewWorkspace, Sidebar, WorkspaceServerFrame } from "@ember/protocol";
import { NO_SERVICES, SERVICE_ADDRESS_REFUSED, SERVICE_HREF_NEEDED, SERVICES_REFUSED, type CommunityServices } from "@ember/protocol/services";
import { beforeEach, describe, expect, it } from "vitest";
import { api, cookieOf, freshDeploy, openWorkspaceSocket, shown, signIn, workspaceSql, type Session } from "./support";

// The community's services, which administrators list in Community settings and every signed-in
// member's sidebar carries for the rail's Services button (Spark).

const ada = { name: "Ada Lovelace", emailAddress: "ada@example.com", password: "analytical engine" };
const grace = { name: "Grace Hopper", emailAddress: "grace@example.com", password: "compiler design" };

/** Sets Ember up with Ada as its administrator, signed in. */
async function setUp(): Promise<Session> {
  const response = await api("/api/first_run", { method: "POST", body: JSON.stringify(ada) });
  expect(response.status).toBe(201);
  return { user: shown(((await response.json()) as NewWorkspace).user), cookie: cookieOf(response) };
}

/** Someone joins with the join link, as a member, signed in. */
async function join(person: typeof grace): Promise<Session> {
  const [{ join_code: joinCode }] = (await workspaceSql("SELECT join_code FROM accounts")) as [{ join_code: string }];
  const response = await api(`/api/join/${joinCode}`, { method: "POST", body: JSON.stringify(person) });
  expect(response.status, await response.clone().text()).toBe(201);
  return { user: shown(((await response.json()) as { user: Me }).user), cookie: cookieOf(response) };
}

const as = (session: Session | null, init: RequestInit = {}): RequestInit => (session ? { ...init, headers: { Cookie: session.cookie, ...init.headers } } : init);

const put = (session: Session | null, body: unknown) => api("/api/account/services", as(session, { method: "PUT", body: JSON.stringify(body) }));
const get = (session: Session | null) => api("/api/account/services", as(session));
const sidebarOf = async (session: Session) => (await (await api("/api/sidebar", as(session))).json()) as Sidebar;
const bootstrapOf = async (session: Session | null) => (await (await api("/api/bootstrap", as(session))).json()) as Bootstrap;
const stored = async () => ((await workspaceSql("SELECT services FROM accounts")) as Array<{ services: string | null }>)[0]!.services;

const LISTED = {
  services: [
    { label: "Calendar", href: "https://calendar.example.com", status: "ready" },
    { label: "Wiki", status: "soon" },
  ],
  invitation: "https://example.com/help",
};

const KEPT: CommunityServices = {
  services: [
    { label: "Calendar", href: "https://calendar.example.com/", status: "ready", icon: null },
    { label: "Wiki", href: null, status: "soon", icon: null },
  ],
  invitation: "https://example.com/help",
};

/** Lists `LISTED` as `administrator`, answering what's kept. */
async function listed(administrator: Session): Promise<CommunityServices> {
  const response = await put(administrator, LISTED);
  expect(response.status, await response.clone().text()).toBe(200);
  return (await response.json()) as CommunityServices;
}

beforeEach(freshDeploy);

describe("the community's services", () => {
  it("start with none, which nobody's sidebar mentions", async () => {
    const administrator = await setUp();
    const member = await join(grace);
    expect(await sidebarOf(administrator)).not.toHaveProperty("services");
    expect(await sidebarOf(member)).not.toHaveProperty("services");
    expect(await (await get(administrator)).json()).toEqual(NO_SERVICES);
    expect(await stored()).toBeNull();
  });

  it("are kept as an administrator lists them, and every member's sidebar carries them under another ETag", async () => {
    const administrator = await setUp();
    const member = await join(grace);
    const guest = await signIn("Alan Turing");
    const before = await api("/api/sidebar", as(member));

    expect(await listed(administrator)).toEqual(KEPT);
    expect(await (await get(administrator)).json()).toEqual(KEPT);
    expect(JSON.parse((await stored())!)).toEqual(KEPT);

    const after = await api("/api/sidebar", as(member, { headers: { "If-None-Match": before.headers.get("ETag")! } }));
    expect(after.status).toBe(200);
    expect(((await after.json()) as Sidebar).services).toEqual(KEPT);
    expect((await sidebarOf(administrator)).services).toEqual(KEPT);
    // A guest, whom anyone can be where joining with just a name is allowed, isn't given them.
    expect((await sidebarOf(guest)).services).toBeUndefined();
  });

  it("keep the address of a service that's coming soon from the sidebar, which administrators still read", async () => {
    const administrator = await setUp();
    const member = await join(grace);
    const soon: CommunityServices = { services: [{ label: "Wiki", href: "https://wiki.example.com/", status: "soon", icon: null }], invitation: null };
    expect((await put(administrator, soon)).status).toBe(200);
    expect((await sidebarOf(member)).services).toEqual({ services: [{ label: "Wiki", href: null, status: "soon", icon: null }], invitation: null });
    expect(await (await get(administrator)).json()).toEqual(soon);
  });

  it("tell every workspace socket that they've changed", async () => {
    const administrator = await setUp();
    const member = await join(grace);
    const tabs = [await openWorkspaceSocket(administrator), await openWorkspaceSocket(member)];
    await listed(administrator);
    for (const tab of tabs) expect(await tab.next()).toEqual({ type: "services.changed" } satisfies WorkspaceServerFrame);
  });

  it("are cleared by an empty list, which keeps nothing", async () => {
    const administrator = await setUp();
    await listed(administrator);
    const response = await put(administrator, { services: [] });
    expect(await response.json()).toEqual(NO_SERVICES);
    expect(await stored()).toBeNull();
    expect(await sidebarOf(administrator)).not.toHaveProperty("services");
  });

  it("keep an invitation without services, which the sidebar leaves out, as the rail would show nothing", async () => {
    const administrator = await setUp();
    expect(await (await put(administrator, { services: [], invitation: "https://example.com/help" })).json()).toEqual({ services: [], invitation: "https://example.com/help" });
    expect(await sidebarOf(administrator)).not.toHaveProperty("services");
  });

  it("refuse what isn't a good list, keeping what was", async () => {
    const administrator = await setUp();
    await listed(administrator);
    const refusals: Array<[unknown, string | null]> = [
      [{ services: [{ label: "Calendar", href: "http://calendar.example.com", status: "ready" }] }, SERVICE_ADDRESS_REFUSED],
      [{ services: [{ label: "Calendar", href: "javascript:alert(1)", status: "ready" }] }, SERVICE_ADDRESS_REFUSED],
      [{ services: [{ label: "Calendar", href: "//calendar.example.com", status: "ready" }] }, SERVICE_ADDRESS_REFUSED],
      [{ services: [{ label: "Calendar", href: "https://ada:secret@calendar.example.com", status: "ready" }] }, SERVICE_ADDRESS_REFUSED],
      [{ services: [{ label: "Calendar", status: "ready" }] }, SERVICE_HREF_NEEDED],
      [{ services: [], invitation: "mailto:ada@example.com" }, SERVICE_ADDRESS_REFUSED],
      [{ services: Array.from({ length: 13 }, (_, n) => ({ label: `S${n}`, status: "soon" })) }, SERVICES_REFUSED],
      [{ services: [{ label: "x".repeat(41), status: "soon" }] }, null],
      [{ services: [{ label: "Wiki", status: "live" }] }, null],
      [[], null],
      ["services", null],
    ];
    for (const [body, error] of refusals) {
      const response = await put(administrator, body);
      expect(response.status, JSON.stringify(body)).toBe(422);
      if (error) expect(((await response.json()) as { error: string }).error).toBe(error);
    }
    expect(JSON.parse((await stored())!)).toEqual(KEPT);
  });

  it("are changed and read in full by administrators alone", async () => {
    const administrator = await setUp();
    const member = await join(grace);
    const guest = await signIn("Alan Turing");
    await listed(administrator);
    for (const someone of [member, guest]) {
      expect((await put(someone, { services: [] })).status).toBe(403);
      expect((await get(someone)).status).toBe(403);
    }
    expect((await put(null, { services: [] })).status).toBe(401);
    expect((await get(null)).status).toBe(401);
    expect(JSON.parse((await stored())!)).toEqual(KEPT);
  });

  it("never reach anyone signed out, nor anyone's /api/bootstrap", async () => {
    const administrator = await setUp();
    const member = await join(grace);
    await listed(administrator);
    expect((await api("/api/sidebar")).status).toBe(401);
    for (const someone of [null, member, administrator]) {
      const response = await api("/api/bootstrap", as(someone));
      const text = await response.text();
      expect(text).not.toContain("calendar.example.com");
      expect(text).not.toContain("example.com/help");
      expect(JSON.parse(text)).not.toHaveProperty("services");
    }
    expect((await bootstrapOf(member)).account).not.toHaveProperty("services");
  });

  it("read anything stored that isn't a good list as none, rather than break the sidebar", async () => {
    const administrator = await setUp();
    for (const bad of ["not json", JSON.stringify({ services: [{ label: "Calendar", href: "javascript:alert(1)", status: "ready" }] }), JSON.stringify([1, 2])]) {
      await workspaceSql("UPDATE accounts SET services = ?", bad);
      const sidebar = await api("/api/sidebar", as(administrator));
      expect(sidebar.status).toBe(200);
      expect(await sidebar.json()).not.toHaveProperty("services");
      expect(await (await get(administrator)).json()).toEqual(NO_SERVICES);
    }
  });
});
