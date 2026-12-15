import { MAX_CAPTION_LENGTH } from "@ember/protocol/huddles";
import { CAPTION_LIBRARY, CAPTION_MODEL, CAPTION_MODELS, CAPTION_RUNTIME, CAPTION_WASM, CAPTION_WASM_BYTES, REREAD_MODEL, servedAt, type CaptionModel } from "./huddle-caption-files";
import { hasToSpare, pacedAfter, UNPACED, type CaptionPace } from "./huddle-caption-pace";
import { CAPTION_RATE, phrasesOf, type Phrase, type Phrases } from "./huddle-caption-phrases";
import type { Reading } from "./huddle-caption-log";
import { REREAD_WAIT_MS } from "./huddle-caption-rereads";

// The worker that captions a tab's own microphone in a huddle, apart from the page, so that nothing
// it does holds the page up, or the voices. It runs Moonshine's tiny speech model with transformers.js
// on ONNX Runtime Web's WebAssembly, on one thread, all from this origin (huddle-caption-files.ts).
// While its person speaks it reads the phrase so far again every half second, and once more, whole,
// when they pause, and tells the page the text each time. The first readings of a phrase are often
// wrong, and the later ones put them right. It times each reading, and reads only whole phrases once
// the computer can't keep up with more, or stops (huddle-caption-pace.ts).
//
// On a computer with enough to spare, a second worker with this same script runs a larger model, and
// reads each whole phrase once more, better (huddle-caption-rereads.ts). It's apart from the first so
// that its readings, which take longer, hold up none of the next phrase's.
//
// The microphone's sound comes from the audio engine's thread over a port (huddle-caption-tap.ts),
// and stays here, or goes to the second worker over a port between the two: only words leave them.
// The script is served with a policy of its own (public/_headers), which a worker goes by in place of
// its page's: it may load scripts and ask for files from this origin alone, and compile WebAssembly,
// which no page may.

/** What the page tells the worker. */
export type CaptionWorkerOrder =
  /** Loads the model, and numbers the phrases it hears from `first`. */
  | { type: "start"; first: number }
  /** Is the second worker: loads the larger model, and reads the whole phrases that come on `phrases`. */
  | { type: "start again"; phrases: MessagePort }
  /** Has each whole phrase read again from now by the second worker, which hears them on `port`, or with null, by nothing. */
  | { type: "reread"; port: MessagePort | null }
  /** Hears the microphone from now on `port`, at `rate` samples a second, in place of any it heard. */
  | { type: "hear"; port: MessagePort; rate: number };

/** What the worker tells the page. */
export type CaptionWorkerReport =
  /** How much of what it runs on has come, as a share of it all. */
  | { type: "loading"; share: number }
  /** The model is loaded, and it captions what it hears. */
  | { type: "ready" }
  /** The text of phrase `line` as it reads it now, and whether that's the last of it, or the whole phrase, which the second worker reads again. A whole phrase says how long it took to read. */
  | { type: "caption"; line: number; text: string; final: boolean; whole?: true; reading?: Reading }
  /** The second worker's text of the whole phrase `line`, and how long that took, or null when its turn came too late to read it. */
  | { type: "reread"; line: number; text: string | null; reading?: Reading }
  /** The computer keeps up with enough to spare for a second worker. It's told once. */
  | { type: "spare" }
  /** How it captions from now, the computer keeping up as it does. Once it's behind, it captions nothing more. */
  | { type: "pace"; pace: CaptionPace }
  /** It couldn't start, or stopped, and why, for the console. */
  | { type: "failed"; error: string };

/** What a worker has of its own, of what TypeScript's DOM types give a page. */
interface WorkerScope {
  postMessage(report: CaptionWorkerReport): void;
  onmessage: ((event: MessageEvent<CaptionWorkerOrder>) => void) | null;
  location: Location;
}
const scope = self as unknown as WorkerScope;
const report = (told: CaptionWorkerReport) => scope.postMessage(told);

/** What the worker uses of transformers.js, which it imports from this origin as it starts. */
interface Transformers {
  env: {
    allowRemoteModels: boolean;
    allowLocalModels: boolean;
    localModelPath: string;
    useBrowserCache: boolean;
    useWasmCache: boolean;
    useCustomCache: boolean;
    customCache: { match(asked: string | Request): Promise<Response | undefined>; put(): Promise<void> };
    backends: { onnx: { wasm: { wasmBinary?: ArrayBuffer; wasmPaths?: { mjs: string }; numThreads?: number } } };
  };
  pipeline(task: "automatic-speech-recognition", model: string, options: { device: "wasm"; dtype: Record<string, "q8"> }): Promise<Reader>;
}
/** The model, which reads speech at `CAPTION_RATE`. */
type Reader = (samples: Float32Array) => Promise<{ text: string }>;

/** The bytes at `path`, telling `came` how many have come so far, and `expected` how many the answer says there are. */
async function bytesAt(path: string, came: (bytes: number) => void, expected?: (bytes: number) => void): Promise<Blob> {
  const answer = await fetch(path);
  if (!answer.ok || !answer.body) throw new Error(`${path} answered ${answer.status}`);
  const length = Number(answer.headers.get("Content-Length"));
  if (length > 0) expected?.(length);
  const parts: Uint8Array<ArrayBuffer>[] = [];
  let loaded = 0;
  for (const reader = answer.body.getReader(); ; ) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    came((loaded += value.length));
  }
  return new Blob(parts);
}

/**
 * Loads the model, telling the page how much has come. The library asks for each of a model's files
 * twice, and can wait for ever when the browser's cache fails a large one, so the files are fetched
 * here, once each, and it's given them as though from a cache. The browser keeps them as it keeps
 * any file, so only a tab's first captions wait on the network.
 */
async function load(captionModel: CaptionModel): Promise<Reader> {
  const large = captionModel.files.filter(({ bytes }) => bytes !== undefined);
  const sizes = new Map<string, number>([[CAPTION_WASM, CAPTION_WASM_BYTES], ...large.map(({ name, bytes }) => [name, bytes!] as const)]);
  const loaded = new Map<string, number>();
  let told = -1;
  const tell = () => {
    const [has, all] = [[...loaded.values()], [...sizes.values()]].map((counts) => counts.reduce((sum, count) => sum + count, 0)) as [number, number];
    const percent = Math.min(99, Math.floor((100 * has) / all));
    if (percent !== told) report({ type: "loading", share: (told = percent) / 100 });
  };
  const pieces = new Map<string, number[]>();
  const came = (name: string, piece = 0) => (bytes: number) => {
    if (!sizes.has(name)) return;
    const has = pieces.get(name) ?? [];
    has[piece] = bytes;
    pieces.set(name, has);
    loaded.set(
      name,
      has.reduce((sum, each) => sum + each, 0),
    );
    tell();
  };
  const model = `${CAPTION_MODELS}${captionModel.name}/`;
  const files = new Map<string, Blob>();
  const { origin } = scope.location;
  const [{ env, pipeline }, packed] = await Promise.all([
    import(/* @vite-ignore */ `${origin}${CAPTION_LIBRARY}`) as Promise<Transformers>,
    bytesAt(CAPTION_WASM, came(CAPTION_WASM), (bytes) => void sizes.set(CAPTION_WASM, bytes)),
    ...captionModel.files.map(async (file) => {
      const parts = await Promise.all(servedAt(captionModel, file).map((path, piece) => bytesAt(path, came(file.name, piece))));
      files.set(model + file.name, new Blob(parts));
    }),
  ]);
  env.allowRemoteModels = false;
  env.allowLocalModels = true;
  env.localModelPath = CAPTION_MODELS;
  env.useBrowserCache = false;
  env.useWasmCache = false;
  env.useCustomCache = true;
  env.customCache = {
    async match(asked) {
      const file = files.get(new URL(typeof asked === "string" ? asked : asked.url, origin).pathname);
      return file && new Response(file, { headers: { "Content-Length": String(file.size) } });
    },
    async put() {},
  };
  env.backends.onnx.wasm.wasmBinary = await new Response(packed.stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();
  env.backends.onnx.wasm.wasmPaths = { mjs: `${origin}${CAPTION_RUNTIME}` };
  // More threads would read faster, and need the page isolated from other origins, whose pictures it shows.
  env.backends.onnx.wasm.numThreads = 1;
  const read = await pipeline("automatic-speech-recognition", captionModel.name, { device: "wasm", dtype: { encoder_model: "q8", decoder_model_merged: "q8" } });
  files.clear();
  // Its first reading is its slowest, so it reads a second of silence before anyone waits on it.
  await read(new Float32Array(CAPTION_RATE));
  return read;
}

/** The model, once it's loaded. */
let read: Reader | null = null;
/** What cuts the microphone's sound into phrases, while there's a microphone to hear. */
let phrases: Phrases | null = null;
/** The port the microphone's sound comes on. */
let heard: MessagePort | null = null;
/** The number the next microphone's phrases start at, so that no two phrases of a tab's have the same. */
let next = 0;
let paced = UNPACED;
/** The last reading asked of the model, which the next waits on: it reads one thing at a time. */
let last: Promise<unknown> = Promise.resolve();
/** Whether a phrase so far is being read, or waits to be: the next waits for it rather than behind it. */
let reading = false;
/** Where whole phrases go to be read again, while there's a second worker. */
let again: MessagePort | null = null;
/** Whether the page has been told there's enough to spare for one. */
let spared = false;
/** The lines the page has been told a text of that wasn't the whole phrase. */
const begun = new Set<number>();

/** What a caption says of `text`, as the model gave it: no longer than a caption gets. */
const captionOf = (text: string) => text.trim().slice(0, MAX_CAPTION_LENGTH);

/** Reads `phrase` once the readings asked for before it are done, times it, and answers its text and how long that took, or null once the computer has fallen behind, or when its turn comes after `until`. */
function textOf({ samples, seconds }: Pick<Phrase, "samples" | "seconds">, until = Infinity): Promise<{ text: string; reading: Reading } | null> {
  const asked = last.then(async () => {
    if (!read || paced.pace === "behind" || performance.now() > until) return null;
    const started = performance.now();
    const { text } = await read(samples);
    const ms = performance.now() - started;
    keepPace(seconds, ms);
    return { text: captionOf(text), reading: { seconds, ms } };
  });
  last = asked.catch(() => {});
  return asked;
}

/** Takes a reading of `seconds` of speech, which took `ms`, into how the computer keeps up, and tells the page when that changes how it captions. */
function keepPace(seconds: number, ms: number): void {
  const before = paced.pace;
  paced = pacedAfter(paced, seconds, ms);
  if (!spared && hasToSpare(paced)) {
    spared = true;
    report({ type: "spare" });
  }
  if (paced.pace === before) return;
  report({ type: "pace", pace: paced.pace });
  if (paced.pace === "behind") hearNothing();
}

function hearNothing(): void {
  heard?.close();
  heard = null;
  phrases = null;
}

/** Tells the page the whole of a phrase that has ended, and has the second worker read it again, where there's one, or with nothing, that a phrase it was told the start of had no words in it after all. */
async function finish(phrase: Phrase): Promise<void> {
  const got = phrase.brief ? { text: "" } : await textOf(phrase);
  const known = begun.delete(phrase.line);
  if (got === null || (got.text === "" && !known)) return;
  if (!again || got.text === "") return report({ type: "caption", line: phrase.line, ...got, final: true });
  report({ type: "caption", line: phrase.line, ...got, final: false, whole: true });
  again.postMessage(phrase, [phrase.samples.buffer]);
}

/** Reads a whole phrase again, as the second worker does, and tells the page its text. */
async function reread(phrase: Phrase): Promise<void> {
  const got = await textOf(phrase, performance.now() + REREAD_WAIT_MS);
  report({ type: "reread", line: phrase.line, ...(got ?? { text: null }) });
}

/** Tells the page a phrase as far as it's been said, unless it ended while that was read: its whole text is on its way, or there. */
async function refresh(phrase: Phrase): Promise<void> {
  reading = true;
  const text = (await textOf(phrase).finally(() => (reading = false)))?.text;
  if (!text || phrase.line < next) return;
  begun.add(phrase.line);
  report({ type: "caption", line: phrase.line, text, final: false });
}

/** Takes in the next the microphone heard, and has read what that leaves to read. */
function hear(frame: Float32Array): void {
  if (!phrases || !read) return;
  const ended = phrases.hear(frame);
  if (ended) {
    next = ended.line + 1;
    return void finish(ended).catch(failed);
  }
  if (paced.pace !== "live" || reading) return;
  const soFar = phrases.soFar();
  if (soFar) void refresh(soFar).catch(failed);
}

function failed(error: unknown): void {
  hearNothing();
  read = null;
  report({ type: "failed", error: String(error instanceof Error ? error.message : error).slice(0, 300) });
}

scope.onmessage = ({ data }) => {
  if (data.type === "start") {
    next = data.first;
    load(CAPTION_MODEL).then((loaded) => {
      read = loaded;
      report({ type: "ready" });
    }, failed);
    return;
  }
  if (data.type === "start again") {
    const { phrases: whole } = data;
    load(REREAD_MODEL).then((loaded) => {
      read = loaded;
      whole.onmessage = ({ data: phrase }: MessageEvent<Phrase>) => void reread(phrase).catch(failed);
      report({ type: "ready" });
    }, failed);
    return;
  }
  if (data.type === "reread") {
    again = data.port;
    return;
  }
  hearNothing();
  if (paced.pace === "behind") return;
  phrases = phrasesOf(data.rate, next);
  heard = data.port;
  heard.onmessage = ({ data: frame }: MessageEvent<Float32Array>) => hear(frame);
};
