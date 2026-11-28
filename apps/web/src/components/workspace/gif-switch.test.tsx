import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GifSwitch, PLAY_GIFS_LABEL } from "./gif-switch";

afterEach(() => vi.restoreAllMocks());

/** Answers the switch's save with `answer`, keeping what each request sent. */
function serve(answer: () => Response) {
  const sent: unknown[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (_input, init) => {
    sent.push(JSON.parse(String(init?.body)));
    return answer();
  });
  return sent;
}

describe("Play GIFs automatically on your profile (OSphera/spark#23)", () => {
  it("shows whether GIFs play, and saves a switch turned off, handing on the server's answer", async () => {
    const sent = serve(() => Response.json({ playGifs: false }));
    const answered = vi.fn();
    render(<GifSwitch on askForPlayGifs={() => answered} onFailed={vi.fn()} />);
    const toggle = screen.getByRole("switch", { name: PLAY_GIFS_LABEL });
    expect(toggle).toBeChecked();
    await userEvent.click(toggle);
    await vi.waitFor(() => expect(answered).toHaveBeenCalledWith(false));
    expect(sent).toEqual([{ playGifs: false }]);
  });

  it("says why it couldn't save", async () => {
    serve(() => Response.json({ error: "Nope" }, { status: 500 }));
    const onFailed = vi.fn();
    const answered = vi.fn();
    render(<GifSwitch on={false} askForPlayGifs={() => answered} onFailed={onFailed} />);
    await userEvent.click(screen.getByRole("switch", { name: PLAY_GIFS_LABEL }));
    await vi.waitFor(() => expect(onFailed).toHaveBeenCalled());
    expect(answered).not.toHaveBeenCalled();
  });
});
