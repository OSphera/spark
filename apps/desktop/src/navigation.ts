import { isSecure } from "./site-address.ts";

// Where a site's window may go. It stays on the site, as a browser tab would for a site that's an app,
// and opens anything elsewhere outside the app: web pages in the person's browser, and email addresses
// in their email app. The one way off the site is the site's own move to another address, which the
// window follows. (Ember's app also passed through a site's Memberful site or single sign-on provider.
// Spark has no Memberful, and its app doesn't pass through a single sign-on provider yet, so signing
// in with one opens in the browser.)

/** Where the site's window goes for an address: to it, outside the app, or nowhere. */
export type Destination = "window" | "outside" | "nowhere";

/** The schemes the app opens outside itself. */
const OUTSIDE = new Set(["http:", "https:", "mailto:"]);

/** Where a window of the site at `site`, an origin, goes for `url`: its window opens the site's own pages. */
export function destinationOf(url: string, site: string): Destination {
  const to = URL.parse(url);
  if (to === null) return "nowhere";
  if (to.origin === site) return "window";
  return OUTSIDE.has(to.protocol) ? "outside" : "nowhere";
}

/**
 * Whether going from the page at `from` to `to` is the site moving to its custom domain, as its pages do
 * once an administrator gives it one: the same page, at another address. Asking the site says for sure.
 */
export function mayBeMoving(from: string, to: string): boolean {
  const [leaving, arriving] = [URL.parse(from), URL.parse(to)];
  return leaving !== null && arriving !== null && isSecure(arriving) && leaving.origin !== arriving.origin && leaving.pathname === arriving.pathname;
}
