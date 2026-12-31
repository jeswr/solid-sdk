// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
"use client";
import { type RefObject, useEffect, useLayoutEffect, useRef, useState } from "react";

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

/**
 * Plain song rows have the same height. Reserve the space above and below the
 * viewport and keep the focused row mounted, even when scrolled out of sight.
 * Lists with disc headings or draggable positions still grow a page at a time.
 */
export function useSongWindow(
  list: RefObject<HTMLOListElement | null>,
  count: number,
  active: number,
  uniform: boolean,
) {
  const windowed = uniform && count > PAGE;
  const [drawn, end] = useDrawn(windowed ? 0 : count);
  const [area, setArea] = useState({ first: 0, size: 50, height: 56 });
  useLayoutEffect(() => {
    const node = list.current;
    const scroller = node?.closest<HTMLElement>(".mus-content");
    if (!node || !scroller || !windowed) return;
    const measure = () => {
      const height = node.querySelector(".mus-row")?.getBoundingClientRect().height;
      if (!height) return;
      const above = scroller.getBoundingClientRect().top - node.getBoundingClientRect().top;
      // Move in blocks so scrolling through the same few rows does no React work.
      const block = 12;
      const first = Math.max(0, Math.floor(above / height / block) * block - block);
      const size = Math.ceil(scroller.clientHeight / height) + 3 * block;
      setArea((prev) =>
        prev.first === first && prev.size === size && prev.height === height
          ? prev
          : { first, size, height },
      );
    };
    measure();
    scroller.addEventListener("scroll", measure, { passive: true });
    const resize = new ResizeObserver(measure);
    resize.observe(scroller);
    resize.observe(node);
    return () => {
      scroller.removeEventListener("scroll", measure);
      resize.disconnect();
    };
  }, [list, windowed]);
  const first = windowed ? Math.min(area.first, Math.max(0, count - area.size)) : 0;
  const to = windowed ? Math.min(count, first + area.size) : Math.max(drawn, active + 1);
  const indices = Array.from({ length: to - first }, (_, n) => first + n);
  if (active < first) indices.unshift(active);
  else if (active >= to) indices.push(active);
  return { indices, gap: windowed ? area.height : 0, end: !windowed && to < count ? end : null };
}
