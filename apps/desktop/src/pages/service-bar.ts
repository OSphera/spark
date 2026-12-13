import type { Bar, BarService, ServiceBarBridge } from "../service-bar-bridge.ts";

// Spark: the bar over a service's page in the one window: the way back to the site's chat, the site's
// services, the one showing marked and those coming soon greyed, the host of the page showing, and the way
// to open it in the person's browser. It draws what the app tells it and tells the app what's chosen.

declare global {
  interface Window {
    sparkServices: ServiceBarBridge;
  }
}

const back = document.querySelector<HTMLButtonElement>("#back")!;
const site = document.querySelector<HTMLElement>("#site")!;
const list = document.querySelector<HTMLElement>("#services")!;
const host = document.querySelector<HTMLElement>("#host")!;
const hostText = document.querySelector<HTMLElement>("#host-text")!;
const outside = document.querySelector<HTMLButtonElement>("#outside")!;

back.addEventListener("click", () => window.sparkServices.back());
outside.addEventListener("click", () => window.sparkServices.openOutside());
list.addEventListener("keydown", moveFocus);
window.sparkServices.onServices(draw);

function draw(bar: Bar): void {
  const focused = document.activeElement instanceof HTMLButtonElement && list.contains(document.activeElement)
    ? [...list.querySelectorAll<HTMLButtonElement>('[role="tab"]')].indexOf(document.activeElement)
    : -1;
  site.textContent = "Chat";
  back.title = `Back to ${bar.site}`;
  back.ariaLabel = `Back to ${bar.site}`;
  hostText.textContent = bar.host;
  host.title = bar.host;
  const activeIndex = Math.max(0, bar.services.findIndex((service) => service.showing));
  const buttons = bar.services.map((service, index) => serviceOf(service, index, index === activeIndex));
  list.replaceChildren(...buttons);
  if (focused >= 0 && buttons.length > 0) {
    const restore = buttons[Math.min(focused, buttons.length - 1)]!;
    restore.focus();
    restore.scrollIntoView({ block: "nearest", inline: "nearest" });
  }
}

function moveFocus(event: KeyboardEvent): void {
  const tabs = [...list.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
  if (tabs.length === 0) return;
  const at = tabs.indexOf(document.activeElement as HTMLButtonElement);
  let next: number | null = null;
  if (event.key === "ArrowRight") next = at === -1 ? 0 : (at + 1) % tabs.length;
  else if (event.key === "ArrowLeft") next = at === -1 ? tabs.length - 1 : (at - 1 + tabs.length) % tabs.length;
  else if (event.key === "Home") next = 0;
  else if (event.key === "End") next = tabs.length - 1;
  if (next === null) return;
  event.preventDefault();
  for (const [index, tab] of tabs.entries()) tab.tabIndex = index === next ? 0 : -1;
  tabs[next]!.focus();
  tabs[next]!.scrollIntoView({ block: "nearest", inline: "nearest" });
}

function serviceOf({ label, ready, showing }: BarService, index: number, tabbable: boolean): HTMLButtonElement {
  const service = document.createElement("button");
  service.type = "button";
  service.role = "tab";
  service.tabIndex = tabbable ? 0 : -1;
  service.ariaSelected = String(showing);
  const name = document.createElement("span");
  name.textContent = label;
  service.append(name);
  if (ready) {
    service.addEventListener("click", () => window.sparkServices.open(index, label));
    return service;
  }
  // One that's coming soon says so, and opens nothing.
  service.ariaDisabled = "true";
  service.ariaLabel = `${label}, coming soon`;
  const soon = document.createElement("span");
  soon.className = "soon";
  soon.ariaHidden = "true";
  soon.textContent = "soon";
  service.append(soon);
  return service;
}
