// Fetches what a huddle's captions run on (src/lib/huddle-caption-files.ts) for the build to serve:
// Moonshine's tiny and base models from Hugging Face, each at one commit of its repository, and
// transformers.js and ONNX Runtime Web's WebAssembly from jsDelivr, at one version each. Every file is
// checked against its SHA-256 here, so the build serves these bytes or none. They aren't dependencies: the two packages
// bring some 470 MB with them, of which captions use three files.
//
// The files are kept in .captions/, beside this, so only the first build fetches them. To change a
// version, change its address and its files' hashes together (`shasum -a 256`).

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { gzipSync } from "node:zlib";
import { CAPTION_LIBRARY, CAPTION_MODEL, CAPTION_MODELS, CAPTION_PIECE_BYTES, CAPTION_RUNTIME, CAPTION_WASM, CAPTIONS_PATH, REREAD_MODEL, servedAt, type CaptionModel } from "./src/lib/huddle-caption-files.ts";

const TRANSFORMERS = "https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.3.2/dist/";
/** The version of ONNX Runtime Web that transformers.js 4.3.2 depends on. */
const ONNX_RUNTIME = "https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.0-dev.20260914-8d85527a0/dist/";
const MOONSHINE_TINY = "https://huggingface.co/onnx-community/moonshine-tiny-ONNX/resolve/a6da1241cd305dcd64eab1edbd615f2bb9aabb95/";
const MOONSHINE_BASE = "https://huggingface.co/onnx-community/moonshine-base-ONNX/resolve/b1e9b6aae3c3c7298f10c3798393fdf38e8fbbad/";

/** The hashes of the files both models have alike, by their names. */
const SHARED_HASHES: Record<string, string> = {
  "generation_config.json": "f9b3f711b57be7def2e50a8942f64f36ee0a55fad5b84ff93a687b6c5bcc1d44",
  "preprocessor_config.json": "fa43a7017ef85cd1d0fba0d9aae77c8adb16990ae6f11115631f41ec5d8aa679",
  "tokenizer.json": "7b913404bdd039af4756783218af4440bc07fb7d6d8258d677e34f95b3ec416f",
  "tokenizer_config.json": "edaee394565d428ea98a663ae7209cdcfeefc5585c42d7a570ff7c986df2cd15",
};
const TINY_HASHES: Record<string, string> = {
  ...SHARED_HASHES,
  "config.json": "558e1e02069137c796ace1e50c48d8fe451f04a295929138e6bea885517f0edb",
  "onnx/encoder_model_quantized.onnx": "c6fc4b7bc5af75c0591fd157a1f3829b533d18e9769a888fd95a62e470dd4f4a",
  "onnx/decoder_model_merged_quantized.onnx": "eed87831c3a6103534aae7d47a5d485025c659a1323901513961c39fe8a1a367",
};
const BASE_HASHES: Record<string, string> = {
  ...SHARED_HASHES,
  "config.json": "fab7241d1e9fc6c2370c4c6dfb5da79bb54d67ed9ab6b507ac51d29d2abe01d1",
  "onnx/encoder_model_quantized.onnx": "1dd9ab0a7f987113d30affcba5a068d11c8f90fa0223caa3e491ade431ad9751",
  "onnx/decoder_model_merged_quantized.onnx": "cc9f3cd6698a369c6008b41aa60aa3fb3322e7f03c9bdf19d8e6b7200afca4f3",
};

/** A file captions run on: where it's kept, as it's addressed, where it's served, in as many pieces, where it comes from, its hash as it comes, and whether it's served gzipped. */
interface CaptionFile {
  path: string;
  served: readonly string[];
  from: string;
  sha256: string;
  gzipped?: true;
}

const filesOf = (model: CaptionModel, from: string, hashes: Record<string, string>): CaptionFile[] =>
  model.files.map((file) => ({ path: `${CAPTION_MODELS}${model.name}/${file.name}`, served: servedAt(model, file), from: `${from}${file.name}`, sha256: hashes[file.name]! }));

const CAPTION_FILES: readonly CaptionFile[] = [
  { path: CAPTION_LIBRARY, served: [CAPTION_LIBRARY], from: `${TRANSFORMERS}transformers.min.js`, sha256: "8b5a3171f8876bab2b1820a7d65eb87628e3d30bb5ea85b9dd398e76eb34decb" },
  { path: CAPTION_RUNTIME, served: [CAPTION_RUNTIME], from: `${ONNX_RUNTIME}ort-wasm-simd-threaded.asyncify.mjs`, sha256: "0966b6105cd936744498aa60df7a22cbd47af3374dbc64a9ab561c08a71e3611" },
  { path: CAPTION_WASM, served: [CAPTION_WASM], from: `${ONNX_RUNTIME}ort-wasm-simd-threaded.asyncify.wasm`, sha256: "49871f5a4409519797e127440868a6d1923339d9185907f301a5b2a1d90af082", gzipped: true },
  ...filesOf(CAPTION_MODEL, MOONSHINE_TINY, TINY_HASHES),
  ...filesOf(REREAD_MODEL, MOONSHINE_BASE, BASE_HASHES),
];

/** Everywhere the files are served. */
export const CAPTION_PATHS: readonly string[] = CAPTION_FILES.flatMap(({ served }) => served);

/** How long a file has to come, which the largest takes a fraction of on a slow connection. */
const FETCH_TIMEOUT_MS = 5 * 60_000;

const hashOf = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

/** Where `file` is kept under `kept`, as it came. */
const keptAt = (kept: string, file: CaptionFile) => path.join(kept, file.path.slice(CAPTIONS_PATH.length + 1));

/** `file` as it's kept under `kept`, or null when it isn't there, or isn't the file its hash names. */
function keptFile(kept: string, file: CaptionFile): Buffer | null {
  const at = keptAt(kept, file);
  if (!existsSync(at)) return null;
  const bytes = readFileSync(at);
  return hashOf(bytes) === file.sha256 ? bytes : null;
}

/** Fetches `file` into `kept`, and throws if it doesn't come, or comes as anything but the file its hash names. */
async function fetchFile(kept: string, file: CaptionFile): Promise<void> {
  const answer = await fetch(file.from, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
  if (!answer.ok) throw new Error(`${file.from} answered ${answer.status}`);
  const bytes = new Uint8Array(await answer.arrayBuffer());
  const hash = hashOf(bytes);
  if (hash !== file.sha256) throw new Error(`${file.from} has the SHA-256 ${hash}, and not ${file.sha256}`);
  const at = keptAt(kept, file);
  mkdirSync(path.dirname(at), { recursive: true });
  // Written whole or not at all, should the build be stopped meanwhile.
  writeFileSync(`${at}.part`, bytes);
  renameSync(`${at}.part`, at);
}

/** Whether every file captions run on is kept under `kept`, each the file its hash names. */
export const captionFilesKept = (kept: string) => CAPTION_FILES.every((file) => keptFile(kept, file) !== null);

/** Fetches into `kept` whichever of the files isn't kept there yet, and throws if one doesn't come as its hash names it. */
export async function fetchCaptionFiles(kept: string): Promise<void> {
  for (const file of CAPTION_FILES) if (keptFile(kept, file) === null) await fetchFile(kept, file);
}

/** What's served at `served`, from the files kept under `kept`, or null where that's none of them. */
export function servedCaptionFile(kept: string, served: string): Buffer | null {
  const file = CAPTION_FILES.find((each) => each.served.includes(served));
  const bytes = file && keptFile(kept, file);
  if (!file || !bytes) return null;
  if (file.gzipped) return gzipSync(bytes, { level: 9 });
  if (file.served.length === 1) return bytes;
  const from = file.served.indexOf(served) * CAPTION_PIECE_BYTES;
  return bytes.subarray(from, from + CAPTION_PIECE_BYTES);
}
