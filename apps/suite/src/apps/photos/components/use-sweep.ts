// AUTHORED-BY Claude Opus 5.6
"use client";
import { type RefObject, useCallback, useEffect, useRef } from "react";

/** A choice of photos by one finger, from the photo it was held on. */
export interface Sweep {
  readonly from: string;
  /** What was chosen before. */
  readonly before: ReadonlySet<string>;
  /** Whether the photos that it passes are added, or taken out. */
  readonly on: boolean;
}
/** Within this distance of the top or bottom, the page moves along. */
const EDGE = 90;
const FASTEST = 14;

/**
 * Choosing many photos on a touch screen: hold one, then drag over the others. Going back takes
 * them out again. Until a sweep is started, a finger scrolls the page as always.
 */
export function useSweep({
  root,
  scroller,
  onReach,
}: {
  root: RefObject<HTMLElement | null>;
  scroller: RefObject<HTMLElement | null>;
  onReach: (ref: string, sweep: Sweep) => void;
}): (sweep: Sweep) => void {
  const active = useRef<Sweep | undefined>(undefined);
  const reach = useRef(onReach);
  reach.current = onReach;
  useEffect(() => {
    const node = root.current;
    if (!node) return;
    let x = 0;
    let y = 0;
    let last: string | undefined;
    let frame = 0;
    const look = () => {
      const under = document
        .elementFromPoint(x, y)
        ?.closest(".pho-tile")
        ?.querySelector<HTMLElement>("[data-photo-ref]")?.dataset.photoRef;
      if (!under || under === last || !active.current) return;
      last = under;
      reach.current(under, active.current);
    };
    const roll = () => {
      frame = 0;
      const parent = scroller.current;
      if (!active.current || !parent) return;
      const page = parent === document.scrollingElement;
      const { top, bottom } = page
        ? { top: 0, bottom: window.innerHeight }
        : parent.getBoundingClientRect();
      const past = y < top + EDGE ? y - top - EDGE : y > bottom - EDGE ? y - bottom + EDGE : 0;
      if (!past) return;
      const was = parent.scrollTop;
      parent.scrollTop += Math.max(-FASTEST, Math.min(FASTEST, past / 5));
      if (parent.scrollTop === was) return;
      look();
      frame = requestAnimationFrame(roll);
    };
    const move = (event: TouchEvent) => {
      const touch = event.touches[0];
      if (!active.current || !touch) return;
      // The page would scroll, and the browser would take the finger away.
      event.preventDefault();
      x = touch.clientX;
      y = touch.clientY;
      look();
      frame ||= requestAnimationFrame(roll);
    };
    const end = () => {
      active.current = undefined;
      last = undefined;
      cancelAnimationFrame(frame);
      frame = 0;
    };
    node.addEventListener("touchmove", move, { passive: false });
    node.addEventListener("touchend", end);
    node.addEventListener("touchcancel", end);
    return () => {
      end();
      node.removeEventListener("touchmove", move);
      node.removeEventListener("touchend", end);
      node.removeEventListener("touchcancel", end);
    };
  }, [root, scroller]);
  return useCallback((sweep: Sweep) => {
    active.current = sweep;
  }, []);
}
