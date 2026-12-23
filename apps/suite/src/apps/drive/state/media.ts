// AUTHORED-BY Claude Opus 5.6
"use client";
import { useSyncExternalStore } from "react";

export const PHONE = "(max-width: 767px)";
export const TOUCH = "(pointer: coarse)";

/** False until the page is running in a browser. */
export function useMedia(query: string): boolean {
  return useSyncExternalStore(
    (notify) => {
      const media = window.matchMedia(query);
      media.addEventListener?.("change", notify);
      return () => media.removeEventListener?.("change", notify);
    },
    () => window.matchMedia(query).matches,
    () => false,
  );
}
