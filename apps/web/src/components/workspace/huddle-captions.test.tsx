import type { User } from "@ember/protocol";
import type { HuddlePerson } from "@ember/protocol/huddles";
import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { NO_CAPTIONS } from "@/lib/huddle-captions";
import { showCaptions, showHuddle, type JoinedHuddle } from "@/lib/huddle-store";
import { HuddleCaptions } from "./huddle-captions";
import { CaptionsTool } from "./huddle-tools";

/** Whether the browser can caption, which jsdom's can't: it has no worker, nor an audio engine. */
const can = vi.hoisted(() => ({ caption: true }));
vi.mock("@/lib/huddle-captions", async (original) => ({ ...(await original<typeof import("@/lib/huddle-captions")>()), canCaption: () => can.caption }));

const ada: User = { id: "ada", name: "Ada Lovelace" };
const sam: User = { id: "sam", name: "Sam Rivera" };
const inHuddle = (user: User, changes: Partial<HuddlePerson> = {}): HuddlePerson => ({ user, muted: false, audio: true, video: false, screen: false, ...changes });
const huddle = (changes: Partial<JoinedHuddle> = {}): JoinedHuddle => ({
  roomId: "general",
  connected: true,
  you: ada,
  people: [inHuddle(sam, { captioned: true }), inHuddle(ada)],
  muted: false,
  sticker: null,
  unstable: false,
  captioning: "off",
  captionsAsked: null,
  microphone: true,
  microphoneId: "",
  speakerId: "",
  camera: null,
  watched: new Map(),
  screen: null,
  screens: new Map(),
  open: true,
  thread: true,
  ...changes,
});
const controls = () => ({ leave: vi.fn(), setMuted: vi.fn(), setCamera: vi.fn(), setScreen: vi.fn(), setOpen: vi.fn(), setThread: vi.fn(), setDevice: vi.fn(), setCameraSize: vi.fn(), switchCamera: vi.fn(), invite: vi.fn(), setSticker: vi.fn(), react: vi.fn(), setCaptions: vi.fn(), askForCaptions: vi.fn(), declineCaptions: vi.fn() });

afterEach(() => {
  can.caption = true;
  act(() => {
    showCaptions(NO_CAPTIONS);
    showHuddle(null);
  });
});

describe("A huddle's captions", () => {
  it("show what each captioned person says, by their name, or as yours, and nothing while nobody is", () => {
    const { container } = render(<HuddleCaptions huddle={huddle()} />);
    expect(container).toBeEmptyDOMElement();
    act(() =>
      showCaptions({
        captions: [
          { userId: "sam", line: 3, text: "On Tuesday, Margaret moved the budget meeting.", final: true },
          { userId: "ada", line: 0, text: "Could somebody", final: false },
          // Of someone who has left, which the tab forgets as they do.
          { userId: "gone", line: 0, text: "Unseen", final: true },
        ],
        loading: null,
      }),
    );
    const lines = within(screen.getByRole("list", { name: "Captions" })).getAllByRole("listitem");
    expect(lines.map((line) => line.textContent)).toEqual(["Sam Rivera: On Tuesday, Margaret moved the budget meeting.", "You: Could somebody"]);
    // A screen reader's person hears the voices, so the words aren't said to them a second time.
    expect(container.querySelector("[aria-live]")).toBeNull();
  });

  it("say how much of the speech model has come while your own are on their way", () => {
    render(<HuddleCaptions huddle={huddle({ captioning: "starting" })} />);
    expect(screen.getByRole("status")).toHaveTextContent("Getting your captions ready…");
    act(() => showCaptions({ captions: [], loading: 0.42 }));
    expect(screen.getByRole("status")).toHaveTextContent("Getting your captions ready… 42%");
  });
});

describe("Asking for captions", () => {
  it("is offered to someone who's captioned while someone else isn't, once in a huddle", async () => {
    const asked = controls();
    const captioned = huddle({ captioning: "live", people: [inHuddle(sam), inHuddle(ada, { captioned: true })] });
    act(() => showHuddle(captioned, asked));
    const user = userEvent.setup();
    const { rerender } = render(<HuddleCaptions huddle={captioned} />);
    await user.click(screen.getByRole("button", { name: "Ask everyone to turn on captions" }));
    expect(asked.askForCaptions).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("button")).toBeNull();

    // Not while everyone else is captioned already, nor to someone who isn't captioned themselves.
    rerender(<HuddleCaptions huddle={huddle({ roomId: "other", captioning: "live" })} />);
    expect(screen.queryByRole("button")).toBeNull();
    rerender(<HuddleCaptions huddle={huddle({ roomId: "other", people: [inHuddle(sam), inHuddle(ada)] })} />);
    expect(screen.queryByRole("button")).toBeNull();
    // In another huddle it's offered again, and can be closed unasked.
    rerender(<HuddleCaptions huddle={{ ...captioned, roomId: "other" }} />);
    await user.click(screen.getByRole("button", { name: "Don’t ask everyone to turn on captions" }));
    expect(screen.queryByRole("button")).toBeNull();
    expect(asked.askForCaptions).toHaveBeenCalledTimes(1);
  });

  it("offers whoever is asked captions of their own, to take up or not", async () => {
    const asked = controls();
    const offered = huddle({ captionsAsked: "sam" });
    act(() => showHuddle(offered, asked));
    const user = userEvent.setup();
    render(<HuddleCaptions huddle={offered} />);
    expect(screen.getByRole("status")).toHaveTextContent("Sam Rivera asks everyone to turn on captions, so the huddle’s thread has what you say.");
    await user.click(screen.getByRole("button", { name: "Not now" }));
    expect(asked.declineCaptions).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole("button", { name: "Caption what I say" }));
    expect(asked.setCaptions.mock.calls).toEqual([[true]]);
  });
});

describe("The captions button", () => {
  it("turns your captions on, and off again, filled in while they're on or on their way", async () => {
    const asked = controls();
    act(() => showHuddle(huddle(), asked));
    const user = userEvent.setup();
    const { rerender } = render(<CaptionsTool huddle={huddle()} />);
    const on = screen.getByRole("button", { name: "Caption what I say" });
    expect(on).toHaveAttribute("aria-pressed", "false");
    await user.click(on);
    expect(asked.setCaptions.mock.calls).toEqual([[true]]);

    for (const captioning of ["starting", "live", "pauses"] as const) {
      rerender(<CaptionsTool huddle={huddle({ captioning })} />);
      expect(screen.getByRole("button", { name: "Stop captioning what I say" }), captioning).toHaveAttribute("aria-pressed", "true");
    }
    await user.click(screen.getByRole("button", { name: "Stop captioning what I say" }));
    expect(asked.setCaptions.mock.calls).toEqual([[true], [false]]);
  });

  it("is there only where the tab can caption, and has a microphone to hear", () => {
    const { rerender } = render(<CaptionsTool huddle={huddle({ microphone: false })} />);
    expect(screen.queryByRole("button")).toBeNull();
    // Still there to turn off captions that are on, should the microphone go.
    rerender(<CaptionsTool huddle={huddle({ microphone: false, captioning: "live" })} />);
    expect(screen.getByRole("button", { name: "Stop captioning what I say" })).toBeInTheDocument();
    can.caption = false;
    rerender(<CaptionsTool huddle={huddle()} />);
    expect(screen.queryByRole("button")).toBeNull();
  });
});
