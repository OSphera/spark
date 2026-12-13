import type { Session } from "electron";
import { isSecure } from "./site-address.ts";

// Spark: a site's other services, such as its community's calendar or wiki, which a Spark site's
// administrators may list for its rail's Services button (OSphera/spark#32), and which the one window opens
// in itself, under the site's tab, in place of the person's browser (one-window.ts). The app asks the site
// for them, as the site's own page does, with the sign-in the site's session keeps, and takes nothing the
// page says of them. A site that lists none, or isn't a Spark that can, has none.

/** One of a site's services, as the app shows it. */
export interface SiteService {
  /** What it's called, as plain text. */
  label: string;
  /** Where it is, or null for one that's coming soon, which isn't anywhere yet. */
  href: string | null;
}

/** The most services the app takes from a site, as many as a Spark site lists, and the longest name and address of one. */
const MOST = { services: 12, label: 40, address: 500, host: 253 };

/** Characters a name can't have: control characters, those that format text without showing, and two letters that show as blanks. */
const UNSEEN = /[\p{Cc}\p{Cf}\u3164\u2800]/u;

/** How long a site has to say what its services are, and the most of its answer the app reads. */
const PATIENCE_MS = 10_000;
const MOST_BYTES = 4 * 1024 * 1024;

/**
 * The services in `sidebar`, what the site at `site`, an origin, answers a signed-in person's
 * `/api/sidebar` with: those with a name that shows, each ready one at an address the app opens, https or
 * this computer's own, with no name or password in it, and elsewhere than the site itself, whose own
 * pages its window shows already. Anything else in the list is left out, and anything else it might be is none.
 */
export function servicesOf(sidebar: unknown, site: string): SiteService[] {
  const listed = (sidebar as { services?: { services?: unknown } } | null)?.services?.services;
  if (!Array.isArray(listed)) return [];
  return listed.slice(0, MOST.services).flatMap((service): SiteService[] => {
    if (typeof service !== "object" || service === null) return [];
    const { label, href, status } = service as Record<string, unknown>;
    if (typeof label !== "string" || label.trim() === "" || label.length > MOST.label || UNSEEN.test(label)) return [];
    if (status === "soon") return [{ label: label.trim(), href: null }];
    const address = typeof href === "string" && href.length <= MOST.address ? URL.parse(href) : null;
    if (status !== "ready" || address === null || !isSecure(address) || address.hostname.length > MOST.host || address.username !== "" || address.password !== "" || address.origin === site) return [];
    return [{ label: label.trim(), href: address.href }];
  });
}

/** The service among `services` that `url` is a page of: the first ready one at the same HTTP(S) origin with no credentials. */
export function serviceAt(services: readonly SiteService[], url: string): (SiteService & { href: string }) | undefined {
  const to = URL.parse(url);
  if (to === null || (to.protocol !== "https:" && to.protocol !== "http:") || to.username !== "" || to.password !== "") return undefined;
  return services.find((service): service is SiteService & { href: string } => service.href !== null && new URL(service.href).origin === to.origin);
}

/**
 * Asks the site at `site`, an origin, what its services are, through `session`, the site's own, whose
 * sign-in the site knows the person by, waiting no longer than `patience` for its answer. None, where
 * the site doesn't say, the person isn't signed in, or the answer isn't one; null, where the site
 * couldn't be asked or didn't answer in time, which says nothing of what it lists. The site isn't
 * followed elsewhere for it, and however much it sends, the app reads no more than `MOST_BYTES` of it.
 */
export async function fetchServices(session: Session, site: string, patience = PATIENCE_MS): Promise<SiteService[] | null> {
  try {
    const response = await session.fetch(new URL("/api/sidebar", site).href, {
      headers: { Accept: "application/json" },
      credentials: "include",
      redirect: "error",
      signal: AbortSignal.timeout(patience),
    });
    if (!response.ok || response.body === null) return [];
    const chunks: Uint8Array[] = [];
    let bytes = 0;
    for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
      bytes += chunk.length;
      if (bytes > MOST_BYTES) return [];
      chunks.push(chunk);
    }
    return servicesOf(JSON.parse(Buffer.concat(chunks).toString()) as unknown, site);
  } catch {
    return null;
  }
}
