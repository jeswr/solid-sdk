// AUTHORED-BY Claude Opus 5.6
"use client";
import { useEffect, useLayoutEffect, useRef } from "react";

/** Which shelf or year an address is of, whatever part of it is shown and in what order. */
const shelfOf = (address: string) => {
  const params = new URLSearchParams(address.split("?")[1]);
  return ["kind", "q", "year", "ref"].map((name) => params.get(name) ?? "").join(" ");
};
const scroller = () => document.querySelector(".suite-main");

/**
 * Every page opens at its top, and coming back to a shelf finds the place and the item again. The
 * frame scrolls inside the window, where neither the browser nor the router keeps the position.
 */
export function usePagePosition(
  address: string,
  page: "shelf" | "item" | "year" | "diary" | "lists" | "list" | "shared",
  ready: boolean,
) {
  /** How far down each page but an item's was left. */
  const left = useRef(new Map<string, number>());
  const before = useRef<{ address: string; page: string }>(undefined);
  // Read while the page that is being left is still there: a shorter one would cut it short.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs for each address
  useLayoutEffect(() => {
    const main = scroller();
    if (page === "item" || !main) return;
    let top = left.current.get(address) ?? main.scrollTop;
    const remember = () => {
      top = main.scrollTop;
    };
    main.addEventListener("scroll", remember, { passive: true });
    return () => {
      main.removeEventListener("scroll", remember);
      left.current.set(address, top);
    };
  }, [address, page, ready]);
  useEffect(() => {
    if (!ready) return;
    const from = before.current;
    before.current = { address, page };
    // Changing how the same shelf is shown is for the shelf itself to follow.
    if (from?.address === address) return;
    // A link can name the part to open at, such as a month of the diary.
    const named = document.querySelector<HTMLElement>("[data-open-at]");
    if (named && from?.page !== "item") {
      named.scrollIntoView?.({ block: "start" });
      named.focus({ preventScroll: true });
      return;
    }
    if (!from) return;
    if (from.page === page && page !== "item") {
      if (shelfOf(from.address) !== shelfOf(address)) scroller()?.scrollTo?.({ top: 0 });
      return;
    }
    scroller()?.scrollTo?.({
      top: page === "shelf" || from.page === "item" ? (left.current.get(address) ?? 0) : 0,
    });
    const heading = document.querySelector<HTMLElement>(".media-page h1");
    if (heading) heading.tabIndex = -1;
    const link =
      page !== "item" && from.page === "item"
        ? [
            ...document.querySelectorAll<HTMLAnchorElement>(
              page === "shelf" ? "#shelf a[href]" : ":is(.media-year, .media-list-page) a[href]",
            ),
          ].find((item) => item.getAttribute("href") === from.address)
        : undefined;
    (link ?? heading)?.focus({ preventScroll: true });
  }, [address, page, ready]);
}
