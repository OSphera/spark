import { describe, expect, it } from "vitest";
import {
  hasServices,
  MAX_SERVICES,
  NO_SERVICES,
  parseCommunityServices,
  SERVICE_ADDRESS_REFUSED,
  SERVICE_HREF_NEEDED,
  SERVICE_LABEL_REFUSED,
  serviceAddress,
  SERVICES_REFUSED,
  storedServices,
} from "./services.ts";

const ready = (label: string, href = "https://calendar.example.com/") => ({ label, href, status: "ready" });

describe("community services", () => {
  it("take only absolute https addresses, as the URL parser writes them", () => {
    expect(serviceAddress("https://calendar.example.com")).toBe("https://calendar.example.com/");
    expect(serviceAddress("https://wiki.example.org/path?q=1#top")).toBe("https://wiki.example.org/path?q=1#top");
    expect(serviceAddress("HTTPS://Example.com/x")).toBe("https://example.com/x");
    for (const refused of [
      "http://example.com",
      "//example.com",
      "/calendar",
      "calendar",
      "example.com",
      "mailto:someone@example.com",
      "javascript:alert(1)",
      "data:text/html,<b>hi</b>",
      "https://user:secret@example.com",
      "https://user@example.com",
      " https://example.com",
      "https://example.com/a b",
      "https://exa\nmple.com",
      "https://",
      "",
      `https://example.com/${"x".repeat(500)}`,
      42,
      null,
    ]) {
      expect(serviceAddress(refused), String(refused)).toBeNull();
    }
  });

  it("parse ready and coming-soon services, in order, with the invitation", () => {
    expect(
      parseCommunityServices({
        services: [ready("  Calendar "), { label: "Wiki", status: "soon" }, { label: "Requests", status: "soon", href: "https://requests.example.com", icon: "calendar" }],
        invitation: "https://example.com/help",
        extra: "ignored",
      }),
    ).toEqual({
      services: [
        { label: "Calendar", href: "https://calendar.example.com/", status: "ready", icon: null },
        { label: "Wiki", href: null, status: "soon", icon: null },
        { label: "Requests", href: "https://requests.example.com/", status: "soon", icon: "calendar" },
      ],
      invitation: "https://example.com/help",
    });
    expect(parseCommunityServices({ services: [] })).toEqual(NO_SERVICES);
    expect(parseCommunityServices({ services: [], invitation: "" })).toEqual(NO_SERVICES);
  });

  it("refuse a ready service without an address, and any bad address", () => {
    expect(parseCommunityServices({ services: [{ label: "Calendar", status: "ready" }] })).toBe(SERVICE_HREF_NEEDED);
    expect(parseCommunityServices({ services: [ready("Calendar", "http://example.com")] })).toBe(SERVICE_ADDRESS_REFUSED);
    expect(parseCommunityServices({ services: [{ label: "Wiki", status: "soon", href: "javascript:alert(1)" }] })).toBe(SERVICE_ADDRESS_REFUSED);
    expect(parseCommunityServices({ services: [], invitation: "mailto:someone@example.com" })).toBe(SERVICE_ADDRESS_REFUSED);
  });

  it("refuse names that are blank or too long, statuses and icons not their own, and too many", () => {
    expect(parseCommunityServices({ services: [ready("   ")] })).toBe(SERVICE_LABEL_REFUSED);
    expect(parseCommunityServices({ services: [ready("x".repeat(41))] })).toBe(SERVICE_LABEL_REFUSED);
    expect(parseCommunityServices({ services: [ready("x".repeat(40))] })).not.toBeTypeOf("string");
    expect(parseCommunityServices({ services: [{ ...ready("Calendar"), status: "live" }] })).toBeTypeOf("string");
    expect(parseCommunityServices({ services: [{ ...ready("Calendar"), icon: "not-an-icon" }] })).toBeTypeOf("string");
    expect(parseCommunityServices({ services: Array.from({ length: MAX_SERVICES }, (_, n) => ready(`S${n}`)) })).not.toBeTypeOf("string");
    expect(parseCommunityServices({ services: Array.from({ length: MAX_SERVICES + 1 }, (_, n) => ready(`S${n}`)) })).toBe(SERVICES_REFUSED);
    for (const data of [null, [], "services", { services: "Calendar" }, { services: [null] }]) expect(parseCommunityServices(data)).toBeTypeOf("string");
  });

  it("read anything stored that isn't a good list as none", () => {
    expect(storedServices(null)).toEqual(NO_SERVICES);
    expect(storedServices("not json")).toEqual(NO_SERVICES);
    expect(storedServices(JSON.stringify({ services: [ready("Calendar", "javascript:alert(1)")] }))).toEqual(NO_SERVICES);
    expect(storedServices(JSON.stringify({ services: [ready("Calendar")], invitation: null }))).toEqual({
      services: [{ label: "Calendar", href: "https://calendar.example.com/", status: "ready", icon: null }],
      invitation: null,
    });
  });

  it("have something for the rail only with a service", () => {
    expect(hasServices(undefined)).toBe(false);
    expect(hasServices({ services: [], invitation: "https://example.com/" })).toBe(false);
    expect(hasServices({ services: [{ label: "Wiki", href: null, status: "soon", icon: null }], invitation: null })).toBe(true);
  });
});
