// AUTHORED-BY Claude Opus 5.6
"use client";
import { useSyncExternalStore } from "react";

const QUERY = "(max-width: 767px)";
const media = () => (typeof matchMedia === "function" ? matchMedia(QUERY) : null);
const watch = (changed: () => void) => {
  const list = media();
  list?.addEventListener?.("change", changed);
  return () => list?.removeEventListener?.("change", changed);
};
export const usePhone = () =>
  useSyncExternalStore(
    watch,
    () => media()?.matches ?? false,
    () => false,
  );
