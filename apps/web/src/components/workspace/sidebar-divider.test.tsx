import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { heldWidth, NARROWEST, SIDEBAR_WIDTH_KEY, SidebarDivider, storedWidth, widthAfterKey, WIDEST } from "./sidebar-divider";

const dragged = () => document.documentElement.style.getPropertyValue("--dragged-sidebar-width");

afterEach(() => localStorage.clear());

describe("heldWidth", () => {
  it("holds a width between the narrowest and the widest, in whole pixels", () => {
    expect(heldWidth(100)).toBe(NARROWEST);
    expect(heldWidth(9000)).toBe(WIDEST);
    expect(heldWidth(300.6)).toBe(301);
  });
});

describe("storedWidth", () => {
  it("is null until a width is kept, or when what's kept isn't one", () => {
    expect(storedWidth()).toBeNull();
    localStorage.setItem(SIDEBAR_WIDTH_KEY, "not json");
    expect(storedWidth()).toBeNull();
    localStorage.setItem(SIDEBAR_WIDTH_KEY, '"wide"');
    expect(storedWidth()).toBeNull();
  });

  it("reads a kept width back within the limits", () => {
    localStorage.setItem(SIDEBAR_WIDTH_KEY, "9999");
    expect(storedWidth()).toBe(WIDEST);
  });
});

describe("widthAfterKey", () => {
  it("steps with the arrows, further with Shift, jumps with Home and End, and goes back with Escape", () => {
    expect(widthAfterKey("ArrowRight", 280, false)).toBe(296);
    expect(widthAfterKey("ArrowLeft", 280, true)).toBe(216);
    expect(widthAfterKey("Home", 280, false)).toBe(NARROWEST);
    expect(widthAfterKey("End", 280, false)).toBe(WIDEST);
    expect(widthAfterKey("Escape", 300, false)).toBeNull();
    expect(widthAfterKey("a", 280, false)).toBeUndefined();
  });
});

describe("SidebarDivider", () => {
  it("is left out for a finger, whose strip would cover the ends of the rows", () => {
    render(<SidebarDivider />);
    expect(screen.getByRole("separator", { name: "Resize the sidebar" })).toHaveClass("touch:hidden");
  });

  it("leaves the usual width alone until it's moved", () => {
    render(<SidebarDivider />);
    expect(dragged()).toBe("");
  });

  it("resizes from the keyboard, remembers it, and double-clicking goes back to the usual width", () => {
    localStorage.setItem(SIDEBAR_WIDTH_KEY, "300");
    render(<SidebarDivider />);
    const divider = screen.getByRole("separator", { name: "Resize the sidebar" });
    expect(dragged()).toBe("300px");
    fireEvent.keyDown(divider, { key: "ArrowRight" });
    expect(dragged()).toBe("316px");
    expect(localStorage.getItem(SIDEBAR_WIDTH_KEY)).toBe("316");
    expect(divider).toHaveAttribute("aria-valuenow", "316");
    fireEvent.doubleClick(divider);
    expect(dragged()).toBe("");
    expect(localStorage.getItem(SIDEBAR_WIDTH_KEY)).toBeNull();
  });

  it("follows a drag within the limits", () => {
    localStorage.setItem(SIDEBAR_WIDTH_KEY, "280");
    render(<SidebarDivider />);
    const divider = screen.getByRole("separator", { name: "Resize the sidebar" });
    divider.setPointerCapture = () => {};
    fireEvent.pointerDown(divider, { button: 0, clientX: 360, pointerId: 1 });
    fireEvent.pointerMove(divider, { clientX: 420, pointerId: 1 });
    expect(dragged()).toBe("340px");
    fireEvent.pointerMove(divider, { clientX: 2000, pointerId: 1 });
    expect(dragged()).toBe(`${WIDEST}px`);
    fireEvent.pointerUp(divider, { pointerId: 1 });
    fireEvent.pointerMove(divider, { clientX: 0, pointerId: 1 });
    expect(dragged()).toBe(`${WIDEST}px`);
  });
});
