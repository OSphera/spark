import type { Page } from "@playwright/test";
import { fakeEmber, fakeService, type FakeEmber, type FakeSite } from "./fake-sites.ts";
import { expect, test, type App } from "./fixtures.ts";

// Spark: a site's other services in the one window (src/one-window.ts, src/site-services.ts): a link to one
// that the site's page opens shows in the window, in place of the site's own page, under a bar that goes
// back, rather than in the person's browser. The app asks the site itself what its services are.

test.use({ windows: "one" });

const BAR = "ember-app://pages/service-bar.html";

/** The app's page whose address starts with `address`, once there is one. */
async function pageAt(app: App, address: string): Promise<Page> {
  let found: Page | undefined;
  await expect.poll(() => (found = app.electron.windows().find((page) => page.url().startsWith(address) && !page.isClosed())) !== undefined).toBe(true);
  await found!.waitForLoadState("domcontentloaded");
  return found!;
}

/** Adds Fernwood, which lists Calendar, ready, and Wiki, coming soon, signs in there, and returns its page once the app has asked what its services are. */
async function addWithServices(app: App): Promise<{ fernwood: FakeEmber; calendar: FakeSite; atFernwood: Page }> {
  const [fernwood, calendar] = [await fakeEmber("Fernwood"), await fakeService("Calendar")];
  fernwood.services = [
    { label: "Calendar", href: `${calendar.origin}/`, status: "ready" },
    { label: "Wiki", href: null, status: "soon" },
  ];
  const addSite = await app.electron.firstWindow();
  await addSite.getByLabel("Site address").fill(fernwood.origin);
  await addSite.getByRole("button", { name: "Add site" }).click();
  const atFernwood = await pageAt(app, fernwood.origin);
  await atFernwood.goto(`${fernwood.origin}/sign-in`);
  await expect(atFernwood.getByRole("heading")).toHaveText("Signed in at Fernwood");
  await asked(fernwood);
  return { fernwood, calendar, atFernwood };
}

/** Settles once the app has had the site's answer to what its services are, asked with the site's own sign-in, since `answered` of them. */
async function asked(site: FakeEmber, answered = 0): Promise<void> {
  await expect.poll(() => site.sidebarAnswers, { timeout: 10_000 }).toBeGreaterThan(answered);
  // The answer reaches the app a moment after the site sends it.
  await new Promise((resolve) => setTimeout(resolve, 200));
}

/**
 * Answers the app's questions from now on with the button labelled `button`, and returns what lists those
 * asked since: each one's message.
 */
async function keepQuestions(app: App, button: string): Promise<() => Promise<string[]>> {
  await app.electron.evaluate(({ dialog }, button) => {
    const asked: string[] = [];
    Object.assign(globalThis, { asked });
    dialog.showMessageBox = (async (...args: unknown[]) => {
      const options = args.at(-1) as Electron.MessageBoxOptions;
      asked.push(options.message);
      return { response: Math.max(0, options.buttons?.indexOf(button) ?? 0), checkboxChecked: false };
    }) as typeof dialog.showMessageBox;
  }, button);
  return () => app.electron.evaluate(() => (globalThis as unknown as { asked: string[] }).asked);
}

/** What shows in the one window: whether each of the pages at `origins` is in sight. */
const inSight = (app: App, ...origins: string[]) =>
  app.electron.evaluate(({ BaseWindow, BrowserWindow }, origins) => {
    const views = BaseWindow.getAllWindows().find((window) => !(window instanceof BrowserWindow))?.contentView.children ?? [];
    return origins.map((origin) => views.some((view) => "webContents" in view && (view as Electron.WebContentsView).webContents.getURL().startsWith(origin) && view.getVisible()));
  }, origins);

/** What the bar shows: its services, each with whether it's showing and whether it's coming soon, and the host it names. */
async function bar(app: App): Promise<{ services: { label: string | null; showing: boolean; soon: boolean }[]; host: string | null }> {
  const page = await pageAt(app, BAR);
  return {
    services: await page.getByRole("tab").evaluateAll((tabs) => tabs.map((tab) => ({ label: tab.firstElementChild?.textContent ?? null, showing: tab.ariaSelected === "true", soon: tab.ariaDisabled === "true" }))),
    host: await page.locator("#host").textContent(),
  };
}

test("opens a site's service in the window, in place of the site's page, under a bar that names its host and goes back", async ({ app }) => {
  const { fernwood, calendar, atFernwood } = await addWithServices(app);

  // The first time, the person is asked whether pages there may show in the window, and may have their browser open it instead.
  const questions = await keepQuestions(app, "Open in Browser");
  await atFernwood.getByRole("link", { name: "Calendar", exact: true }).click();
  await expect.poll(() => app.openedOutside()).toEqual([`${calendar.origin}/`]);
  expect(await questions()).toEqual([`Open ${new URL(calendar.origin).host} inside Spark?`]);
  expect(app.electron.windows().some((page) => page.url().startsWith(calendar.origin))).toBe(false);

  await keepQuestions(app, "Open Here");
  await atFernwood.getByRole("link", { name: "Calendar", exact: true }).click();
  const atCalendar = await pageAt(app, calendar.origin);
  await expect(atCalendar.getByRole("heading")).toHaveText("Signed out at Calendar");
  expect(await app.openedOutside()).toEqual([`${calendar.origin}/`]);
  // The site's own page is out of sight, and told so, as Spark asks to tell whether someone's reading it.
  await expect.poll(() => inSight(app, fernwood.origin, calendar.origin, BAR)).toEqual([false, true, true]);
  await expect.poll(() => bar(app)).toEqual({
    services: [
      { label: "Calendar", showing: true, soon: false },
      { label: "Wiki", showing: false, soon: true },
    ],
    host: new URL(calendar.origin).host,
  });
  await expect.poll(() => app.electron.evaluate(({ BaseWindow, BrowserWindow }) => BaseWindow.getAllWindows().find((window) => !(window instanceof BrowserWindow))?.getTitle())).toBe("Calendar · Fernwood");

  // A page of the service's own stays in the window; one elsewhere opens outside it.
  await atCalendar.getByRole("link", { name: "Next event" }).click();
  await expect(atCalendar.getByRole("heading")).toHaveText("Signed out at Calendar, /events/2");
  await atCalendar.getByRole("link", { name: "Elsewhere" }).click({ noWaitAfter: true });
  await expect.poll(() => app.openedOutside()).toEqual([`${calendar.origin}/`, "https://example.com/elsewhere"]);
  expect(atCalendar.url()).toBe(`${calendar.origin}/events/2`);

  // One that's coming soon opens nothing.
  await (await pageAt(app, BAR)).getByRole("tab", { name: "Wiki" }).click({ force: true });
  await expect.poll(() => inSight(app, fernwood.origin, calendar.origin)).toEqual([false, true]);

  await (await pageAt(app, BAR)).getByRole("button", { name: "Back to Fernwood" }).click();
  await expect.poll(() => inSight(app, fernwood.origin, calendar.origin, BAR)).toEqual([true, false, false]);
  // The service's page is kept as it was, and shows again from the site's link to it, one that opens in the
  // same tab this time, at the page the link names, without the person being asked again.
  const noMore = await keepQuestions(app, "Open in Browser");
  await atFernwood.getByRole("link", { name: "Calendar, in this tab" }).click({ noWaitAfter: true });
  await expect.poll(() => inSight(app, fernwood.origin, calendar.origin)).toEqual([false, true]);
  await expect(atCalendar.getByRole("heading")).toHaveText("Signed out at Calendar");
  expect(await noMore()).toEqual([]);
  expect(atFernwood.url()).toBe(`${fernwood.origin}/`);

  // The bar's own list opens a service too, and its page that tries to keep itself open is left all the same.
  await atCalendar.getByRole("link", { name: "Next event" }).click();
  await atCalendar.evaluate(() => addEventListener("beforeunload", (event) => event.preventDefault()));
  await atCalendar.getByRole("heading").click();
  await (await pageAt(app, BAR)).getByRole("tab", { name: "Calendar" }).click();
  await expect(atCalendar.getByRole("heading")).toHaveText("Signed out at Calendar");

  await (await pageAt(app, BAR)).getByRole("button", { name: "Open in browser" }).click();
  await expect.poll(() => app.openedOutside()).toEqual([`${calendar.origin}/`, "https://example.com/elsewhere", `${calendar.origin}/`]);
});

test("opens a service the site has only just listed, asking the site again before taking its link to be to somewhere else", async ({ app }) => {
  const { fernwood, calendar, atFernwood } = await addWithServices(app);
  const questions = await keepQuestions(app, "Open Here");
  // Long enough after the site last said what its services are for it to have listed another since.
  await atFernwood.waitForTimeout(3_200);
  const wiki = await fakeService("Wiki");
  fernwood.services = [
    { label: "Calendar", href: `${calendar.origin}/`, status: "ready" },
    { label: "Wiki", href: `${wiki.origin}/`, status: "ready" },
  ];
  await atFernwood.reload();

  await atFernwood.getByRole("link", { name: "Wiki", exact: true }).click();
  await expect((await pageAt(app, wiki.origin)).getByRole("heading")).toHaveText("Signed out at Wiki");
  expect(await questions()).toEqual([`Open ${new URL(wiki.origin).host} inside Spark?`]);
  expect(await app.openedOutside()).toEqual([]);

  // A link that's to somewhere else still opens outside the app, once the site has been asked.
  await (await pageAt(app, BAR)).getByRole("button", { name: "Back to Fernwood" }).click();
  await atFernwood.waitForTimeout(3_200);
  await atFernwood.getByRole("link", { name: "Elsewhere" }).click({ noWaitAfter: true });
  await expect.poll(() => app.openedOutside()).toEqual(["https://example.com/elsewhere"]);
});

test("opens a service only for the site whose page is showing, and not for a window its page opened", async ({ app }) => {
  const { fernwood, calendar, atFernwood } = await addWithServices(app);
  await keepQuestions(app, "Open Here");
  const birchwood = await fakeEmber("Birchwood");
  await app.clickMenu("Sites", "Add Site…");
  const addSite = await pageAt(app, "ember-app://pages/add-site.html");
  await addSite.getByLabel("Site address").fill(birchwood.origin);
  await addSite.getByRole("button", { name: "Add site" }).click();
  await pageAt(app, birchwood.origin);
  await expect.poll(() => inSight(app, fernwood.origin, birchwood.origin)).toEqual([false, true]);

  // Fernwood's page, out of sight, sends itself to its service: it opens in the browser, as before there were services, and nothing waits under Fernwood's tab.
  await atFernwood.evaluate((href) => void (location.href = href), `${calendar.origin}/`);
  await expect.poll(() => app.openedOutside()).toEqual([`${calendar.origin}/`]);
  await app.clickMenu("Sites", "Fernwood");
  await expect.poll(() => inSight(app, fernwood.origin, calendar.origin)).toEqual([true, false]);
  expect(app.electron.windows().some((page) => page.url().startsWith(calendar.origin))).toBe(false);

  // A window Fernwood's page opened is a window of its own, whose links to a service open in the browser too.
  const [opened] = await Promise.all([app.electron.waitForEvent("window"), atFernwood.evaluate(() => void window.open("/rooms/3"))]);
  await opened.waitForLoadState("domcontentloaded");
  await opened.getByRole("link", { name: "Calendar", exact: true }).click();
  await expect.poll(() => app.openedOutside()).toEqual([`${calendar.origin}/`, `${calendar.origin}/`]);
  await expect.poll(() => inSight(app, fernwood.origin, calendar.origin)).toEqual([true, false]);
});

test("gives a service's page none of what a site's own has, and a sign-in of its own that lasts", async ({ app }) => {
  const { fernwood, calendar, atFernwood } = await addWithServices(app);
  await keepQuestions(app, "Open Here");
  await atFernwood.getByRole("link", { name: "Calendar", exact: true }).click();
  const atCalendar = await pageAt(app, calendar.origin);

  expect(await atCalendar.evaluate(() => [typeof (window as { emberDesktop?: unknown }).emberDesktop, typeof (window as { sparkTabs?: unknown }).sparkTabs, typeof (window as { sparkServices?: unknown }).sparkServices])).toEqual(["undefined", "undefined", "undefined"]);
  const given = await app.electron.evaluate(({ webContents }, origins) => {
    const [service, site] = origins.map((origin) => webContents.getAllWebContents().find((contents) => contents.getURL().startsWith(origin))!);
    const { sandbox, contextIsolation, nodeIntegration, preload } = (service as unknown as { getLastWebPreferences(): Electron.WebPreferences }).getLastWebPreferences();
    const others = webContents.getAllWebContents().filter((contents) => contents !== service);
    return { sandbox, contextIsolation, nodeIntegration, preload: preload ?? null, ownSession: service!.session !== site!.session && others.every((contents) => contents.session !== service!.session), kept: service!.session.isPersistent() };
  }, [calendar.origin, fernwood.origin]);
  expect(given).toEqual({ sandbox: true, contextIsolation: true, nodeIntegration: false, preload: null, ownSession: true, kept: true });
  // It may use nothing a page must ask for, the camera and notifications among them.
  expect(await atCalendar.evaluate(() => navigator.mediaDevices.getUserMedia({ video: true }).then(() => "granted", (error: Error) => error.name))).toBe("NotAllowedError");
  expect(await atCalendar.evaluate(() => Notification.requestPermission())).toBe("denied");

  await atCalendar.getByRole("link", { name: "Sign in" }).click();
  await expect(atCalendar.getByRole("heading")).toHaveText("Signed in at Calendar");
  const answered = fernwood.sidebarAnswers;
  await app.restart();
  const again = await pageAt(app, fernwood.origin);
  await expect(again.getByRole("heading")).toHaveText("Signed in at Fernwood");
  await asked(fernwood, answered);
  // What the person let show there is kept too: they aren't asked again.
  const questions = await keepQuestions(app, "Open in Browser");
  await again.getByRole("link", { name: "Calendar", exact: true }).click();
  await expect((await pageAt(app, calendar.origin)).getByRole("heading")).toHaveText("Signed in at Calendar");
  expect(await questions()).toEqual([]);
});

test("opens a link in the person's browser where the site hasn't said it's a service: signed out, or elsewhere", async ({ app }) => {
  const [fernwood, calendar] = [await fakeEmber("Fernwood"), await fakeService("Calendar")];
  fernwood.services = [{ label: "Calendar", href: `${calendar.origin}/`, status: "ready" }];
  const addSite = await app.electron.firstWindow();
  await addSite.getByLabel("Site address").fill(fernwood.origin);
  await addSite.getByRole("button", { name: "Add site" }).click();
  const atFernwood = await pageAt(app, fernwood.origin);
  await expect(atFernwood.getByRole("heading")).toHaveText("Signed out at Fernwood");

  // Signed out, the site tells the app of no services, whatever its page links to.
  await atFernwood.getByRole("link", { name: "Calendar", exact: true }).click();
  await expect.poll(() => app.openedOutside()).toEqual([`${calendar.origin}/`]);
  await atFernwood.getByRole("link", { name: "Elsewhere" }).click({ noWaitAfter: true });
  await expect.poll(() => app.openedOutside()).toEqual([`${calendar.origin}/`, "https://example.com/elsewhere"]);
  expect(app.electron.windows().some((page) => page.url().startsWith(calendar.origin))).toBe(false);
});

test("shows a site's own page again for a notification clicked, and forgets its service's sign-in as the site's removed", async ({ app }) => {
  const { fernwood, calendar, atFernwood } = await addWithServices(app);
  await keepQuestions(app, "Open Here");
  const { id } = app.sites()[0]!;
  const cookiesKept = () => app.electron.evaluate(async ({ session }, id) => (await session.fromPartition(`persist:site-${id}-services`).cookies.get({})).length, id);
  await atFernwood.getByRole("link", { name: "Calendar", exact: true }).click();
  const atCalendar = await pageAt(app, calendar.origin);
  await atCalendar.getByRole("link", { name: "Sign in" }).click();
  await expect(atCalendar.getByRole("heading")).toHaveText("Signed in at Calendar");
  await expect.poll(() => inSight(app, fernwood.origin, calendar.origin)).toEqual([false, true]);
  expect(await cookiesKept()).toBe(1);

  await app.electron.evaluate(({ Notification }) => {
    const shown: Electron.Notification[] = [];
    Object.assign(globalThis, { shown });
    Notification.isSupported = () => true;
    Notification.prototype.show = function (this: Electron.Notification) {
      shown.push(this);
    };
  });
  await atFernwood.evaluate(() => (window as unknown as { emberDesktop: { notify(notification: object): void } }).emberDesktop.notify({ id: "message:1", title: "Ada in #general", body: "Lunch?", path: "/rooms/2" }));
  await expect.poll(() => app.electron.evaluate(() => (globalThis as unknown as { shown: unknown[] }).shown.length)).toBe(1);
  await app.electron.evaluate(() => void (globalThis as unknown as { shown: Electron.Notification[] }).shown[0]!.emit("click"));
  await expect.poll(() => inSight(app, fernwood.origin, calendar.origin)).toEqual([true, false]);

  await app.answer("Remove");
  await app.electron.evaluate(({ BaseWindow, BrowserWindow }) => BaseWindow.getAllWindows().find((window) => !(window instanceof BrowserWindow))!.focus());
  await expect.poll(() => app.electron.evaluate(({ Menu }) => Menu.getApplicationMenu()?.items.find((item) => item.label === "Sites")?.submenu?.items.at(-1)?.label)).toBe("Remove Fernwood…");
  await app.clickMenu("Sites", "Remove Fernwood…");
  const addSite = await pageAt(app, "ember-app://pages/add-site.html");
  await expect.poll(() => app.electron.windows().some((page) => page.url().startsWith(calendar.origin) && !page.isClosed())).toBe(false);
  // The removed site's services' own session keeps nothing, and nor do the app's settings of what it let show.
  await expect.poll(() => cookiesKept()).toBe(0);
  expect(await app.electron.evaluate(({ app }) => (process.mainModule!.require("node:fs") as typeof import("node:fs")).readFileSync(`${app.getPath("userData")}/settings.json`, "utf8"))).not.toContain(calendar.origin);

  await addSite.getByLabel("Site address").fill(fernwood.origin);
  await addSite.getByRole("button", { name: "Add site" }).click();
  const again = await pageAt(app, fernwood.origin);
  const answered = fernwood.sidebarAnswers;
  await again.goto(`${fernwood.origin}/sign-in`);
  await asked(fernwood, answered);
  await again.getByRole("link", { name: "Calendar", exact: true }).click();
  await expect((await pageAt(app, calendar.origin)).getByRole("heading")).toHaveText("Signed out at Calendar");
});

test("asks about a site's own page with changes it hasn't saved over that page, not over its service's showing in its place", async ({ app }) => {
  const { fernwood, calendar, atFernwood } = await addWithServices(app);
  await keepQuestions(app, "Open Here");
  await atFernwood.evaluate(() => addEventListener("beforeunload", (event) => event.preventDefault()));
  // A page asks only once someone has done something on it, as the click on its link is.
  await atFernwood.getByRole("link", { name: "Calendar", exact: true }).click();
  await expect.poll(() => inSight(app, fernwood.origin, calendar.origin)).toEqual([false, true]);

  await app.answer("Stay");
  await app.electron.evaluate(({ app }) => app.quit());
  await expect.poll(() => inSight(app, fernwood.origin, calendar.origin, BAR)).toEqual([true, false, false]);
  expect(atFernwood.isClosed()).toBe(false);

  await app.answer("Leave");
  const closed = app.electron.waitForEvent("close");
  await app.electron.evaluate(({ app }) => app.quit()).catch(() => {});
  await closed;
});

test("opens a site's first service in the window, listed since its page loaded, with no move of the page in between", async ({ app }) => {
  const [fernwood, calendar] = [await fakeEmber("Fernwood"), await fakeService("Calendar")];
  const addSite = await app.electron.firstWindow();
  await addSite.getByLabel("Site address").fill(fernwood.origin);
  await addSite.getByRole("button", { name: "Add site" }).click();
  const atFernwood = await pageAt(app, fernwood.origin);
  await atFernwood.goto(`${fernwood.origin}/sign-in`);
  await expect(atFernwood.getByRole("heading")).toHaveText("Signed in at Fernwood");
  // The site says it has none, as one does until its administrator lists the first.
  await asked(fernwood);
  const questions = await keepQuestions(app, "Open Here");
  // Long enough after for the site to have listed one since, which its page shows without loading again.
  await atFernwood.waitForTimeout(3_200);
  fernwood.services = [{ label: "Calendar", href: `${calendar.origin}/`, status: "ready" }];
  await atFernwood.evaluate((href) => {
    const link = Object.assign(document.createElement("a"), { href, target: "_blank", rel: "noopener noreferrer", textContent: "Calendar" });
    document.body.append(link);
  }, `${calendar.origin}/`);

  await atFernwood.getByRole("link", { name: "Calendar", exact: true }).click();
  await expect((await pageAt(app, calendar.origin)).getByRole("heading")).toHaveText("Signed out at Calendar");
  expect(await questions()).toEqual([`Open ${new URL(calendar.origin).host} inside Spark?`]);
  expect(await app.openedOutside()).toEqual([]);
});
