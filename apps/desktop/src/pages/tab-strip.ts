import type { Tab, Tabs, TabStripBridge } from "../tab-strip-bridge.ts";

// Spark: the strip of tabs across the top of the one window: a tab for each site, the one showing marked,
// each with how many conversations it has unread, and Add Site. It draws what the app tells it and tells
// the app what's chosen; it does nothing else.

declare global {
  interface Window {
    sparkTabs: TabStripBridge;
  }
}

const list = document.querySelector<HTMLElement>("#tabs")!;
const add = document.querySelector<HTMLButtonElement>("#add")!;

add.addEventListener("click", () => window.sparkTabs.addSite());

// The arrows move among the tabs, as among any tabs, and Home and End go to the first and last.
list.addEventListener("keydown", (event) => {
  const tabs = [...list.querySelectorAll<HTMLButtonElement>("[role=tab]")];
  const at = tabs.indexOf(document.activeElement as HTMLButtonElement);
  const to = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: tabs.length - 1 }[event.key];
  if (at < 0 || to === undefined) return;
  event.preventDefault();
  tabs[(to + tabs.length) % tabs.length]?.focus();
});

window.sparkTabs.onTabs(draw);

function draw({ tabs, windowButtons }: Tabs): void {
  document.body.classList.toggle("window-buttons", windowButtons);
  const focused = (document.activeElement as HTMLElement | null)?.dataset.site;
  list.replaceChildren(...tabs.map(tabOf));
  if (focused !== undefined) list.querySelector<HTMLElement>(`[data-site="${CSS.escape(focused)}"]`)?.focus();
  list.querySelector("[aria-selected=true]")?.scrollIntoView({ block: "nearest", inline: "nearest" });
}

function tabOf({ id, label, host, initials, colour, unread, selected }: Tab): HTMLElement {
  const tab = document.createElement("button");
  tab.type = "button";
  tab.role = "tab";
  tab.dataset.site = id;
  tab.title = label.includes(host) ? label : `${label} (${host})`;
  tab.ariaSelected = String(selected);
  // The one showing is the one the Tab key reaches; the arrows reach the rest.
  tab.tabIndex = selected ? 0 : -1;
  if (unread > 0) tab.ariaDescription = `${unread} unread`;
  tab.addEventListener("click", () => window.sparkTabs.select(id));

  const tile = document.createElement("span");
  tile.className = `tile tile-${colour}`;
  tile.ariaHidden = "true";
  tile.textContent = initials;
  const name = document.createElement("span");
  name.className = "name";
  name.textContent = label;
  tab.append(tile, name);
  if (unread > 0) {
    const count = document.createElement("span");
    count.className = "unread";
    count.ariaHidden = "true";
    count.textContent = unread > 99 ? "99+" : String(unread);
    tab.append(count);
  }
  return tab;
}
