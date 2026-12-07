// AUTHORED-BY Claude Opus 5.5
import { useCallback, useSyncExternalStore } from "react";

const listeners = new Set<() => void>();
function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  addEventListener("storage", listener);
  return () => {
    listeners.delete(listener);
    removeEventListener("storage", listener);
  };
}
function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

/**
 * A per-device calendar setting kept in localStorage and shared by every component and tab.
 * `parse` turns the stored string (or null) into a valid value, so bad data falls back.
 */
export function useStoredSetting<T extends string>(
  key: string,
  parse: (raw: string | null) => T,
): [T, (value: string) => void] {
  const value = parse(
    useSyncExternalStore(
      subscribe,
      () => read(key),
      () => null,
    ),
  );
  const set = useCallback(
    (next: string) => {
      try {
        localStorage.setItem(key, parse(next));
      } catch {
        /* Private browsing: the choice is not kept. */
      }
      for (const listener of listeners) listener();
    },
    [key, parse],
  );
  return [value, set];
}
