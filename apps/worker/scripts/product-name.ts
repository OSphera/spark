import { readFileSync } from "node:fs";
import { parse, type DefaultTreeAdapterMap } from "parse5";
import ts from "typescript";

// The product's name, and the build's step that writes it. Spark's source is Ember's wherever it can be,
// so that Ember's changes cherry-pick cleanly, and it goes on saying "Ember": what people see is renamed as
// the web app (apps/web/vite.config.ts) and the Worker (name-worker.ts) are built, and check-name.ts fails
// a build that still says it. docs/upstream.md#the-name says how to work with it.

/** The one place that says what this is called, and which names in the source it takes the place of. A fork of Spark adds "Spark". */
export const PRODUCT = { name: "Spark", replaces: ["Ember"] };

/** What stays as the source has it, in the build and for its check, and why. */
export const EXCEPTIONS: readonly { reason: string; constant?: string; file?: string; text?: string }[] = [
  { constant: "ASSISTANT_NAME", reason: "The name nobody can take (isReservedName), which both sides compare names with, and which servers may have stored as @ember's." },
  { text: "X-Ember-", reason: "Headers the Worker and its Durable Objects read, which must match across versions during a deploy." },
  ...["update-spark.yml", "update-spark-beta.yml"].map((file) => ({
    file,
    reason: "The workflow a copy is given to commit on GitHub, which update-spark.ts then compares with the release's, so a changed one would always look out of date.",
  })),
  ...["The models Ember offers besides", "Every copy of Ember reads this file"].map((text) => ({ text, reason: "A note in models.json for whoever edits it, bundled with its data and shown nowhere." })),
  { text: "Ember by NYLLON", reason: "Credit to Ember's makers." },
];

/** The name to build with: PRODUCT's, or SPARK_PRODUCT_NAME, which the browser tests set to "Ember", as their expectations are Ember's. */
export function productNameFrom(env: Record<string, string | undefined>): string {
  const name = env.SPARK_PRODUCT_NAME || PRODUCT.name;
  // It's written into string literals, templates, JSX and HTML as it is.
  if (!/^[\p{L}\p{N}](?:[\p{L}\p{N} .-]*[\p{L}\p{N}])?$/u.test(name)) throw new Error(`SPARK_PRODUCT_NAME can have only letters, digits, spaces, dots and hyphens, not ${JSON.stringify(name)}.`);
  return name;
}

/** The names to replace with `name`, which is never replaced with itself. */
export const replacedBy = (name: string, replaces: readonly string[] = PRODUCT.replaces) => replaces.filter((old) => old !== name);

interface Range {
  start: number;
  end: number;
}

const blank = (text: string) => text.replace(/[^\n]/g, " ");

/** `text` with what must stay blanked out, at the same length: addresses and the exceptions' texts. */
export const withoutKept = (text: string) =>
  EXCEPTIONS.reduce((left, { text: kept }) => (kept ? left.replaceAll(kept, blank) : left), text.replace(/https?:\/\/[^\s"'`<>]+/g, blank));

/**
 * `text`, as a file has it, with each old name as a word of its own renamed, and "an" before it made "a"
 * where the new name takes that. A hyphen or underscore beside a name makes it part of a longer one, such as
 * a header's, but for "Ember_" alone, which starts the name of a file people share (apps/web/src/lib/share.ts).
 */
function renamedText(text: string, name: string, replaces: readonly string[], escapes: boolean): string {
  const old = replaces.join("|");
  if (new RegExp(`^(?:${old})_$`).test(text)) return `${name}_`;
  // Blanked, so that an escape before the name, such as \n, isn't taken for a letter of it.
  const readable = withoutKept(escapes ? text.replace(/\\(?:u\{[^}]*\}|u[\da-fA-F]{4}|x[\da-fA-F]{2}|[\s\S])/g, blank) : text);
  let renamed = "";
  let from = 0;
  for (const match of readable.matchAll(new RegExp(`(?<![\\w$@/.-])(?:([Aa])n(\\s+))?(?:${old})(?![\\w-])`, "g"))) {
    const [found, article, space] = match;
    renamed += text.slice(from, match.index) + (article ? `${article}${/^[AEIOU]/i.test(name) ? "n" : ""}${space}` : "") + name;
    from = match.index + found.length;
  }
  return renamed + text.slice(from);
}

/** `code` with `change` made to each of `ranges`, which are in order. */
function changed(code: string, ranges: readonly Range[], change: (text: string) => string): string {
  let result = "";
  let from = 0;
  for (const { start, end } of ranges) {
    result += code.slice(from, start) + change(code.slice(start, end));
    from = end;
  }
  return result + code.slice(from);
}

const isModulePath = ({ parent }: ts.Node) =>
  ts.isImportDeclaration(parent) ||
  ts.isExportDeclaration(parent) ||
  ts.isExternalModuleReference(parent) ||
  ts.isModuleDeclaration(parent) ||
  (ts.isLiteralTypeNode(parent) && ts.isImportTypeNode(parent.parent)) ||
  (ts.isCallExpression(parent) && parent.expression.kind === ts.SyntaxKind.ImportKeyword);

const isKey = (node: ts.Node) =>
  (ts.isPropertyAssignment(node.parent) && node.parent.name === node) || (ts.isElementAccessExpression(node.parent) && node.parent.argumentExpression === node);

const isKeptConstant = ({ parent }: ts.Node) =>
  ts.isVariableDeclaration(parent) && ts.isIdentifier(parent.name) && EXCEPTIONS.some(({ constant }) => constant === (parent.name as ts.Identifier).text);

/** What the exceptions' files say, which the app has as strings. */
const KEPT_FILES = new Set(EXCEPTIONS.flatMap(({ file }) => (file ? [readFileSync(new URL(file, import.meta.url), "utf8")] : [])));

/** Where `code` has text: its strings, its templates' and its JSX's, without their quotes. Keys, too, for the check. */
export function textIn(file: string, code: string, keys = false): Range[] {
  const kind = /\.[jt]sx$/.test(file) ? ts.ScriptKind.TSX : /\.[cm]?js$/.test(file) ? ts.ScriptKind.JS : ts.ScriptKind.TS;
  const source = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true, kind);
  const ranges: Range[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isJsxText(node)) ranges.push({ start: node.pos, end: node.end });
    else if (ts.isStringLiteralLike(node)) {
      if (!isModulePath(node) && !isKeptConstant(node) && !KEPT_FILES.has(node.text) && (keys || !isKey(node))) ranges.push({ start: node.getStart(source) + 1, end: node.end - 1 });
    } else if (ts.isTemplateHead(node) || ts.isTemplateMiddle(node)) ranges.push({ start: node.getStart(source) + 1, end: node.end - 2 });
    else if (ts.isTemplateTail(node)) ranges.push({ start: node.getStart(source) + 1, end: node.end - 1 });
    ts.forEachChild(node, visit);
  };
  visit(source);
  return ranges;
}

const says = (code: string, replaces: readonly string[]) => replaces.some((old) => code.includes(old));

/** `code`, TypeScript or JavaScript, with what its text calls the product renamed. Its lines stay where they are, so sourcemaps do. */
export function renamedScript(file: string, code: string, name: string, replaces: readonly string[] = PRODUCT.replaces): string {
  const old = replacedBy(name, replaces);
  return says(code, old) ? changed(code, textIn(file, code), (text) => renamedText(text, name, old, true)) : code;
}

/** The attributes whose text people see or hear. */
const SEEN_ATTRIBUTES = new Set(["alt", "aria-label", "content", "label", "placeholder", "title", "value"]);

/** Where `html` has text people see, and where its scripts are. */
export function partsOf(html: string): { text: Range[]; scripts: Range[] } {
  const text: Range[] = [];
  const scripts: Range[] = [];
  const visit = (node: DefaultTreeAdapterMap["node"]): void => {
    const at = "sourceCodeLocation" in node ? node.sourceCodeLocation : undefined;
    if (node.nodeName === "#text" && at) {
      const parent = (node as DefaultTreeAdapterMap["textNode"]).parentNode?.nodeName;
      if (parent !== "style") (parent === "script" ? scripts : text).push({ start: at.startOffset, end: at.endOffset });
    }
    if ("attrs" in node && at && "attrs" in at)
      for (const [name, { startOffset, endOffset }] of Object.entries(at.attrs ?? {}))
        if (SEEN_ATTRIBUTES.has(name)) text.push({ start: startOffset + name.length, end: endOffset });
    if ("content" in node) visit(node.content);
    if ("childNodes" in node) node.childNodes.forEach(visit);
  };
  visit(parse(html, { sourceCodeLocationInfo: true }));
  return { text, scripts };
}

/** A page with what it calls the product renamed. */
export function renamedHtml(html: string, name: string, replaces: readonly string[] = PRODUCT.replaces): string {
  const old = replacedBy(name, replaces);
  if (!says(html, old)) return html;
  const { text, scripts } = partsOf(html);
  const inScripts = new Set(scripts);
  const inOrder = [...text, ...scripts].sort((a, b) => a.start - b.start);
  let at = 0;
  return changed(html, inOrder, (part) => (inScripts.has(inOrder[at++]!) ? renamedScript("page.js", part, name, replaces) : renamedText(part, name, old, false)));
}

/** A file renamed as its kind is: scripts and pages. Any other stays as it is, migrations among them, which databases have applied. */
export function renamedFile(file: string, text: string, name: string, replaces: readonly string[] = PRODUCT.replaces): string {
  if (/\.([cm]?[jt]s|[jt]sx)$/.test(file)) return renamedScript(file, text, name, replaces);
  return /\.(html|svg)$/.test(file) ? renamedHtml(text, name, replaces) : text;
}
