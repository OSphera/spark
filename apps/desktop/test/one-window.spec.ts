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
  // Neither has Node.
  expect(await atFernwood.evaluate(() => typeof (globalThis as { require?: unknown }).require)).toBe("undefined");
  expect(await strip.evaluate(() => typeof (globalThis as { require?: unknown }).require)).toBe("undefined");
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

test("offers the choice of one window or a window for each site, kept for the next start", async ({ app }) => {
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
