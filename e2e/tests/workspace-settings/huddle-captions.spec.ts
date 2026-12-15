import path from "node:path";
import type { Me, WorkspaceSettings } from "@ember/protocol";
import type { APIRequestContext, Page } from "@playwright/test";
import { administratorSession, cookieHeader, expect, newAddress, SAME_ORIGIN, signInAsAdministrator, test, useOwnAddress, type TestRoom } from "../../fixtures";
import { settingsBrowser, SFU_APP } from "../../projects/workspace-settings";
import { startFakeSfu, type FakeSfu } from "./fake-sfu";

// A huddle's captions, on the second test server, in a browser whose microphone is a recording of
// someone speaking, spoken.wav, over and over, with two seconds of quiet between: "On Tuesday, Margaret
// moved the budget meeting to the middle of October." Ada's own tab reads it, with the speech models the
// build fetched, the larger one once the computer has shown it has enough to spare, Grace reads the words, and the huddle's thread keeps them. The recording is a computer's voice, made for the caption
// check page that tried the model on people's computers before Ember had captions.

test.use({ launchOptions: settingsBrowser(`--use-file-for-fake-audio-capture=${path.resolve(import.meta.dirname, "spoken.wav")}`) });

let sfu: FakeSfu;
let relay: Page;
test.beforeAll(async ({ browser }) => {
  relay = await browser.newPage();
  sfu = await startFakeSfu(relay);
});
test.afterAll(async () => {
  await relay.close();
  await sfu.close();
});
test.afterEach(async ({ request }) => {
  const forgotten = await request.delete("/api/account/huddles", { headers: await asAdministrator(request) });
  expect(forgotten.status(), await forgotten.text()).toBe(200);
});

const asAdministrator = async (request: APIRequestContext) => ({ Cookie: cookieHeader(await administratorSession(request)), ...SAME_ORIGIN });

/** The huddle `page` is in, opened over the page. */
const huddleOpened = (page: Page, room: TestRoom) => page.getByRole("region", { name: `Huddle in ${room.name}` }).and(page.locator("#huddle"));

test("someone in a huddle has their own computer caption what they say, which the other reads under the people in it, and sees on their tile, until they stop", async ({ page, browser, baseURL, request }) => {
  // The speech model loads, and reads a few seconds of speech at the pace it's said.
  test.slow();
  const headers = await asAdministrator(request);
  const saved = await request.put("/api/account/huddles", { data: SFU_APP, headers });
  expect(saved.status(), await saved.text()).toBe(200);
  const created = await request.post("/api/rooms", { data: { kind: "open", name: `Captions ${crypto.randomUUID().slice(0, 8)}` }, headers });
  expect(created.status(), await created.text()).toBe(201);
  const { room } = (await created.json()) as { room: TestRoom };
  const ada = (await administratorSession(request)).user.name;
  /** What the policy keeps a page from, which it tells the console. */
  const refused: string[] = [];
  /** The captions Ada's tab sends the room. */
  const sent: Array<{ line: number; text: string; final?: true; whole?: true }> = [];
  page.on("websocket", (socket) =>
    socket.on("framesent", ({ payload }) => {
      const frame = JSON.parse(String(payload)) as { type: string } & (typeof sent)[number];
      if (frame.type === "huddle.caption") sent.push(frame);
    }),
  );
  /** What the captions say of themselves in the console. */
  const log: string[] = [];
  page.on("console", (message) => void (message.text().startsWith("[captions]") && log.push(message.text())));
  page.on("console", (message) => void (/Content Security Policy/i.test(message.text()) && refused.push(message.text())));

  // Ada starts the room's huddle, and Grace, who joins Ember with the join link, joins it.
  await useOwnAddress(page);
  await page.goto(`/rooms/${room.id}`);
  await signInAsAdministrator(page);
  await page.getByRole("button", { name: "Start huddle", exact: true }).click();
  await page.getByRole("dialog", { name: `Start a huddle in ${room.name}` }).getByRole("button", { name: "Start Huddle" }).click();
  const adasHuddle = huddleOpened(page, room);
  const { joinCode } = (await (await request.get("/api/account", { headers })).json()) as WorkspaceSettings;
  const context = await browser.newContext({ baseURL, ignoreHTTPSErrors: true });
  const joined = await context.request.post(`/api/join/${joinCode}`, {
    data: { name: `Grace ${crypto.randomUUID().slice(0, 8)}`, emailAddress: `${crypto.randomUUID()}@example.com`, password: "compiler error" },
    headers: { "CF-Connecting-IP": newAddress(), ...SAME_ORIGIN },
  });
  expect(joined.status(), await joined.text()).toBe(201);
  const her = ((await joined.json()) as { user: Me }).user;
  const grace = await context.newPage();
  await useOwnAddress(grace);
  await grace.goto(`/rooms/${room.id}/huddle`);
  await grace.getByRole("dialog", { name: `Join the huddle in ${room.name}` }).getByRole("button", { name: "Join Huddle" }).click();
  const gracesHuddle = huddleOpened(grace, room);
  await expect(gracesHuddle).toContainText("2 people");
  const adasTile = (huddle: typeof adasHuddle) => huddle.getByRole("list", { name: "In the huddle" }).getByRole("listitem").filter({ hasText: ada });
  const captionsIn = (huddle: typeof adasHuddle) => huddle.getByRole("list", { name: "Captions" }).getByRole("listitem");

  // Nobody is captioned until they ask to be.
  await expect(captionsIn(gracesHuddle)).toHaveCount(0);
  await expect(adasTile(gracesHuddle).getByLabel("Captioned")).toHaveCount(0);

  // Ada turns her captions on. The model comes from Ember itself, and once it has, her tile says she's captioned, on Grace's page as on hers.
  const captionModel = page.waitForResponse((response) => new URL(response.url()).pathname.endsWith("/decoder_model_merged_quantized.onnx"));
  const largerModel = [1, 2].map((piece) => page.waitForResponse((response) => new URL(response.url()).pathname.endsWith(`/moonshine-base/onnx/decoder_model_merged_quantized.onnx.${piece}`), { timeout: 120_000 }));
  const captionWorker = page.waitForResponse((response) => /\/assets\/huddle-caption-worker-/.test(new URL(response.url()).pathname));
  await adasHuddle.getByRole("button", { name: "Caption what I say" }).click();
  expect(new URL((await captionModel).url()).origin).toBe(new URL(page.url()).origin);
  // The worker that hears her microphone has a policy of its own, which keeps it to this origin, and the page's lets no script compile WebAssembly.
  expect((await captionWorker).headers()["content-security-policy"]).toBe("default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self'; report-uri /csp-report");
  expect((await page.request.get(`/rooms/${room.id}`)).headers()["content-security-policy"]).not.toContain("wasm-unsafe-eval");
  await expect(adasHuddle.getByRole("button", { name: "Stop captioning what I say" })).toHaveAttribute("aria-pressed", "true");
  await expect(adasTile(gracesHuddle).getByLabel("Captioned")).toBeVisible({ timeout: 60_000 });
  await expect(adasTile(adasHuddle).getByLabel("Captioned")).toBeVisible();

  // Grace reads what Ada says, by her name, and Ada reads it as her own.
  await expect(captionsIn(gracesHuddle).filter({ hasText: /budget meeting/i })).toContainText(`${ada}:`, { timeout: 60_000 });
  await expect(captionsIn(adasHuddle).filter({ hasText: /budget meeting/i }).first()).toContainText("You:", { timeout: 30_000 });
  // Once Ada pauses, the phrase shows whole, which is what the huddle's thread keeps: no fainter, as the words so far are.
  await expect(captionsIn(gracesHuddle).filter({ hasText: /October/i }).and(grace.locator("li:not(:has(.opacity-80))")).first()).toBeVisible({ timeout: 30_000 });
  // This computer has enough to spare, so a larger model comes, from Ember too, in the pieces it's served in, and each whole phrase is read again, and then is final.
  const rereadOf = () => sent.find(({ line, whole }) => whole && sent.some((later) => later.line === line && later.final))?.line;
  await expect.poll(rereadOf, { timeout: 90_000 }).toBeDefined();
  const reread = sent.filter(({ line, final, whole }) => line === rereadOf() && (final || whole));
  expect(reread.map(({ final, whole }) => ({ final, whole }))).toEqual([{ whole: true }, { final: true }]);
  expect(reread[1]!.text).toMatch(/budget meeting to the middle of October/i);
  expect((await Promise.all(largerModel)).map((response) => [new URL(response.url()).origin, response.status()])).toEqual([1, 2].map(() => [new URL(page.url()).origin, 200]));
  // The console says so, and nothing of what she said.
  await expect.poll(() => log.join("\n")).toMatch(/the larger model is ready[^]*phrase \d+ again: \d\.\d s of speech read in \d\.\d\d s, (took the first's place|the same as the first)/);
  expect(log.join("\n")).not.toMatch(/budget|October/i);
  // Grace, whose microphone hears the same recording, isn't captioned: she hasn't asked to be.
  await expect(captionsIn(adasHuddle).filter({ hasText: her.name })).toHaveCount(0);
  // The model ran under those policies, which refused it nothing.
  expect(refused).toEqual([]);

  // Ada stops, which takes the mark from her tile, and her words from under the people.
  await adasHuddle.getByRole("button", { name: "Stop captioning what I say" }).click();
  await expect(adasTile(gracesHuddle).getByLabel("Captioned")).toHaveCount(0);
  await expect(captionsIn(gracesHuddle)).toHaveCount(0);
  await expect(adasHuddle.getByRole("button", { name: "Caption what I say" })).toHaveAttribute("aria-pressed", "false");

  // What she said is in the huddle's thread, beside the people in it, in her name and marked as captions, for the room to keep.
  const thread = grace.getByRole("complementary", { name: "Huddle thread" });
  await expect(thread.getByText(/budget meeting/i).first()).toBeVisible();
  await expect(thread.getByText("via captions").first()).toBeVisible();
  await expect(thread.getByText(ada).first()).toBeVisible();
  await context.close();
});

test("someone's captions go on as they were when the larger model that would read them again doesn't come", async ({ page, context, request }) => {
  test.slow();
  const headers = await asAdministrator(request);
  const saved = await request.put("/api/account/huddles", { data: SFU_APP, headers });
  expect(saved.status(), await saved.text()).toBe(200);
  const created = await request.post("/api/rooms", { data: { kind: "open", name: `Captions ${crypto.randomUUID().slice(0, 8)}` }, headers });
  expect(created.status(), await created.text()).toBe(201);
  const { room } = (await created.json()) as { room: TestRoom };
  const sent: Array<{ final?: true; whole?: true }> = [];
  page.on("websocket", (socket) =>
    socket.on("framesent", ({ payload }) => {
      const frame = JSON.parse(String(payload)) as { type: string } & (typeof sent)[number];
      if (frame.type === "huddle.caption") sent.push(frame);
    }),
  );
  let refused = 0;
  await context.route("**/captions/models/moonshine-base/**", (route) => {
    refused++;
    return route.fulfill({ status: 404 });
  });

  await useOwnAddress(page);
  await page.goto(`/rooms/${room.id}`);
  await signInAsAdministrator(page);
  await page.getByRole("button", { name: "Start huddle", exact: true }).click();
  await page.getByRole("dialog", { name: `Start a huddle in ${room.name}` }).getByRole("button", { name: "Start Huddle" }).click();
  const huddle = huddleOpened(page, room);
  await huddle.getByRole("button", { name: "Caption what I say" }).click();
  await expect.poll(() => refused, { timeout: 90_000 }).toBeGreaterThan(0);

  // Each phrase is still final as it first reads, with none said to be read again, and captions stay on.
  const finals = () => sent.filter(({ final }) => final).length;
  const before = finals();
  await expect.poll(finals, { timeout: 60_000 }).toBeGreaterThan(before + 1);
  expect(sent.filter(({ whole }) => whole)).toEqual([]);
  await expect(huddle.getByRole("button", { name: "Stop captioning what I say" })).toHaveAttribute("aria-pressed", "true");
});
