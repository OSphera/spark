import { isRoomIcon, type RoomIconName } from "./index.ts";

// Community services: links an administrator lists in Community settings to the community's other
// services, such as a calendar, a wiki or a requests board, which members open from the rail's Services
// button. Spark's own, kept apart from Ember's files, and off until an administrator lists one: with
// none, the rail has no Services button. Every signed-in member, but no guest, is given the list with their sidebar,
// and nobody signed out is, so it's never in `/api/bootstrap`.

/** Whether a service is open to use now, as a link, or listed as coming soon, which isn't one. */
export type ServiceStatus = "ready" | "soon";

/** One of the community's services, as the Services menu lists it. */
export interface Service {
  /** What it's called, shown as plain text: 1 to `MAX_SERVICE_LABEL_LENGTH` characters. */
  label: string;
  /** Where it is, an absolute `https:` address, which a ready service always has and one coming soon may. */
  href: string | null;
  status: ServiceStatus;
  /** The icon an administrator chose for it from the icon pickers' catalog, or null for the default. */
  icon: RoomIconName | null;
}

/** What `GET` and `PUT /api/account/services` answer and take, and what the sidebar carries while there are services. */
export interface CommunityServices {
  /** The services, in the order the menu lists them: at most `MAX_SERVICES`. */
  services: Service[];
  /** Where the menu's "Help build these" goes, an absolute `https:` address, or null for no such link. */
  invitation: string | null;
}

/** The most services a community can list. */
export const MAX_SERVICES = 12;

/** The longest a service's name can be. */
export const MAX_SERVICE_LABEL_LENGTH = 40;

/** The longest a service's address, or the invitation's, can be. */
export const MAX_SERVICE_ADDRESS_LENGTH = 500;

/** The longest a host's name can be, as the domain name system has it. */
const MAX_HOST_LENGTH = 253;

/** Characters a name can't have: control characters, and those that format text without showing, as the ones that turn its direction do. */
const UNSEEN = /[\p{Cc}\p{Cf}]/u;

/** No services, as a community starts. */
export const NO_SERVICES: CommunityServices = { services: [], invitation: null };

/** What Community settings say of who sees the list. */
export const SERVICES_SEEN_BY_EVERYONE = "Every signed-in member can see this list, so leave out the names of private groups. Guests who join with just a name don't see it.";

/** Why an address is refused. */
export const SERVICE_ADDRESS_REFUSED = `Addresses must start with https:// and be at most ${MAX_SERVICE_ADDRESS_LENGTH} characters, with no name or password in them`;

/** Why the list is refused. */
export const SERVICES_REFUSED = `Services must be a list of at most ${MAX_SERVICES}`;

/** Why a service's name is refused. */
export const SERVICE_LABEL_REFUSED = `Each service needs a name of 1 to ${MAX_SERVICE_LABEL_LENGTH} characters`;

/** Why a ready service without an address is refused. */
export const SERVICE_HREF_NEEDED = "A ready service needs an address";

/**
 * `value` as an address a service or the invitation may have, as the URL parser writes it, or null:
 * an absolute `https:` URL with a host, no user name or password, no spaces or control characters, and
 * at most `MAX_SERVICE_ADDRESS_LENGTH` characters. So `http:`, `mailto:`, `javascript:` and `data:`
 * addresses are refused, and so are relative ones and those that start `//`.
 */
export function serviceAddress(value: unknown): string | null {
  if (typeof value !== "string" || value.length > MAX_SERVICE_ADDRESS_LENGTH) return null;
  // The parser would quietly drop what's around an address, or inside it, which an address shouldn't have.
  // eslint-disable-next-line no-control-regex
  if (/[\s\u0000-\u001f\u007f]/.test(value) || !/^https:\/\//i.test(value) || !URL.canParse(value)) return null;
  const { protocol, hostname, username, password, href } = new URL(value);
  if (protocol !== "https:" || !hostname || hostname.length > MAX_HOST_LENGTH || username || password) return null;
  return href.length <= MAX_SERVICE_ADDRESS_LENGTH ? href : null;
}

// This package is typed without a platform's library, and every platform it runs on has URL, as apps.ts says.
declare const URL: {
  new (url: string): { readonly protocol: string; readonly hostname: string; readonly username: string; readonly password: string; readonly href: string };
  canParse(url: string): boolean;
};

/** One untrusted service, or why it's refused. */
function parseService(data: unknown): Service | string {
  if (typeof data !== "object" || data === null || Array.isArray(data)) return "Each service must be a JSON object";
  const { label, href, status, icon } = data as Record<string, unknown>;
  if (typeof label !== "string" || !label.trim() || label.trim().length > MAX_SERVICE_LABEL_LENGTH || UNSEEN.test(label)) return SERVICE_LABEL_REFUSED;
  if (status !== "ready" && status !== "soon") return 'Each service\'s status must be "ready" or "soon"';
  const given = href === undefined || href === null || href === "" ? null : href;
  const address = given === null ? null : serviceAddress(given);
  if (given !== null && address === null) return SERVICE_ADDRESS_REFUSED;
  if (status === "ready" && address === null) return SERVICE_HREF_NEEDED;
  if (icon !== undefined && icon !== null && icon !== "" && !isRoomIcon(icon)) return "Each service's icon must be one of the room icons, or none";
  return { label: label.trim(), href: address, status, icon: isRoomIcon(icon) ? icon : null };
}

/** Parses untrusted community services, as Community settings send them, or answers why they're refused. */
export function parseCommunityServices(data: unknown): CommunityServices | string {
  if (typeof data !== "object" || data === null || Array.isArray(data)) return "Expected a JSON object";
  const { services, invitation } = data as Record<string, unknown>;
  if (!Array.isArray(services) || services.length > MAX_SERVICES) return SERVICES_REFUSED;
  const parsed: Service[] = [];
  for (const service of services) {
    const one = parseService(service);
    if (typeof one === "string") return one;
    parsed.push(one);
  }
  const given = invitation === undefined || invitation === null || invitation === "" ? null : invitation;
  const address = given === null ? null : serviceAddress(given);
  if (given !== null && address === null) return SERVICE_ADDRESS_REFUSED;
  return { services: parsed, invitation: address };
}

/**
 * The services kept as JSON text, or none for text that isn't what `parseCommunityServices` takes, so a
 * bad value stored never breaks a page.
 */
export function storedServices(text: string | null): CommunityServices {
  if (text === null) return NO_SERVICES;
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return NO_SERVICES;
  }
  const services = parseCommunityServices(data);
  return typeof services === "string" ? NO_SERVICES : services;
}

/** Whether there's anything for the rail to show: at least one service. */
export const hasServices = (services: CommunityServices | null | undefined): services is CommunityServices => (services?.services.length ?? 0) > 0;
