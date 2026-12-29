// AUTHORED-BY Claude Opus 5.6
"use client";
import type { WalletRecord } from "@jeswr/solid-wallet";
import { useSearchParams } from "next/navigation";
import { useCallback } from "react";
import { type CardGroup, GROUP_LABELS } from "../lib/card-types";

type Card = Pick<WalletRecord, "url">;
/**
 * What lies over the list: a card, its full-screen barcode, the form that edits or adds one, or all
 * the cards to be put in order.
 */
export type WalletLayer =
  | { view: "card" | "show" | "edit" | "renew"; card: Card }
  | { view: "new"; type?: string }
  | { view: "arrange" };
/** Marks a history entry that this page added, so that closing goes back rather than forward. */
const OURS = "walletLayer";
/** The name a card goes by in an address: its file name, unique within the wallet folder. */
export const cardRef = (item: Card): string => item.url.split("/").at(-1) as string;

const PATH = "/wallet";
/** The address of the list with one kind of card in it. */
export const groupHref = (group: CardGroup | "all", words = ""): string => {
  const query = new URLSearchParams({
    ...(words && { q: words }),
    ...(group !== "all" && { group }),
  }).toString();
  return query ? `${PATH}?${query}` : PATH;
};
/** The address of the form for a new card. */
export const NEW_CARD_HREF = `${PATH}?view=new`;

/**
 * What is open lives in the address. Each layer adds one history entry, so the phone's back button
 * closes the top one, and a link to a card opens it.
 */
export function useOpenCard() {
  const query = useSearchParams();
  // What the header's search asked for, kept while a card lies over what it found.
  const words = query.get("q")?.trim() ?? "";
  const asked = query.get("group") ?? "";
  const group: CardGroup | "all" = Object.hasOwn(GROUP_LABELS, asked)
    ? (asked as CardGroup)
    : "all";
  const list = groupHref(group, words);
  const open = useCallback(
    (layer: WalletLayer) => {
      const next = new URL(list, window.location.href).searchParams;
      if ("card" in layer) next.set("card", cardRef(layer.card));
      if (layer.view !== "card") next.set("view", layer.view);
      if (layer.view === "new" && layer.type) next.set("type", layer.type);
      // Only our own mark: Next takes a state that already carries its fields for one of its own
      // entries, and would not tell `useSearchParams` about the change.
      window.history.pushState({ [OURS]: true }, "", `${PATH}?${next}`);
    },
    [list],
  );
  const close = useCallback(() => {
    if (window.history.state?.[OURS]) window.history.back();
    // Arrived by a link: there is nothing of ours to go back to.
    else window.history.replaceState(null, "", list);
  }, [list]);
  const clearSearch = useCallback(
    () => window.history.replaceState(null, "", groupHref(group)),
    [group],
  );
  /** Each kind looked at is a step the back button takes back. */
  const showGroup = useCallback((next: CardGroup | "all", keep = "") => {
    const { href } = new URL(groupHref(next, keep), window.location.href);
    if (href !== window.location.href) window.history.pushState(null, "", href);
  }, []);
  return {
    ref: query.get("card"),
    view: query.get("view"),
    type: query.get("type"),
    words,
    group,
    showGroup,
    open,
    close,
    clearSearch,
  };
}
