import { describe, expect, it } from "vitest";
import { serviceAt, servicesOf } from "./site-services.ts";

const SITE = "https://chat.example.com";
const sidebarOf = (...services: unknown[]) => ({ rooms: [], services: { services, invitation: null } });

describe("servicesOf", () => {
  it("takes a site's services, ready ones with their addresses and those coming soon without", () => {
    const sidebar = sidebarOf(
      { label: " Calendar ", href: "https://calendar.example.org/events", status: "ready", icon: null },
      { label: "Wiki", href: null, status: "soon", icon: null },
      { label: "Board", href: "https://board.example.org/", status: "soon", icon: null },
    );
    expect(servicesOf(sidebar, SITE)).toEqual([
      { label: "Calendar", href: "https://calendar.example.org/events" },
      { label: "Wiki", href: null },
      { label: "Board", href: null },
    ]);
  });

  it("has none where the site lists none, or answers anything else", () => {
    for (const sidebar of [null, undefined, "services", 7, {}, { services: null }, { services: { services: "Calendar" } }, { services: [] }]) {
      expect(servicesOf(sidebar, SITE), JSON.stringify(sidebar)).toEqual([]);
    }
  });

  it("leaves out a ready service at an address the app doesn't open, or at the site itself", () => {
    const refused = [
      "http://calendar.example.org/",
      "javascript:alert(1)",
      "data:text/html,hello",
      "file:///etc/passwd",
      "ember-app://pages/add-site.html",
      "//calendar.example.org/",
      "/calendar",
      "https://ada:secret@calendar.example.org/",
      "https://ada@calendar.example.org/",
      `${SITE}/rooms/1`,
      `https://calendar.example.org/${"a".repeat(500)}`,
      "",
      null,
      undefined,
      7,
    ];
    for (const href of refused) expect(servicesOf(sidebarOf({ label: "Calendar", href, status: "ready" }), SITE), String(href)).toEqual([]);
    // This computer's own, where a service runs while it's developed, as a site may.
    expect(servicesOf(sidebarOf({ label: "Calendar", href: "http://localhost:8788/", status: "ready" }), SITE)).toEqual([{ label: "Calendar", href: "http://localhost:8788/" }]);
  });

  it("leaves out a service whose name doesn't show, is too long, or isn't text, and one that's neither ready nor coming soon", () => {
    for (const label of ["", "   ", "​", "Wi‮ki", "a\nb", "x".repeat(41), 7, null]) {
      expect(servicesOf(sidebarOf({ label, status: "soon" }), SITE), JSON.stringify(label)).toEqual([]);
    }
    expect(servicesOf(sidebarOf({ label: "Wiki", href: "https://wiki.example.org/", status: "gone" }, "Wiki", null), SITE)).toEqual([]);
  });

  it("takes no more than a site lists", () => {
    const many = Array.from({ length: 40 }, (_unused, index) => ({ label: `Service ${index}`, status: "soon" }));
    expect(servicesOf(sidebarOf(...many), SITE)).toHaveLength(12);
  });
});

describe("serviceAt", () => {
  const services = servicesOf(
    sidebarOf({ label: "Calendar", href: "https://commons.example.org/calendar/events", status: "ready" }, { label: "Pages", href: "https://commons.example.org/pages", status: "ready" }, { label: "Wiki", status: "soon" }),
    SITE,
  );

  it("finds the service a page is of by its origin, the first where several share one", () => {
    expect(serviceAt(services, "https://commons.example.org/calendar/events/12")?.label).toBe("Calendar");
    expect(serviceAt(services, "https://commons.example.org/")?.label).toBe("Calendar");
  });

  it("finds none for a page elsewhere, blob/credentialed URLs, or for no address", () => {
    expect(serviceAt(services, "https://commons.example.org.evil.example/calendar")).toBeUndefined();
    expect(serviceAt(services, "http://commons.example.org/calendar")).toBeUndefined();
    expect(serviceAt(services, "blob:https://commons.example.org/1234-5678")).toBeUndefined();
    expect(serviceAt(services, "https://ada:secret@commons.example.org/calendar")).toBeUndefined();
    expect(serviceAt(services, "https://example.org/")).toBeUndefined();
    expect(serviceAt(services, "not an address")).toBeUndefined();
    expect(serviceAt([], "https://commons.example.org/")).toBeUndefined();
  });
});
