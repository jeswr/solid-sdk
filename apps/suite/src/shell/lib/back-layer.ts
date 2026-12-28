// AUTHORED-BY Claude Opus 5.6
"use client";
import type { OpenBackLayer } from "@jeswr/suite-ui";

/**
 * Back closes what is open on top: a preview, a full-screen player, a sheet on a phone. Each open
 * layer has one history entry of its own, at the same address as the page under it.
 */

/** The part of the Navigation API used here; older browsers do not have it. */
interface HistoryEntry {
  readonly key: string;
  readonly index: number;
  readonly url: string | null;
}
interface HistoryEntries extends EventTarget {
  readonly currentEntry: HistoryEntry | null;
  entries(): HistoryEntry[];
  traverseTo(key: string): { committed: Promise<unknown>; finished: Promise<unknown> };
}
/** What marks a layer's entry: how many layers are open there, and over which page. */
interface Mark {
  depth: number;
  path: string;
  /** The page's own entry, below the layers. */
  page: string;
}
const MARK = "suiteLayer";
/** How long to wait for the event of a move made here: one that finds no entry raises none. */
const EXPECT_MS = 1_000;

/** WebKitGTK has the API, but a push leaves its current entry where it was: then do without it. */
let follows = true;
const historyEntries = () =>
  follows ? (window as { navigation?: HistoryEntries }).navigation : undefined;

/** The open layers, the top one last. */
const layers: { close: () => void }[] = [];
/** How many of them had an entry when the history was last seen. */
let placed = 0;
/** The marks by entry as well: an app that rewrites its address drops the one in the state. */
const marks = new Map<string, Mark>();
/** The address under the open layers, for browsers that do not say what was left. */
let under = "";
let left: HistoryEntry | null = null;
/** The address under each open layer, when its entry was added; the lowest layer's first. */
const bases: string[] = [];
/** A move made here, whose event is not for the pages. */
let removing: { href: string; state: unknown; timer: ReturnType<typeof setTimeout> } | undefined;
/** A page that opened while a closed layer's entry was being removed. */
let overtook: { entries: HistoryEntries; entry: HistoryEntry } | undefined;

/** The mark of the current history entry, if a layer is what it stands for. */
function markHere(): Mark | undefined {
  const key = historyEntries()?.currentEntry?.key;
  const mark =
    (key && marks.get(key)) || (window.history.state?.[MARK] as Mark | undefined) || undefined;
  return mark?.path === window.location.pathname ? mark : undefined;
}
const depth = () => markHere()?.depth ?? 0;
const entryKey = () => historyEntries()?.currentEntry?.key ?? window.location.href;

/** Names the page's own history entry, whatever is open over it. */
export function pageEntry(): string {
  const mark = markHere();
  return mark ? mark.page : entryKey();
}

/** The page on which the person last pressed something. */
let pressedOn: string | undefined;
const pressed = () => {
  pressedOn = pageEntry();
};

function traverseTo(entries: HistoryEntries, key: string) {
  // Not `history.go`, which Chrome drops at times (see leave-warning.ts).
  const { committed, finished } = entries.traverseTo(key);
  // Another move can overtake it.
  committed.catch(() => {});
  finished.catch(() => {});
}
function goBack(steps: number) {
  const entries = historyEntries();
  const current = entries?.currentEntry;
  const to = current && entries.entries()[current.index - steps];
  if (to) traverseTo(entries, to.key);
  else window.history.go(-steps);
}

function expectMove(href: string) {
  clearTimeout(removing?.timer);
  overtook = undefined;
  removing = {
    href,
    state: window.history.state,
    timer: setTimeout(() => {
      removing = undefined;
    }, EXPECT_MS),
  };
}

/** How long a page that is on its way out is left alone. A download starts as one, and stays. */
const LEAVE_MS = 3_000;
let leaving: ReturnType<typeof setTimeout> | undefined;
/** A plain link in a layer, or a redirect, loads another page: any move here would cancel that. */
const navigating = (event: Event) => {
  const { destination, navigationType } = event as Event & {
    destination: { sameDocument: boolean };
    navigationType: string;
  };
  if (destination.sameDocument || navigationType === "traverse") return;
  clearTimeout(leaving);
  leaving = setTimeout(() => {
    leaving = undefined;
    settle();
  }, LEAVE_MS);
};

/** Makes the history match what is open: an entry for each layer, and none for a closed one. */
function settle() {
  if (removing || leaving) return;
  const here = depth();
  if (here > layers.length) {
    expectMove(window.location.href);
    goBack(here - layers.length);
    return;
  }
  for (let next = here + 1; next <= layers.length; next++) {
    const mark: Mark = { depth: next, path: window.location.pathname, page: pageEntry() };
    bases[next - 1] = window.location.href;
    const before = historyEntries()?.currentEntry?.key;
    window.history.pushState({ [MARK]: mark }, "");
    const key = historyEntries()?.currentEntry?.key;
    if (key && key === before) follows = false;
    else if (key) marks.set(key, mark);
  }
  under = window.location.href;
  placed = layers.length;
}
let due: ReturnType<typeof setTimeout> | undefined;
/** After the page has finished changing: a link inside a layer moves on, and needs no way back. */
function settleSoon() {
  clearTimeout(due);
  due = setTimeout(settle);
}

const moved = (event: Event) => {
  const { from, navigationType } = event as Event & {
    from: HistoryEntry;
    navigationType?: string | null;
  };
  left = from;
  const entries = event.currentTarget as HistoryEntries;
  if (removing && navigationType === "push")
    overtook = { entries, entry: entries.currentEntry as HistoryEntry };
  // The router writes a choice made in the layer once it has rendered, which can be after the move
  // that takes the layer's entry away has begun.
  if (removing && navigationType === "replace") {
    removing.href = window.location.href;
    removing.state = window.history.state;
  }
};

/**
 * Whether a move that closed layers ended on the page under them, so that the router need not
 * hear of it. A choice made in the layer, such as a filter, may have changed the page's address to
 * `href`: that stays, though the page's own entry still has the old one.
 */
function backOnPage(href: string, state: unknown): boolean {
  if (window.location.href === href) return true;
  if (window.location.href !== bases[depth()]) return false;
  const { [MARK]: _closed, ...rest } = (state ?? {}) as Record<string, unknown>;
  const mark = window.history.state?.[MARK];
  window.history.replaceState({ ...rest, ...(mark ? { [MARK]: mark } : {}) }, "", href);
  return true;
}
/** The address of the layer's entry that was left, where the browser says so. */
function leftAddress(): string {
  const url = historyEntries() && left && marks.has(left.key) ? left.url : undefined;
  return url && new URL(url).pathname === window.location.pathname ? url : under;
}

function popped(event: PopStateEvent) {
  if (removing) {
    const { href, state } = removing;
    clearTimeout(removing.timer);
    removing = undefined;
    const page = overtook;
    if (page && page.entries.currentEntry?.key !== page.entry.key) {
      // The page that opened meanwhile is where the person wanted to go.
      event.stopImmediatePropagation();
      expectMove(page.entry.url as string);
      traverseTo(page.entries, page.entry.key);
      return;
    }
    // The router must not hear of it: it would give up a page that is still opening.
    if (backOnPage(href, state)) event.stopImmediatePropagation();
    settleSoon();
    return;
  }
  const here = depth();
  const before = placed;
  placed = here;
  if (here > layers.length) {
    // An entry whose layer has gone, because a link in it led elsewhere: go past it.
    event.stopImmediatePropagation();
    const entries = historyEntries();
    const current = entries?.currentEntry;
    const forward = current && left && left.index >= 0 && left.index < current.index;
    const next = forward ? entries?.entries()[current.index + 1] : undefined;
    if (entries && next) traverseTo(entries, next.key);
    else goBack(1);
    return;
  }
  if (here === layers.length) return;
  if (before <= here) {
    // Opened while the page under it was being left, as an editor that takes a reader's place: the
    // page changes, and the layer stays, with an entry over the new one.
    settleSoon();
    return;
  }
  if (backOnPage(leftAddress(), window.history.state)) event.stopImmediatePropagation();
  for (const layer of layers.slice(here).reverse()) layer.close();
  // One that stayed open, to ask about unsaved work, gets its entry back.
  settleSoon();
}

/**
 * Must hear Back after `watchHistory` (the question about unsaved work) and before the router:
 * `instrumentation-client.ts` calls the two in that order. Calling again changes nothing.
 */
export function watchLayers(): void {
  window.addEventListener("popstate", popped, true);
  historyEntries()?.addEventListener("currententrychange", moved);
  historyEntries()?.addEventListener("navigate", navigating);
  for (const event of ["click", "keydown", "contextmenu"])
    window.addEventListener(event, pressed, true);
}

/** A page can load on a layer's entry, as after a reload, with nothing open for Back to close. */
export function settleAfterLoad(): void {
  if (document.readyState === "complete") settleSoon();
  else window.addEventListener("load", settleSoon, { once: true });
}

/** Opens a layer that Back closes with `close`. Returns the release, for when it has closed. */
export function openLayer(close: () => void): () => void {
  watchLayers();
  const layer = { close };
  layers.push(layer);
  settleSoon();
  return () => {
    const index = layers.indexOf(layer);
    if (index < 0) return;
    layers.splice(index, 1);
    settleSoon();
  };
}

/** Below this the shell is a phone's or a tablet's; there and on touch, people use Back. */
const BACK_SCREENS = "(max-width: 1023px), (pointer: coarse)";

/**
 * For every dialog, sheet and menu of `@jeswr/suite-ui` (its `BackLayerProvider`). A dialog that
 * the page's own address opened, with nothing pressed there first, has a history entry already:
 * Back leaves that page, as it would any other.
 */
export const openSharedLayer: OpenBackLayer = (close, { always, page }) => {
  if (!always && !window.matchMedia(BACK_SCREENS).matches) return undefined;
  if (!always && page && pressedOn !== pageEntry()) return undefined;
  return openLayer(close);
};
