import type { CommunityServices } from "@ember/protocol/services";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Rail, type Activity } from "./rail";
import { HOVER_CLOSE_MS, SERVICES_POSITION, ServicesMenu } from "./services-menu";

const ada = { id: "u1", name: "Ada Lovelace", administrator: false };
const activityOff: Activity = { on: false, unread: 0, onToggle: () => {} };

const SERVICES: CommunityServices = {
  services: [
    { label: "Calendar", href: "https://calendar.example.com/", status: "ready", icon: null },
    { label: "Wiki <b>", href: null, status: "soon", icon: null },
    { label: "Requests", href: "https://requests.example.com/", status: "soon", icon: "calendar" },
  ],
  invitation: "https://example.com/help",
};

const railWith = (services?: CommunityServices) => (
  <Rail me={ada} workspaceName="Analytical Engines" services={services} current="home" activity={activityOff} newRelease={null} onNewDirect={() => {}} askForPause={() => () => {}} onFailed={() => {}} />
);

const railItems = () => [...screen.getByRole("navigation", { name: "Workspace" }).querySelectorAll("a, button")].map((item) => item.getAttribute("aria-label") ?? item.textContent);

/** The button alone, between two links, as on the rail. */
function renderMenu(services = SERVICES) {
  render(
    <>
      <a href="/before">Before</a>
      <ServicesMenu services={services} className="" />
      <a href="/after">After</a>
    </>,
  );
  return screen.getByRole("button", { name: "Services" });
}

const menu = () => screen.queryByRole("dialog", { name: "Services" });

afterEach(() => vi.useRealTimers());

describe("Services on the rail", () => {
  it("isn't there without services, leaving the rail as it was", () => {
    render(railWith());
    expect(railItems()).toEqual(["Ember home", "Home", "DMs", "Activity", "Search", "Workspace", "Pause notifications", "Appearance: System", "Your profile"]);
  });

  it("isn't there with only an invitation", () => {
    render(railWith({ services: [], invitation: "https://example.com/help" }));
    expect(screen.queryByRole("button", { name: "Services" })).not.toBeInTheDocument();
  });

  it("is one button, always called Services, with Iconoir's grid, in the place SERVICES_POSITION names", () => {
    render(railWith(SERVICES));
    const after = SERVICES_POSITION === "below-activity" ? "Activity" : "Home";
    const items = railItems();
    expect(items.filter((item) => item === "Services")).toHaveLength(1);
    expect(items[items.indexOf(after) + 1]).toBe("Services");
    const button = screen.getByRole("button", { name: "Services" });
    expect(button.querySelector(".iconoir-view-grid")).toBeInTheDocument();
    expect(button).toHaveAttribute("aria-expanded", "false");
  });
});

describe("The Services menu", () => {
  it("opens on a click, listing ready services as links to new tabs, and those coming soon greyed, as no link", async () => {
    const user = userEvent.setup();
    const button = renderMenu();
    await user.click(button);
    expect(button).toHaveAttribute("aria-expanded", "true");
    const list = within(menu()!);

    const calendar = list.getByRole("link", { name: "Calendar" });
    expect(calendar).toHaveAttribute("href", "https://calendar.example.com/");
    expect(calendar).toHaveAttribute("target", "_blank");
    expect(calendar).toHaveAttribute("rel", "noopener noreferrer");
    expect(calendar.querySelector(".iconoir-link")).toBeInTheDocument();

    // Shown as plain text, never as HTML.
    const wiki = list.getByRole("link", { name: "Wiki <b>, coming soon" });
    expect(wiki).toHaveAttribute("aria-disabled", "true");
    expect(wiki).not.toHaveAttribute("href");
    expect(wiki).toHaveClass("text-muted-foreground");
    expect(menu()!.querySelector("b")).toBeNull();

    // Coming soon, with an address, is still no link, and shows the icon chosen.
    const requests = list.getByRole("link", { name: "Requests, coming soon" });
    expect(requests.tagName).toBe("SPAN");
    expect(requests.querySelector('[data-icon="calendar"]')).toBeInTheDocument();

    const help = list.getByRole("link", { name: "Help build these" });
    expect(help).toHaveAttribute("href", "https://example.com/help");
    expect(help).toHaveAttribute("target", "_blank");
    expect(help).toHaveAttribute("rel", "noopener noreferrer");
  });

  it("has no footer without an invitation", async () => {
    const user = userEvent.setup();
    await user.click(renderMenu({ ...SERVICES, invitation: null }));
    expect(within(menu()!).queryByRole("link", { name: "Help build these" })).not.toBeInTheDocument();
  });

  it("opens from the keyboard on its first row, moves with Up and Down, and closes on Escape, back on the button", async () => {
    const user = userEvent.setup();
    const button = renderMenu();
    button.focus();
    await user.keyboard("{Enter}");
    expect(menu()).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Calendar" })).toHaveFocus();
    await user.keyboard("{ArrowDown}");
    expect(screen.getByRole("link", { name: "Wiki <b>, coming soon" })).toHaveFocus();
    await user.keyboard("{ArrowUp}{ArrowUp}");
    expect(screen.getByRole("link", { name: "Help build these" })).toHaveFocus();
    await user.keyboard("{Escape}");
    expect(menu()).not.toBeInTheDocument();
    expect(button).toHaveFocus();
  });

  it("closes on Tab past its last row, going on from the button, and on Shift+Tab before its first", async () => {
    const user = userEvent.setup();
    const button = renderMenu();
    button.focus();
    await user.keyboard(" ");
    expect(menu()).toBeInTheDocument();
    await user.keyboard("{Shift>}{Tab}{/Shift}");
    expect(menu()).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Before" })).toHaveFocus();

    button.focus();
    await user.keyboard("{Enter}");
    await user.keyboard("{Tab}{Tab}{Tab}{Tab}");
    expect(menu()).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "After" })).toHaveFocus();
  });

  it("opens with a mouse resting on it, without taking focus, and closes once the mouse has left", () => {
    vi.useFakeTimers();
    const button = renderMenu();
    fireEvent.pointerEnter(button, { pointerType: "mouse" });
    expect(menu()).toBeInTheDocument();
    expect(button).not.toHaveFocus();
    expect(document.body).toHaveFocus();

    // Crossing to the menu keeps it open.
    fireEvent.pointerLeave(button, { pointerType: "mouse" });
    fireEvent.pointerEnter(menu()!, { pointerType: "mouse" });
    act(() => vi.advanceTimersByTime(HOVER_CLOSE_MS * 2));
    expect(menu()).toBeInTheDocument();

    fireEvent.pointerLeave(menu()!, { pointerType: "mouse" });
    act(() => vi.advanceTimersByTime(HOVER_CLOSE_MS));
    expect(menu()).not.toBeInTheDocument();
    expect(button).not.toHaveFocus();
  });

  it("stays open once clicked, though the mouse opened it, until it's clicked again", () => {
    vi.useFakeTimers();
    const button = renderMenu();
    fireEvent.pointerEnter(button, { pointerType: "mouse" });
    fireEvent.click(button);
    fireEvent.pointerLeave(button, { pointerType: "mouse" });
    act(() => vi.advanceTimersByTime(HOVER_CLOSE_MS * 2));
    expect(menu()).toBeInTheDocument();
    fireEvent.click(button);
    expect(menu()).not.toBeInTheDocument();
  });

  it("doesn't open for a touch resting on it, only for the tap", () => {
    const button = renderMenu();
    fireEvent.pointerEnter(button, { pointerType: "touch" });
    expect(menu()).not.toBeInTheDocument();
    fireEvent.click(button);
    expect(menu()).toBeInTheDocument();
  });
});
