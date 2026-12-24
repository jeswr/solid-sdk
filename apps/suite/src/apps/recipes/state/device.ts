// AUTHORED-BY Claude Opus 5.6
import { useCallback, useMemo, useSyncExternalStore } from "react";

/**
 * Things that belong to this device rather than the pod: running timers, a copy of the shopping
 * list and what is still to be saved of it, whether to load web pictures. Kept per account in localStorage, shared between tabs,
 * and held in memory when the browser blocks storage, so that they still work until a reload.
 */
const memory = new Map<string, string>();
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
  try {
    return localStorage.getItem(key) ?? memory.get(key) ?? "";
  } catch {
    return memory.get(key) ?? "";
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
/** Changes to the shopping list that the pod doesn't have yet. They stay after signing out. */
export const LIST_CHANGES_PREFIX = "recipes:list-changes:";
export const deviceKey = (webId: string, name: string) => `${PREFIX}${webId}:${name}`;

/** `parse` must accept anything, and be stable: define it outside the component. */
export function useDevice<T>(
  webId: string,
  name: string,
  parse: (stored: unknown) => T,
): [T, (change: (current: T) => T) => void] {
  const key = deviceKey(webId, name);
  const text = useSyncExternalStore(
    onDeviceChange,
    () => read(key),
    () => "",
  );
  const value = useMemo(() => parse(decode(text)), [text, parse]);
  const update = useCallback(
    // Start from what is stored now, not from this render: two quick ticks must both count.
    (change: (current: T) => T) =>
      void write(key, JSON.stringify(change(parse(decode(read(key)))))),
    [key, parse],
  );
  return [value, update];
}
/** Remove everything this device remembers about an account's cooking. */
export function forgetDevice(webId: string) {
  const mine = `${PREFIX}${webId}:`;
  for (const key of memory.keys()) if (key.startsWith(mine)) memory.delete(key);
  try {
    for (const key of Object.keys(localStorage))
      if (key.startsWith(mine)) localStorage.removeItem(key);
  } catch {
    /* Nothing could be stored either. */
  }
  announce();
}
