// AUTHORED-BY Claude Opus 5.6
"use client";
import { useEffect, useState, useSyncExternalStore } from "react";
import { canShowPages } from "../lib/editor/sheets";

export type PageView = "pages" | "pageless";
const KEY = "suite.docs.page-view";
const read = (): PageView | undefined => {
  try {
    const value = localStorage.getItem(KEY);
    return value === "pages" || value === "pageless" ? value : undefined;
  } catch {
    return undefined;
  }
};
// "screen": the paper of a print is narrow too, and must not take the sheets away under it.
const PHONE = "screen and (max-width: 767px)";
const watchPhone = (changed: () => void) => {
  const query = window.matchMedia?.(PHONE);
  query?.addEventListener("change", changed);
  return () => query?.removeEventListener("change", changed);
};

/**
 * Whether the page shows as separate sheets: a choice of this device. Until somebody chooses,
 * documents with paper settings do, and those from before there were any look as they did.
 */
export function usePageView(hasPaper: boolean) {
  const [choice, setChoice] = useState(read);
  const phone = useSyncExternalStore(
    watchPhone,
    () => !!window.matchMedia?.(PHONE).matches,
    () => false,
  );
  useEffect(() => {
    const changed = () => setChoice(read());
    addEventListener("storage", changed);
    return () => removeEventListener("storage", changed);
  }, []);
  const supported = canShowPages();
  const view: PageView = supported ? (choice ?? (hasPaper ? "pages" : "pageless")) : "pageless";
  return {
    view,
    phone,
    supported,
    pages: view === "pages" && !phone,
    choose: (next: PageView) => {
      setChoice(next);
      try {
        localStorage.setItem(KEY, next);
      } catch {
        /* Memory-only when storage is unavailable. */
      }
    },
  };
}
