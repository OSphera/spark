import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import type { Plugin } from "vite";
import { defineConfig } from "vitest/config";
import { CAPTION_PATHS, captionFilesKept, fetchCaptionFiles, servedCaptionFile } from "./caption-files.ts";
import { productNameFrom, renamedFile } from "../worker/scripts/product-name.ts";
import { APP_VERSION_PATH, assetsInHtml, type AppVersion } from "./src/lib/updates.ts";

/**
 * Serves each icon a room can have as an SVG of its own, which `RoomIcon` draws: Lucide's at
 * /lucide/icons/<name>.svg and Iconoir's at /iconoir/icons/<variant>/<name>.svg, as `roomIconUrl` has
 * them, writing them from the picker's catalog in src/components/icons/picker/ (its README says more).
 */
function roomIcons(): Plugin {
  type Catalog = { icons: Array<{ name: string; svg: string }> };
  /** Where icon `name` is served, without the leading slash. */
  const fileOf = (name: string) => (name.startsWith("iconoir:") ? `iconoir/icons/${name.split(":").slice(1).join("/")}.svg` : `lucide/icons/${name}.svg`);
  let files: Map<string, string> | undefined;
  /** Each icon's drawing, by where it's served. */
  const icons = () => {
    if (files) return files;
    const catalog = JSON.parse(readFileSync(path.resolve(import.meta.dirname, "src/components/icons/picker/catalog.json"), "utf8")) as Catalog;
    return (files = new Map(catalog.icons.map(({ name, svg }) => [fileOf(name), svg])));
  };
  return {
    name: "ember-room-icons",
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const svg = icons().get(request.url?.slice(1) ?? "");
        if (!svg) return next();
        response.setHeader("Content-Type", "image/svg+xml");
        response.end(svg);
      });
    },
    // Written beside the bundle rather than emitted with it, which would list all 3,540 in the build's output.
    writeBundle({ dir }) {
      for (const [file, svg] of icons()) {
        mkdirSync(path.dirname(path.join(dir!, file)), { recursive: true });
        writeFileSync(path.join(dir!, file), svg);
      }
    },
  };
}

/**
 * Serves Emojibase's English emoji data, which the emoji picker reads (emoji-panel.tsx), at
 * /emojibase/en/, from the emojibase-data package: from Ember itself, since the page's Content-Security-Policy
 * keeps it from asking a CDN, and a CDN would hear from everyone who opens the picker.
 */
function emojiData(): Plugin {
  const FILES = ["en/data.json", "en/messages.json"];
  const read = (file: string) => readFileSync(createRequire(import.meta.url).resolve(`emojibase-data/${file}`));
  return {
    name: "ember-emoji-data",
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const file = FILES.find((name) => request.url?.split("?")[0] === `/emojibase/${name}`);
        if (!file) return next();
        response.setHeader("Content-Type", "application/json");
        response.end(read(file));
      });
    },
    writeBundle({ dir }) {
      for (const file of FILES) {
        const to = path.join(dir!, "emojibase", file);
        mkdirSync(path.dirname(to), { recursive: true });
        writeFileSync(to, read(file));
      }
    },
  };
}

/**
 * Serves what a huddle's captions run on, two speech models and their runtime, at /captions/, from this
 * origin, since the policy of the worker that runs them keeps it from asking anyone else (public/_headers): the files
 * caption-files.ts names, which it fetches the first time, each checked against its hash, and keeps in
 * .captions/. The app is told whether it has them (`__CAPTIONS__`), and offers captions only then: where
 * they couldn't be fetched, as without a network, the build says so and goes on without captions, as
 * it does when `SPARK_CAPTIONS` is `off`. The tests fetch nothing.
 */
function captions(): Plugin {
  const kept = path.resolve(import.meta.dirname, ".captions");
  let has = false;
  const types: Record<string, string> = { ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json" };
  /** Whether the files are kept, once whichever weren't have been fetched. */
  const fetched = async () => {
    if (process.env.SPARK_CAPTIONS === "off") return false;
    if (captionFilesKept(kept)) return true;
    console.log("Fetching what huddles' captions run on, about 125 MB, which is kept in apps/web/.captions for the builds after this one.");
    return fetchCaptionFiles(kept).then(
      () => true,
      (error: unknown) => {
        console.warn(`Built without huddles' captions, whose files couldn't be fetched: ${error instanceof Error ? error.message : String(error)}`);
        return false;
      },
    );
  };
  return {
    name: "ember-captions",
    async config() {
      has = process.env.VITEST ? true : await fetched();
      return { define: { __CAPTIONS__: JSON.stringify(has) } };
    },
    configureServer(server) {
      // Gzipping the runtime takes a few seconds, so each file is read once.
      const read = new Map<string, Buffer | null>();
      server.middlewares.use((request, response, next) => {
        const served = request.url?.split("?")[0] ?? "";
        if (!has || !CAPTION_PATHS.includes(served)) return next();
        if (!read.has(served)) read.set(served, servedCaptionFile(kept, served));
        const bytes = read.get(served);
        if (!bytes) return next();
        response.setHeader("Content-Type", types[path.extname(served)] ?? "application/octet-stream");
        response.setHeader("Content-Length", bytes.length);
        response.end(bytes);
      });
    },
    writeBundle({ dir }) {
      if (!has) return;
      for (const served of CAPTION_PATHS) {
        const to = path.join(dir!, served);
        mkdirSync(path.dirname(to), { recursive: true });
        writeFileSync(to, servedCaptionFile(kept, served)!);
      }
    },
  };
}

/**
 * Fails the build when the app's script imports another besides Rolldown's runtime: one more for the page to
 * load before the app can run. Rolldown leaves what the main chunk shares with the pages few visits need and
 * the editor in a chunk of its own when the main chunk imports a module it doesn't use that those pages do, as
 * @ember/protocol's index did bots.ts until the bot pages imported it from @ember/protocol/bots.
 */
function oneAppScript(): Plugin {
  const app = path.resolve(import.meta.dirname, "index.html");
  return {
    name: "ember-one-app-script",
    apply: "build",
    generateBundle(_, bundle) {
      const script = Object.values(bundle).find((chunk) => chunk.type === "chunk" && chunk.facadeModuleId === app);
      const more = script?.type === "chunk" ? script.imports.filter((name) => bundle[name]?.name !== "rolldown-runtime") : [];
      if (more.length > 0) this.error(`The app's script imports ${more.join(", ")} besides Rolldown's runtime, so the page loads one more before the app can run (see oneAppScript).`);
    },
  };
}

/**
 * Writes app-version.json beside the bundle, naming the scripts and stylesheets the built page loads,
 * which a page left open asks for to tell whether Ember has been updated since it loaded
 * (src/lib/updates.ts).
 */
function appVersion(): Plugin {
  return {
    name: "ember-app-version",
    apply: "build",
    writeBundle({ dir }, bundle) {
      const page = bundle["index.html"];
      const html = page?.type !== "asset" ? "" : typeof page.source === "string" ? page.source : new TextDecoder().decode(page.source);
      const version: AppVersion = { assets: assetsInHtml(html) };
      if (version.assets.length === 0) this.error("The built page loads none of the app's scripts, so app-version.json can't name them (see appVersion).");
      writeFileSync(path.join(dir!, APP_VERSION_PATH), `${JSON.stringify(version)}\n`);
    },
  };
}

/**
 * Writes the product's name where the source has Ember's (../worker/scripts/product-name.ts): in the app's
 * scripts, its page, and the public files people see. The tests run on the source as it's written.
 */
function productName(): Plugin {
  const name = productNameFrom(process.env);
  const publicDir = path.resolve(import.meta.dirname, "public");
  return {
    name: "spark-product-name",
    enforce: "pre",
    apply: () => !process.env.VITEST,
    transform(code, id) {
      const file = id.split("?")[0]!;
      if (file.includes("/node_modules/") || !/\.[jt]sx?$/.test(file)) return;
      const named = renamedFile(file, code, name);
      // No lines move, so the source's own positions still find it.
      if (named !== code) return { code: named, map: null };
    },
    transformIndexHtml: { order: "pre", handler: (html) => renamedFile("index.html", html, name) },
    writeBundle({ dir }) {
      for (const file of readdirSync(publicDir, { recursive: true, encoding: "utf8" }).filter((file) => /\.(html|svg|js)$/.test(file))) {
        const text = readFileSync(path.join(publicDir, file), "utf8");
        const named = renamedFile(file, text, name);
        if (named !== text) writeFileSync(path.join(dir!, file), named);
      }
    },
  };
}

export default defineConfig({
  plugins: [productName(), react(), tailwindcss(), roomIcons(), emojiData(), captions(), oneAppScript(), appVersion()],
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "src"),
      // Lexxy's package exports only its scripts, so its stylesheets are reached by their path.
      "@37signals/lexxy/stylesheets": path.resolve(import.meta.dirname, "node_modules/@37signals/lexxy/dist/stylesheets"),
    },
  },
  // The captions' worker is a module, which imports the library it runs from this origin (huddle-captions.ts).
  worker: { format: "es", plugins: () => [productName()] },
  build: {
    // Browsers without modulepreload still load everything; they just don't fetch it early.
    modulePreload: { polyfill: false },
    // The app's script, about 650 kB with React DOM, and the editor's, about 600 kB of Lexxy, which loads
    // with the first composer, are each one chunk on purpose (see oneAppScript), so only a chunk that grows
    // past them is worth a warning.
    chunkSizeWarningLimit: 700,
  },
  server: {
    // `wrangler dev` serves the API, room sockets, web app manifest, QR codes, Turnstile's check page, avatars,
    // files, the logo and bots' webhooks on 8787.
    proxy: {
      "/api": { target: "http://localhost:8787", ws: true },
      "/webmanifest": "http://localhost:8787",
      "/qr_code": "http://localhost:8787",
      "/account/turnstile_check": "http://localhost:8787",
      // Only avatars, so people's pages under /users, once they're built, stay the app's.
      "^/users/[^/]+/avatar": "http://localhost:8787",
      // Rooms' files and their previews, and the workspace's logo.
      "^/(files|previews)/": "http://localhost:8787",
      "^/account/logo(\\.[^/.?]+)?(\\?|$)": "http://localhost:8787",
      // Bots' webhooks, at the addresses the Chat bots page shows here.
      "^/rooms/[^/]+/[^/]+/(messages|slack)(\\?|$)": "http://localhost:8787",
      // The bot API with its key in a header (docs/bot-api.md), which no page of the app's is under.
      "^/bot/": "http://localhost:8787",
    },
  },
  test: {
    environment: "jsdom",
    setupFiles: ["./src/test-setup.ts"],
    // Node 26 has web storage of its own, whose localStorage is undefined without --localstorage-file, and
    // Vitest gives the tests jsdom's localStorage and sessionStorage only where Node has none, so the tests'
    // workers turn Node's off. Node 22 and 24 take the flag too.
    execArgv: ["--no-experimental-webstorage"],
  },
});
