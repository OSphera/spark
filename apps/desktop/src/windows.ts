import { BrowserWindow, type IpcMainEvent, type WebContents } from "electron";
import type { SiteWindows } from "./site-window.ts";
import type { Site } from "./sites.ts";

// Spark: what the app asks of its sites' windows, whichever way it shows them: each site in a window of
// its own, as Ember's app has them (site-window.ts), or every site in one window, with a tab each
// (one-window.ts).

/** The sites' windows, as the app's start, menus, notifications and tray use them. */
export interface Windows {
  /** Brings the site to the front, opening it if it isn't open, at its page at `path` where one's given. */
  show(site: Site, path?: string): void;
  /** Opens the site out of sight, unless it's open, for its pages to notify and count what's unread. */
  start(site: Site): void;
  /** Closes what's open of the site with `id`, asking its pages nothing, and settles once its pages have gone. */
  close(id: string): Promise<void>;
  /** The site whose own page sent `event`, or undefined for any other page. */
  siteOfSender(event: IpcMainEvent): Site | undefined;
  /** The site in front, which the Sites menu checks and removes. */
  shown(): Site | undefined;
  /** The site that was in front last, unless it's been removed since. */
  lastShown(): Site | undefined;
  /** Whether anything of the app's is showing but the site with `id`. */
  anyShowingBut(id: string): boolean;
  /** The page the menus' Reload, Back and Forward act on, where it isn't the page of the window in front. */
  page(): WebContents | undefined;
  /** Hears how many conversations `page`, a page of the site with id `site`, says are unread. */
  count(page: WebContents, site: string, count: number): void;
  /** Remembers, as the app quits, what's showing, to show it again as it next starts. */
  quitting(): void;
  /** Calls `listener` whenever what's open or in front changes. */
  onChange(listener: () => void): void;
}

/** A window for each site, as `windows` has them. */
export function windowForEach(windows: SiteWindows): Windows {
  return {
    show: (site, path) => windows.show(site, path),
    start: (site) => windows.start(site),
    // Its windows are destroyed at once.
    close: async (id) => windows.close(id),
    siteOfSender: (event) => windows.siteOfSender(event),
    shown: () => windows.siteOf(BrowserWindow.getFocusedWindow()),
    lastShown: () => windows.lastShown(),
    anyShowingBut: (id) => windows.anyShowingBut(id),
    // The menus' own roles act on the window in front, which is the site's.
    page: () => undefined,
    // The app's icon counts them all; a window of its own shows no count.
    count: () => {},
    quitting: () => windows.quitting(),
    onChange: (listener) => windows.onChange(listener),
  };
}
