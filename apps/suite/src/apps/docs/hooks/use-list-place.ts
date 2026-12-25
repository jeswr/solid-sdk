// AUTHORED-BY Claude Opus 5.6
"use client";
import { type RefObject, useEffect, useLayoutEffect, useRef } from "react";

const scrollerOf = (list: RefObject<HTMLElement | null>) =>
  list.current?.closest<HTMLElement>(".suite-main") ?? undefined;

/** Where each list was left. The page scrolls in a box of its own, which no browser remembers. */
const places = new Map<string, number>();
/** Set by Back and by the editor's own way back, and used by the list that opens next. */
let returning = false;
const inList = () => /^\/docs\/?$/.test(location.pathname);
if (typeof window !== "undefined")
  addEventListener("popstate", () => {
    returning = inList();
  });

/** The link back to the list was followed: it opens where it was left, as with Back. */
export function returnToList(): void {
  returning = true;
}

/**
 * Coming back from a document, the list is where it was left; opened anew, it starts at its top.
 * `ready` once its rows are drawn.
 */
export function useListPlace(
  list: RefObject<HTMLElement | null>,
  key: string,
  ready: boolean,
): void {
  const wanted = useRef<number>(undefined);
  useLayoutEffect(() => {
    wanted.current = returning ? places.get(key) : undefined;
    returning = false;
    if (wanted.current === undefined) places.delete(key);
    const scroller = scrollerOf(list);
    if (!scroller) return;
    const remember = () => places.set(key, scroller.scrollTop);
    // Someone who scrolls before the rows are there has chosen their own place.
    const chosen = () => {
      wanted.current = undefined;
    };
    scroller.addEventListener("scroll", remember, { passive: true });
    scroller.addEventListener("wheel", chosen, { passive: true });
    scroller.addEventListener("touchmove", chosen, { passive: true });
    return () => {
      scroller.removeEventListener("scroll", remember);
      scroller.removeEventListener("wheel", chosen);
      scroller.removeEventListener("touchmove", chosen);
    };
  }, [list, key]);
  useEffect(() => {
    const top = wanted.current;
    if (!ready || top === undefined) return;
    wanted.current = undefined;
    const scroller = scrollerOf(list);
    if (scroller) scroller.scrollTop = top;
  }, [list, ready]);
}
