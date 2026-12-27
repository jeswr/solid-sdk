// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
import { useCallback, useMemo, useSyncExternalStore } from "react";
import { onDiscardUnsaved } from "@/lib/session/device-storage";

/**
 * Things that belong to this device rather than the pod: running timers, a copy of the shopping
 * list and what is still to be saved of it, whether to load web pictures. Kept per account in localStorage, shared between tabs,
 * and held in memory when the browser blocks storage, so that they still work until a reload.
 */
const memory = new Map<string, string>();
/** The latest edit did not fit in storage. Even a reload of this page would lose it. */
export const onlyInTab = (key: string) => memory.has(key);
const listeners = new Set<() => void>();
const announce = () => {
  for (const listener of listeners) listener();
};
/** Hears of every change to what is kept here, also one made in another tab. */
export function onDeviceChange(listener: () => void): () => void {
  listeners.add(listener);
  if (listeners.size === 1) addEventListener("storage", announce);
  return () => {
    listeners.delete(listener);
    if (!listeners.size) removeEventListener("storage", announce);
  };
}
function read(key: string): string {
  // What didn't fit in the browser's storage is newer than what is still there.
  const held = memory.get(key);
  if (held !== undefined) return held;
  try {
    return localStorage.getItem(key) ?? "";
  } catch {
    return "";
  }
}
/** Whether the browser keeps it. Otherwise it is lost when the page closes. */
function write(key: string, value: string): boolean {
  let kept = true;
  try {
    localStorage.setItem(key, value);
    memory.delete(key);
  } catch {
    kept = false;
    memory.set(key, value);
  }
  announce();
  return kept;
}
function decode(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}
/** One value outside a component. `writeDevice` returns whether it survives a reload. */
export const readDevice = (key: string): unknown => decode(read(key));
export const writeDevice = (key: string, value: unknown): boolean =>
  write(key, JSON.stringify(value));
export function removeDevice(key: string) {
  memory.delete(key);
  try {
    localStorage.removeItem(key);
  } catch {
    /* Nothing could be stored either. */
  }
  announce();
}
const PREFIX = "recipes:device:";
/** Copies of what the pod holds, which "Clear saved copies" removes too. */
const COPY_PREFIX = "recipes:copy:";
/** Changes to the shopping list that the pod doesn't have yet. They stay after signing out. */
export const LIST_CHANGES_PREFIX = "recipes:list-changes:";
/** Notes on recipes that the pod doesn't have yet. They stay after signing out as well. */
const NOTE_PREFIX = "recipes:note-drafts:";
export const deviceKey = (webId: string, name: string) => `${PREFIX}${webId}:${name}`;
export const copyKey = (webId: string, name: string) => `${COPY_PREFIX}${webId}:${name}`;
export const noteKey = (webId: string, recipe: string) => `${NOTE_PREFIX}${webId}:${recipe}`;

/** What is kept under a key. `parse` must accept anything, and be stable: define it outside the component. */
export function useKept<T>(key: string, parse: (stored: unknown) => T): T {
  const text = useSyncExternalStore(
    onDeviceChange,
    () => read(key),
    () => "",
  );
  return useMemo(() => parse(decode(text)), [text, parse]);
}
export function useDevice<T>(
  webId: string,
  name: string,
  parse: (stored: unknown) => T,
): [T, (change: (current: T) => T) => void] {
  const key = deviceKey(webId, name);
  const value = useKept(key, parse);
  const update = useCallback(
    // Start from what is stored now, not from this render: two quick ticks must both count.
    (change: (current: T) => T) =>
      void write(key, JSON.stringify(change(parse(decode(read(key)))))),
    [key, parse],
  );
  return [value, update];
}
function forget(...starts: string[]) {
  const mine = (key: string) => starts.some((start) => key.startsWith(start));
  for (const key of memory.keys()) if (mine(key)) memory.delete(key);
  try {
    for (const key of Object.keys(localStorage)) if (mine(key)) localStorage.removeItem(key);
  } catch {
    /* Nothing could be stored either. */
  }
  announce();
}
/** Remove everything this device remembers about an account's cooking, except what isn't saved. */
export const forgetDevice = (webId: string) =>
  forget(`${PREFIX}${webId}:`, `${COPY_PREFIX}${webId}:`);
// Someone who gave up their unsaved notes doesn't get them back from this page's memory.
onDiscardUnsaved((webId) => forget(`${NOTE_PREFIX}${webId}:`));
