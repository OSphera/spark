import type { UserId } from "@ember/protocol";
import type { CaptionPace } from "./huddle-caption-pace";
import tapUrl from "./huddle-caption-tap.ts?worker&url";
import type { CaptionWorkerOrder, CaptionWorkerReport } from "./huddle-caption-worker";
import { TOUCHES } from "./huddle-speaker";
import { whenShownAgain } from "./visibility";

// A huddle's captions. Each tab captions its own person, and nobody else: a speech model in a worker
// of the tab's reads what its microphone hears (huddle-caption-worker.ts), and the words go to the
// room, which passes them to everyone else in the huddle (`huddle.caption`). So a voice is turned into
// words on the computer of whoever it belongs to, and goes nowhere it didn't go already. A tab
// captions only once its person turns captions on, and the others see on their tile that it does.
//
// The first time, the tab downloads the model, some 35 MB, from Ember itself, which the browser
// keeps. A computer that can't keep up with reading a phrase while it's said reads each as it ends,
// and one that can't keep up with that stops captioning (huddle-caption-pace.ts): there's nowhere
// else for its captions to come from yet (huddle-caption-fallback.ts).
//
// Everyone in the huddle reads the captions there are, for a few seconds each, under the people in it.

/** How a tab's captions of its own person stand: off, on their way while the model loads, or on, at the pace the computer keeps up with. */
export type HuddleCaptioning = "off" | "starting" | Exclude<CaptionPace, "behind">;

/** Whether a tab captions its person, as the others see on their tile: once the model has loaded. */
export const isCaptioning = (captioning: HuddleCaptioning) => captioning === "live" || captioning === "pauses";

/** What a tab's person is told when their captions change pace, stop, or can't start. */
export const CAPTIONS_AFTER_PAUSES = "This computer can't keep up with captions word by word, so yours will show after each pause.";
export const CAPTIONS_BEHIND = "This computer can't keep up with captions, so yours are off.";
export const CAPTIONS_FAILED = "Captions couldn't start. Try again in a moment.";
/** And what the person of a tab that shows its huddle's bar is told when `name` asks everyone to be captioned. */
export const captionsAskedBy = (name: string) => `${name} asked everyone to turn on captions. Open the huddle to turn yours on.`;

/** Whether this build has what captions run on, which the build says of itself (vite.config.ts). */
const CAPTIONS_BUILT: boolean = __CAPTIONS__;

/**
 * Whether this tab can caption its person: the build has the model, and the browser has a worker to
 * run it in, WebAssembly to run it as, and an audio engine that hands a microphone's sound on.
 */
export const canCaption = () =>
  CAPTIONS_BUILT && typeof Worker === "function" && typeof WebAssembly === "object" && typeof AudioWorkletNode === "function" && typeof DecompressionStream === "function";

/** Where a browser remembers that its person has captions on, for its next huddle to start with them. */
const REMEMBERED = "ember:huddle-captions";

/** Whether this browser's person had captions on when they last chose, which its next huddle starts with. */
export function captionsRemembered(): boolean {
  try {
    return localStorage.getItem(REMEMBERED) === "on";
  } catch {
    return false;
  }
}

/** Remembers in this browser whether its person has captions on, as they turn them on or off. A browser that keeps nothing forgets. */
export function rememberCaptions(on: boolean): void {
  try {
    if (on) localStorage.setItem(REMEMBERED, "on");
    else localStorage.removeItem(REMEMBERED);
  } catch {
    // Their next huddle starts without them.
  }
}

/** What a tab's captioner tells its huddle. */
export interface CaptionerHeard {
  /** How much of the model has come, as a share of it all. */
  loading(share: number): void;
  /** The model has loaded, and what the microphone hears is captioned from now. */
  ready(): void;
  /** The text of phrase `line` of its person's, as it reads now, and whether that's the whole phrase. */
  said(line: number, text: string, final: boolean): void;
  /** The computer keeps up with captions only at `pace` now. Behind, the captioner has stopped. */
  paced(pace: CaptionPace): void;
  /** It couldn't start, or has stopped, for another reason. */
  failed(): void;
}

/** What captions a tab's own microphone. */
export interface HuddleCaptioner {
  /** Captions what `microphone` hears from now, in place of any it captioned, or with null, nothing. */
  hear(microphone: MediaStreamTrack | null): void;
  /** Stops, for good. */
  stop(): void;
}

/**
 * Starts captioning: loads the model in a worker, numbering the phrases it hears from `first`, and
 * tells `heard` how that goes, and each caption. Its audio engine is its own, which a browser lets run
 * that's started as its person clicks. Started without a click, as by a huddle that begins with the
 * captions its person had on last time, it runs once they've touched the page.
 */
export function captioner(first: number, heard: CaptionerHeard): HuddleCaptioner {
  let stopped = false;
  let microphone: MediaStreamTrack | null = null;
  /** What feeds the microphone to the tap, while there's one. */
  let source: MediaStreamAudioSourceNode | null = null;
  const worker = new Worker(new URL("./huddle-caption-worker.ts", import.meta.url), { type: "module" });
  const order = (told: CaptionWorkerOrder, transfer: Transferable[] = []) => worker.postMessage(told, transfer);
  const engine = new AudioContext();
  /** The tap, once the engine has loaded its module, which hands the worker what it's fed. */
  const tap = engine.audioWorklet.addModule(tapUrl).then(() => {
    const node = new AudioWorkletNode(engine, "caption-tap", { numberOfInputs: 1, numberOfOutputs: 1, channelCount: 1, channelCountMode: "explicit" });
    // An engine runs only what leads to its output, so the tap does, through a gain that lets none of it be heard.
    const silence = engine.createGain();
    silence.gain.value = 0;
    node.connect(silence).connect(engine.destination);
    return node;
  });

  const fail = () => {
    if (stopped) return;
    stop();
    heard.failed();
  };

  function stop() {
    stopped = true;
    stopWatchingPage();
    worker.terminate();
    source?.disconnect();
    source = null;
    void engine.close().catch(() => {});
  }

  /** Feeds the microphone there is now to the tap, and tells the worker where its sound comes from. */
  async function feed() {
    const fed = microphone;
    const node = await tap;
    if (stopped || fed !== microphone) return;
    source?.disconnect();
    source = null;
    if (!fed) return;
    const { port1, port2 } = new MessageChannel();
    node.port.postMessage({ to: port1 }, [port1]);
    order({ type: "hear", port: port2, rate: engine.sampleRate }, [port2]);
    source = engine.createMediaStreamSource(new MediaStream([fed]));
    source.connect(node);
  }

  worker.onmessage = ({ data }: MessageEvent<CaptionWorkerReport>) => {
    if (stopped) return;
    switch (data.type) {
      case "loading":
        return heard.loading(data.share);
      case "ready":
        return heard.ready();
      case "caption":
        return heard.said(data.line, data.text, data.final);
      case "pace":
        if (data.pace === "behind") stop();
        return heard.paced(data.pace);
      case "failed":
        console.warn("Captions stopped", data.error);
        return fail();
    }
  };
  worker.onerror = fail;
  tap.catch(fail);
  const run = () => {
    if (engine.state !== "running") void engine.resume().catch(() => {});
  };
  // In the capture phase, which hears a click that whatever it lands on keeps to itself.
  for (const touch of TOUCHES) document.addEventListener(touch, run, true);
  // A phone's browser stops the engine while the page is hidden, and leaves it stopped as the page shows again.
  const stopWatchingShown = whenShownAgain(run);
  const stopWatchingPage = () => {
    stopWatchingShown();
    for (const touch of TOUCHES) document.removeEventListener(touch, run, true);
  };
  order({ type: "start", first });

  return {
    hear(next) {
      if (stopped || next === microphone) return;
      microphone = next;
      void feed().catch(fail);
    },
    stop,
  };
}

/** How long a caption shows after it last changed. */
export const CAPTION_SHOWS_MS = 6_000;
/** The most captions that show at once: with more, the oldest go early. */
export const MOST_CAPTIONS = 3;

/** A caption that shows: whose it is, which of their phrases, its text now, and whether that's the whole phrase. */
export interface ShownCaption {
  userId: UserId;
  line: number;
  text: string;
  final: boolean;
}

/** What a huddle shows of its captions: those that show, in the order their phrases began, and while the tab's own are on their way, how much of the model has come, as a share of it. */
export interface ShownCaptions {
  captions: readonly ShownCaption[];
  loading: number | null;
}

export const NO_CAPTIONS: ShownCaptions = { captions: [], loading: null };

/** What shows a huddle's captions. */
export interface HuddleCaptions {
  /** Shows the text of `whose` phrase `line` from now, in place of any it showed of that phrase. */
  show(whose: UserId, line: number, text: string, final: boolean): void;
  /** Shows how much of the model has come, while the tab's own captions are on their way, or with null, nothing of that. */
  load(share: number | null): void;
  /** Shows nothing more of `whose`, who has left, or is captioned no longer. */
  forget(whose: UserId): void;
  /** Shows none of them, for good. */
  stop(): void;
}

/** Has `changed` hear the captions that show whenever one comes, changes or goes. */
export function captionsShown(changed: (shown: ShownCaptions) => void): HuddleCaptions {
  let captions: ShownCaption[] = [];
  let loading: number | null = null;
  const going = new Map<ShownCaption, ReturnType<typeof setTimeout>>();
  /** The latest phrase of each person's that showed whole, after which nothing more of it, or of one before it, is shown. */
  const done = new Map<UserId, number>();
  const tell = () => changed({ captions, loading });
  const isOf = (whose: UserId, line: number) => (caption: ShownCaption) => caption.userId === whose && caption.line === line;

  const drop = (gone: readonly ShownCaption[]) => {
    for (const caption of gone) {
      clearTimeout(going.get(caption));
      going.delete(caption);
    }
    captions = captions.filter((caption) => !gone.includes(caption));
  };

  return {
    show(whose, line, text, final) {
      if (line <= (done.get(whose) ?? -1)) return;
      if (final) done.set(whose, line);
      const before = captions.find(isOf(whose, line));
      if (before) {
        clearTimeout(going.get(before));
        going.delete(before);
      }
      if (text === "") {
        if (!before) return;
        captions = captions.filter((caption) => caption !== before);
        return tell();
      }
      const caption: ShownCaption = { userId: whose, line, text, final };
      captions = before ? captions.map((each) => (each === before ? caption : each)) : [...captions, caption];
      going.set(
        caption,
        setTimeout(() => {
          drop([caption]);
          tell();
        }, CAPTION_SHOWS_MS),
      );
      if (captions.length > MOST_CAPTIONS) drop(captions.slice(0, captions.length - MOST_CAPTIONS));
      tell();
    },
    load(share) {
      if (share === loading) return;
      loading = share;
      tell();
    },
    forget(whose) {
      done.delete(whose);
      const theirs = captions.filter(({ userId }) => userId === whose);
      if (theirs.length === 0) return;
      drop(theirs);
      tell();
    },
    stop() {
      if (captions.length === 0 && loading === null) return;
      drop(captions);
      loading = null;
      tell();
    },
  };
}
