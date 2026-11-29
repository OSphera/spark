import { describe, expect, it } from "vitest";
import { destinationOf, mayBeMoving } from "./navigation.ts";

const SITE = "https://chat.example.com";

describe("destinationOf", () => {
  it("keeps the site's own pages, and what they make, in its window", () => {
    for (const url of [`${SITE}/`, `${SITE}/rooms/1?tab=pins#top`, `blob:${SITE}/0d6f`]) {
      expect(destinationOf(url, SITE)).toBe("window");
    }
  });

  it("opens web pages elsewhere, and email addresses, outside the app", () => {
    for (const url of ["https://example.com/", "http://chat.example.com/", "https://chat.example.com:8443/", "mailto:ada@example.com"]) {
      expect(destinationOf(url, SITE)).toBe("outside");
    }
  });

  it("goes nowhere for anything else", () => {
    for (const url of ["file:///etc/hosts", "javascript:alert(1)", "data:text/html,<p>Hi", "about:blank", "slack://open", "not a url"]) {
      expect(destinationOf(url, SITE)).toBe("nowhere");
    }
  });

});

describe("mayBeMoving", () => {
  it("takes the same page at another secure address for a move to a custom domain", () => {
    expect(mayBeMoving("https://ember.example.workers.dev/rooms/1", "https://chat.example.com/rooms/1?replacing_push=abc")).toBe(true);
  });

  it("takes another page, the same address or an insecure one for no move", () => {
    expect(mayBeMoving(`${SITE}/rooms/1`, "https://example.com/blog")).toBe(false);
    expect(mayBeMoving(`${SITE}/rooms/1`, `${SITE}/rooms/1`)).toBe(false);
    expect(mayBeMoving(`${SITE}/rooms/1`, "http://example.com/rooms/1")).toBe(false);
  });
});
