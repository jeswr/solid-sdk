// AUTHORED-BY Claude Opus 5.6
"use client";
import { type RefObject, useEffect, useRef, useState } from "react";

const PAGE = 150;
/** Long lists are drawn a page at a time, as the end of what is drawn comes near. */
export function useDrawn(
  count: number,
): [drawn: number, end: RefObject<HTMLLIElement | null>, grow: (by: number) => void] {
  const [drawn, setDrawn] = useState(PAGE);
  const end = useRef<HTMLLIElement>(null);
  const all = typeof IntersectionObserver === "undefined";
  useEffect(() => {
    const node = end.current;
    if (!node || drawn >= count || all) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) setDrawn((value) => value + PAGE);
      },
      { rootMargin: "1200px" },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [drawn, count, all]);
  return [all ? count : Math.min(drawn, count), end, (by) => setDrawn((value) => value + by)];
}

/** How many entries above the current one a long list shows at first. */
const BEFORE = 20;
/**
 * The same for a list that opens at `current`: what comes long before it waits behind a button.
 * `from` is the first entry drawn and `to` the one after the last.
 */
export function useDrawnAround(count: number, current: number) {
  const start = () => (current < PAGE ? 0 : current - BEFORE);
  const [chosen, setFrom] = useState(start);
  const from = Math.min(chosen, Math.max(0, count - 1));
  const [drawn, end, grow] = useDrawn(count - from);
  const to = from + drawn;
  // Shuffling, or going back far enough, moves the current entry out of what is drawn.
  if (current >= 0 && (current < from || current >= to)) setFrom(start());
  const earlier = () => {
    const next = Math.max(0, from - PAGE);
    setFrom(next);
    grow(from - next);
  };
  return { from, to, end, earlier };
}
