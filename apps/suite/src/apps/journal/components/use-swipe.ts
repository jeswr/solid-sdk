// AUTHORED-BY Claude Opus 5.6
"use client";
import { type TouchEvent, useRef } from "react";

/** How far a finger moves sideways, in CSS pixels, to turn to the next thing. */
const SWIPE = 48;

/** Whether something between the finger and the page moves sideways itself, as a wide table does. */
function scrollsSideways(target: EventTarget, page: Element): boolean {
  for (let node = target as Element | null; node && node !== page; node = node.parentElement)
    if (node.scrollWidth > node.clientWidth && /auto|scroll/.test(getComputedStyle(node).overflowX))
      return true;
  return false;
}

/** Touch handlers that turn by -1 or 1 when one finger moves across, and not when it scrolls. */
export function useSwipe(turn: (by: -1 | 1) => void) {
  const finger = useRef<{ x: number; y: number } | undefined>(undefined);
  return {
    onTouchStart(event: TouchEvent) {
      // A dialog over this one has its own fingers.
      event.stopPropagation();
      const touch = event.touches[0];
      // Two fingers zoom, and one moves about a page that is zoomed in.
      finger.current =
        touch &&
        event.touches.length === 1 &&
        (window.visualViewport?.scale ?? 1) <= 1 &&
        !scrollsSideways(event.target, event.currentTarget)
          ? { x: touch.clientX, y: touch.clientY }
          : undefined;
    },
    onTouchEnd(event: TouchEvent) {
      event.stopPropagation();
      const from = finger.current;
      const touch = event.changedTouches[0];
      finger.current = undefined;
      // Moving the end of a selection is not turning a page.
      if (!from || !touch || getSelection()?.toString()) return;
      const across = touch.clientX - from.x;
      if (Math.abs(across) < SWIPE || Math.abs(touch.clientY - from.y) * 2 > Math.abs(across))
        return;
      turn(across < 0 ? 1 : -1);
    },
  };
}
