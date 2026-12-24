// AUTHORED-BY Claude Opus 5.6
"use client";
import type { WalletRecord } from "@jeswr/solid-wallet";
import { usePathname, useSearchParams } from "next/navigation";
import { useCallback } from "react";

type Card = Pick<WalletRecord, "url">;
/** What lies over the list: a card, its full-screen barcode, or the form that edits or adds one. */
export type WalletLayer =
  | { view: "card" | "show" | "edit"; card: Card }
  | { view: "new"; type?: string };
/** Marks a history entry that this page added, so that closing goes back rather than forward. */
const OURS = "walletLayer";
/** The name a card goes by in an address: its file name, unique within the wallet folder. */
export const cardRef = (item: Card): string => item.url.split("/").at(-1) as string;

/**
 * What is open lives in the address. Each layer adds one history entry, so the phone's back button
 * closes the top one, and a link to a card opens it.
 */
export function useOpenCard() {
  const pathname = usePathname();
  const query = useSearchParams();
  // What the header's search asked for, kept while a card lies over what it found.
  const words = query.get("q")?.trim() ?? "";
  const list = words ? `${pathname}?${new URLSearchParams({ q: words })}` : pathname;
  const open = useCallback(
    (layer: WalletLayer) => {
      const next = new URLSearchParams(words ? { q: words } : {});
      if ("card" in layer) next.set("card", cardRef(layer.card));
      if (layer.view !== "card") next.set("view", layer.view);
      if (layer.view === "new" && layer.type) next.set("type", layer.type);
      // Only our own mark: Next takes a state that already carries its fields for one of its own
      // entries, and would not tell `useSearchParams` about the change.
      window.history.pushState({ [OURS]: true }, "", `${pathname}?${next}`);
    },
    [pathname, words],
  );
  const close = useCallback(() => {
    if (window.history.state?.[OURS]) window.history.back();
    // Arrived by a link: there is nothing of ours to go back to.
    else window.history.replaceState(null, "", list);
  }, [list]);
  const clearSearch = useCallback(
    () => window.history.replaceState(null, "", pathname),
    [pathname],
  );
  return {
    ref: query.get("card"),
    view: query.get("view"),
    type: query.get("type"),
    words,
    open,
    close,
    clearSearch,
  };
}
