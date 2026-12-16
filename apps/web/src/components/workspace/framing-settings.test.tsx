import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import { changeFramingSite, fetchFramingSite } from "@/lib/api";
import { FramingSettings } from "./framing-settings";

vi.mock("@/lib/api", async (original) => ({ ...(await original<typeof import("@/lib/api")>()), fetchFramingSite: vi.fn(), changeFramingSite: vi.fn() }));

const field = () => screen.getByRole("textbox", { name: "Site address" });

beforeEach(() => {
  vi.mocked(fetchFramingSite).mockReset().mockResolvedValue(null);
  vi.mocked(changeFramingSite).mockReset().mockImplementation((site) => Promise.resolve(site));
});

it("saves the site typed as its address alone, and empty as none", async () => {
  const onSaved = vi.fn();
  render(<FramingSettings onSaved={onSaved} onFailed={vi.fn()} />);
  await waitFor(() => expect(field()).toBeEnabled());
  expect(field()).toHaveValue("");

  await userEvent.type(field(), "Community.example.com/chat");
  await userEvent.click(screen.getByRole("button", { name: "Save" }));
  expect(changeFramingSite).toHaveBeenLastCalledWith("https://community.example.com");
  await waitFor(() => expect(field()).toHaveValue("https://community.example.com"));
  expect(onSaved).toHaveBeenCalledTimes(1);

  await userEvent.clear(field());
  await userEvent.click(screen.getByRole("button", { name: "Save" }));
  expect(changeFramingSite).toHaveBeenLastCalledWith(null);
});

it("says why saving failed, and keeps what was typed", async () => {
  const onFailed = vi.fn();
  const refused = new Error("refused");
  vi.mocked(changeFramingSite).mockRejectedValue(refused);
  render(<FramingSettings onSaved={vi.fn()} onFailed={onFailed} />);
  await waitFor(() => expect(field()).toBeEnabled());
  await userEvent.type(field(), "not a site");
  await userEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(onFailed).toHaveBeenCalledWith(refused));
  expect(field()).toHaveValue("not a site");
});
