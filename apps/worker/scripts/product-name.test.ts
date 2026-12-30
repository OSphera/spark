import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { headersMissing, leftoversIn, workerFiles } from "./check-name.ts";
import { dataOf } from "./jsonc.ts";
import { nameWorker } from "./name-worker.ts";
import { productNameFrom, renamedFile, renamedHtml, renamedScript } from "./product-name.ts";

const ROOT = fileURLToPath(new URL("../../..", import.meta.url));

describe("the name in a script", () => {
  const renamed = (code: string, name = "Spark") => renamedScript("a.tsx", code, name);

  it.each([
    ["a string", `const A = "Ember couldn't reach it";`, `const A = "Spark couldn't reach it";`],
    ["a possessive, with either apostrophe", `f("Ember's", "Ember’s")`, `f("Spark's", "Spark’s")`],
    ["a template's text, and not what's in its braces", "const a = `Ember ${Ember} Ember ${b} Ember`;", "const a = `Spark ${Ember} Spark ${b} Spark`;"],
    ["JSX text and attributes", `<p title="Ember">Ember's <b>{Ember}</b> Ember</p>`, `<p title="Spark">Spark's <b>{Ember}</b> Spark</p>`],
    ["a name after an escape", String.raw`f("a\nEmber", "\u00a0Ember", "\tEmber")`, String.raw`f("a\nSpark", "\u00a0Spark", "\tSpark")`],
    ["a name beside another script's letters", `f("Emberを使う")`, `f("Sparkを使う")`],
    ["a User-Agent", "f(`Ember/${VERSION}`)", "f(`Spark/${VERSION}`)"],
    ["both sides of a comparison", `if (name === "Ember") return "Ember";`, `if (name === "Spark") return "Spark";`],
  ])("changes %s", (_, before, after) => expect(renamed(before)).toBe(after));

  it.each([
    ["an identifier", `class Ember {} const x: Ember = new Ember(); x.Ember;`],
    ["a comment", `// Ember's\n/* Ember */\nf(<p>{/* Ember */}</p>);`],
    ["an import's path", `import a from "./Ember"; export * from "./Ember"; import("./Ember"); import b = require("./Ember"); type T = import("./Ember").T;`],
    ["a package's name, a variable's, a storage key and a class", `f("@ember/protocol", "EMBER_SETUP_TOKEN", "ember:appearance", "ember-row", "emberDesktop")`],
    ["a header", `f("X-Ember-User")`],
    ["a longer name with a hyphen or an underscore", `f("Ember-Conflict", "pre-Ember", "Ember_x", "My_Ember", "Ember_ file")`],
    ["the name nobody can take", `export const ASSISTANT_NAME = "Ember";`],
    ["an address", `f("https://example.com/Ember", "https://example.com/?a=Ember")`],
    ["a longer word", `f("Embers", "Remember", "EmberDesktop", "Ember_x", "/Ember", "@Ember")`],
    ["a key", `const a = { Ember: 1, "Ember": 2 }; a["Ember"];`],
    ["a regular expression", `/Ember/.test(a);`],
  ])("leaves %s", (_, code) => expect(renamed(code)).toBe(code));

  it("changes the start of the name of a file people share", () => {
    expect(renamed("new File([blob], `Ember_${id}.${type}`)")).toBe("new File([blob], `Spark_${id}.${type}`)");
  });

  it("takes the article with it", () => {
    expect(renamed(`f("An Ember site, an Ember")`)).toBe(`f("A Spark site, a Spark")`);
    expect(renamed(`f("An Ember site")`, "Onyx")).toBe(`f("An Onyx site")`);
  });

  it("keeps every line where it was", () => {
    const code = "f(`Ember\nEmber`);\n\ng('Ember');";
    expect(renamed(code, "Longer Name").split("\n")).toHaveLength(code.split("\n").length);
  });

  it.each(["update-spark.yml", "update-spark-beta.yml"])("leaves %s, which update-spark.ts compares with the release's, as the app has it", (file) => {
    const workflow = readFileSync(new URL(file, import.meta.url), "utf8");
    expect(workflow).toContain("Ember");
    const code = `const A = ${JSON.stringify(workflow)};`;
    expect(renamed(code)).toBe(code);
    expect(renamed(`const A = ${JSON.stringify(`${workflow} Ember`)};`)).not.toContain("Ember");
  });

  it("leaves credit to Ember's makers", () => {
    const credit = `f("Built on Ember by NYLLON")`;
    expect(renamed(credit)).toBe(credit);
  });
});

describe("the name in a page", () => {
  it("changes its text, the attributes people see and its scripts' strings, and nothing else", () => {
    const page = (name: string) =>
      `<!doctype html><!-- Ember --><title>${name}</title><a class="Ember" href="/Ember" title="${name}'s">${name}&rsquo;s</a><style>/* Ember */</style><script>f("${name}") // Ember\n</script>`;
    expect(renamedHtml(page("Ember"), "Spark")).toBe(page("Spark"));
  });
});

describe("a fork of Spark", () => {
  const read = (file: string) => readFileSync(path.join(ROOT, file), "utf8");

  it.each([
    ["apps/worker/src/emails.ts", "so Flame can send email"],
    ["apps/worker/src/manifest.ts", "Open Flame and start a new chat room"],
    ["apps/web/index.html", "<title>Flame</title>"],
  ])("names %s too, which says Spark already, by replacing both names", (file, says) => {
    const named = renamedFile(file, read(file), "Flame", ["Ember", "Spark"]);
    expect(named).toContain(says);
    expect(named.split("\n")).toHaveLength(read(file).split("\n").length);
    // As built, with no comments to say it: neither name is left.
    const built = mkdtempSync(path.join(tmpdir(), "flame-"));
    try {
      const page = file.endsWith(".html") ? "built.html" : "built.js";
      writeFileSync(path.join(built, page), page.endsWith(".js") ? ts.transpile(named, { target: ts.ScriptTarget.ES2022 }) : named);
      expect(leftoversIn(built, "Flame", [page], ["Ember", "Spark"])).toEqual([]);
      expect(leftoversIn(built, "Spark", [page], ["Flame"])).not.toEqual([]);
    } finally {
      rmSync(built, { recursive: true });
    }
  });

  it("leaves Spark's address and icon where they are", () => {
    const code = `f("https://github.com/OSphera/Spark", "/spark-icon.png", "Update Spark")`;
    expect(renamedScript("a.ts", code, "Flame", ["Ember", "Spark"])).toBe(code.replace("Update Spark", "Update Flame"));
  });
});

describe("the product's name", () => {
  it("is Spark unless the environment gives another", () => {
    expect(productNameFrom({})).toBe("Spark");
    expect(productNameFrom({ SPARK_PRODUCT_NAME: "" })).toBe("Spark");
    expect(productNameFrom({ SPARK_PRODUCT_NAME: "Fernwood Chat" })).toBe("Fernwood Chat");
  });

  it.each(['a"b', "a`b", "${a}", "a\\b", "<b>", " "])("refuses one that could break the code it's written into: %s", (name) => {
    expect(() => productNameFrom({ SPARK_PRODUCT_NAME: name })).toThrow("SPARK_PRODUCT_NAME");
  });
});

describe("the files", () => {
  let dir: string;
  beforeEach(() => void (dir = mkdtempSync(path.join(tmpdir(), "product-name-"))));
  afterEach(() => rmSync(dir, { recursive: true, force: true }));
  const write = (file: string, text: string) => {
    mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    writeFileSync(path.join(dir, file), text);
  };

  describe("the check of what's built", () => {
    it("lists each place that still says Ember, with its file, line and words", () => {
      write("assets/app.js", `let a=1;\nf("Welcome to Ember, all")`);
      write("page.html", "<p>\nEmber</p>");
      write("robots.txt", "# Ember\n");
      write("two.js", "f(`Two Embers`)");
      const found = leftoversIn(dir, "Spark");
      expect(found.map(({ file, line }) => `${file}:${line}`)).toEqual(["assets/app.js:2", "page.html:2", "robots.txt:1", "two.js:1"]);
      expect(found[0]!.text).toContain("Welcome to Ember, all");
    });

    it("passes what nobody reads: comments, identifiers, maps, migrations and the exceptions", () => {
      write("index.js", `// Ember\nclass Ember {}\nf("X-Ember-User", "ember", "EMBER_X");`);
      write("index.js.map", `{"sourcesContent":["Ember"]}`);
      write("0001-a.sql", "-- Ember");
      write("page.html", "<!-- Ember --><p>Spark</p>");
      write("a.css", "/* Ember */ a{}");
      expect(leftoversIn(dir, "Spark")).toEqual([]);
    });

    it("has nothing to find in a build that's named Ember", () => {
      write("index.js", `f("Ember")`);
      expect(leftoversIn(dir, "Ember")).toEqual([]);
    });
  });

  describe("the check of the Worker's bundle", () => {
    it("reads the bundle and the modules it imports, not what an earlier build left", () => {
      write("index.js", `import page from "./abc-404.html";\nimport sql from "./def-a.sql";`);
      write("abc-404.html", "<p>Spark</p>");
      write("old-404.html", "<p>Ember</p>");
      expect(workerFiles(dir)).toEqual(["index.js", "abc-404.html", "def-a.sql"]);
      expect(leftoversIn(dir, "Spark", workerFiles(dir))).toEqual([]);
    });

    it("names a header the source has that the bundle doesn't", () => {
      write("src/a.ts", `const A = "X-Ember-User";\nconst B = "X-Ember-Room";`);
      write("index.js", `var A = "X-Ember-User", B = "X-Spark-Room";`);
      expect(headersMissing(path.join(dir, "src"), path.join(dir, "index.js"))).toEqual(["X-Ember-Room"]);
    });
  });

  describe("the Worker's renamed source", () => {
    beforeEach(() => {
      write("apps/worker/package.json", `{"version":"1.0.0"}`);
      write("apps/worker/src/index.ts", `import { A } from "@ember/protocol";\nimport page from "../../web/public/404.html";\nexport const B = "Ember";`);
      write("apps/worker/src/index.test.ts", `"Ember"`);
      write("apps/worker/migrations/0001_a.sql", "INSERT INTO a VALUES ('Ember');");
      write("apps/worker/search-migrations/0001_b.sql", "SELECT 1;");
      write("apps/web/public/404.html", "<p>Ember</p>");
      write("packages/protocol/package.json", `{"name":"@ember/protocol"}`);
      write("packages/protocol/src/index.ts", `export const A = "Ember";`);
      write("models.json", `{"about":"Ember"}`);
      write("tsconfig.base.json", "{}");
      write("node_modules/.pnpm/marked/index.js", "");
      mkdirSync(path.join(dir, "apps/worker/node_modules/@ember"), { recursive: true });
      symlinkSync(path.join(dir, "node_modules/.pnpm/marked"), path.join(dir, "apps/worker/node_modules/marked"));
      symlinkSync(path.join(dir, "packages/protocol"), path.join(dir, "apps/worker/node_modules/@ember/protocol"));
    });
    const named = (file: string) => path.join(dir, ".named-source", file);

    it("renames the Worker, the packages it imports and its pages, and copies migrations as they are", () => {
      nameWorker(dir, "Spark");
      expect(readFileSync(named("apps/worker/src/index.ts"), "utf8")).toContain('B = "Spark"');
      expect(readFileSync(named("packages/protocol/src/index.ts"), "utf8")).toBe('export const A = "Spark";');
      expect(readFileSync(named("apps/web/public/404.html"), "utf8")).toBe("<p>Spark</p>");
      expect(readFileSync(named("apps/worker/migrations/0001_a.sql"), "utf8")).toBe("INSERT INTO a VALUES ('Ember');");
      expect(existsSync(named("apps/worker/src/index.test.ts"))).toBe(false);
      // The Worker's packages lead to the renamed ones, and what they install to what's installed.
      expect(readFileSync(named("apps/worker/node_modules/@ember/protocol/src/index.ts"), "utf8")).toContain("Spark");
      expect(existsSync(named("apps/worker/node_modules/marked/index.js"))).toBe(true);
      // Git never sees it.
      expect(readFileSync(named(".gitignore"), "utf8")).toBe("*\n");
    });

    it("run again, writes only what changed and removes what's gone, so wrangler dev builds once", () => {
      nameWorker(dir, "Spark");
      const before = statSync(named("apps/worker/src/index.ts")).mtimeMs;
      write("packages/protocol/src/index.ts", `export const A = "Ember 2";`);
      write("packages/protocol/src/new.ts", "");
      nameWorker(dir, "Spark");
      expect(statSync(named("apps/worker/src/index.ts")).mtimeMs).toBe(before);
      expect(readFileSync(named("packages/protocol/src/index.ts"), "utf8")).toContain("Spark 2");
      rmSync(path.join(dir, "packages/protocol/src/new.ts"));
      nameWorker(dir, "Spark");
      expect(existsSync(named("packages/protocol/src/new.ts"))).toBe(false);
      // What's linked to is never what's removed.
      expect(existsSync(path.join(dir, "node_modules/.pnpm/marked/index.js"))).toBe(true);
    });
  });
});

describe("Spark's own Worker", () => {
  const config = dataOf(readFileSync(path.join(ROOT, "wrangler.jsonc"), "utf8")) as { main: string; build: { command: string; watch_dir: string[] } };

  it("is bundled from the renamed source, which wrangler's build makes from the root and from apps/worker", () => {
    expect(config.main).toBe(".named-source/apps/worker/src/index.ts");
    for (const watched of config.build.watch_dir) expect(existsSync(path.join(ROOT, watched)), watched).toBe(true);
    for (const cwd of [ROOT, path.join(ROOT, "apps/worker")]) {
      const { status, stderr } = spawnSync(config.build.command, { cwd, shell: true, encoding: "utf8", env: { ...process.env, WRANGLER_COMMAND: "dev" } });
      expect(status, stderr).toBe(0);
    }
  });

  it("names a new workspace Spark, and leaves the name nobody can take and the headers", () => {
    nameWorker(ROOT, "Spark");
    const named = (file: string) => readFileSync(path.join(ROOT, ".named-source", file), "utf8");
    expect(named("apps/worker/src/workspace.ts")).toContain('export const ACCOUNT_NAME = "Spark";');
    expect(named("packages/protocol/src/index.ts")).toContain('export const ASSISTANT_NAME = "Ember";');
    for (const [file, headers] of [
      ["chat-room.ts", ["User", "Room", "Session", "Authorized-At", "Address", "Banned", "Huddle"]],
      ["custom-domain.ts", ["Probe"]],
      ["headers.ts", ["Unset"]],
      ["workspace.ts", ["Credentials"]],
    ] as const)
      for (const header of headers) expect(named(`apps/worker/src/${file}`)).toContain(`= "X-Ember-${header}";`);
  });
});
