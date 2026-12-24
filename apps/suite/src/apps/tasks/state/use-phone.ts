// AUTHORED-BY Claude Opus 5.6
"use client";
import { useSyncExternalStore } from "react";

const QUERY = "(max-width: 767px)";
const subscribe = (changed: () => void) => {
  const media = matchMedia(QUERY);
  media.addEventListener("change", changed);
  return () => media.removeEventListener("change", changed);
};
/** Phone widths, where the shell shows its tab bar and Tasks folds its controls into one menu. */
export const usePhone = () =>
  useSyncExternalStore(
    subscribe,
    () => matchMedia(QUERY).matches,
    () => false,
  );
