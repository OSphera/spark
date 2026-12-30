import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";

// The divider between the sidebar and the room, which drags the sidebar narrower or wider within sensible
// limits, and which this browser remembers, as it does the folded sections (`use-folded-sections.ts`).
// Double-clicking it, or Escape while it has focus, goes back to the usual width. It's only beside the
// room: the drawer keeps its own width (`--dragged-sidebar-width` in index.css). It's only for a mouse too:
// a strip wide enough for a finger would cover the ends of the rows, so `touch:` leaves it out. It's as wide
// as the space the sidebar leaves beside its rows, and shows a grip under the mouse or with focus.

export const SIDEBAR_WIDTH_KEY = "ember:sidebar-width";
export const NARROWEST = 180;
export const WIDEST = 480;
const STEP = 16;
const BIG_STEP = 64;

/** A width held between the narrowest and the widest, in whole pixels. */
export const heldWidth = (width: number) => Math.min(WIDEST, Math.max(NARROWEST, Math.round(width)));

/** The width this browser kept, or null for the usual one. */
export function storedWidth(): number | null {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(SIDEBAR_WIDTH_KEY) ?? "null");
    return typeof stored === "number" && Number.isFinite(stored) ? heldWidth(stored) : null;
  } catch {
    return null;
  }
}

/** Where a key leaves the width, or undefined for a key the divider doesn't take. */
export function widthAfterKey(key: string, width: number, shift: boolean): number | null | undefined {
  const step = shift ? BIG_STEP : STEP;
  if (key === "ArrowLeft") return heldWidth(width - step);
  if (key === "ArrowRight") return heldWidth(width + step);
  if (key === "Home") return NARROWEST;
  if (key === "End") return WIDEST;
  if (key === "Escape") return null;
  return undefined;
}

function keep(width: number | null) {
  const root = document.documentElement.style;
  if (width === null) root.removeProperty("--dragged-sidebar-width");
  else root.setProperty("--dragged-sidebar-width", `${width}px`);
  try {
    if (width === null) localStorage.removeItem(SIDEBAR_WIDTH_KEY);
    else localStorage.setItem(SIDEBAR_WIDTH_KEY, JSON.stringify(width));
  } catch {
    // Storage refused: the width lasts while the page is open.
  }
}

export function SidebarDivider() {
  const [width, setWidth] = useState(storedWidth);
  const divider = useRef<HTMLSpanElement>(null);
  const drag = useRef<{ x: number; from: number } | null>(null);

  // Before paint, so a kept width never flashes the usual one first.
  useLayoutEffect(() => keep(width), [width]);
  useEffect(
    () => () => {
      document.documentElement.style.removeProperty("--dragged-sidebar-width");
    },
    [],
  );

  // The sidebar's width as drawn, which is the usual one, 280px or 230px, until it's dragged.
  const shown = () => width ?? (divider.current?.parentElement?.offsetWidth || 280);

  const start = (event: PointerEvent<HTMLSpanElement>) => {
    if (event.button !== 0) return;
    drag.current = { x: event.clientX, from: shown() };
    event.currentTarget.setPointerCapture(event.pointerId);
    event.preventDefault();
  };
  const move = (event: PointerEvent<HTMLSpanElement>) => {
    if (drag.current) setWidth(heldWidth(drag.current.from + event.clientX - drag.current.x));
  };
  const stop = () => {
    drag.current = null;
  };
  const key = (event: KeyboardEvent<HTMLSpanElement>) => {
    const next = widthAfterKey(event.key, shown(), event.shiftKey);
    if (next === undefined) return;
    event.preventDefault();
    setWidth(next);
  };

  return (
    // A span, since the sidebar's one div is its rows, which the layout test measures.
    <span
      ref={divider}
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize the sidebar"
      aria-valuemin={NARROWEST}
      aria-valuemax={WIDEST}
      aria-valuenow={Math.round(shown())}
      tabIndex={0}
      title="Drag to resize. Double-click for the usual width."
      onPointerDown={start}
      onPointerMove={move}
      onPointerUp={stop}
      onPointerCancel={stop}
      onDoubleClick={() => setWidth(null)}
      onKeyDown={key}
      className="group/divider absolute inset-y-0 right-0 z-10 flex w-2 cursor-col-resize touch-none select-none items-center justify-center hover:bg-ring/20 focus-visible:bg-ring/40 focus-visible:outline-none touch:hidden"
    >
      <span aria-hidden className="h-8 w-1 rounded-full bg-ring opacity-0 group-hover/divider:opacity-100 group-focus-visible/divider:opacity-100" />
    </span>
  );
}
