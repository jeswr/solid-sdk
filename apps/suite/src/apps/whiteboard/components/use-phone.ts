// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
"use client";
import { useSyncExternalStore } from "react";

function mediaQuery(query: string) {
  const media = () => (typeof matchMedia === "function" ? matchMedia(query) : null);
  const watch = (changed: () => void) => {
    const list = media();
    list?.addEventListener?.("change", changed);
    return () => list?.removeEventListener?.("change", changed);
  };
  return function useMatch() {
    return useSyncExternalStore(
      watch,
      () => media()?.matches ?? false,
      () => false,
    );
  };
}
export const usePhone = mediaQuery("(max-width: 767px)");
// The full set of tools at touch size also needs more room on small tablets.
export const useCompactTools = mediaQuery("(max-width: 879px)");
