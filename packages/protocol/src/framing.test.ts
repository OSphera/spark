import { describe, expect, it } from "vitest";
import { FRAMING_REFUSED, isFramedPage, isFramingSite, parseFraming } from "./framing";

describe("the site that may show Spark inside it", () => {
  it("is one origin, as a browser writes it", () => {
    for (const site of ["https://community.example.com", "https://xn--bcher-kva.example", "https://community.example.com:8443", "http://localhost:8750"]) expect(isFramingSite(site)).toBe(true);
  });

  it.each([
    "", "community.example.com", "https://community.example.com/", "https://community.example.com/chat", "http://community.example.com", "https://*.example.com", "*", "https:", "'self'",
    "https://community.example.com https://evil.example", "https://community.example.com; script-src *", "https://me:pw@community.example.com", "https://COMMUNITY.example.com",
    "https://community.example.com:443", "https://community.example.com:99999", "https://community.example.com:0", "http://localhost:80", "https://localhost", "https://community.example.com\n", "http://localhost.evil.example", 5, undefined, ["https://community.example.com"],
  ])("isn't %j", (site) => {
    expect(isFramingSite(site)).toBe(false);
    expect(parseFraming({ site })).toBe(FRAMING_REFUSED);
  });

  it("is null for none", () => {
    expect(parseFraming({ site: null })).toEqual({ site: null });
    for (const body of [null, {}, "x"]) expect(parseFraming(body)).toBe(FRAMING_REFUSED);
  });
});

describe("the pages it may show", () => {
  it("are home, the rooms and signing in, and no page that changes an account or the workspace", () => {
    for (const path of ["/", "/rooms", "/rooms/abc1", "/rooms/abc1/@def2", "/rooms/abc1/threads/def2", "/session/new"]) expect(isFramedPage(path), path).toBe(true);
    for (const path of ["/account/edit", "/users/me/profile", "/account/custom_styles/edit", "/rooms/opens/new", "/first_run", "/join/abc", "/nowhere"]) expect(isFramedPage(path), path).toBe(false);
  });
});
