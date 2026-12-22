import { SIGN_IN_PATH, workspacePageOf } from "./pages.ts";

// The one other site an administrator lets show this Spark inside a page of its own, such as their
// community's site, in the middle of which its rooms then open. None until one is named: then nobody but
// this Spark itself may. An administrator names it in Domain settings, as its address alone.

/** `GET /api/account/framing` answers which site may show this Spark, and `PUT` sets it, for administrators. */
export const FRAMING_PATH = "/api/account/framing";

/** What `FRAMING_PATH` answers and takes: the site's origin, such as `https://community.example.com`, or null for none. */
export interface Framing {
  site: string | null;
}

export const FRAMING_REFUSED = "Enter the site's address alone, like https://community.example.com.";
export const FRAMING_FORBIDDEN = "Only administrators can choose where this workspace may be shown";

/** The most characters a site's address can have: a host name's 253, with its scheme and port. */
const MAX_SITE_LENGTH = 267;
/** One site, in full and in lower case: it goes into a page's policy as it is, so it can be nothing but an origin. Plain HTTP is for this computer alone, to try it out. */
const SITE = /^(https:\/\/[a-z0-9-]+(?:\.[a-z0-9-]+)+|http:\/\/localhost)(?::([1-9]\d{0,4}))?$/;

/** Whether `value` is one site's origin, as a browser writes it: without the port its scheme goes by anyway. */
export function isFramingSite(value: unknown): value is string {
  const [, site, port] = (typeof value === "string" && value.length <= MAX_SITE_LENGTH && SITE.exec(value)) || [];
  if (site === undefined) return false;
  return port === undefined || (Number(port) <= 65_535 && port !== (site.startsWith("https:") ? "443" : "80"));
}

/** The site a request to change it names, or why it can't be one. */
export function parseFraming(data: unknown): Framing | string {
  const site = data !== null && typeof data === "object" ? (data as { site?: unknown }).site : undefined;
  return site === null || isFramingSite(site) ? { site } : FRAMING_REFUSED;
}

/**
 * Whether the page at `pathname` is one that site may show: home, the rooms and signing in. The pages that
 * change people's accounts or the workspace open by themselves alone.
 */
export function isFramedPage(pathname: string): boolean {
  if (pathname === SIGN_IN_PATH) return true;
  const page = workspacePageOf(pathname)?.page;
  return page === "home" || page === "newest-room" || page === "room";
}
