import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AppSettings, windowsModeOf } from "./app-settings.ts";

describe("AppSettings", () => {
  let folder: string;
  let file: string;

  beforeEach(() => {
    folder = fs.mkdtempSync(path.join(os.tmpdir(), "spark-desktop-"));
    file = path.join(folder, "Spark", "settings.json");
  });

  afterEach(() => fs.rmSync(folder, { recursive: true, force: true }));

  it("starts with none, and keeps what's chosen for the next start", () => {
    const settings = new AppSettings(file);
    expect(settings.get()).toEqual({});

    settings.update({ windows: "one" });
    settings.update({ bounds: { x: 10, y: 20, width: 1200, height: 800 } });

    expect(new AppSettings(file).get()).toEqual({ windows: "one", bounds: { x: 10, y: 20, width: 1200, height: 800 } });
    expect(fs.readdirSync(path.dirname(file))).toEqual(["settings.json"]);
  });

  it("leaves out what the file doesn't describe whole", () => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ windows: "tabs", bounds: { x: 1, y: 2, width: "wide", height: 4 } }));
    expect(new AppSettings(file).get()).toEqual({});

    fs.writeFileSync(file, "not JSON");
    expect(new AppSettings(file).get()).toEqual({});

    fs.writeFileSync(file, "null");
    expect(new AppSettings(file).get()).toEqual({});
  });
});

describe("AppSettings, of the origins a site's services may show at", () => {
  let folder: string;
  let file: string;

  beforeEach(() => {
    folder = fs.mkdtempSync(path.join(os.tmpdir(), "spark-desktop-"));
    file = path.join(folder, "settings.json");
  });

  afterEach(() => fs.rmSync(folder, { recursive: true, force: true }));

  it("keeps them by site, and leaves them all out where any isn't an origin", () => {
    new AppSettings(file).update({ services: { "site-1": ["https://calendar.example.org", "http://localhost:8788"] } });
    expect(new AppSettings(file).get().services).toEqual({ "site-1": ["https://calendar.example.org", "http://localhost:8788"] });

    for (const services of [{ "site-1": ["https://calendar.example.org/events"] }, { "site-1": ["calendar.example.org"] }, { "site-1": "https://calendar.example.org" }, ["https://calendar.example.org"], "all"]) {
      fs.writeFileSync(file, JSON.stringify({ windows: "one", services }));
      expect(new AppSettings(file).get(), JSON.stringify(services)).toEqual({ windows: "one" });
    }
  });
});

describe("windowsModeOf", () => {
  it("shows the sites as the person chose, whatever else is said", () => {
    expect(windowsModeOf("each", "one", false)).toBe("each");
    expect(windowsModeOf("one", "each", true)).toBe("one");
  });

  it("shows them as asked where nothing's chosen, unless what's asked is neither way", () => {
    expect(windowsModeOf(undefined, "each", false)).toBe("each");
    expect(windowsModeOf(undefined, "one", true)).toBe("one");
    expect(windowsModeOf(undefined, "tabs", false)).toBe("one");
  });

  it("starts someone new with one window, and keeps the windows of someone who had sites already", () => {
    expect(windowsModeOf(undefined, undefined, false)).toBe("one");
    expect(windowsModeOf(undefined, undefined, true)).toBe("each");
  });
});
