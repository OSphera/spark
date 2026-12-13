import { app, BaseWindow, BrowserWindow, dialog, ipcMain, nativeTheme, session, shell, WebContentsView, type IpcMainEvent, type Session, type WebContents } from "electron";
import path from "node:path";
import type { AppSettings } from "./app-settings.ts";
import { pageAddress, servePages } from "./app-pages.ts";
import { contextMenuOf } from "./context-menu.ts";
import { labelOf } from "./menu.ts";
import { mayBeMoving } from "./navigation.ts";
import { BACK, OPEN as OPEN_SERVICE, OUTSIDE, READY as BAR_READY, SERVICES, type Bar } from "./service-bar-bridge.ts";
import { checkSite } from "./site-check.ts";
import { fetchFollowing } from "./site-fetch.ts";
import { fetchServices, serviceAt, type SiteService } from "./site-services.ts";
import { servicesPartitionOf, sessionOf } from "./site-session.ts";
import { FIRST_SIZE, hide, isShowing, onScreen, openPage, PAGES, SiteWindows, SMALLEST, windowTitleOf } from "./site-window.ts";
import type { Site, Sites } from "./sites.ts";
import { ADD, initialsOf, READY, SELECT, TABS, tileColourOf, type Tabs } from "./tab-strip-bridge.ts";
import type { Windows } from "./windows.ts";

// Spark: every site in one window, a tab each across its top, for someone in more than one community to
// move among them without a window apiece. Each site's page is what its own window would hold
// (site-window.ts): a page of its own at the top of its own frame tree, in the site's own session,
// sandboxed, kept to the site by the same rules, and still running, out of sight, to notify, while
// another site's tab shows.

const STRIP = pageAddress("tab-strip.html");
const STRIP_PRELOAD = path.join(import.meta.dirname, "preload", "tab-strip.cjs");
/** How tall the strip of tabs is, which on a Mac is the window's title bar too. */
const STRIP_HEIGHT = 38;
const BAR = pageAddress("service-bar.html");
const BAR_PRELOAD = path.join(import.meta.dirname, "preload", "service-bar.cjs");
/** How tall the bar over a service's page is. */
const BAR_HEIGHT = 34;
/** How long the app goes on what a site last said its services are before it asks again. */
const SERVICES_KEPT_MS = 30_000;
/** How long what a site said its services are is taken as it is, without asking again for a link that isn't to one. */
const SERVICES_FRESH_MS = 3_000;
/** How long a link waits for a site to say again what its services are before it opens in the person's browser as it would have. */
const SERVICES_CHECK_MS = 2_500;
/** How often a service's page may open something outside the app: this many times within this long. */
const OPENED_OUTSIDE = { most: 5, within: 10_000 };
/** How long it goes on a site's having none, as a site says of someone who hasn't signed in yet. */
const NO_SERVICES_KEPT_MS = 2_000;
/** Where a Mac's window buttons sit over the strip. */
const WINDOW_BUTTONS = { x: 14, y: 12 };

const isMac = process.platform === "darwin";

/** What the one window asks of the app. */
export interface OneWindowActions {
  /** Shows Add Site, as the strip's button asks. */
  addSite(): void;
}

/**
 * The one window, which holds a page for each site, shows the page of the site whose tab is chosen, goes
 * out of sight as it's closed, its pages still running to notify, until the app quits, and remembers where
 * it was. The windows the sites' pages open are windows of their own, as they are beside a site's own.
 */
export class OneWindow implements Windows {
  readonly #sites: Sites;
  readonly #settings: AppSettings;
  readonly #actions: OneWindowActions;
  /** Keeps each site's page to the site, and the windows the pages open, as it does for a site's own window. */
  readonly #guard: SiteWindows;
  /** Each site's page, by the site's id. */
  readonly #views = new Map<string, WebContentsView>();
  /** How many conversations each site's page last said are unread. */
  readonly #unread = new Map<string, number>();
  readonly #listeners = new Set<() => void>();
  #window: BaseWindow | null = null;
  #strip: WebContentsView | null = null;
  /** The id of the site whose tab is chosen. */
  #selected: string | null = null;
  #quitting = false;
  /** The ids of the sites whose pages the app asked to close, as it quit, which open again should someone stay. */
  readonly #asked = new Set<string>();
  /** When each site's page last closed itself, to open it again, but not over and over. */
  readonly #closedItself = new Map<string, number[]>();
  /** The id of the site whose page fills the window, the strip out of sight, as a video in a huddle may ask to. */
  #filling: string | null = null;
  /** Each site's services, as the site last said them, when it may next be asked, and those waiting until then to be. */
  readonly #services = new Map<string, SiteService[]>();
  readonly #servicesAsked = new Map<string, number>();
  readonly #servicesAsking = new Set<string>();
  /** When each site last said what its services are, and the sites being asked again for a link that wasn't among them. */
  readonly #servicesSaid = new Map<string, number>();
  readonly #servicesChecking = new Set<string>();
  /** The page of each site's service that's been opened, by the site's id: one for each site, which goes from one of its services to another. */
  readonly #servicePages = new Map<string, WebContentsView>();
  /** The ids of the sites whose service's page shows in place of their own, under the bar. */
  readonly #inService = new Set<string>();
  /** In-flight first-visit consent prompts, keyed by `${siteId}\0${origin}`. */
  readonly #askingConsent = new Set<string>();
  #bar: WebContentsView | null = null;

  constructor(sites: Sites, settings: AppSettings, actions: OneWindowActions) {
    this.#sites = sites;
    this.#settings = settings;
    this.#actions = actions;
    this.#guard = new SiteWindows(sites);
    this.#guard.onChange(() => this.#changed());
    // A site's name changes as its administrators change it, and its tab with it.
    sites.onChange(() => this.#drawTabs());

    // The menus follow the site whose tab is chosen again once another of the app's windows, such as Add
    // Site, has closed, whether or not the one window is told it's in front.
    app.on("browser-window-created", (_event, window) => window.once("closed", () => this.#changed()));

    // What the strip's own page tells the app, and nothing from any other page.
    ipcMain.on(READY, (event) => {
      if (this.#isStrip(event)) this.#drawTabs();
    });
    ipcMain.on(SELECT, (event, id: unknown) => {
      const site = this.#isStrip(event) && typeof id === "string" ? this.#sites.find(id) : undefined;
      if (site) this.show(site);
    });
    ipcMain.on(ADD, (event) => {
      if (this.#isStrip(event)) this.#actions.addSite();
    });

    // What the service bar's own page tells the app, and nothing from any other page, a service's least of all.
    ipcMain.on(BAR_READY, (event) => {
      if (this.#isBar(event)) this.#drawBar();
    });
    ipcMain.on(BACK, (event) => {
      if (this.#isBar(event) && this.#selected !== null) this.#leaveService(this.#selected);
    });
    ipcMain.on(OPEN_SERVICE, (event, index: unknown, label: unknown) => {
      if (!this.#isBar(event) || this.#selected === null || typeof index !== "number") return;
      // The one the bar drew there, unless the site has changed its list since.
      const service = this.#services.get(this.#selected)?.[index];
      if (service?.href && service.label === label) void this.#askToShowService(this.#selected, service.href);
    });
    ipcMain.on(OUTSIDE, (event) => {
      const showing = this.#isBar(event) && this.#selected !== null ? URL.parse(this.#servicePages.get(this.#selected)?.webContents.getURL() ?? "") : null;
      if (showing !== null && (showing.protocol === "https:" || showing.protocol === "http:")) void shell.openExternal(showing.href);
    });
  }

  show(site: Site, path?: string): void {
    const window = this.#frame();
    const open = this.#views.get(site.id);
    if (open === undefined) this.#closedItself.delete(site.id);
    const view = open ?? this.#open(site, path);
    if (open !== undefined && path !== undefined) openPage(open.webContents, site.address, path);
    // A page of the site's own that's asked for, as a notification's is, shows in place of its service's.
    if (path !== undefined) this.#inService.delete(site.id);
    this.#select(site.id);
    if (window.isMinimized()) window.restore();
    window.show();
    window.focus();
    (this.#showingPage() ?? view).webContents.focus();
  }

  start(site: Site): void {
    this.#frame();
    if (!this.#views.has(site.id)) this.#open(site);
  }

  async close(id: string): Promise<void> {
    this.#guard.close(id);
    const view = this.#views.get(id);
    if (view === undefined) {
      // Its own page had gone already; its service's, and what the person let it show, go all the same.
      this.#forgetTrusted(id);
      return this.#closeService(id);
    }
    this.#forget(id);
    this.#window?.contentView.removeChildView(view);
    // A view's page closes a moment after it's asked to, and the site's session is forgotten only once it has.
    const gone = new Promise<void>((resolve) => view.webContents.once("destroyed", () => resolve()));
    view.webContents.close();
    const servicesGone = this.#closeService(id);
    this.#forgetTrusted(id);
    // Another site's tab shows in its place, or the window goes out of sight with its last site.
    const next = this.#sites.list().find((site) => this.#views.has(site.id));
    if (this.#selected === id) this.#select(next?.id ?? null);
    // With its last site gone the window goes too, as a site's own does, to open again with the next added.
    if (next === undefined) this.#window?.destroy();
    this.#changed();
    // Or once it's had long enough to, so a page that won't go can't keep its site's session from being forgotten.
    await Promise.race([Promise.all([gone, servicesGone]), new Promise((resolve) => setTimeout(resolve, 2_000))]);
  }

  siteOfSender(event: IpcMainEvent): Site | undefined {
    const id = this.#idOf(event.sender);
    if (id === undefined) return this.#guard.siteOfSender(event);
    const site = this.#sites.find(id);
    return site !== undefined && URL.parse(event.senderFrame?.url ?? "")?.origin === site.address ? site : undefined;
  }

  shown(): Site | undefined {
    // The site whose tab is chosen, unless another of the app's windows is in front: one a site's page
    // opened, which is that site's, or Add Site, which is no site's.
    const other = BrowserWindow.getFocusedWindow();
    if (other !== null) return this.#guard.siteOf(other);
    return this.#window !== null && isShowing(this.#window) ? this.#selectedSite() : undefined;
  }

  lastShown(): Site | undefined {
    const own = this.#selectedSite();
    return this.#window !== null && isShowing(this.#window) ? own : (this.#guard.lastShown() ?? own);
  }

  anyShowingBut(id: string): boolean {
    const own = this.#window !== null && isShowing(this.#window) && this.#selected !== null && this.#selected !== id;
    return own || this.#guard.anyShowingBut(id);
  }

  page(): WebContents | undefined {
    // The page showing, unless another of the app's windows is in front, whose own page the menus find.
    if (BrowserWindow.getFocusedWindow() !== null || this.#selected === null) return undefined;
    if (this.#window === null || !isShowing(this.#window)) return undefined;
    return this.#showingPage()?.webContents;
  }

  count(page: WebContents, site: string, count: number): void {
    // Its own page's count is its tab's; a window its pages opened counts the same conversations.
    if (this.#views.get(site)?.webContents !== page || this.#unread.get(site) === count) return;
    this.#unread.set(site, count);
    this.#drawTabs();
  }

  quitting(): void {
    // Once for each quit: the app asks to quit again once the window's pages have gone.
    if (this.#quitting) return;
    this.#quitting = true;
    const showing = this.#window !== null && isShowing(this.#window);
    for (const site of this.#sites.list()) {
      const open = showing && site.id === this.#selected;
      if ((site.open ?? false) !== open) this.#sites.update(site.id, { open });
    }
    this.#keepBounds();
  }

  onChange(listener: () => void): void {
    this.#listeners.add(listener);
  }

  /** The window, opened out of sight if it isn't open. */
  #frame(): BaseWindow {
    if (this.#window !== null) return this.#window;
    const window = new BaseWindow({
      ...FIRST_SIZE,
      ...onScreen(this.#settings.get().bounds),
      ...SMALLEST,
      title: "Spark",
      show: false,
      backgroundColor: backgroundColour(),
      // On a Mac the strip of tabs is the title bar, the window's buttons over its left end.
      ...(isMac ? { titleBarStyle: "hidden" as const, trafficLightPosition: WINDOW_BUTTONS } : {}),
    });
    this.#window = window;
    this.#strip = this.#openStrip(window);

    window.on("resize", () => this.#layOut());
    // A Mac's window buttons leave the strip as the window fills the screen, and come back as it stops.
    const filledOrNot = () => {
      this.#layOut();
      this.#drawTabs();
    };
    window.on("enter-full-screen", filledOrNot);
    window.on("leave-full-screen", filledOrNot);
    window.on("focus", () => {
      // The keys go to the page showing, not to the strip, whichever was clicked last.
      this.#showingPage()?.webContents.focus();
      this.#changed();
    });
    window.on("close", (event) => {
      this.#keepBounds();
      if (!this.#quitting) {
        event.preventDefault();
        return hide(window);
      }
      // Electron closes a window's pages without asking them, so each is asked first whether it has
      // changes it hasn't saved, and the window closes once they've all gone.
      if (this.#views.size === 0) return;
      event.preventDefault();
      for (const [id, view] of this.#views) {
        this.#asked.add(id);
        view.webContents.close({ waitForBeforeUnload: true });
      }
    });
    window.on("hide", () => this.#changed());
    window.on("show", () => this.#changed());
    // Windows ends its session without the app quitting first.
    window.on("session-end", () => this.quitting());
    window.on("closed", () => {
      // A window doesn't close its pages with it: the strip's, the bar's and the services' go here, the sites' as they're asked to.
      for (const view of [this.#strip, this.#bar, ...this.#servicePages.values()]) if (view !== null && !view.webContents.isDestroyed()) view.webContents.close();
      this.#servicePages.clear();
      this.#inService.clear();
      this.#window = null;
      this.#strip = null;
      this.#bar = null;
      this.#filling = null;
      this.#changed();
    });
    return window;
  }

  /** Opens the strip of tabs across the top of `window`, a page of the app's own that can do nothing but say what's chosen. */
  #openStrip(window: BaseWindow): WebContentsView {
    const strip = new WebContentsView({ webPreferences: { preload: STRIP_PRELOAD, sandbox: true, contextIsolation: true, nodeIntegration: false, session: stripSession() } });
    strip.setBackgroundColor(backgroundColour());
    strip.webContents.on("will-navigate", (event) => event.preventDefault());
    strip.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    strip.webContents.on("render-process-gone", (_event, { reason }) => {
      if (reason !== "clean-exit") strip.webContents.reload();
    });
    window.contentView.addChildView(strip);
    void strip.webContents.loadURL(STRIP);
    return strip;
  }

  /** Opens the site's page in the window, out of sight until its tab is chosen, at its page at `path` or its first. */
  #open(site: Site, path?: string): WebContentsView {
    const window = this.#frame();
    const view = new WebContentsView({ webPreferences: { ...PAGES, session: sessionOf(site.id, () => this.#addressOf(site.id)) } });
    const contents = view.webContents;
    view.setBackgroundColor(backgroundColour());
    view.setVisible(false);
    // Before the app asks whether to leave a page with changes it hasn't saved, that page's tab is chosen
    // and the window shown, so the question is asked over the page it's about: the site's own, not its
    // service's, should that be showing in its place. Heard first, ahead of the guard.
    contents.on("will-prevent-unload", () => {
      if (this.#views.get(site.id) === view && this.#inService.delete(site.id) && this.#selected === site.id) this.#select(site.id);
      if (this.#selected !== site.id && this.#views.get(site.id) === view) this.#select(site.id);
      if (this.#window !== null && !this.#window.isDestroyed() && !isShowing(this.#window)) this.#window.show();
    });
    this.#guard.guard(
      contents,
      site.id,
      () => this.#stay(),
      (url, leaving) => this.#opensInside(site.id, url, leaving),
    );
    // The site is asked what its services are as its page loads, signed in or just then signing in, and now and then after.
    contents.on("did-finish-load", () => this.#askServices(site.id));
    contents.on("did-navigate-in-page", () => this.#askServices(site.id));
    contents.on("page-title-updated", () => this.#title());
    // A video that asks for the whole screen gets the whole window, the strip out of sight until it's done.
    contents.on("enter-html-full-screen", () => this.#fill(site.id));
    contents.on("leave-html-full-screen", () => this.#fill(null));
    // A page that's left says how many are unread again once it's back.
    contents.on("did-navigate", () => this.count(contents, site.id, 0));
    contents.once("destroyed", () => this.#gone(site.id, view));
    this.#views.set(site.id, view);
    window.contentView.addChildView(view);
    this.#layOut();
    void contents.loadURL(path === undefined ? site.address : new URL(path, site.address).href);
    void this.#rename(site.id);
    this.#drawTabs();
    this.#changed();
    return view;
  }

  /** Shows the page of the site with `id` and puts every other out of sight, or all of them for null. */
  #select(id: string | null): void {
    if (this.#filling !== null && this.#filling !== id) this.#fill(null);
    this.#selected = id;
    this.#arrange();
    this.#title();
    this.#drawTabs();
    this.#changed();
  }

  /**
   * Hears that the page of the site with `id` has gone. As the app quits, the window closes once they all
   * have, and the app goes on quitting. Otherwise it's a quit someone stayed for, on a page with changes it
   * hadn't saved, that closed it, and it opens again.
   */
  #gone(id: string, view: WebContentsView): void {
    if (this.#views.get(id) !== view) return;
    this.#forget(id);
    if (this.#window !== null && !this.#window.isDestroyed()) this.#window.contentView.removeChildView(view);
    if (this.#quitting) {
      if (this.#views.size > 0) return;
      this.#window?.destroy();
      this.#window = null;
      this.#strip = null;
      return app.quit();
    }
    const site = this.#sites.find(id);
    if (site === undefined) return;
    // A quit someone stayed for closed it, so it opens again; or its page closed itself, as a window's may,
    // and opens again too, to go on notifying, unless it keeps closing, when it's left until it's next shown.
    if (!this.#asked.delete(id) && this.#closesOver(id)) {
      if (this.#selected === id) this.#select(this.#sites.list().find((other) => this.#views.has(other.id))?.id ?? null);
      this.#drawTabs();
      return this.#changed();
    }
    this.#open(site);
    if (this.#selected === id) this.#select(id);
  }

  /** Notes that the page of the site with `id` closed itself, and whether it has too often of late to open again. */
  #closesOver(id: string): boolean {
    const now = Date.now();
    const lately = [...(this.#closedItself.get(id) ?? []), now].filter((at) => now - at < SELF_CLOSING.within);
    this.#closedItself.set(id, lately);
    return lately.length > SELF_CLOSING.most;
  }

  /** Gives the page of the site with `id` the whole window, the strip out of sight, or lays the window out as it was for null. */
  #fill(id: string | null): void {
    this.#filling = id;
    this.#strip?.setVisible(id === null);
    this.#layOut();
  }

  /** Keeps the app running as someone stays on a page with changes it hasn't saved, should it be quitting. */
  #stay(): void {
    this.#quitting = false;
    // Those the quit closed already open again; the rest will as they close, being asked to still.
    for (const site of this.#sites.list()) {
      if (this.#views.has(site.id)) continue;
      this.#asked.delete(site.id);
      this.#open(site);
    }
    if (this.#selected !== null) this.#select(this.#selected);
  }

  #forget(id: string): void {
    this.#views.delete(id);
    this.#unread.delete(id);
    this.#services.delete(id);
    this.#servicesAsked.delete(id);
    this.#servicesSaid.delete(id);
    if (this.#filling === id) this.#fill(null);
  }

  /** Asks the site with `id` its name again, which its administrators can change, for its tab and the Sites menu. */
  async #rename(id: string): Promise<void> {
    const checked = await checkSite(this.#addressOf(id), fetchFollowing);
    const current = this.#sites.find(id);
    if (current !== undefined && typeof checked !== "string" && checked.name !== current.name) this.#sites.update(id, { name: checked.name });
  }

  /** Lays the strip across the window's top and every site's page below it. */
  #layOut(): void {
    if (this.#window === null) return;
    const [width = 0, height = 0] = this.#window.getContentSize();
    this.#strip?.setBounds({ x: 0, y: 0, width, height: STRIP_HEIGHT });
    for (const [id, view] of this.#views) {
      const top = id === this.#filling ? 0 : STRIP_HEIGHT;
      view.setBounds({ x: 0, y: top, width, height: Math.max(0, height - top) });
    }
    // A service's page sits under the bar, which sits under the strip.
    this.#bar?.setBounds({ x: 0, y: STRIP_HEIGHT, width, height: BAR_HEIGHT });
    const top = STRIP_HEIGHT + BAR_HEIGHT;
    for (const view of this.#servicePages.values()) view.setBounds({ x: 0, y: top, width, height: Math.max(0, height - top) });
  }

  /** Titles the window by the page showing and its site, as a site's own window is. */
  #title(): void {
    const [site, view] = [this.#selectedSite(), this.#showingPage()];
    if (this.#window === null) return;
    this.#window.setTitle(site && view ? windowTitleOf(view.webContents.getTitle() || site.name, site.name) : "Spark");
  }

  /** Tells the strip its tabs: a tab for each site that's open, in the order they were added. */
  #drawTabs(): void {
    const strip = this.#strip?.webContents;
    if (strip === undefined || strip.isDestroyed() || this.#window === null) return;
    const sites = this.#sites.list();
    const tabs: Tabs = {
      tabs: sites
        .filter((site) => this.#views.has(site.id))
        .map((site) => ({
          id: site.id,
          label: shortened(labelOf(site, sites)) || new URL(site.address).host,
          host: new URL(site.address).host,
          initials: initialsOf(site.name),
          colour: tileColourOf(site.id),
          unread: this.#unread.get(site.id) ?? 0,
          selected: site.id === this.#selected,
        })),
      windowButtons: isMac && !this.#window.isFullScreen(),
    };
    strip.send(TABS, tabs);
  }

  #keepBounds(): void {
    if (this.#window !== null && !this.#window.isDestroyed()) this.#settings.update({ bounds: this.#window.getNormalBounds() });
  }

  /** Shows the page that's showing of the site whose tab is chosen, its own or its service's, under the bar, and puts every other out of sight. */
  #arrange(): void {
    const inService = this.#selected !== null && this.#inService.has(this.#selected);
    for (const [id, view] of this.#views) view.setVisible(id === this.#selected && !inService);
    for (const [id, view] of this.#servicePages) view.setVisible(id === this.#selected && inService);
    if (inService) this.#openBar();
    this.#bar?.setVisible(inService);
    this.#layOut();
    this.#drawBar();
  }

  /** The page showing of the site whose tab is chosen: its service's, while that shows in its place, or its own. */
  #showingPage(): WebContentsView | undefined {
    if (this.#selected === null) return undefined;
    return (this.#inService.has(this.#selected) ? this.#servicePages.get(this.#selected) : undefined) ?? this.#views.get(this.#selected);
  }

  /**
   * Asks the site with `id` what its services are, for the links to them that its page opens, unless it was
   * asked a moment ago, when it's asked again once that moment has passed: sooner where it said it has
   * none, as it does of someone who's about to sign in.
   */
  #askServices(id: string): void {
    const site = this.#sites.find(id);
    if (site === undefined || !this.#views.has(id) || this.#servicesAsking.has(id)) return;
    const wait = (this.#servicesAsked.get(id) ?? 0) - Date.now();
    if (wait > 0) {
      this.#servicesAsking.add(id);
      setTimeout(() => {
        this.#servicesAsking.delete(id);
        this.#askServices(id);
      }, wait);
      return;
    }
    this.#servicesAsked.set(id, Date.now() + SERVICES_KEPT_MS);
    void fetchServices(sessionOf(id, () => this.#addressOf(id)), site.address).then((services) => {
      if (!this.#views.has(id)) return;
      // A site that couldn't be asked keeps what it last said, and is asked again soon.
      if (services === null) return void this.#servicesAsked.set(id, Date.now() + NO_SERVICES_KEPT_MS);
      this.#services.set(id, services);
      this.#servicesSaid.set(id, Date.now());
      if (services.length === 0) this.#servicesAsked.set(id, Date.now() + NO_SERVICES_KEPT_MS);
      this.#drawBar();
    });
  }

  /**
   * Opens `url` in the window, where the page of the site with `id` asked to open it, if it's a page of one
   * of the site's services, and says whether it has, or will once the person says so. Only for the site
   * whose own page is the one showing, in a window that's showing: a site out of sight can't put a page
   * in the way for when its tab is next chosen, nor one in sight swap its page while the window's away.
   */
  #opensInside(id: string, url: string, leaving: boolean): boolean {
    const showing = this.#window !== null && this.#window.isVisible() && !this.#window.isMinimized();
    if (!showing || id !== this.#selected || this.#inService.has(id)) return false;
    const services = this.#services.get(id) ?? [];
    if (serviceAt(services, url) !== undefined) {
      void this.#askToShowService(id, url);
      return true;
    }
    // A site may have listed this one a moment ago, its first included, as its administrator just has who
    // tries it, so the site is asked again before the link is taken to be to somewhere else: unless it
    // said so only just now, or its page is leaving for what may be the site's own new address, which its window follows.
    const moving = leaving && mayBeMoving(this.#views.get(id)?.webContents.getURL() ?? "", url);
    if (Date.now() - (this.#servicesSaid.get(id) ?? 0) < SERVICES_FRESH_MS || this.#servicesChecking.has(id) || moving) return false;
    void this.#checkService(id, url);
    return true;
  }

  /** Asks the site with `id` what its services are again, then opens `url` in the window, if it's a page of one of them after all, or outside the app, as it would have. */
  async #checkService(id: string, url: string): Promise<void> {
    const site = this.#sites.find(id);
    if (site === undefined) return;
    this.#servicesChecking.add(id);
    // Not for long: a link elsewhere, which most are, opens in the person's browser once the site has answered.
    const said = await fetchServices(sessionOf(id, () => this.#addressOf(id)), site.address, SERVICES_CHECK_MS);
    this.#servicesChecking.delete(id);
    if (!this.#views.has(id)) return;
    // A site that couldn't be asked keeps what it last said.
    if (said !== null) {
      this.#services.set(id, said);
      this.#servicesSaid.set(id, Date.now());
      this.#drawBar();
    }
    const services = said ?? this.#services.get(id) ?? [];
    const to = URL.parse(url);
    if (serviceAt(services, url) !== undefined && id === this.#selected && !this.#inService.has(id)) return this.#askToShowService(id, url);
    if (to !== null && ["https:", "http:", "mailto:"].includes(to.protocol)) await shell.openExternal(url);
  }

  /**
   * Shows `url`, a page of one of the services of the site with `id`, once the person has said pages at
   * its origin may show in the window for that site, which they're asked the first time: a site names its
   * own services, and a page in the window has no address bar to say whose it is, only the bar's host.
   * Asked to, it opens in their browser instead.
   */
  async #askToShowService(id: string, url: string): Promise<void> {
    const [site, to] = [this.#sites.find(id), URL.parse(url)];
    if (site === undefined || to === null || this.#window === null) return;
    const trusted = this.#settings.get().services ?? {};
    if (!(trusted[id] ?? []).includes(to.origin)) {
      const promptKey = `${id}\0${to.origin}`;
      if (this.#askingConsent.has(promptKey)) return;
      this.#askingConsent.add(promptKey);
      let response: number;
      try {
        ({ response } = await dialog.showMessageBox(this.#window, {
          type: "question",
          message: `Open ${to.host} inside Spark?`,
          detail: `${site.name} lists it as one of its services. Its pages will show in this window, under a bar that names ${to.host}. Sign in there only if you know it.`,
          buttons: ["Open Here", "Open in Browser"],
          defaultId: 0,
          cancelId: 1,
        }));
      } finally {
        this.#askingConsent.delete(promptKey);
      }
      if (response !== 0) return void shell.openExternal(to.href);
      const now = this.#settings.get().services ?? {};
      this.#settings.update({ services: { ...now, [id]: [...new Set([...(now[id] ?? []), to.origin])] } });
    }
    // The site, window, or active tab may have changed while the person was asked.
    const showing = this.#window !== null && !this.#window.isDestroyed() && this.#window.isVisible() && !this.#window.isMinimized();
    if (showing && id === this.#selected && this.#views.has(id) && serviceAt(this.#services.get(id) ?? [], url) !== undefined) this.#showService(id, to.href);
  }

  /** Forgets which origins the person let the services of the site with `id` show at. */
  #forgetTrusted(id: string): void {
    const { [id]: forgotten, ...kept } = this.#settings.get().services ?? {};
    if (forgotten !== undefined) this.#settings.update({ services: kept });
  }

  /** Shows `url`, a page of one of the services of the site with `id`, in place of the site's own page, under the bar. */
  #showService(id: string, url: string): void {
    const view = this.#servicePages.get(id) ?? this.#openService(id);
    if (view.webContents.getURL() !== url) void view.webContents.loadURL(url);
    if (this.#filling === id) this.#fill(null);
    this.#inService.add(id);
    this.#arrange();
    this.#title();
    if (id === this.#selected) view.webContents.focus();
    this.#changed();
  }

  /** Shows the site with `id`'s own page again, its service's kept as it is, out of sight. */
  #leaveService(id: string): void {
    this.#inService.delete(id);
    this.#arrange();
    this.#title();
    if (id === this.#selected) this.#views.get(id)?.webContents.focus();
    this.#changed();
  }

  /**
   * Opens the page that shows the services of the site with `id`: a page of its own, sandboxed, in a session
   * apart from the site's and from every other site's, with none of what a site's own page is given: no
   * way to the app, and nothing it may use. It keeps to the site's services, as the site last said them,
   * and anything elsewhere opens outside the app.
   */
  #openService(id: string): WebContentsView {
    const window = this.#frame();
    // After a first dialog of its own, such as an alert, a page is offered no more of them.
    const view = new WebContentsView({ webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, safeDialogs: true, session: serviceSessionOf(id) } });
    const contents = view.webContents;
    const isListedService = (url: string) => serviceAt(this.#services.get(id) ?? [], url) !== undefined;
    const isTrustedService = (url: string) => {
      if (!isListedService(url)) return false;
      const origin = URL.parse(url)?.origin;
      return origin !== undefined && (this.#settings.get().services?.[id] ?? []).includes(origin);
    };
    // What a service's page opens outside the app, no more than a few times in a while, so it can't fill the person's browser.
    let opened: number[] = [];
    const outside = (url: string) => {
      const [to, now] = [URL.parse(url), Date.now()];
      opened = opened.filter((at) => now - at < OPENED_OUTSIDE.within);
      if (to === null || !["https:", "http:", "mailto:"].includes(to.protocol) || opened.length >= OPENED_OUTSIDE.most) return;
      opened.push(now);
      void shell.openExternal(to.href);
    };
    const handleUntrustedOrOutside = (url: string) => {
      const showing = this.#window !== null && !this.#window.isDestroyed() && this.#window.isVisible() && !this.#window.isMinimized();
      if (showing && id === this.#selected && this.#inService.has(id) && isListedService(url)) void this.#askToShowService(id, url);
      else outside(url);
    };
    view.setBackgroundColor(backgroundColour());
    view.setVisible(false);
    contents.on("will-navigate", (event) => {
      if (isTrustedService(event.url)) return;
      event.preventDefault();
      handleUntrustedOrOutside(event.url);
    });
    contents.on("will-redirect", (event) => {
      if (!event.isMainFrame || isTrustedService(event.url)) return;
      event.preventDefault();
      handleUntrustedOrOutside(event.url);
    });
    contents.setWindowOpenHandler(({ url }) => {
      // A service's page that opens another opens it in its place once its origin is trusted.
      if (isTrustedService(url)) void contents.loadURL(url);
      else handleUntrustedOrOutside(url);
      return { action: "deny" };
    });
    contents.on("will-attach-webview", (event) => event.preventDefault());
    // A service's page can't keep itself open: going back to the chat, or on to another service, leaves it without asking.
    contents.on("will-prevent-unload", (event) => event.preventDefault());
    contents.on("context-menu", (_event, params) => contextMenuOf(contents, params)?.popup());
    contents.on("render-process-gone", (_event, { reason }) => {
      if (reason !== "clean-exit") contents.reload();
    });
    contents.on("page-title-updated", () => this.#title());
    contents.on("did-navigate", () => this.#drawBar());
    contents.on("did-fail-load", (_event, _code, _description, _url, isMainFrame) => {
      if (isMainFrame) this.#drawBar();
    });
    contents.once("destroyed", () => {
      if (this.#servicePages.get(id) !== view) return;
      this.#servicePages.delete(id);
      if (this.#inService.delete(id)) this.#arrange();
    });
    this.#servicePages.set(id, view);
    window.contentView.addChildView(view);
    return view;
  }

  /** Closes the page of the services of the site with `id`, if it has one, and settles once it has gone. */
  #closeService(id: string): Promise<void> {
    const view = this.#servicePages.get(id);
    this.#servicePages.delete(id);
    this.#inService.delete(id);
    if (view === undefined) return Promise.resolve();
    if (this.#window !== null && !this.#window.isDestroyed()) this.#window.contentView.removeChildView(view);
    const gone = new Promise<void>((resolve) => view.webContents.once("destroyed", () => resolve()));
    view.webContents.close();
    return gone;
  }

  /** Opens the bar over a service's page, unless it's open: a page of the app's own that can do nothing but say what's chosen. */
  #openBar(): void {
    if (this.#bar !== null || this.#window === null) return;
    const bar = new WebContentsView({ webPreferences: { preload: BAR_PRELOAD, sandbox: true, contextIsolation: true, nodeIntegration: false, session: stripSession() } });
    bar.setBackgroundColor(backgroundColour());
    bar.webContents.on("will-navigate", (event) => event.preventDefault());
    bar.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    bar.webContents.on("render-process-gone", (_event, { reason }) => {
      if (reason !== "clean-exit") bar.webContents.reload();
    });
    this.#window.contentView.addChildView(bar);
    this.#bar = bar;
    void bar.webContents.loadURL(BAR);
  }

  /** Tells the bar the services of the site whose tab is chosen, which of them is showing, and at what host. */
  #drawBar(): void {
    const [bar, site] = [this.#bar?.webContents, this.#selectedSite()];
    const page = site === undefined ? undefined : this.#servicePages.get(site.id)?.webContents;
    if (bar === undefined || bar.isDestroyed() || site === undefined || page === undefined || !this.#inService.has(site.id)) return;
    const services = this.#services.get(site.id) ?? [];
    const [at, showing] = [URL.parse(page.getURL()), serviceAt(services, page.getURL())];
    const drawn: Bar = {
      site: site.name,
      services: services.map((service) => ({ label: service.label, ready: service.href !== null, showing: service === showing })),
      host: at?.host ?? "",
    };
    bar.send(SERVICES, drawn);
  }

  #isBar(event: IpcMainEvent): boolean {
    return this.#bar !== null && event.sender === this.#bar.webContents && event.senderFrame?.url === BAR;
  }

  #isStrip(event: IpcMainEvent): boolean {
    return this.#strip !== null && event.sender === this.#strip.webContents && event.senderFrame?.url === STRIP;
  }

  #idOf(contents: WebContents): string | undefined {
    return [...this.#views].find(([, view]) => view.webContents === contents)?.[0];
  }

  #selectedSite(): Site | undefined {
    return this.#selected === null ? undefined : this.#sites.find(this.#selected);
  }

  #addressOf(id: string): string {
    return this.#sites.find(id)?.address ?? "";
  }

  #changed(): void {
    for (const listener of this.#listeners) listener();
  }
}

/** How often a site's page may close itself and be opened again: this many times within this long. */
const SELF_CLOSING = { most: 3, within: 60_000 };

/** The most of a site's name a tab is given, which shows less. */
const LONGEST_LABEL = 80;

/** `label` without the space around it, cut to what a tab is given. */
const shortened = (label: string) => [...label.trim()].slice(0, LONGEST_LABEL).join("");

const backgroundColour = () => (nativeTheme.shouldUseDarkColors ? "#171717" : "#ffffff");

const serviceSessions = new Map<string, Session>();

/**
 * The session of the services of the site with `id`: kept on disk, as the site's own is, for a sign-in
 * there to last, apart from the site's and every other site's, and given nothing a page must ask for.
 */
function serviceSessionOf(id: string): Session {
  let services = serviceSessions.get(id);
  if (services === undefined) {
    services = session.fromPartition(servicesPartitionOf(id));
    // Nothing is saved from a service's page: it opens in the person's browser, from the bar, for that.
    services.on("will-download", (event) => event.preventDefault());
    services.setPermissionRequestHandler((_contents, _permission, grant) => grant(false));
    services.setPermissionCheckHandler(() => false);
    services.setDevicePermissionHandler(() => false);
    serviceSessions.set(id, services);
  }
  return services;
}

let strips: Session | undefined;

/** The strip's own session, apart from every site's, which loads the strip's page and nothing else, and keeps nothing. */
function stripSession(): Session {
  if (strips === undefined) {
    strips = session.fromPartition("tab-strip");
    servePages(strips, ["tab-strip", "service-bar"]);
    strips.setPermissionRequestHandler((_contents, _permission, grant) => grant(false));
    strips.setPermissionCheckHandler(() => false);
  }
  return strips;
}
