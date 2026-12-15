// What a huddle's captions run on, which this origin serves under /captions/: Moonshine's tiny speech
// model (Useful Sensors', MIT), in the ONNX files onnx-community publishes of it, and what runs it,
// transformers.js (Hugging Face's, Apache 2.0) on ONNX Runtime Web's WebAssembly (Microsoft's, MIT).
// The policy of the worker that runs them (public/_headers) keeps it from asking anyone else for them,
// or for anything, and nobody else hears who turns captions on. The build fetches them, each checked against its hash (caption-files.ts beside
// vite.config.ts), and a build that couldn't has no captions (`canCaption` in huddle-captions.ts).

/** Where the files are served. */
export const CAPTIONS_PATH = "/captions";

/** transformers.js, as one module, which a worker imports. */
export const CAPTION_LIBRARY = `${CAPTIONS_PATH}/runtime/transformers.min.js`;
/** ONNX Runtime Web's module, which the library imports once it's told where it is. */
export const CAPTION_RUNTIME = `${CAPTIONS_PATH}/runtime/ort.mjs`;
/**
 * ONNX Runtime Web's WebAssembly, gzipped: as it comes it's larger than the 25 MiB a static file of a
 * Worker's can be, so the worker that runs it unpacks it.
 */
export const CAPTION_WASM = `${CAPTIONS_PATH}/runtime/ort.wasm.gz`;

/** What the library knows the model as, under `CAPTION_MODELS`. */
export const CAPTION_MODEL = "moonshine-tiny";
export const CAPTION_MODELS = `${CAPTIONS_PATH}/models/`;

/** The model's files, as the library asks for them under the model's name, with how many bytes the large ones are, which is most of what a tab downloads the first time. */
export const CAPTION_MODEL_FILES: ReadonlyArray<{ name: string; bytes?: number }> = [
  { name: "config.json" },
  { name: "generation_config.json" },
  { name: "preprocessor_config.json" },
  { name: "tokenizer.json" },
  { name: "tokenizer_config.json" },
  { name: "onnx/encoder_model_quantized.onnx", bytes: 7_937_661 },
  { name: "onnx/decoder_model_merged_quantized.onnx", bytes: 20_243_286 },
];

/** About how many bytes the gzipped WebAssembly is, where the answer that carries it doesn't say. */
export const CAPTION_WASM_BYTES = 6_600_000;
