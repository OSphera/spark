// Spark: the strip of tabs' way to the app (tab-strip-bridge.ts): it hears which tabs to draw, and says which
// was chosen, or that Add Site was. Electron's sandbox runs preloads as CommonJS.
import electron = require("electron");
import type { Tabs, TabStripBridge } from "../tab-strip-bridge.ts";

// As in tab-strip-bridge.ts, which a sandboxed preload can't import.
const TABS = "tab-strip:tabs";
const READY = "tab-strip:ready";
const SELECT = "tab-strip:select";
const ADD = "tab-strip:add";

const bridge: TabStripBridge = {
  onTabs(draw) {
    electron.ipcRenderer.on(TABS, (_event, tabs: Tabs) => draw(tabs));
    electron.ipcRenderer.send(READY);
  },
  select: (id) => electron.ipcRenderer.send(SELECT, id),
  addSite: () => electron.ipcRenderer.send(ADD),
};

electron.contextBridge.exposeInMainWorld("sparkTabs", bridge);
