// AUTHORED-BY Claude Opus 5.6
"use client";
import { useEffect, useRef } from "react";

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
/** The marks by entry as well: an app that rewrites its address drops the one in the state. */
const marks = new Map<string, Mark>();
/** The address under the open layers, for browsers that do not say what was left. */
let under = "";
let left: HistoryEntry | null = null;
/** A move made here, whose event is not for the pages. */
let removing: { href: string; timer: ReturnType<typeof setTimeout> } | undefined;
/** A page that opened while a closed layer's entry was being removed. */
let overtook: { entries: HistoryEntries; entry: HistoryEntry } | undefined;

/** How many layers the current history entry stands for. */
function depth(): number {
  const key = historyEntries()?.currentEntry?.key;
  const mark =
    (key && marks.get(key)) || (window.history.state?.[MARK] as Mark | undefined) || undefined;
  return mark?.path === window.location.pathname ? mark.depth : 0;
}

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
    timer: setTimeout(() => {
      removing = undefined;
    }, EXPECT_MS),
  };
}

/** Makes the history match what is open: an entry for each layer, and none for a closed one. */
function settle() {
  if (removing) return;
  const here = depth();
  if (here > layers.length) {
    expectMove(window.location.href);
    goBack(here - layers.length);
    return;
  }
  for (let next = here + 1; next <= layers.length; next++) {
    const mark: Mark = { depth: next, path: window.location.pathname };
    const before = historyEntries()?.currentEntry?.key;
    window.history.pushState({ [MARK]: mark }, "");
    const key = historyEntries()?.currentEntry?.key;
    if (key && key === before) follows = false;
    else if (key) marks.set(key, mark);
  }
  under = window.location.href;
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
};

function popped(event: PopStateEvent) {
  if (removing) {
    const { href } = removing;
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
    if (window.location.href === href) event.stopImmediatePropagation();
    settleSoon();
    return;
  }
  const here = depth();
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
  if (window.location.href === under) event.stopImmediatePropagation();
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

/**
 * While `open`, Back asks the layer to close with `close` and leaves the page under it alone.
 * Closing it any other way takes its history entry away again. `close` may refuse.
 */
export function useBackLayer(open: boolean, close: () => void): void {
  const latest = useRef(close);
  latest.current = close;
  useEffect(() => (open ? openLayer(() => latest.current()) : undefined), [open]);
}
