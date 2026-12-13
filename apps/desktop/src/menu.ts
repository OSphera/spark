import { BrowserWindow, Menu, shell, type BaseWindow, type MenuItemConstructorOptions, type WebContents } from "electron";
import type { Site } from "./sites.ts";

/** What the app's menus do that's its own. */
export interface MenuActions {
  addSite(): void;
  showSite(site: Site): void;
  removeSite(site: Site): void;
  /** Spark: whether every site shows in one window, which View's One Window for All Sites checks, where there's the choice. */
  oneWindow?: boolean;
  /** Spark: shows every site in one window, or each in its own, as View's One Window for All Sites asks. */
  setOneWindow?(one: boolean): void;
  /** Spark: the page in front where it isn't its window's own, as in the one window, for Reload, Back and Forward to act on. */
  page?(): WebContents | undefined;
}

const HELP = "https://github.com/OSphera/spark/tree/main/apps/desktop#readme";

const isMac = process.platform === "darwin";

/**
 * The app's menus: a desktop app's own, for a browser's Reload, zoom, Back and Forward, and Sites, which
 * lists `sites` with ⌘1 to ⌘9, or Ctrl, `shown` being the one whose window is in front.
 */
export function applicationMenu(sites: readonly Site[], shown: Site | undefined, actions: MenuActions): Menu {
  const template: MenuItemConstructorOptions[] = [
    ...(isMac ? [{ role: "appMenu" as const }] : []),
    { label: "File", submenu: [{ role: "close" }, ...(isMac ? [] : [{ type: "separator" as const }, { role: "quit" as const }])] },
    { role: "editMenu" },
    {
      label: "View",
      submenu: [
        // Spark: the one window's own Reload and Developer Tools act on the page showing in it, which the roles can't find.
        ...(actions.page ? pageItems(actions.page) : [{ role: "reload" as const }, { role: "forceReload" as const }, { role: "toggleDevTools" as const }]),
        { type: "separator" },
        { role: "resetZoom" },
        { role: "zoomIn" },
        { role: "zoomOut" },
        { type: "separator" },
        { role: "togglefullscreen" },
        ...(actions.setOneWindow ? oneWindowItems(actions.oneWindow === true, actions.setOneWindow) : []),
      ],
    },
    {
      label: "History",
      submenu: [
        { label: "Back", accelerator: isMac ? "Cmd+[" : "Alt+Left", click: (_item, window) => goBack(window, actions.page?.()) },
        { label: "Forward", accelerator: isMac ? "Cmd+]" : "Alt+Right", click: (_item, window) => goForward(window, actions.page?.()) },
      ],
    },
    {
      label: "Sites",
      submenu: [
        ...sites.map((site, index): MenuItemConstructorOptions => ({
          label: labelOf(site, sites),
          type: "checkbox",
          checked: site.id === shown?.id,
          accelerator: index < 9 ? `CmdOrCtrl+${index + 1}` : undefined,
          click: () => actions.showSite(site),
        })),
        ...(sites.length > 0 ? [{ type: "separator" as const }] : []),
        { label: "Add Site…", click: () => actions.addSite() },
        { label: shown ? `Remove ${labelOf(shown, sites)}…` : "Remove Site…", enabled: shown !== undefined, click: () => shown && actions.removeSite(shown) },
      ],
    },
    { role: "windowMenu" },
    { role: "help", submenu: [{ label: "Spark Desktop Help", click: () => void shell.openExternal(HELP) }] },
  ];
  return Menu.buildFromTemplate(template);
}

/** `site`'s name, with its address where another of `sites` has the same name. */
export function labelOf(site: Site, sites: readonly Site[]): string {
  const named = sites.filter(({ name }) => name === site.name);
  return named.length > 1 ? `${site.name} (${new URL(site.address).host})` : site.name;
}

const historyOf = (window: BaseWindow | undefined, page?: WebContents) => (page ?? (window instanceof BrowserWindow ? window.webContents : null))?.navigationHistory ?? null;

/** Goes back a page in `window`, or in `page` where the page in front isn't its window's own, where it can. */
function goBack(window: BaseWindow | undefined, page?: WebContents): void {
  const history = historyOf(window, page);
  if (history?.canGoBack()) history.goBack();
}

/** Goes forward a page in `window`, or in `page`, where it can. */
function goForward(window: BaseWindow | undefined, page?: WebContents): void {
  const history = historyOf(window, page);
  if (history?.canGoForward()) history.goForward();
}

/**
 * Spark: Reload, Force Reload and Toggle Developer Tools for the page `page` gives, or else the window's
 * own, as a window a site's page opened has, with the keys the roles they stand in for have.
 */
function pageItems(page: () => WebContents | undefined): MenuItemConstructorOptions[] {
  const of = (window: BaseWindow | undefined) => page() ?? (window instanceof BrowserWindow ? window.webContents : undefined);
  return [
    { label: "Reload", accelerator: "CmdOrCtrl+R", click: (_item, window) => of(window)?.reload() },
    { label: "Force Reload", accelerator: "Shift+CmdOrCtrl+R", click: (_item, window) => of(window)?.reloadIgnoringCache() },
    { label: "Toggle Developer Tools", accelerator: isMac ? "Alt+Cmd+I" : "Ctrl+Shift+I", click: (_item, window) => of(window)?.toggleDevTools() },
  ];
}

/** Spark: the choice of one window for every site, a tab each, or a window for each. */
function oneWindowItems(one: boolean, set: (one: boolean) => void): MenuItemConstructorOptions[] {
  return [{ type: "separator" }, { label: "One Window for All Sites", type: "checkbox", checked: one, click: () => set(!one) }];
}
