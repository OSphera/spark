// Spark: what the bar over a service's page in the one window (pages/service-bar.html) and the app say to each
// other, through the bar's preload (preload/service-bar.cts): the app tells the bar which services the site
// has, which is showing and at what host; the bar tells the app to go back to the chat, to show another
// service, or to open the page showing in the person's browser.

/** The channel the app tells the bar what to show on. */
export const SERVICES = "service-bar:services";
/** The channel the bar asks what to show on, once it can draw it. */
export const READY = "service-bar:ready";
/** The channel the bar tells the app to go back to the site's chat on. */
export const BACK = "service-bar:back";
/** The channel the bar tells the app which service was chosen on, by its place in the list. */
export const OPEN = "service-bar:open";
/** The channel the bar tells the app to open the page showing in the person's browser on. */
export const OUTSIDE = "service-bar:outside";

/** A service, as the bar lists it. */
export interface BarService {
  label: string;
  /** Whether it's ready to open, or coming soon. */
  ready: boolean;
  /** Whether it's the one showing. */
  showing: boolean;
}

/** What the bar draws. */
export interface Bar {
  /** The name of the site whose services these are, which Back goes back to. */
  site: string;
  services: BarService[];
  /** The host of the page showing, which the bar always says, whatever the page calls itself. */
  host: string;
}

/** What the bar's preload gives its page, as `window.sparkServices`. */
export interface ServiceBarBridge {
  /** Calls `draw` with what to show, now and whenever it changes. */
  onServices(draw: (bar: Bar) => void): void;
  back(): void;
  /** Asks for the service at `index` in the list, named `label`, which the app opens only if it's still the one there. */
  open(index: number, label: string): void;
  openOutside(): void;
}
