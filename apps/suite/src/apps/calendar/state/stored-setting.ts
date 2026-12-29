// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
import { useCallback, useSyncExternalStore } from "react";

const listeners = new Set<() => void>();
/** Told when a setting kept on this device changes, here or in another tab. */
export function onStoredSetting(listener: () => void): () => void {
  listeners.add(listener);
  addEventListener("storage", listener);
  return () => {
    listeners.delete(listener);
    removeEventListener("storage", listener);
  };
}
export function readStoredSetting(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
/** Keeps a setting on this device; none (or undefined) goes back to its default. */
export function writeStoredSetting(key: string, value: string | undefined): void {
  try {
    if (value === undefined) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    /* Private browsing: the choice is not kept. */
  }
  for (const listener of listeners) listener();
}

/**
 * A calendar setting on this device, in localStorage and shared by every component and tab
 * (`pod-settings.ts` brings the account's together with the pod). `parse` turns the stored string
 * (or null) into a valid value, so bad data falls back.
 */
export function useStoredSetting<T extends string>(
  key: string,
  parse: (raw: string | null) => T,
): [T, (value: string) => void] {
  const value = parse(
    useSyncExternalStore(
      onStoredSetting,
      () => readStoredSetting(key),
      () => null,
    ),
  );
  const set = useCallback((next: string) => writeStoredSetting(key, parse(next)), [key, parse]);
  return [value, set];
}
