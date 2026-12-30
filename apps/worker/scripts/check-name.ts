import { existsSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { partsOf, PRODUCT, productNameFrom, replacedBy, textIn, withoutKept } from "./product-name.ts";

// Fails a build that still calls the product by a name it replaces (product-name.ts), listing each place,
// or that changed a header the Worker and its Durable Objects read. `pnpm build` runs it last:
//
//   node apps/worker/scripts/check-name.ts

const ROOT = fileURLToPath(new URL("../../..", import.meta.url));
/** Where the web app and the Worker are built. */
export const WEB = "apps/web/dist";
export const WORKER = "dist";

/** A place that still says a name it shouldn't. */
export interface Leftover {
  file: string;
  line: number;
  text: string;
}

const filesIn = (dir: string) =>
  readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.relative(dir, path.join(entry.parentPath, entry.name)))
    .sort();

/** What of `text`, a built file, people could be shown, the rest of it blanked out. Broader than what the build renames, so that what it misses is found. */
function shownIn(file: string, text: string): string {
  const only = (ranges: { start: number; end: number }[]) => {
    const shown = text.replace(/[^\n]/g, " ").split("");
    for (const { start, end } of ranges) for (let at = start; at < end; at++) shown[at] = text[at]!;
    return shown.join("");
  };
  if (/\.[cm]?js$/.test(file)) return only(textIn(file, text, true));
  if (/\.(html|svg)$/.test(file)) {
    const { text: seen, scripts } = partsOf(text);
    return only([...seen, ...scripts.flatMap((script) => textIn("page.js", text.slice(script.start, script.end), true).map(({ start, end }) => ({ start: start + script.start, end: end + script.start })))]);
  }
  return file.endsWith(".css") ? text.replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, " ")) : text;
}

/** The files people never read: sourcemaps, migrations, and what isn't text. */
const READ = /\.([cm]?js|html|svg|css|json|webmanifest|txt|xml)$/;

/** Each place `files` of `dir`, or all of its files, still say a name that `name` replaces. */
export function leftoversIn(dir: string, name: string, files = filesIn(dir), replaces: readonly string[] = PRODUCT.replaces): Leftover[] {
  const old = replacedBy(name, replaces);
  if (old.length === 0) return [];
  const word = new RegExp(`(?<![A-Za-z0-9])(?:${old.join("|")})s?(?![A-Za-z0-9])`, "g");
  return files.filter((file) => READ.test(file)).flatMap((file) => {
    const text = readFileSync(path.join(dir, file), "utf8");
    if (!old.some((name) => text.includes(name))) return [];
    return [...withoutKept(shownIn(file, text)).matchAll(word)].map(({ index }) => ({
      file,
      line: text.slice(0, index).split("\n").length,
      text: text.slice(Math.max(0, index - 40), index + 50).replace(/\s+/g, " "),
    }));
  });
}

/** The Worker's bundle and the modules it imports, as the folder keeps those of earlier builds too. */
export function workerFiles(dir: string): string[] {
  const bundle = readFileSync(path.join(dir, "index.js"), "utf8");
  return ["index.js", ...[...bundle.matchAll(/from "\.\/([^"]+)"/g)].map(([, file]) => file!)];
}

const headersIn = (text: string) => new Set(text.match(/(?<=")X-Ember-[A-Za-z-]+(?=")/g));

/** The headers the Worker's source at `source` names that its bundle doesn't. */
export function headersMissing(source: string, bundle: string): string[] {
  const built = headersIn(readFileSync(bundle, "utf8"));
  const named = filesIn(source).filter((file) => file.endsWith(".ts") && !file.endsWith(".test.ts")).flatMap((file) => [...headersIn(readFileSync(path.join(source, file), "utf8"))]);
  return [...new Set(named)].filter((header) => !built.has(header)).sort();
}

/** What's wrong with the places `found`, in words. */
export const complaintOf = (found: readonly Leftover[], name: string) =>
  `The build still says a name that ${name} replaces, in ${found.length} place${found.length === 1 ? "" : "s"} (docs/upstream.md#the-name):\n${found.map(({ file, line, text }) => `  ${file}:${line}: ${text}`).join("\n")}`;

function check(): void {
  const name = productNameFrom(process.env);
  const [web, worker] = [path.join(ROOT, WEB), path.join(ROOT, WORKER)];
  for (const built of [path.join(web, "index.html"), path.join(worker, "index.js")]) if (!existsSync(built)) throw new Error(`There's no ${path.relative(ROOT, built)} to check: run pnpm build.`);
  const found = [
    ...leftoversIn(web, name).map((place) => ({ ...place, file: `${WEB}/${place.file}` })),
    ...leftoversIn(worker, name, workerFiles(worker)).map((place) => ({ ...place, file: `${WORKER}/${place.file}` })),
  ];
  if (found.length > 0) throw new Error(complaintOf(found, name));
  const missing = headersMissing(path.join(ROOT, "apps/worker/src"), path.join(worker, "index.js"));
  if (missing.length > 0) throw new Error(`The Worker's bundle doesn't have the headers ${missing.join(", ")} as its source does.`);
  console.log(`The built web app and Worker say ${name} throughout.`);
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    check();
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}
