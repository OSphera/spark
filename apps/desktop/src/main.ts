import { app, BaseWindow, dialog, ipcMain, Menu } from "electron";
import path from "node:path";
import type { AddSiteOutcome } from "./add-site-bridge.ts";
import { AddSiteWindow } from "./add-site-window.ts";
import { AppBadge } from "./app-badge.ts";
import { AppSettings, windowsModeOf } from "./app-settings.ts";
import { registerPagesScheme } from "./app-pages.ts";
import { applicationMenu } from "./menu.ts";
import { OneWindow } from "./one-window.ts";
import { siteAddressOf } from "./site-address.ts";
import { countOf, notificationOf, NOTIFY, SET_BADGE } from "./site-bridge.ts";
import { checkSite } from "./site-check.ts";
import { fetchFollowing } from "./site-fetch.ts";
import { SiteNotifications } from "./site-notifications.ts";
import { forgetSession, stillForgetting } from "./site-session.ts";
import { isShowing, SiteWindows } from "./site-window.ts";
import { Sites, type Site } from "./sites.ts";
import { AppTray } from "./tray.ts";
import { windowForEach, type Windows } from "./windows.ts";

// Ember's desktop app: a window for each Ember site added to it, opening the site's own Ember, as a
// browser tab would, with what a tab can't have: a place in the Dock or taskbar, its notifications and
// unread count while the app runs, closed windows and all, menus, and windows of its own.

// The app's tests keep its sites in a folder of their own.
if (process.env.EMBER_DESKTOP_USER_DATA) app.setPath("userData", process.env.EMBER_DESKTOP_USER_DATA);

// Windows shows the app's notifications as those of the app its installer's shortcut names by the app's id
// (electron-builder.yml's appId), or of Electron itself while it runs from this folder.
if (process.platform === "win32") app.setAppUserModelId(app.isPackaged ? "io.github.osphera.spark" : process.execPath);

registerPagesScheme();

// One copy of the app runs at a time: opening it again brings the one running to the front.
if (app.requestSingleInstanceLock()) void app.whenReady().then(start);
else app.quit();

function start(): void {
  const sites = new Sites(path.join(app.getPath("userData"), "sites.json"));
  const addSiteWindow = new AddSiteWindow(addSite);
  // Spark: every site in one window, a tab each, or each in a window of its own, as the person chose in View.
  const settings = new AppSettings(path.join(app.getPath("userData"), "settings.json"));
  const oneWindow = windowsModeOf(settings.get().windows, process.env.SPARK_DESKTOP_WINDOWS, sites.list().length > 0) === "one";
  // Kept from the first start, so that someone who starts with one window, having no sites yet, still has it once they've added some.
  if (settings.get().windows === undefined) settings.update({ windows: oneWindow ? "one" : "each" });
  const windows: Windows = oneWindow ? new OneWindow(sites, settings, { addSite: () => addSiteWindow.show() }) : windowForEach(new SiteWindows(sites));
  const notifications = new SiteNotifications((id, path) => {
    const site = sites.find(id);
    if (site) windows.show(site, path);
  });
  const badge = new AppBadge();
  // A Mac's app keeps running in the Dock instead.
  const tray = process.platform === "darwin" ? null : new AppTray({ showApp, showSite: (site) => windows.show(site), addSite: () => addSiteWindow.show() });

  // What a site's own pages hand the app through their preload, and nothing from any other page.
  ipcMain.on(NOTIFY, (event, value: unknown) => {
    const [site, notification] = [windows.siteOfSender(event), notificationOf(value)];
    if (site && notification) notifications.show(site, notification, sites.list().length > 1);
  });
  ipcMain.on(SET_BADGE, (event, value: unknown) => {
    const [site, count] = [windows.siteOfSender(event), countOf(value)];
    if (site && count !== null) {
      badge.count(event.sender, site.id, count);
      windows.count(event.sender, site.id, count);
    }
  });

  /** Adds the site at the address typed, unless it's been added already, and opens its window. */
  async function addSite(typed: string): Promise<AddSiteOutcome> {
    const address = siteAddressOf(typed);
    if (address === null) return { problem: "address" };
    const checked = await checkSite(address, fetchFollowing);
    if (typeof checked === "string") return { problem: checked };
    windows.show(sites.at(checked.address) ?? sites.add(checked.address, checked.name));
    return { added: true };
  }

  async function removeSite(site: Site): Promise<void> {
    const { response } = await dialog.showMessageBox({
      type: "question",
      message: `Remove ${site.name}?`,
      detail: `The app forgets ${new URL(site.address).host} and your sign-in there. You can add it again.`,
      buttons: ["Remove", "Cancel"],
      defaultId: 0,
      cancelId: 1,
    });
    if (response !== 0) return;
    sites.remove(site.id);
    // Where the site's windows are the only ones showing, another site's shows before they close, or Add
    // Site once there's none, rather than the app being left out of sight, or quitting.
    if (!windows.anyShowingBut(site.id)) showSite(sites.list()[0]);
    // Closed first, so that the site's pages can't keep anything in its session as it's forgotten.
    await windows.close(site.id);
    await forgetSession(site.id);
  }

  /**
   * Opens every site's window, for each to notify, showing those that were showing as the app last quit,
   * or the first site's, or Add Site while there's none.
   */
  function startSites(): void {
    const listed = sites.list();
    const shown = listed.some((site) => site.open) ? listed.filter((site) => site.open) : listed.slice(0, 1);
    if (shown.length === 0) addSiteWindow.show();
    for (const site of listed) {
      if (shown.includes(site)) windows.show(site);
      else windows.start(site);
    }
  }

  /** Shows `site`'s window, or Add Site while there's no site. */
  function showSite(site: Site | undefined): void {
    if (site) windows.show(site);
    else addSiteWindow.show();
  }

  /** Brings the app to the front: the window in front last, where any's showing, or else the window of the site that was. */
  function showApp(): void {
    // Spark: BaseWindow's, which the one window is, as every BrowserWindow is too.
    const focused = BaseWindow.getFocusedWindow();
    const window = focused !== null && isShowing(focused) ? focused : BaseWindow.getAllWindows().find(isShowing);
    if (window === undefined) return showSite(windows.lastShown() ?? sites.list()[0]);
    if (window.isMinimized()) window.restore();
    window.focus();
  }

  /** Spark: keeps the choice of one window or a window each, and starts the app again to show its sites that way. */
  function setOneWindow(one: boolean): void {
    settings.update({ windows: one ? "one" : "each" });
    showMenu();
    changingWindows = true;
    app.quit();
  }

  /** Whether the app is quitting to start again with its sites shown the other way, which it does only once the quit is sure. */
  let changingWindows = false;
  // A page with changes it hasn't saved may keep the app running, so the choice then waits for its next start;
  // check after the guard's synchronous askToLeave listener so choosing "Leave" still relaunches.
  app.on("web-contents-created", (_event, contents) =>
    contents.on("will-prevent-unload", (event) => {
      queueMicrotask(() => {
        if (!event.defaultPrevented) changingWindows = false;
      });
    }),
  );

  const showMenu = () => {
    const actions = { addSite: () => addSiteWindow.show(), showSite: (site: Site) => windows.show(site), removeSite: (site: Site) => void removeSite(site), oneWindow: (settings.get().windows ?? (oneWindow ? "one" : "each")) === "one", setOneWindow, page: oneWindow ? () => windows.page() : undefined };
    Menu.setApplicationMenu(applicationMenu(sites.list(), windows.shown(), actions));
  };
  sites.onChange(showMenu);
  windows.onChange(showMenu);
  if (tray) {
    tray.list(sites.list());
    sites.onChange(() => tray.list(sites.list()));
  }
  app.on("browser-window-focus", showMenu);
  showMenu();

  app.setAboutPanelOptions({ applicationName: "Spark", applicationVersion: app.getVersion(), copyright: "Copyright © 2026 NYLLON LLC" });
  app.on("second-instance", showApp);
  // As a Mac's Dock icon is clicked, or the app opened again.
  app.on("activate", (_event, hasVisibleWindows) => {
    if (!hasVisibleWindows) showApp();
  });
  app.on("before-quit", () => windows.quitting());
  app.on("will-quit", (event) => {
    // A site just removed is forgotten before the app quits, rather than left half forgotten.
    const forgetting = stillForgetting();
    if (forgetting === null) {
      // Spark: started again as it quits, to show its sites the other way, as View's choice asked.
      if (changingWindows) app.relaunch();
      return;
    }
    event.preventDefault();
    void forgetting.then(() => app.quit());
  });
  // Once every window has closed, as Add Site's does where there's no site, on Windows and Linux.
  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit();
  });
  startSites();
}
