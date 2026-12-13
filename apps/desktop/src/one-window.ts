import { app, BaseWindow, BrowserWindow, ipcMain, nativeTheme, session, WebContentsView, type IpcMainEvent, type Session, type WebContents } from "electron";
import path from "node:path";
import type { AppSettings } from "./app-settings.ts";
import { pageAddress, servePages } from "./app-pages.ts";
import { labelOf } from "./menu.ts";
import { checkSite } from "./site-check.ts";
import { fetchFollowing } from "./site-fetch.ts";
import { sessionOf } from "./site-session.ts";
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
  }

  show(site: Site, path?: string): void {
    const window = this.#frame();
    const open = this.#views.get(site.id);
    if (open === undefined) this.#closedItself.delete(site.id);
    const view = open ?? this.#open(site, path);
    if (open !== undefined && path !== undefined) openPage(open.webContents, site.address, path);
    this.#select(site.id);
    if (window.isMinimized()) window.restore();
    window.show();
    window.focus();
    view.webContents.focus();
  }

  start(site: Site): void {
    this.#frame();
    if (!this.#views.has(site.id)) this.#open(site);
  }

  async close(id: string): Promise<void> {
    this.#guard.close(id);
    const view = this.#views.get(id);
    if (view === undefined) return;
    this.#forget(id);
    this.#window?.contentView.removeChildView(view);
    // A view's page closes a moment after it's asked to, and the site's session is forgotten only once it has.
    const gone = new Promise<void>((resolve) => view.webContents.once("destroyed", () => resolve()));
    view.webContents.close();
    // Another site's tab shows in its place, or the window goes out of sight with its last site.
    const next = this.#sites.list().find((site) => this.#views.has(site.id));
    if (this.#selected === id) this.#select(next?.id ?? null);
    // With its last site gone the window goes too, as a site's own does, to open again with the next added.
    if (next === undefined) this.#window?.destroy();
    this.#changed();
    // Or once it's had long enough to, so a page that won't go can't keep its site's session from being forgotten.
    await Promise.race([gone, new Promise((resolve) => setTimeout(resolve, 2_000))]);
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
    return this.#views.get(this.#selected)?.webContents;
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
      // The keys go to the site's page, not to the strip, whichever was clicked last.
      this.#selectedView()?.webContents.focus();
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
      // A window doesn't close its pages with it: the strip's goes here, the sites' as they're asked to.
      if (this.#strip !== null && !this.#strip.webContents.isDestroyed()) this.#strip.webContents.close();
      this.#window = null;
      this.#strip = null;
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
    // and the window shown, so the question is asked over the page it's about. Heard first, ahead of the guard.
    contents.on("will-prevent-unload", () => {
      if (this.#selected !== site.id && this.#views.get(site.id) === view) this.#select(site.id);
      if (this.#window !== null && !this.#window.isDestroyed() && !isShowing(this.#window)) this.#window.show();
    });
    this.#guard.guard(contents, site.id, () => this.#stay());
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
    for (const [site, view] of this.#views) view.setVisible(site === id);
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
  }

  /** Titles the window by the page showing and its site, as a site's own window is. */
  #title(): void {
    const [site, view] = [this.#selectedSite(), this.#selectedView()];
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

  #isStrip(event: IpcMainEvent): boolean {
    return this.#strip !== null && event.sender === this.#strip.webContents && event.senderFrame?.url === STRIP;
  }

  #idOf(contents: WebContents): string | undefined {
    return [...this.#views].find(([, view]) => view.webContents === contents)?.[0];
  }

  #selectedSite(): Site | undefined {
    return this.#selected === null ? undefined : this.#sites.find(this.#selected);
  }

  #selectedView(): WebContentsView | undefined {
    return this.#selected === null ? undefined : this.#views.get(this.#selected);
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

let strips: Session | undefined;

/** The strip's own session, apart from every site's, which loads the strip's page and nothing else, and keeps nothing. */
function stripSession(): Session {
  if (strips === undefined) {
    strips = session.fromPartition("tab-strip");
    servePages(strips, ["tab-strip"]);
    strips.setPermissionRequestHandler((_contents, _permission, grant) => grant(false));
    strips.setPermissionCheckHandler(() => false);
  }
  return strips;
}
