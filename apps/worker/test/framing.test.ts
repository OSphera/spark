import type { NewWorkspace } from "@ember/protocol";
import { FRAMING_FORBIDDEN, FRAMING_PATH, FRAMING_REFUSED } from "@ember/protocol/framing";
import { beforeEach, describe, expect, it } from "vitest";
import { api, cookieOf, freshDeploy, shown, signIn, type Session } from "./support";

const SITE = "https://community.example.com";
const ada = { name: "Ada Lovelace", emailAddress: "ada@example.com", password: "analytical engine" };

/** Sets Ember up with Ada as its administrator, signed in. */
async function setUp(): Promise<Session> {
  const response = await api("/api/first_run", { method: "POST", body: JSON.stringify(ada) });
  expect(response.status).toBe(201);
  return { user: shown(((await response.json()) as NewWorkspace).user), cookie: cookieOf(response) };
}

const as = (session: Session | null): Record<string, string> => (session ? { Cookie: session.cookie } : {});
const read = (session: Session | null) => api(FRAMING_PATH, { headers: as(session) });
const save = (session: Session | null, body: unknown) => api(FRAMING_PATH, { method: "PUT", headers: as(session), body: JSON.stringify(body) });

/** Who may show the page at `path`, as it answers a browser that loads it into `dest`: its policy's word, and X-Frame-Options. */
async function shownBy(path: string, dest: string | null = "iframe") {
  const { headers } = await api(path, { headers: dest === null ? {} : { "Sec-Fetch-Dest": dest } });
  return [/frame-ancestors ([^;]*)/.exec(headers.get("Content-Security-Policy") ?? "")?.[1], headers.get("X-Frame-Options")];
}
const ITSELF = ["'self'", "SAMEORIGIN"];
const THE_SITE = [`'self' ${SITE}`, null];

beforeEach(freshDeploy);

describe("the site that may show Ember inside it", () => {
  it("is none until an administrator names one, and none again once they take it away", async () => {
    const administrator = await setUp();
    expect(await (await read(administrator)).json()).toEqual({ site: null });
    expect(await shownBy("/")).toEqual(ITSELF);

    const saved = await save(administrator, { site: SITE });
    expect(saved.status).toBe(200);
    expect(await saved.json()).toEqual({ site: SITE });
    expect(await (await read(administrator)).json()).toEqual({ site: SITE });
    for (const path of ["/", "/rooms/abc1", "/session/new"]) expect(await shownBy(path), path).toEqual(THE_SITE);

    expect((await save(administrator, { site: null })).status).toBe(200);
    expect(await shownBy("/")).toEqual(ITSELF);
  });

  it("may show home, the rooms and signing in, and no page that changes an account or the workspace", async () => {
    await save(await setUp(), { site: SITE });
    for (const path of ["/account/edit", "/users/me/profile", "/nowhere"]) expect(await shownBy(path), path).toEqual(ITSELF);
  });

  it("is named only to a browser that's loading the page into a frame", async () => {
    await save(await setUp(), { site: SITE });
    for (const dest of [null, "document", "object", "embed"]) expect(await shownBy("/", dest), String(dest)).toEqual(ITSELF);
    expect((await api("/")).headers.get("Vary")).toContain("Sec-Fetch-Dest");
  });

  it("is one site's origin: anything else is refused, and nothing changes", async () => {
    const administrator = await setUp();
    await save(administrator, { site: SITE });
    for (const site of [`${SITE}/`, "https://*.example.com", `${SITE} https://evil.example`, `${SITE}; script-src *`, "", undefined, 5]) {
      const response = await save(administrator, { site });
      expect(response.status, String(site)).toBe(422);
      expect(await response.json()).toEqual({ error: FRAMING_REFUSED });
    }
    expect(await shownBy("/")).toEqual(THE_SITE);
  });

  it("is for administrators alone to read and to change", async () => {
    await setUp();
    const grace = await signIn("Grace");
    for (const answer of [await read(grace), await save(grace, { site: SITE }), await save(grace, { site: "x" })]) {
      expect(answer.status).toBe(403);
      expect(await answer.json()).toEqual({ error: FRAMING_FORBIDDEN });
    }
    for (const answer of [await read(null), await save(null, { site: SITE })]) expect(answer.status).toBe(401);
    expect(await shownBy("/")).toEqual(ITSELF);
  });

  it("isn't in what pages show of the workspace", async () => {
    await save(await setUp(), { site: SITE });
    expect(await (await api("/api/bootstrap")).text()).not.toContain("community.example.com");
  });
});
