// AUTHORED-BY Claude Opus 5.6
"use client";
import { useEffect, useState, useSyncExternalStore } from "react";
import { canShowPages } from "../lib/editor/sheets";

export type PageView = "pages" | "pageless";
const KEY = "suite.docs.page-view";
const PHONE_KEY = "suite.docs.page-view.phone";
const saved = (key: string): PageView | undefined => {
  try {
    const value = localStorage.getItem(key);
    return value === "pages" || value === "pageless" ? value : undefined;
  } catch {
    return undefined;
  }
};
const read = () => ({ [KEY]: saved(KEY), [PHONE_KEY]: saved(PHONE_KEY) });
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
    const changed = (event: StorageEvent) => {
      if (!event.key || event.key === KEY || event.key === PHONE_KEY) setChoice(read());
    };
    addEventListener("storage", changed);
    return () => removeEventListener("storage", changed);
  }, []);
  // A phone reflows by default. Choosing a print preview there need not change the wider view.
  const key = phone ? PHONE_KEY : KEY;
  const supported = canShowPages();
  const view: PageView = supported
    ? (choice[key] ?? (hasPaper && !phone ? "pages" : "pageless"))
    : "pageless";
  return {
    view,
    phone,
    supported,
    pages: view === "pages",
    choose: (next: PageView) => {
      setChoice((prior) => ({ ...prior, [key]: next }));
      try {
        localStorage.setItem(key, next);
      } catch {
        /* Memory-only when storage is unavailable. */
      }
    },
  };
}
