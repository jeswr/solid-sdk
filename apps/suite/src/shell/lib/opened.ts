// AUTHORED-BY Claude Opus 5.6
"use client";
import { useSyncExternalStore } from "react";

/** How long the first app of a page load gets before work for other apps may start. */
export const OPENING_MS = 3000;

let opened = false;
let timer: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<() => void>();

function finish() {
  opened = true;
  for (const listener of [...listeners]) listener();
}

/** The wait starts with the first subscriber and runs once per page load. */
function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (!opened)
    timer ??= setTimeout(() => {
      // Safari has no requestIdleCallback.
      if (typeof requestIdleCallback === "function") requestIdleCallback(finish, { timeout: 5000 });
      else finish();
    }, OPENING_MS);
  return () => {
    listeners.delete(listener);
  };
}

/** Whether the page's first app has had time to open, so work for other apps may start. */
export function useOpened(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => opened,
    () => false,
  );
}
