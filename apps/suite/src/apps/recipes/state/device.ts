// AUTHORED-BY Claude Opus 5.6
import { useCallback, useMemo, useSyncExternalStore } from "react";

/**
 * Things that belong to this device rather than the pod: ticks on a shopping list, running
 * timers, whether to load web pictures. Kept per account in localStorage, shared between tabs,
 * and held in memory when the browser blocks storage, so that they still work until a reload.
 */
const memory = new Map<string, string>();
const listeners = new Set<() => void>();
const announce = () => {
  for (const listener of listeners) listener();
};
function subscribe(listener: () => void): () => void {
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
function write(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
    memory.delete(key);
  } catch {
    memory.set(key, value);
  }
  announce();
}
function decode(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}
const PREFIX = "recipes:device:";
export const deviceKey = (webId: string, name: string) => `${PREFIX}${webId}:${name}`;

/** `parse` must accept anything, and be stable: define it outside the component. */
export function useDevice<T>(
  webId: string,
  name: string,
  parse: (stored: unknown) => T,
): [T, (change: (current: T) => T) => void] {
  const key = deviceKey(webId, name);
  const text = useSyncExternalStore(
    subscribe,
    () => read(key),
    () => "",
  );
  const value = useMemo(() => parse(decode(text)), [text, parse]);
  const update = useCallback(
    // Start from what is stored now, not from this render: two quick ticks must both count.
    (change: (current: T) => T) => write(key, JSON.stringify(change(parse(decode(read(key)))))),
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
