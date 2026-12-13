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
const outside = document.querySelector<HTMLButtonElement>("#outside")!;

back.addEventListener("click", () => window.sparkServices.back());
outside.addEventListener("click", () => window.sparkServices.openOutside());
window.sparkServices.onServices(draw);

function draw(bar: Bar): void {
  site.textContent = "Chat";
  back.title = `Back to ${bar.site}`;
  back.ariaLabel = `Back to ${bar.site}`;
  host.textContent = bar.host;
  list.replaceChildren(...bar.services.map(serviceOf));
}

function serviceOf({ label, ready, showing }: BarService, index: number): HTMLElement {
  const service = document.createElement("button");
  service.type = "button";
  service.role = "tab";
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
