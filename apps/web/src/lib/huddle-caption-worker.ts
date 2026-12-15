import { MAX_CAPTION_LENGTH } from "@ember/protocol/huddles";
import { CAPTION_LIBRARY, CAPTION_MODEL, CAPTION_MODEL_FILES, CAPTION_MODELS, CAPTION_RUNTIME, CAPTION_WASM, CAPTION_WASM_BYTES } from "./huddle-caption-files";
import { pacedAfter, UNPACED, type CaptionPace } from "./huddle-caption-pace";
import { CAPTION_RATE, phrasesOf, type Phrase, type Phrases } from "./huddle-caption-phrases";

// The worker that captions a tab's own microphone in a huddle, apart from the page, so that nothing
// it does holds the page up, or the voices. It runs Moonshine's tiny speech model with transformers.js
// on ONNX Runtime Web's WebAssembly, on one thread, all from this origin (huddle-caption-files.ts).
// While its person speaks it reads the phrase so far again every half second, and once more, whole,
// when they pause, and tells the page the text each time. The first readings of a phrase are often
// wrong, and the later ones put them right. It times each reading, and reads only whole phrases once
// the computer can't keep up with more, or stops (huddle-caption-pace.ts).
//
// The microphone's sound comes from the audio engine's thread over a port (huddle-caption-tap.ts),
// and stays here: only words leave the worker. Its script is served with a policy of its own
// (public/_headers), which a worker goes by in place of its page's: it may load scripts and ask for
// files from this origin alone, and compile WebAssembly, which no page may.

/** What the page tells the worker. */
export type CaptionWorkerOrder =
  /** Loads the model, and numbers the phrases it hears from `first`. */
  | { type: "start"; first: number }
  /** Hears the microphone from now on `port`, at `rate` samples a second, in place of any it heard. */
  | { type: "hear"; port: MessagePort; rate: number };

/** What the worker tells the page. */
export type CaptionWorkerReport =
  /** How much of what it runs on has come, as a share of it all. */
  | { type: "loading"; share: number }
  /** The model is loaded, and it captions what it hears. */
  | { type: "ready" }
  /** The text of phrase `line` as it reads it now, and whether that's the whole phrase. */
  | { type: "caption"; line: number; text: string; final: boolean }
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
async function load(): Promise<Reader> {
  const large = CAPTION_MODEL_FILES.filter(({ bytes }) => bytes !== undefined);
  const sizes = new Map<string, number>([[CAPTION_WASM, CAPTION_WASM_BYTES], ...large.map(({ name, bytes }) => [name, bytes!] as const)]);
  const loaded = new Map<string, number>();
  let told = -1;
  const tell = () => {
    const [has, all] = [[...loaded.values()], [...sizes.values()]].map((counts) => counts.reduce((sum, count) => sum + count, 0)) as [number, number];
    const percent = Math.min(99, Math.floor((100 * has) / all));
    if (percent !== told) report({ type: "loading", share: (told = percent) / 100 });
  };
  const came = (name: string) => (bytes: number) => {
    if (!sizes.has(name)) return;
    loaded.set(name, bytes);
    tell();
  };
  const model = `${CAPTION_MODELS}${CAPTION_MODEL}/`;
  const files = new Map<string, Blob>();
  const { origin } = scope.location;
  const [{ env, pipeline }, packed] = await Promise.all([
    import(/* @vite-ignore */ `${origin}${CAPTION_LIBRARY}`) as Promise<Transformers>,
    bytesAt(CAPTION_WASM, came(CAPTION_WASM), (bytes) => void sizes.set(CAPTION_WASM, bytes)),
    ...CAPTION_MODEL_FILES.map(async ({ name }) => void files.set(model + name, await bytesAt(model + name, came(name)))),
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
  const read = await pipeline("automatic-speech-recognition", CAPTION_MODEL, { device: "wasm", dtype: { encoder_model: "q8", decoder_model_merged: "q8" } });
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
/** The lines the page has been told a text of that wasn't the whole phrase. */
const begun = new Set<number>();

/** What a caption says of `text`, as the model gave it: no longer than a caption gets. */
const captionOf = (text: string) => text.trim().slice(0, MAX_CAPTION_LENGTH);

/** Reads `phrase` once the readings asked for before it are done, times it, and answers its text, or null once the computer has fallen behind. */
function textOf({ samples, seconds }: Phrase): Promise<string | null> {
  const asked = last.then(async () => {
    if (!read || paced.pace === "behind") return null;
    const started = performance.now();
    const { text } = await read(samples);
    keepPace(seconds, performance.now() - started);
    return captionOf(text);
  });
  last = asked.catch(() => {});
  return asked;
}

/** Takes a reading of `seconds` of speech, which took `ms`, into how the computer keeps up, and tells the page when that changes how it captions. */
function keepPace(seconds: number, ms: number): void {
  const before = paced.pace;
  paced = pacedAfter(paced, seconds, ms);
  if (paced.pace === before) return;
  report({ type: "pace", pace: paced.pace });
  if (paced.pace === "behind") hearNothing();
}

function hearNothing(): void {
  heard?.close();
  heard = null;
  phrases = null;
}

/** Tells the page the whole of a phrase that has ended, or with nothing, that a phrase it was told the start of had no words in it after all. */
async function finish(phrase: Phrase): Promise<void> {
  const text = phrase.brief ? "" : await textOf(phrase);
  const known = begun.delete(phrase.line);
  if (text === null || (text === "" && !known)) return;
  report({ type: "caption", line: phrase.line, text, final: true });
}

/** Tells the page a phrase as far as it's been said, unless it ended while that was read: its whole text is on its way, or there. */
async function refresh(phrase: Phrase): Promise<void> {
  reading = true;
  const text = await textOf(phrase).finally(() => (reading = false));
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
    load().then((loaded) => {
      read = loaded;
      report({ type: "ready" });
    }, failed);
    return;
  }
  hearNothing();
  if (paced.pace === "behind") return;
  phrases = phrasesOf(data.rate, next);
  heard = data.port;
  heard.onmessage = ({ data: frame }: MessageEvent<Float32Array>) => hear(frame);
};
