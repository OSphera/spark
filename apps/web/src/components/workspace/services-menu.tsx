import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import type { CommunityServices, Service } from "@ember/protocol/services";
import { Link, ViewGrid } from "@/components/icons/iconoir";
import { RoomIcon } from "@/components/icons/room-icon";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";

// Spark: the rail's Services button, which lists the community's other services, as an administrator
// lists them in Custom styles (services-settings.tsx). With none, the rail has no such button.

/**
 * Where the rail puts Services: directly below Activity, or directly below Home. The project's owner
 * wants to try both, so this is the one place that says which.
 */
export const SERVICES_POSITION: "below-activity" | "below-home" = "below-activity";

/** How long the pointer may be off the button and the menu, crossing the gap between them, before a menu hovering opened closes. */
export const HOVER_CLOSE_MS = 200;

/** A row of the menu: 40px tall, or 44px for fingers. */
const ROW = "flex min-h-10 w-full items-center gap-2.5 rounded-[7px] p-2 text-start touch:min-h-11";

interface Props {
  services: CommunityServices;
  /** The rail's own classes for its buttons, which this one takes. */
  className: string;
}

/** A service's icon: the one an administrator chose, or a link's. */
function ServiceIcon({ service }: { service: Service }) {
  return service.icon ? <RoomIcon icon={service.icon} size={18} className="size-[18px] shrink-0" /> : <Link className="size-[18px] shrink-0" />;
}

/** A ready service, as a link that opens in a new tab, or one coming soon, greyed, which isn't a link and says so. */
function ServiceRow({ service, onOpened }: { service: Service; onOpened: () => void }) {
  if (service.status === "ready" && service.href) {
    return (
      <a href={service.href} target="_blank" rel="noopener noreferrer" data-service onClick={onOpened} className={cn(ROW, "hover:bg-hover focus-visible:bg-hover")}>
        <ServiceIcon service={service} />
        <span className="min-w-0 wrap-anywhere">{service.label}</span>
      </a>
    );
  }
  return (
    // Focusable, so keyboards reach it as screen readers do, and disabled, so both hear it isn't open yet.
    <span
      role="link"
      aria-disabled="true"
      aria-label={`${service.label}, coming soon`}
      tabIndex={0}
      data-service
      className={cn(ROW, "cursor-default text-muted-foreground focus-visible:bg-hover")}
    >
      <ServiceIcon service={service} />
      <span className="min-w-0 wrap-anywhere">{service.label}</span>
      <span className="ml-auto shrink-0 rounded-full border bg-hover px-2 py-[3px] text-[11px] whitespace-nowrap">coming soon</span>
    </span>
  );
}

/**
 * Services, one of the rail's buttons, which opens a small menu beside the rail of the community's
 * services: each ready one a link that opens in a new tab, each coming soon greyed and tagged, and, when
 * an administrator gave one, "Help build these" at its foot. A click, a tap, Enter or Space opens and
 * closes it, and a mouse resting on the button opens it too, which closes again once the mouse has left
 * both, unless it was clicked meanwhile. Escape closes it and puts focus back on the button, Up and
 * Down move between its rows, and Tab past either end closes it and goes on from the button, as the
 * appearance menu does.
 */
export function ServicesMenu({ services, className }: Props) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  // Whether the open menu was opened by a mouse resting on the button, which leaving closes.
  const hovered = useRef(false);
  // Whether it's closing because the mouse left it, which leaves focus where it is.
  const wandered = useRef(false);
  const closing = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(closing.current), []);

  const stayOpen = () => clearTimeout(closing.current);
  const hoverOpen = (event: PointerEvent) => {
    if (event.pointerType !== "mouse") return;
    stayOpen();
    if (open) return;
    hovered.current = true;
    setOpen(true);
  };
  const hoverLeave = (event: PointerEvent) => {
    if (event.pointerType !== "mouse" || !hovered.current) return;
    stayOpen();
    closing.current = setTimeout(() => {
      wandered.current = true;
      change(false);
    }, HOVER_CLOSE_MS);
  };
  const change = (next: boolean) => {
    stayOpen();
    if (!next) hovered.current = false;
    setOpen(next);
  };

  const rows = () => [...(list.current?.querySelectorAll<HTMLElement>("[data-service], [data-help]") ?? [])];
  const moveFocus = (event: KeyboardEvent) => {
    const all = rows();
    const at = all.indexOf(document.activeElement as HTMLElement);
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const step = event.key === "ArrowDown" ? 1 : -1;
      all[at === -1 ? (step === 1 ? 0 : all.length - 1) : (at + step + all.length) % all.length]?.focus();
      return;
    }
    if (event.key !== "Tab") return;
    const leaving = event.shiftKey ? at <= 0 : at === all.length - 1;
    if (!leaving) return;
    // Tab goes on from the button, as it would had the menu never opened.
    button.current?.focus();
    change(false);
  };

  return (
    <Popover open={open} onOpenChange={change}>
      <PopoverTrigger
        ref={button}
        onPointerEnter={hoverOpen}
        onPointerLeave={hoverLeave}
        onClick={(event) => {
          // A click on a menu the mouse opened keeps it open, as clicked, rather than closing it.
          if (!open || !hovered.current) return;
          event.preventDefault();
          hovered.current = false;
          stayOpen();
        }}
        className={cn(className, "data-[state=open]:bg-hover data-[state=open]:text-foreground")}
      >
        <ViewGrid className="size-[22px]" />
        <span>Services</span>
      </PopoverTrigger>
      <PopoverContent
        aria-label="Services"
        side="right"
        align="start"
        sideOffset={8}
        onPointerEnter={stayOpen}
        onPointerLeave={hoverLeave}
        className="w-[min(240px,calc(100vw-var(--spacing-rail)-1rem))] max-h-[var(--radix-popover-content-available-height)] overflow-y-auto rounded-[12px] bg-background p-2 shadow-[0_8px_24px_#0002]"
        // A menu the mouse opened leaves focus where it was; one opened otherwise focuses its first row.
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          if (!hovered.current) rows()[0]?.focus();
        }}
        // Focus goes back to the button, but for the mouse wandering off, which shouldn't move it.
        onCloseAutoFocus={(event) => {
          if (wandered.current) event.preventDefault();
          wandered.current = false;
        }}
        onKeyDown={moveFocus}
      >
        <div ref={list}>
          <p className="px-2 pt-1 pb-2 text-xs font-semibold text-muted-foreground">Services</p>
          <ul className="flex flex-col">
            {services.services.map((service, index) => (
              <li key={index}>
                <ServiceRow service={service} onOpened={() => change(false)} />
              </li>
            ))}
          </ul>
          {services.invitation && (
            <div className="mt-1 border-t pt-1">
              <a
                href={services.invitation}
                target="_blank"
                rel="noopener noreferrer"
                data-help
                onClick={() => change(false)}
                className={cn(ROW, "text-sm text-muted-foreground hover:bg-hover hover:text-foreground focus-visible:bg-hover")}
              >
                Help build these
              </a>
            </div>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}
