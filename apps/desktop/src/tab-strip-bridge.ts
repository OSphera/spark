// Spark: what the one window's strip of tabs (pages/tab-strip.html) and the app say to each other, through
// the strip's preload (preload/tab-strip.cts): the app tells the strip which sites there are, which is
// showing and how many conversations each has unread; the strip tells the app which tab was chosen, and
// that Add Site was.

/** The channel the app tells the strip its tabs on. */
export const TABS = "tab-strip:tabs";
/** The channel the strip asks for its tabs on, once it can draw them. */
export const READY = "tab-strip:ready";
/** The channel the strip tells the app which site's tab was chosen on. */
export const SELECT = "tab-strip:select";
/** The channel the strip tells the app Add Site was chosen on. */
export const ADD = "tab-strip:add";

/** A site's tab. */
export interface Tab {
  /** The site's id. */
  id: string;
  /** The site's name, with its address where another site has the same name. */
  label: string;
  /** The site's host, which its tab's tooltip always says, whatever the site calls itself. */
  host: string;
  /** The letters on its tile, from its name. */
  initials: string;
  /** Which of the tiles' colours its tile has. */
  colour: number;
  /** How many conversations it has unread. */
  unread: number;
  selected: boolean;
}

/** What the strip draws. */
export interface Tabs {
  tabs: Tab[];
  /** Whether the strip leaves room at its left for a Mac's window buttons, which sit over it. */
  windowButtons: boolean;
}

/** What the strip's preload gives its page, as `window.sparkTabs`. */
export interface TabStripBridge {
  /** Calls `draw` with the tabs, now and whenever they change. */
  onTabs(draw: (tabs: Tabs) => void): void;
  select(id: string): void;
  addSite(): void;
}

/** How many colours the tiles have (pages/tab-strip.css). */
export const TILE_COLOURS = 8;

/**
 * The letters on the tile of the site named `name`: the first letters of its first two words, those that
 * start with a capital where two do, as Friends of Pete's are FP, or its one word's first two.
 */
export function initialsOf(name: string): string {
  const words = name.trim().split(/\s+/).filter((word) => /[\p{L}\p{N}]/u.test(word));
  const capitalised = words.filter((word) => /^\P{L}*\p{Lu}/u.test(word));
  const chosen = capitalised.length > 1 ? capitalised : words;
  const letters = chosen.length > 1 ? chosen.slice(0, 2).map((word) => first(word, 1)) : [first(chosen[0] ?? "", 2)];
  return letters.join("").toUpperCase();
}

/** The first `count` letters or digits of `word`, without splitting one. */
const first = (word: string, count: number) => [...word].filter((character) => /[\p{L}\p{N}]/u.test(character)).slice(0, count).join("");

/** Which colour the tile of the site with `id` has: the same each time, and spread across the colours. */
export function tileColourOf(id: string): number {
  let hash = 0;
  for (const character of id) hash = (hash * 31 + character.codePointAt(0)!) % 1_000_003;
  return hash % TILE_COLOURS;
}
