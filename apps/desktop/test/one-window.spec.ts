import type { Page } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import type { SiteBridge, SiteNotification } from "../src/site-bridge.ts";
import { fakeEmber, type FakeEmber } from "./fake-sites.ts";
import { expect, test, type App } from "./fixtures.ts";

// Spark: the one window (src/one-window.ts), which holds every site, a tab each across its top, in place
// of a window for each. Its sites' pages are pages of their own, as in windows of their own, so the app's
// other tests' checks of a site's page hold for them; these check what the one window adds.

test.use({ windows: "one" });

const STRIP = "ember-app://pages/tab-strip.html";

/** The strip of tabs' page. */
const stripOf = (app: App) => pageAt(app, STRIP);

/** The app's page whose address starts with `address`, once there is one: a site's, in the one window, or the strip's. */
async function pageAt(app: App, address: string): Promise<Page> {
  let found: Page | undefined;
  await expect.poll(() => (found = app.electron.windows().find((page) => page.url().startsWith(address))) !== undefined).toBe(true);
  await found!.waitForLoadState("domcontentloaded");
  return found!;
}

/** Adds the site through Add Site, which `addSite` shows, and returns its page in the one window. */
async function add(app: App, addSite: Page, site: FakeEmber): Promise<Page> {
  await addSite.getByLabel("Site address").fill(site.origin);
  await addSite.getByRole("button", { name: "Add site" }).click();
  return pageAt(app, site.origin);
}

/** Adds Fernwood, then Birchwood, and returns their pages. */
async function addBoth(app: App): Promise<{ fernwood: FakeEmber; birchwood: FakeEmber; atFernwood: Page; atBirchwood: Page }> {
  const [fernwood, birchwood] = [await fakeEmber("Fernwood"), await fakeEmber("Birchwood")];
  const atFernwood = await add(app, await app.electron.firstWindow(), fernwood);
  await app.clickMenu("Sites", "Add Site…");
  const atBirchwood = await add(app, await pageAt(app, "ember-app://pages/add-site.html"), birchwood);
  return { fernwood, birchwood, atFernwood, atBirchwood };
}

/** The tabs the strip shows: each one's name, whether it's chosen, and its count of unread, if it shows one. */
const tabs = async (app: App) =>
  (await stripOf(app)).getByRole("tab").evaluateAll((tabs) => tabs.map((tab) => ({ name: tab.querySelector(".name")?.textContent, selected: tab.ariaSelected === "true", unread: tab.querySelector(".unread")?.textContent ?? null })));

/** The one window: how many there are, its title, and whether it's showing. */
const oneWindow = (app: App) =>
  app.electron.evaluate(({ BaseWindow, BrowserWindow }) => {
    const windows = BaseWindow.getAllWindows().filter((window) => !(window instanceof BrowserWindow));
    return { count: windows.length, title: windows[0]?.getTitle(), showing: windows[0]?.isVisible() ?? false };
  });

/**
 * Whether the page of each of `sites` is in sight in the one window, as the app has it. A page can't be asked:
 * Playwright tells every page it drives that it's in sight and in front.
 */
const inSight = (app: App, ...sites: FakeEmber[]) =>
  app.electron.evaluate(
    ({ BaseWindow, BrowserWindow }, origins) => {
      const views = BaseWindow.getAllWindows().find((window) => !(window instanceof BrowserWindow))?.contentView.children ?? [];
      return origins.map((origin) => views.some((view) => "webContents" in view && (view as Electron.WebContentsView).webContents.getURL().startsWith(origin) && view.getVisible()));
    },
    sites.map(({ origin }) => origin),
  );

const notify = (page: Page, notification: SiteNotification) =>
  page.evaluate((notification) => (window as unknown as { emberDesktop: SiteBridge }).emberDesktop.notify(notification), notification);

const setBadge = (page: Page, count: number) => page.evaluate((count) => (window as unknown as { emberDesktop: SiteBridge }).emberDesktop.setBadge(count), count);

/** Lists each notification the app shows rather than showing it, as the app's other tests do. */
const keepNotifications = (app: App) =>
  app.electron.evaluate(({ Notification }) => {
    const shown: Electron.Notification[] = [];
    Object.assign(globalThis, { shown });
    Notification.isSupported = () => true;
    Notification.prototype.show = function (this: Electron.Notification) {
      shown.push(this);
    };
  });

const shownTitles = (app: App) => app.electron.evaluate(() => (globalThis as unknown as { shown: Electron.Notification[] }).shown.map(({ title }) => title));

test("shows every site in one window, a tab each, and the page of the site whose tab is chosen", async ({ app }) => {
  const { fernwood, birchwood, atFernwood } = await addBoth(app);

  // One window, and none for either site: only Add Site's, closed again, was ever a window of its own.
  expect(await oneWindow(app)).toEqual({ count: 1, title: "general · Birchwood", showing: true });
  expect(await app.electron.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)).toBe(0);
  await expect.poll(() => tabs(app)).toEqual([
    { name: "Fernwood", selected: false, unread: null },
    { name: "Birchwood", selected: true, unread: null },
  ]);
  await expect.poll(() => inSight(app, fernwood, birchwood)).toEqual([false, true]);
  // Each is a page of its own, not a frame in the app's, which Spark refuses to be.
  expect(await atFernwood.evaluate(() => window.top === window)).toBe(true);

  await (await stripOf(app)).getByRole("tab", { name: "Fernwood" }).click();
  await expect.poll(() => tabs(app)).toMatchObject([{ selected: true }, { selected: false }]);
  await expect.poll(() => inSight(app, fernwood, birchwood)).toEqual([true, false]);
  await expect.poll(async () => (await oneWindow(app)).title).toBe("general · Fernwood");

  // The Sites menu's ⌘2 chooses the second site's tab.
  await app.clickMenu("Sites", "Birchwood");
  await expect.poll(() => inSight(app, fernwood, birchwood)).toEqual([false, true]);

  // The strip's own button shows Add Site.
  await (await stripOf(app)).getByRole("button", { name: "Add a site" }).click();
  await expect(await pageAt(app, "ember-app://pages/add-site.html")).toHaveTitle("Add a Site");
  expect(app.sites().map(({ address }) => address)).toContain(fernwood.origin);
});

test("keeps each site's sign-in apart in the one window, and each page to its site", async ({ app }) => {
  const { fernwood, atFernwood, atBirchwood } = await addBoth(app);

  await atFernwood.goto(`${fernwood.origin}/sign-in`);
  await expect(atFernwood.getByRole("heading")).toHaveText("Signed in at Fernwood");
  await atBirchwood.reload();
  await expect(atBirchwood.getByRole("heading")).toHaveText("Signed out at Birchwood");

  await atBirchwood.getByRole("link", { name: "Elsewhere" }).click({ noWaitAfter: true });
  await expect.poll(() => app.openedOutside()).toEqual(["https://example.com/elsewhere"]);
  expect(atBirchwood.url()).not.toContain("example.com");
});

test("gives a site's page what its own window would, and the strip's page only its tabs", async ({ app }) => {
  const { atFernwood } = await addBoth(app);
  const strip = await stripOf(app);

  expect(await atFernwood.evaluate(() => [typeof (window as { emberDesktop?: unknown }).emberDesktop, typeof (window as { sparkTabs?: unknown }).sparkTabs])).toEqual(["object", "undefined"]);
  expect(await strip.evaluate(() => [typeof (window as { emberDesktop?: unknown }).emberDesktop, typeof (window as { sparkTabs?: unknown }).sparkTabs])).toEqual(["undefined", "object"]);
  // Every page in the window is sandboxed, apart from the app's code and without Node, each site's in a
  // session of its own and the strip's in another, which keeps nothing.
  const pages = await app.electron.evaluate(({ BaseWindow, BrowserWindow }) =>
    (BaseWindow.getAllWindows().find((window) => !(window instanceof BrowserWindow))?.contentView.children ?? []).map((view) => {
      const { webContents } = view as Electron.WebContentsView;
      // Electron's types leave out what the page was last given, which it answers all the same.
      const { sandbox, contextIsolation, nodeIntegration } = (webContents as unknown as { getLastWebPreferences(): Electron.WebPreferences | null }).getLastWebPreferences() ?? {};
      return { strip: webContents.getURL().startsWith("ember-app:"), sandbox, contextIsolation, nodeIntegration, kept: webContents.session.isPersistent(), path: webContents.session.storagePath };
    }),
  );
  expect(pages.map(({ sandbox, contextIsolation, nodeIntegration }) => ({ sandbox, contextIsolation, nodeIntegration }))).toEqual(Array(3).fill({ sandbox: true, contextIsolation: true, nodeIntegration: false }));
  expect(pages.map(({ strip, kept }) => [strip, kept])).toEqual([
    [true, false],
    [false, true],
    [false, true],
  ]);
  expect(new Set(pages.map(({ path }) => path)).size).toBe(3);
});

test("opens a window of the site's for a page its page opens, and counts only its own page's unread on its tab", async ({ app }) => {
  const { fernwood, atFernwood } = await addBoth(app);
  const [opened] = await Promise.all([app.electron.waitForEvent("window"), atFernwood.evaluate(() => void window.open("/rooms/3"))]);
  await opened.waitForLoadState("domcontentloaded");
  expect(opened.url()).toBe(`${fernwood.origin}/rooms/3`);
  expect(await app.electron.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)).toBe(1);

  await setBadge(opened, 5);
  await setBadge(atFernwood, 2);
  await expect.poll(() => tabs(app)).toMatchObject([{ name: "Fernwood", unread: "2" }, { name: "Birchwood", unread: null }]);
  // Elsewhere, from the window its page opened, is outside the app too.
  await opened.getByRole("link", { name: "Elsewhere" }).click({ noWaitAfter: true });
  await expect.poll(() => app.openedOutside()).toEqual(["https://example.com/elsewhere"]);
});

test("opens a site's page again as it closes itself, to go on notifying, but not over and over", async ({ app }) => {
  const { fernwood, atFernwood } = await addBoth(app);
  const pagesOf = () => app.electron.windows().filter((page) => page.url().startsWith(fernwood.origin) && !page.isClosed());

  await Promise.all([atFernwood.waitForEvent("close"), atFernwood.evaluate(() => window.close())]);
  await expect.poll(() => pagesOf().length).toBe(1);
  await expect.poll(() => tabs(app)).toMatchObject([{ name: "Fernwood" }, { name: "Birchwood", selected: true }]);

  // A site whose page closes itself each time it opens is left closed, its tab gone, until it's next shown.
  for (let closes = 0; closes < 3; closes++) {
    await expect.poll(() => pagesOf().length).toBe(1);
    const page = pagesOf()[0]!;
    await page.waitForLoadState("domcontentloaded");
    await Promise.all([page.waitForEvent("close"), page.evaluate(() => window.close())]);
  }
  await expect.poll(() => tabs(app)).toMatchObject([{ name: "Birchwood", selected: true }]);
  expect(pagesOf()).toHaveLength(0);
  await app.clickMenu("Sites", "Fernwood");
  await expect.poll(() => tabs(app)).toMatchObject([{ name: "Fernwood", selected: true }, { name: "Birchwood", selected: false }]);
});

test("counts a site's unread on its tab, and shows the notifications of a site out of sight, whose tab one clicked chooses", async ({ app }) => {
  const { fernwood, birchwood, atFernwood } = await addBoth(app);
  await keepNotifications(app);
  await expect.poll(() => inSight(app, fernwood, birchwood)).toEqual([false, true]);

  await setBadge(atFernwood, 3);
  await expect.poll(() => tabs(app)).toEqual([
    { name: "Fernwood", selected: false, unread: "3" },
    { name: "Birchwood", selected: true, unread: null },
  ]);

  await notify(atFernwood, { id: "message:1", title: "Ada in #general", body: "Lunch?", path: "/rooms/2" });
  await expect.poll(() => shownTitles(app)).toEqual(["Ada in #general · Fernwood"]);
  await app.electron.evaluate(() => void (globalThis as unknown as { shown: Electron.Notification[] }).shown[0]!.emit("click"));
  await expect.poll(() => inSight(app, fernwood, birchwood)).toEqual([true, false]);
  await expect(atFernwood).toHaveURL(`${fernwood.origin}/rooms/2`);
  // The page that's left says its count again once it's back; until then its tab shows none.
  await expect.poll(() => tabs(app)).toMatchObject([{ unread: null }, { unread: null }]);
});

test("goes out of sight as it's closed, its sites still notifying, and shows again as the app's opened again", async ({ app }) => {
  const { atFernwood } = await addBoth(app);
  await keepNotifications(app);

  await app.electron.evaluate(({ BaseWindow, BrowserWindow }) => BaseWindow.getAllWindows().find((window) => !(window instanceof BrowserWindow))!.close());
  await expect.poll(async () => (await oneWindow(app)).showing).toBe(false);
  expect((await oneWindow(app)).count).toBe(1);
  await notify(atFernwood, { id: "message:2", title: "Ada in #general", body: "Still there?", path: "/rooms/2" });
  await expect.poll(() => shownTitles(app)).toHaveLength(1);

  await app.electron.evaluate(({ app }) => void app.emit("second-instance"));
  await expect.poll(async () => (await oneWindow(app)).showing).toBe(true);
});

test("asks before the app quits with changes a page hasn't saved, staying with every site's page as it was or open again", async ({ app }) => {
  const { fernwood, birchwood, atFernwood } = await addBoth(app);
  await (await stripOf(app)).getByRole("tab", { name: "Fernwood" }).click();
  await expect.poll(() => inSight(app, fernwood)).toEqual([true]);
  await atFernwood.evaluate(() => addEventListener("beforeunload", (event) => event.preventDefault()));
  // A page asks only once someone has done something on it.
  await atFernwood.getByRole("heading").click();
  // Birchwood's tab is the one showing as the app quits, and Fernwood's is chosen for the question to be asked over its page.
  await (await stripOf(app)).getByRole("tab", { name: "Birchwood" }).click();
  await expect.poll(() => inSight(app, fernwood, birchwood)).toEqual([false, true]);

  await app.answer("Stay");
  await app.electron.evaluate(({ app }) => app.quit());
  // Birchwood's page, which the quit closed, opens again; Fernwood's is as it was.
  await expect.poll(() => app.electron.windows().filter((page) => page.url().startsWith(birchwood.origin) && !page.isClosed()).length).toBe(1);
  expect(atFernwood.isClosed()).toBe(false);
  await expect.poll(() => tabs(app)).toEqual([
    { name: "Fernwood", selected: true, unread: null },
    { name: "Birchwood", selected: false, unread: null },
  ]);
  expect(await oneWindow(app)).toMatchObject({ count: 1, showing: true });

  await app.answer("Leave");
  const closed = app.electron.waitForEvent("close");
  await app.electron.evaluate(({ app }) => app.quit()).catch(() => {});
  await closed;
  expect(app.sites().map(({ address, open }) => [address, open])).toEqual([
    [fernwood.origin, true],
    [birchwood.origin, false],
  ]);
});

test("opens again where it was, on the tab that was chosen, and forgets a site that's removed", async ({ app }) => {
  const { fernwood, birchwood } = await addBoth(app);
  await (await stripOf(app)).getByRole("tab", { name: "Fernwood" }).click();
  const bounds = { x: 80, y: 90, width: 900, height: 640 };
  await app.electron.evaluate(({ BaseWindow, BrowserWindow }, bounds) => BaseWindow.getAllWindows().find((window) => !(window instanceof BrowserWindow))!.setBounds(bounds), bounds);

  await app.restart();
  await expect.poll(() => tabs(app)).toEqual([
    { name: "Fernwood", selected: true, unread: null },
    { name: "Birchwood", selected: false, unread: null },
  ]);
  const placed = await app.electron.evaluate(({ BaseWindow, BrowserWindow }) => BaseWindow.getAllWindows().find((window) => !(window instanceof BrowserWindow))!.getBounds());
  expect(placed).toEqual(bounds);

  // Removing the site in front shows the other's tab in its place.
  await app.answer("Remove");
  await app.electron.evaluate(({ BaseWindow, BrowserWindow }) => BaseWindow.getAllWindows().find((window) => !(window instanceof BrowserWindow))!.focus());
  await expect.poll(() => app.electron.evaluate(({ Menu }) => Menu.getApplicationMenu()?.items.find((item) => item.label === "Sites")?.submenu?.items.at(-1)?.label)).toBe("Remove Fernwood…");
  await app.clickMenu("Sites", "Remove Fernwood…");
  await expect.poll(() => tabs(app)).toEqual([{ name: "Birchwood", selected: true, unread: null }]);
  expect(app.sites().map(({ address }) => address)).toEqual([birchwood.origin]);
  expect(await inSight(app, birchwood)).toEqual([true]);
  expect(app.electron.windows().some((page) => page.url().startsWith(fernwood.origin) && !page.isClosed())).toBe(false);
});

test("forgets a removed site's sign-in, and closes the window with its last site, asking for another", async ({ app }) => {
  const fernwood = await fakeEmber("Fernwood");
  const page = await add(app, await app.electron.firstWindow(), fernwood);
  await page.goto(`${fernwood.origin}/sign-in`);
  await expect(page.getByRole("heading")).toHaveText("Signed in at Fernwood");

  await app.answer("Remove");
  // The menus follow the window in front, which the one window is once Add Site has closed.
  await app.electron.evaluate(({ BaseWindow, BrowserWindow }) => BaseWindow.getAllWindows().find((window) => !(window instanceof BrowserWindow))!.focus());
  await expect.poll(() => app.electron.evaluate(({ Menu }) => Menu.getApplicationMenu()?.items.find((item) => item.label === "Sites")?.submenu?.items.at(-1)?.label)).toBe("Remove Fernwood…");
  await app.clickMenu("Sites", "Remove Fernwood…");
  const addSite = await pageAt(app, "ember-app://pages/add-site.html");
  await expect.poll(async () => (await oneWindow(app)).count).toBe(0);
  expect(app.sites()).toEqual([]);

  const again = await add(app, addSite, fernwood);
  await expect(again.getByRole("heading")).toHaveText("Signed out at Fernwood");
  expect(await oneWindow(app)).toMatchObject({ count: 1, showing: true });
});

test("offers the choice of one window or a window for each site, kept for the next start", async ({ app }) => {
  // How the app first shows its sites is kept as it starts, before there's a site: someone who starts with
  // one window still has it once they've added sites and started the app again.
  const kept = () => app.electron.evaluate(({ app }) => JSON.parse((process.mainModule!.require("node:fs") as typeof import("node:fs")).readFileSync(`${app.getPath("userData")}/settings.json`, "utf8")) as { windows?: string });
  expect(await kept()).toMatchObject({ windows: "one" });
  const { fernwood } = await addBoth(app);
  const view = () => app.electron.evaluate(({ Menu }) => Menu.getApplicationMenu()?.items.find((item) => item.label === "View")?.submenu?.items.map(({ label, checked }) => ({ label, checked })));
  expect(await view()).toContainEqual({ label: "One Window for All Sites", checked: true });

  // Choosing it starts the app again, which the test does in its place.
  const folder = path.dirname(await app.electron.evaluate(({ app }) => app.getPath("userData") + "/settings.json"));
  await app.electron.evaluate(({ app }) => void (app.relaunch = () => {}));
  const quit = app.electron.waitForEvent("close");
  await app.clickMenu("View", "One Window for All Sites").catch(() => {});
  await quit;
  expect(JSON.parse(fs.readFileSync(path.join(folder, "settings.json"), "utf8"))).toMatchObject({ windows: "each" });

  await app.restart();
  await pageAt(app, fernwood.origin);
  await expect.poll(() => app.titles("running")).toEqual(["general · Birchwood", "general · Fernwood"]);
  expect((await oneWindow(app)).count).toBe(0);
  expect(await view()).toContainEqual({ label: "One Window for All Sites", checked: false });
});

test("shows a hidden window with parented dialog on beforeunload, and still relaunches when choosing Leave on View mode switch", async ({ app }) => {
  const { fernwood, atFernwood } = await addBoth(app);
  await (await stripOf(app)).getByRole("tab", { name: "Fernwood" }).click();
  await expect.poll(() => inSight(app, fernwood)).toEqual([true]);
  await atFernwood.evaluate(() => addEventListener("beforeunload", (event) => event.preventDefault()));
  await atFernwood.getByRole("heading").click();

  // Hide the one window (like closing it on macOS), then trigger View > One Window switch.
  await app.electron.evaluate(({ BaseWindow, BrowserWindow }) => BaseWindow.getAllWindows().find((w) => !(w instanceof BrowserWindow))!.hide());
  expect(await oneWindow(app)).toMatchObject({ count: 1, showing: false });

  // Spy on dialog.showMessageBoxSync to verify parent BaseWindow and return "Stay" first.
  const folder = await app.electron.evaluate(({ app }) => app.getPath("userData"));
  const relaunchedFile = path.join(folder, "relaunched");
  await app.electron.evaluate(({ dialog, app }, marker) => {
    const nodeFs = process.getBuiltinModule("node:fs") as typeof import("node:fs");
    (globalThis as Record<string, unknown>).__relaunchCount = 0;
    (globalThis as Record<string, unknown>).__dialogHadParent = false;
    (globalThis as Record<string, unknown>).__nextAnswer = 1; // Stay
    app.relaunch = () => {
      (globalThis as Record<string, unknown>).__relaunchCount = Number((globalThis as Record<string, unknown>).__relaunchCount) + 1;
      nodeFs.writeFileSync(marker, "1");
    };
    dialog.showMessageBoxSync = ((first: unknown, second?: unknown) => {
      (globalThis as Record<string, unknown>).__dialogHadParent = second !== undefined && first !== null;
      return Number((globalThis as Record<string, unknown>).__nextAnswer);
    }) as typeof dialog.showMessageBoxSync;
  }, relaunchedFile);

  await app.clickMenu("View", "One Window for All Sites");
  await expect.poll(() => oneWindow(app)).toMatchObject({ count: 1, showing: true });
  expect(await app.electron.evaluate(() => (globalThis as Record<string, unknown>).__dialogHadParent)).toBe(true);
  expect(await app.electron.evaluate(() => (globalThis as Record<string, unknown>).__relaunchCount)).toBe(0);
  expect(fs.existsSync(relaunchedFile)).toBe(false);

  // Now choose Leave on View mode switch again: relaunch must fire on will-quit.
  await app.electron.evaluate(() => {
    (globalThis as Record<string, unknown>).__nextAnswer = 0; // Leave
  });
  const quit = app.electron.waitForEvent("close");
  await app.clickMenu("View", "One Window for All Sites").catch(() => {});
  await quit;
  expect(fs.existsSync(relaunchedFile)).toBe(true);
});
