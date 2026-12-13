// Spark: the service bar's way to the app (service-bar-bridge.ts): it hears what to draw, and says what was
// chosen. Electron's sandbox runs preloads as CommonJS.
import electron = require("electron");
import type { Bar, ServiceBarBridge } from "../service-bar-bridge.ts";

// As in service-bar-bridge.ts, which a sandboxed preload can't import.
const SERVICES = "service-bar:services";
const READY = "service-bar:ready";
const BACK = "service-bar:back";
const OPEN = "service-bar:open";
const OUTSIDE = "service-bar:outside";

const bridge: ServiceBarBridge = {
  onServices(draw) {
    electron.ipcRenderer.on(SERVICES, (_event, bar: Bar) => draw(bar));
    electron.ipcRenderer.send(READY);
  },
  back: () => electron.ipcRenderer.send(BACK),
  open: (index, label) => electron.ipcRenderer.send(OPEN, index, label),
  openOutside: () => electron.ipcRenderer.send(OUTSIDE),
};

electron.contextBridge.exposeInMainWorld("sparkServices", bridge);
