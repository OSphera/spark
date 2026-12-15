// Hands what a huddle's microphone hears to the worker that captions it (huddle-caption-worker.ts),
// from the browser's audio thread, a frame at a time, over a port the page gives it: nothing of it
// passes through the page. It's a module of its own, which the audio engine loads (huddle-captions.ts).

/** What an audio engine's thread has that a page hasn't, which TypeScript's DOM types leave out. */
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
}
declare function registerProcessor(name: string, processor: new () => AudioWorkletProcessor): void;

/** How many samples a frame is: 85 ms of a microphone at 48 kHz. */
const FRAME = 4096;

class CaptionTap extends AudioWorkletProcessor {
  private held = new Float32Array(FRAME);
  private count = 0;
  /** Where the frames go, once the page has said. */
  private to: MessagePort | null = null;

  constructor() {
    super();
    this.port.onmessage = ({ data }: MessageEvent<{ to: MessagePort }>) => void (this.to = data.to);
  }

  process(inputs: Float32Array[][]): boolean {
    const channel = inputs[0]?.[0];
    if (!channel) return true;
    for (const sample of channel) {
      this.held[this.count++] = sample;
      if (this.count < FRAME) continue;
      this.to?.postMessage(this.held, [this.held.buffer]);
      this.held = new Float32Array(FRAME);
      this.count = 0;
    }
    return true;
  }
}

registerProcessor("caption-tap", CaptionTap);
