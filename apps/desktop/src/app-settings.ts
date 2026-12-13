import fs from "node:fs";
import path from "node:path";
import type { Bounds } from "./sites.ts";

// Spark: what the app keeps of its own, beside its sites: whether every site shows in one window, with a
// tab each (one-window.ts), or in a window of its own (site-window.ts), and where the one window was.

/** How the app shows its sites: all in one window, or each in a window of its own. */
export type WindowsMode = "one" | "each";

/** What the app keeps of its own. */
export interface Settings {
  /** How the person chose to see their sites, once they've chosen. */
  windows?: WindowsMode;
  /** Where the one window was last, to open it there again. */
  bounds?: Bounds;
  /** The origins the person has let each site's services show at in the one window, by the site's id. */
  services?: Record<string, string[]>;
}

/** The app's settings, kept in a JSON file in its own folder, written whole to a file beside it first, as its sites are. */
export class AppSettings {
  #settings: Settings;

  constructor(readonly file: string) {
    this.#settings = readSettings(file);
  }

  get(): Settings {
    return this.#settings;
  }

  update(changes: Settings): void {
    this.#settings = { ...this.#settings, ...changes };
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const written = `${this.file}.${process.pid}.tmp`;
    fs.writeFileSync(written, `${JSON.stringify(this.#settings, null, 2)}\n`);
    fs.renameSync(written, this.file);
  }
}

/**
 * How the app shows its sites as it starts: as the person chose; or else as `asked`, which the app's tests
 * say; or else in one window, but for someone who added sites before there was a choice, whose sites keep
 * the windows they had.
 */
export function windowsModeOf(chosen: WindowsMode | undefined, asked: string | undefined, hasSites: boolean): WindowsMode {
  if (chosen !== undefined) return chosen;
  if (isMode(asked)) return asked;
  return hasSites ? "each" : "one";
}

const isMode = (value: unknown): value is WindowsMode => value === "one" || value === "each";

/** The settings kept in `file`, leaving out any it doesn't describe whole, or none if there's no such file. */
function readSettings(file: string): Settings {
  let kept: unknown;
  try {
    kept = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return {};
  }
  if (typeof kept !== "object" || kept === null) return {};
  const { windows, bounds, services } = kept as Record<string, unknown>;
  return { ...(isMode(windows) ? { windows } : {}), ...(isBounds(bounds) ? { bounds } : {}), ...(isOrigins(services) ? { services } : {}) };
}

function isOrigins(value: unknown): value is Record<string, string[]> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  return Object.values(value).every((origins) => Array.isArray(origins) && origins.every((origin) => typeof origin === "string" && URL.parse(origin)?.origin === origin));
}

function isBounds(value: unknown): value is Bounds {
  if (typeof value !== "object" || value === null) return false;
  const { x, y, width, height } = value as Record<string, unknown>;
  return [x, y, width, height].every((n) => Number.isInteger(n));
}
