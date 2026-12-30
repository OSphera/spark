import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { complaintOf, leftoversIn, WEB } from "./check-name.ts";
import { productNameFrom, renamedFile } from "./product-name.ts";

// Writes the Worker's source to .named-source/ with the product's name in it (product-name.ts), laid out as
// the repository is, which wrangler.jsonc has wrangler run before it bundles the Worker from there, whether
// it deploys, builds or develops. Each line stays where it was, so a stack trace's
// .named-source/apps/worker/src/index.ts:12 is line 12 of apps/worker/src/index.ts.

const ROOT = fileURLToPath(new URL("../../..", import.meta.url));
const NAMED = ".named-source";

/** The files in `dir` under `root` that a build could read, by their path from `root`. */
const filesIn = (root: string, dir: string): string[] =>
  readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap((entry) => {
    const file = `${dir}/${entry.name}`;
    return entry.isDirectory() ? filesIn(root, file) : /\.test\.tsx?$/.test(file) ? [] : [file];
  });

/** Writes `file` in one step, so nobody reads half of it, and only where it changes, so that `wrangler dev` builds only for what did. */
function write(file: string, text: string): void {
  if (existsSync(file) && readFileSync(file, "utf8") === text) return;
  mkdirSync(path.dirname(file), { recursive: true });
  const partial = `${file}.${process.pid}`;
  writeFileSync(partial, text);
  renameSync(partial, file);
}

/** Links the packages `workspace` installs into its copy, and those that are this repository's own, to their copies. */
function linkPackages(root: string, workspace: string, workspaces: readonly string[]): void {
  const installed = path.join(root, workspace, "node_modules");
  if (!existsSync(installed)) return;
  const names = readdirSync(installed).filter((name) => !name.startsWith(".")).flatMap((name) => (name.startsWith("@") ? readdirSync(path.join(installed, name)).map((scoped) => `${name}/${scoped}`) : [name]));
  for (const name of names) {
    const link = path.join(root, NAMED, workspace, "node_modules", name);
    const real = realpathSync(path.join(installed, name));
    const own = workspaces.find((other) => real === realpathSync(path.join(root, other)));
    const target = own ? path.join(root, NAMED, own) : real;
    if (lstatSync(link, { throwIfNoEntry: false })) {
      if (existsSync(link) && realpathSync(link) === (existsSync(target) ? realpathSync(target) : target)) continue;
      rmSync(link);
    }
    mkdirSync(path.dirname(link), { recursive: true });
    symlinkSync(target, link, "junction");
  }
}

/** Writes the source at `root` the Worker is bundled from, calling the product `name`. */
export function nameWorker(root: string, name: string): void {
  const packages = readdirSync(path.join(root, "packages")).map((dir) => `packages/${dir}`).filter((dir) => existsSync(path.join(root, dir, "src")));
  const workspaces = ["apps/worker", ...packages];
  const files = [
    ...["apps/worker/migrations", "apps/worker/search-migrations", ...workspaces.map((dir) => `${dir}/src`)].flatMap((dir) => filesIn(root, dir)),
    ...workspaces.flatMap((dir) => [`${dir}/package.json`, `${dir}/tsconfig.json`]).filter((file) => existsSync(path.join(root, file))),
    // The pages the Worker answers with (error-pages.ts), which are the web app's.
    ...readdirSync(path.join(root, "apps/web/public")).filter((file) => file.endsWith(".html")).map((file) => `apps/web/public/${file}`),
    "models.json",
    "tsconfig.base.json",
  ];
  write(path.join(root, NAMED, ".gitignore"), "*\n");
  for (const file of files) write(path.join(root, NAMED, file), renamedFile(file, readFileSync(path.join(root, file), "utf8"), name));
  const kept = new Set(files);
  for (const dir of ["apps/worker/migrations", "apps/worker/search-migrations", "apps/web/public", ...workspaces.map((workspace) => `${workspace}/src`)])
    for (const file of filesIn(path.join(root, NAMED), dir)) if (!kept.has(file) && !/\.\d+$/.test(file)) rmSync(path.join(root, NAMED, file), { force: true });
  for (const workspace of workspaces) linkPackages(root, workspace, workspaces);
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const name = productNameFrom(process.env);
  nameWorker(ROOT, name);
  // The web app goes up as it was last built, which may have been under another name, as the browser tests build it.
  const web = path.join(ROOT, WEB);
  const found = process.env.WRANGLER_COMMAND !== "dev" && existsSync(web) ? leftoversIn(web, name) : [];
  if (found.length > 0) {
    console.error(`${complaintOf(found, name)}\nBuild the web app again: pnpm build.`);
    process.exitCode = 1;
  }
}
