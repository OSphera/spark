// What a huddle's captions run on, which this origin serves under /captions/: Moonshine's tiny speech
// model, and its base one, which reads each whole phrase again (both Useful Sensors', MIT), in the
// ONNX files onnx-community publishes of them, and what runs them, transformers.js (Hugging Face's, Apache 2.0) on ONNX Runtime Web's WebAssembly (Microsoft's, MIT).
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

export const CAPTION_MODELS = `${CAPTIONS_PATH}/models/`;

/** The most bytes of a model's file that are served as one: a static file of a Worker's can be 25 MiB, so a larger one is served in pieces, which the worker puts together. */
export const CAPTION_PIECE_BYTES = 24 * 1024 * 1024;

/** A speech model: what the library knows it as, under `CAPTION_MODELS`, and its files, as the library asks for them under that name, with how many bytes the large ones are, which is most of what a tab downloads the first time. */
export interface CaptionModel {
  name: string;
  files: ReadonlyArray<{ name: string; bytes?: number }>;
}

const SMALL_FILES = [{ name: "config.json" }, { name: "generation_config.json" }, { name: "preprocessor_config.json" }, { name: "tokenizer.json" }, { name: "tokenizer_config.json" }];

/** The model that reads a phrase again and again while it's said. */
export const CAPTION_MODEL: CaptionModel = {
  name: "moonshine-tiny",
  files: [...SMALL_FILES, { name: "onnx/encoder_model_quantized.onnx", bytes: 7_937_661 }, { name: "onnx/decoder_model_merged_quantized.onnx", bytes: 20_243_286 }],
};

/** The model that reads each whole phrase once more (huddle-caption-rereads.ts): better, and half as fast. */
export const REREAD_MODEL: CaptionModel = {
  name: "moonshine-base",
  files: [...SMALL_FILES, { name: "onnx/encoder_model_quantized.onnx", bytes: 20_513_063 }, { name: "onnx/decoder_model_merged_quantized.onnx", bytes: 42_498_870 }],
};

/** Where a model's file is served: at its name, or in pieces, each at its name and which piece it is. */
export function servedAt({ name: model }: CaptionModel, { name, bytes = 0 }: CaptionModel["files"][number]): string[] {
  const whole = `${CAPTION_MODELS}${model}/${name}`;
  const pieces = Math.ceil(bytes / CAPTION_PIECE_BYTES);
  return pieces > 1 ? Array.from({ length: pieces }, (_, nth) => `${whole}.${nth + 1}`) : [whole];
}

/** About how many bytes the gzipped WebAssembly is, where the answer that carries it doesn't say. */
export const CAPTION_WASM_BYTES = 6_600_000;
