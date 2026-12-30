import { uploadPreviewPath, type BotAnswer, type BotSettings, type Me, type NewWorkspace, type RoomId, type Upload, type UserId } from "@ember/protocol";
import type { PersonalAgentAnswer } from "@ember/protocol/personal-agents";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { agentKeyDigest, newAgentToken } from "../src/bots/personal-agent-keys";
import { fileSigner } from "../src/files/addresses";
import { api, cookieOf, createRoom, direct, freshDeploy, origin, recordedImage, sendPart, shown, startUpload, workspaceSql, type FileMessage, type Session } from "./support";

// Who a room's files and their previews open for in Spark: people signed in who are in the room, its chat
// bots and its personal agents, whose keys Spark keeps only a digest of. Ember's own tests of this are in
// uploads.test.ts, bot-api.test.ts and webhooks.test.ts, and single sign-on's part is in sso.test.ts.

const ada = { name: "Ada Lovelace", emailAddress: "ada@example.com", password: "analytical engine" };
const grace = { name: "Grace Hopper", emailAddress: "grace@example.com", password: "compiler design" };
const alan = { name: "Alan Turing", emailAddress: "alan@example.com", password: "universal machine" };

const MOON = recordedImage("moon-thumb.jpg");
const THUMBNAIL = recordedImage("moon-avatar.webp");

const as = (session: Session, init: RequestInit = {}): RequestInit => ({ ...init, headers: { Cookie: session.cookie, ...init.headers } });
const json = (body: unknown) => JSON.stringify(body);

async function setUp(): Promise<Session> {
  const response = await api("/api/first_run", { method: "POST", body: json(ada) });
  expect(response.status).toBe(201);
  return { user: shown(((await response.json()) as NewWorkspace).user), cookie: cookieOf(response) };
}

async function join(person: typeof grace): Promise<Session> {
  const [{ join_code: joinCode }] = (await workspaceSql("SELECT join_code FROM accounts")) as [{ join_code: string }];
  const response = await api(`/api/join/${joinCode}`, { method: "POST", body: json(person) });
  expect(response.status, await response.clone().text()).toBe(201);
  return { user: shown(((await response.json()) as { user: Me }).user), cookie: cookieOf(response) };
}

/** Uploads a picture with its preview to `room` as `session`, answering its file as its message shows it. */
async function picture(session: Session, room: RoomId): Promise<Required<Pick<FileMessage["attachment"], "url" | "downloadUrl" | "previewUrl">> & { id: string }> {
  const started = await startUpload(session, room, { name: "moon.jpg", type: "image/jpeg", size: MOON.length, clientMessageId: crypto.randomUUID() });
  expect(started.status, await started.clone().text()).toBe(201);
  const { id } = (await started.json()) as Upload;
  const preview = await api(uploadPreviewPath(room, id), as(session, { method: "PUT", headers: { "Content-Length": String(THUMBNAIL.length) }, body: THUMBNAIL }));
  expect(preview.status, await preview.clone().text()).toBe(204);
  const sent = await sendPart(session, room, id, 1, MOON);
  expect(sent.status, await sent.clone().text()).toBe(201);
  const { attachment } = (await sent.json()) as FileMessage;
  expect(attachment.previewUrl).toBeDefined();
  return attachment as Awaited<ReturnType<typeof picture>>;
}

/** What `session`, or someone signed out, is answered at `path`: all of it a browser sees. */
async function seen(session: Session | null, path: string, headers: Record<string, string> = {}, method = "GET") {
  const response = await api(path, { method, headers: { ...(session && { Cookie: session.cookie }), ...headers }, redirect: "manual" });
  return { status: response.status, headers: Object.fromEntries(response.headers), body: await response.text() };
}

const statusFor = async (session: Session | null, path: string) => (await seen(session, path)).status;

/** `path` with the segment at `index` of `/files/<room id>/<key>/<signature>/<name>`, from 1, replaced. */
const withSegment = (path: string, index: number, value: string) => path.split("/").map((segment, i) => (i === index + 1 ? value : segment)).join("/");
const [ROOM, KEY, SIGNATURE] = [1, 2, 3];
const BOGUS = "A".repeat(22);

beforeEach(freshDeploy);
afterEach(() => vi.restoreAllMocks());

describe.each([
  ["/files/", "url", MOON],
  ["/previews/", "previewUrl", THUMBNAIL],
] as const)("A room's %s addresses", (prefix, kind, bytes) => {
  /** Ada and Grace in a private room with a picture in it, which Alan isn't in, and the picture's address. */
  async function privateRoom() {
    const administrator = await setUp();
    const [member, outsider] = [await join(grace), await join(alan)];
    const room = (await createRoom("Design", { closedTo: [administrator.user.id, member.user.id], as: administrator })).id;
    const file = await picture(administrator, room);
    const path = file[kind];
    return { administrator, member, outsider, room, path };
  }

  it("send whoever is signed out to sign in, whether or not there's a file there", async () => {
    const { path } = await privateRoom();
    for (const method of ["GET", "HEAD"]) {
      const real = await seen(null, path, {}, method);
      expect([real.status, real.headers.location, real.body], method).toEqual([302, `${origin}/session/new`, ""]);
      expect(await seen(null, withSegment(path, SIGNATURE, BOGUS), {}, method), method).toEqual(real);
      expect(await seen(null, withSegment(path, KEY, "0".repeat(28)), {}, method), method).toEqual(real);
    }
  });

  it("answer someone outside a private room, or someone else's DM, as an address nobody signed, or a file that's gone, does", async () => {
    const { administrator, member, outsider, room, path } = await privateRoom();
    const dm = (await direct(administrator, member)).id;
    const inDm = (await picture(administrator, dm))[kind];
    expect([await statusFor(member, path), await statusFor(member, inDm)]).toEqual([200, 200]);

    const bogus = await seen(outsider, withSegment(path, SIGNATURE, BOGUS));
    expect([bogus.status, bogus.body]).toEqual([404, ""]);
    expect(await seen(outsider, path)).toEqual(bogus);
    expect(await seen(outsider, inDm)).toEqual(bogus);
    // A file R2 doesn't have, whose address is signed, says no more to someone in the room either.
    const signed = await (await fileSigner("test-secret"))(room, "0".repeat(28), "moon.jpg", true);
    for (const session of [outsider, member]) expect(await seen(session, signed[kind]!)).toEqual(bogus);
    expect(await seen(member, withSegment(path, SIGNATURE, BOGUS))).toEqual(bogus);
    // Nor does being an administrator open a DM they aren't in.
    const others = (await picture(member, (await direct(member, outsider)).id))[kind];
    expect(await seen(administrator, others)).toEqual(bogus);
  });

  it("open nothing with another room's id in place of the file's, for someone in that other room", async () => {
    const { administrator, member, outsider, path } = await privateRoom();
    const other = (await createRoom("Elsewhere", { closedTo: [administrator.user.id, member.user.id, outsider.user.id], as: administrator })).id;
    const moved = withSegment(path, ROOM, other);
    for (const session of [outsider, member]) expect((await seen(session, moved)), session.user.name).toMatchObject({ status: 404, body: "" });
  });

  it("stop opening for a member who leaves, is taken out or is banned", async () => {
    const { administrator, member, outsider, room, path } = await privateRoom();
    expect(await statusFor(member, path)).toBe(200);
    expect((await api(`/api/rooms/${room}/membership`, as(member, { method: "DELETE" }))).status).toBe(204);
    expect(await seen(member, path)).toMatchObject({ status: 404, body: "" });

    const keep = (memberIds: UserId[]) => api(`/api/rooms/${room}`, as(administrator, { method: "PATCH", body: json({ kind: "closed", memberIds }) }));
    expect((await keep([administrator.user.id, member.user.id, outsider.user.id])).status).toBe(200);
    expect([await statusFor(member, path), await statusFor(outsider, path)]).toEqual([200, 200]);
    expect((await keep([administrator.user.id, outsider.user.id])).status).toBe(200);
    expect(await seen(member, path)).toMatchObject({ status: 404, body: "" });

    expect((await api(`/api/users/${outsider.user.id}/ban`, as(administrator, { method: "POST" }))).status).toBe(200);
    expect(await seen(outsider, path)).toMatchObject({ status: 302, headers: { location: `${origin}/session/new` } });
  });

  it("stop opening once whoever is signed in signs out", async () => {
    const { member, path } = await privateRoom();
    expect((await api("/api/session", as(member, { method: "DELETE" }))).status).toBe(204);
    expect(await statusFor(member, path)).toBe(302);
  });

  it("answer the ranges a video player asks for to a member, and nobody else", async () => {
    const { member, outsider, path } = await privateRoom();
    const range = { Range: "bytes=2-9" };
    const part = await api(path, as(member, { headers: range }));
    expect([part.status, part.headers.get("Content-Range"), part.headers.get("Cache-Control")]).toEqual([206, `bytes 2-9/${bytes.length}`, "max-age=3600, private"]);
    expect(new Uint8Array(await part.arrayBuffer())).toEqual(bytes.subarray(2, 10));
    expect(await seen(outsider, path, range)).toEqual(await seen(outsider, path));
    expect((await seen(null, path, range)).status).toBe(302);
    // Not even that the file is shorter than was asked.
    expect(await seen(outsider, path, { Range: "bytes=99999999-" })).toMatchObject({ status: 404, body: "" });
  });

  it("open nothing in the form they had before they named their room", async () => {
    const { administrator, room, path } = await privateRoom();
    expect(path.startsWith(`${prefix}${room}/`)).toBe(true);
    const [, , , key, signature] = path.split("/") as [string, string, string, string, string];
    const old = await oldSignature(key);
    for (const signed of [old, signature]) {
      expect(await statusFor(administrator, `${prefix}${key}/${signed}/moon.jpg`), signed).toBe(404);
      const signedOut = await seen(null, `${prefix}${key}/${signed}/moon.jpg`);
      expect(signedOut.body).not.toContain(key);
      expect(signedOut.status).not.toBe(200);
    }
  });
});

/** What signed file `key`'s address before it named its room. */
async function oldSignature(key: string): Promise<string> {
  const encoder = new TextEncoder();
  const hmac = await crypto.subtle.importKey("raw", encoder.encode("test-secret"), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const signed = new Uint8Array(await crypto.subtle.sign("HMAC", hmac, encoder.encode(`file:${key}`)), 0, 16);
  return btoa(String.fromCharCode(...signed)).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

/** The address of the only file in `room` as its messages give it to the bot whose key is `key`, in its `Authorization` header or in the address. */
async function addressFor(key: string, room: RoomId, inPath = false): Promise<string> {
  const response = inPath ? await api(`/rooms/${room}/${key}/messages`) : await api(`/bot/rooms/${room}/messages`, { headers: { Authorization: `Bearer ${key}` } });
  expect(response.status, await response.clone().text()).toBe(200);
  const [address] = ((await response.json()) as Array<{ attachment?: { url: string } }>).flatMap(({ attachment }) => (attachment ? [attachment.url] : []));
  expect(address).toMatch(new RegExp(`^${origin}/`));
  return address!.slice(origin.length);
}

/** Checks that `address` opens no preview, and that neither of the file's addresses for people opens with a bot's key. */
async function opensNothingElse(address: string, key: string, file: { url: string; previewUrl: string }): Promise<void> {
  expect((await seen(null, address.replace("/files/", "/previews/"))).status).not.toBe(200);
  for (const path of [file.url, file.previewUrl]) expect((await seen(null, path, { Authorization: `Bearer ${key}` })).status, path).toBe(302);
}

describe("A personal agent", () => {
  /** Grace's agent in a private room with Ada and her, with a picture in it, and the picture's address as its messages give the agent it. */
  async function withAgent() {
    const administrator = await setUp();
    const member = await join(grace);
    expect((await api("/api/account/personal_agents", as(administrator, { method: "PATCH", body: json({ limit: 1 }) }))).status).toBe(200);
    const made = await api("/api/users/me/agents", as(member, { method: "POST", body: json({ name: "Scout", currentPassword: grace.password }) }));
    expect(made.status, await made.clone().text()).toBe(201);
    const { agent, key } = (await made.json()) as Required<PersonalAgentAnswer>;
    const room = (await createRoom("Design", { closedTo: [administrator.user.id, member.user.id], as: administrator })).id;
    expect((await api(`/api/personal_agents/${agent.id}/rooms/${room}`, as(member, { method: "PUT" }))).status).toBe(200);
    const file = await picture(administrator, room);
    return { administrator, member, agent, key, room, file };
  }

  it("opens a file in its room, at an address that holds neither its key nor its digest", async () => {
    const { agent, key, room, file } = await withAgent();
    const address = await addressFor(key, room);
    const [{ digest }] = (await workspaceSql("SELECT bot_key_digest AS digest FROM users WHERE id = ?", agent.id)) as [{ digest: string }];
    expect(address).not.toContain(key.split("-")[1]!);
    expect(address).not.toContain(digest);
    expect(await addressFor(key, room, true)).toBe(address);

    const opened = await api(address);
    expect(opened.status).toBe(200);
    expect(new Uint8Array(await opened.arrayBuffer())).toEqual(MOON);
    const part = await api(address, { headers: { Range: "bytes=0-9" } });
    expect([part.status, part.headers.get("Content-Range")]).toEqual([206, `bytes 0-9/${MOON.length}`]);
    await opensNothingElse(address, key, file);
  });

  it("opens files whatever its key's digest holds, a hyphen too, which ends the token in a key", async () => {
    const { agent, room } = await withAgent();
    for (const hyphen of [true, false]) {
      // About half of digests have one, so make tokens until one's digest does, or doesn't.
      let [token, digest] = ["", ""];
      do {
        token = newAgentToken();
        digest = await agentKeyDigest(agent.id, token, "test-secret");
      } while (digest.includes("-") !== hyphen);
      await workspaceSql("UPDATE users SET bot_key_digest = ? WHERE id = ?", digest, agent.id);
      expect(await statusFor(null, await addressFor(`${agent.id}-${token}`, room)), digest).toBe(200);
    }
  });

  type Scene = Awaited<ReturnType<typeof withAgent>>;
  it.each<[string, number, (scene: Scene) => Promise<Response>]>([
    ["it has a new key", 401, ({ member, agent }) => api(`/api/users/me/agents/${agent.id}/key`, as(member, { method: "PUT", body: json({ currentPassword: grace.password }) }))],
    ["its person deletes it", 401, ({ member, agent }) => api(`/api/users/me/agents/${agent.id}`, as(member, { method: "DELETE" }))],
    ["an administrator turns it off", 401, ({ administrator, agent }) => api(`/api/account/personal_agents/${agent.id}`, as(administrator, { method: "DELETE" }))],
    ["it's taken out of the room", 404, ({ member, agent, room }) => api(`/api/personal_agents/${agent.id}/rooms/${room}`, as(member, { method: "DELETE" }))],
    ["its person leaves the room", 404, ({ member, room }) => api(`/api/rooms/${room}/membership`, as(member, { method: "DELETE" }))],
    ["its person is removed", 401, ({ administrator, member }) => api(`/api/account/users/${member.user.id}`, as(administrator, { method: "DELETE" }))],
    ["its person is banned", 401, ({ administrator, member }) => api(`/api/users/${member.user.id}/ban`, as(administrator, { method: "POST" }))],
    ["its person deletes their account", 401, ({ member }) => api("/api/users/me", as(member, { method: "DELETE", body: json({ currentPassword: grace.password }) }))],
  ])("is refused at an address it was given before once %s", async (_, status, happen) => {
    const scene = await withAgent();
    const address = await addressFor(scene.key, scene.room);
    expect(await statusFor(null, address)).toBe(200);
    const happened = await happen(scene);
    expect(happened.ok, await happened.clone().text()).toBe(true);
    const refused = await seen(null, address);
    expect(refused.status).toBe(status);
    expect(refused.body.length).toBeLessThan(100);
    await opensNothingElse(address, scene.key, scene.file);
  });

  it("opens a file with its new key once it has one", async () => {
    const { member, agent, key, room } = await withAgent();
    const before = await addressFor(key, room);
    const rekeyed = await api(`/api/users/me/agents/${agent.id}/key`, as(member, { method: "PUT", body: json({ currentPassword: grace.password }) }));
    const after = await addressFor(((await rekeyed.json()) as Required<PersonalAgentAnswer>).key, room);
    expect(after).not.toBe(before);
    expect([await statusFor(null, before), await statusFor(null, after)]).toEqual([401, 200]);
  });

  it("opens nothing in a room it isn't in, nor with one room's address in another's", async () => {
    const { administrator, member, key, room } = await withAgent();
    const address = await addressFor(key, room);
    const other = (await createRoom("Elsewhere", { closedTo: [administrator.user.id, member.user.id], as: administrator })).id;
    const elsewhere = await picture(administrator, other);
    expect((await api(`/bot/rooms/${other}/messages`, { headers: { Authorization: `Bearer ${key}` } })).status).toBe(404);
    // The other room's file, signed for it, with the key the agent has for this one's.
    const [, , fileKey] = address.split("/").slice(1) as [string, string, string];
    const guessed = `/rooms/${other}/${fileKey}/files/${elsewhere.url.split("/").slice(3).join("/")}`;
    expect((await seen(null, guessed)).status).toBe(401);
    expect((await seen(null, address.replace(`/rooms/${room}/`, `/rooms/${other}/`))).status).toBe(404);
  });

  it("is given its file's address by an edit of its own message too", async () => {
    const { key, room } = await withAgent();
    const form = new FormData();
    form.set("attachment", new File([MOON], "mine.jpg", { type: "image/jpeg" }));
    const headers = { Authorization: `Bearer ${key}` };
    const posted = await api(`/bot/rooms/${room}/messages`, { method: "POST", headers, body: form });
    expect(posted.status, await posted.clone().text()).toBe(201);
    const id = posted.headers.get("Location")!.split("/@")[1]!;
    const again = new FormData();
    again.set("attachment", new File([MOON], "again.jpg", { type: "image/jpeg" }));
    const edited = await api(`/bot/rooms/${room}/messages/${id}`, { method: "PUT", headers, body: again });
    expect(edited.status, await edited.clone().text()).toBe(200);
    const { attachment } = (await edited.json()) as { attachment: { url: string } };
    expect(await statusFor(null, attachment.url.slice(origin.length))).toBe(200);
  });
});

describe("A chat bot", () => {
  async function withBot(webhookUrl?: string) {
    const administrator = await setUp();
    const made = await api("/api/account/bots", as(administrator, { method: "POST", body: json({ name: "Build Bot", ...(webhookUrl && { webhookUrl }) }) }));
    expect(made.status, await made.clone().text()).toBe(201);
    const { bot } = (await made.json()) as BotAnswer;
    return { administrator, bot };
  }
  const asPerson = ({ id, name }: Pick<BotSettings, "id" | "name">): Session => ({ user: { id, name }, cookie: "" });

  it("opens a file in its room, and nothing in another's", async () => {
    const { administrator, bot } = await withBot();
    const room = (await createRoom("Design", { closedTo: [administrator.user.id, bot.id], as: administrator })).id;
    const other = (await createRoom("Elsewhere", { closedTo: [administrator.user.id], as: administrator })).id;
    const file = await picture(administrator, room);
    const elsewhere = await picture(administrator, other);
    const address = await addressFor(bot.key, room);
    expect(await statusFor(null, address)).toBe(200);
    await opensNothingElse(address, bot.key, file);
    const guessed = `/rooms/${other}/${address.split("/")[3]}/files/${elsewhere.url.split("/").slice(3).join("/")}`;
    expect(await statusFor(null, guessed)).toBe(401);
    expect(await statusFor(null, address.replace(`/rooms/${room}/`, `/rooms/${other}/`))).toBe(404);
  });

  it("opens the file its webhook is sent, and nothing in another room with that address, until its webhook goes", async () => {
    const { administrator, bot } = await withBot("https://bots.example.com/build");
    const delivered: string[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (_input, init) => {
      delivered.push(init!.body as string);
      return new Response(null, { status: 204 });
    });
    const room = (await direct(administrator, asPerson(bot))).id;
    const file = await picture(administrator, room);
    await vi.waitFor(() => expect(delivered).toHaveLength(1), { timeout: 5_000 });
    const { path } = (JSON.parse(delivered[0]!) as { message: { attachment: { path: string } } }).message.attachment;
    expect(await statusFor(null, path)).toBe(200);
    await opensNothingElse(path, bot.key, file);

    const other = (await createRoom("Elsewhere", { closedTo: [administrator.user.id, bot.id], as: administrator })).id;
    expect(await statusFor(null, path.replace(`/rooms/${room}/`, `/rooms/${other}/`))).toBe(404);
    const elsewhere = await picture(administrator, other);
    expect(await statusFor(null, `/rooms/${other}/${path.split("/")[3]}/files/${elsewhere.url.split("/").slice(3).join("/")}`)).toBe(401);

    await workspaceSql("DELETE FROM webhooks WHERE user_id = ?", bot.id);
    expect(await statusFor(null, path)).toBe(401);
  });
});
