// AUTHORED-BY Claude Opus 5.6
"use client";
import { type RefObject, type TouchEvent, useRef } from "react";

export type SwipeAction = "complete" | "reschedule";
/** How far a row travels before letting go acts, and how far it can be pulled. */
const ARMED = 72;
const LIMIT = 112;
/** Movement that decides between a swipe and a scroll. */
const SLOP = 10;

/**
 * On a phone, swiping a row right completes it and left opens its dates. The row follows the
 * finger without rendering again; letting go early, or scrolling, puts it back. The check circle,
 * the date and the row's menu do the same things without a gesture.
 */
export function useRowSwipe(
  row: RefObject<HTMLElement | null>,
  onSwipe: ((action: SwipeAction) => void) | undefined,
) {
  const start = useRef<{ x: number; y: number; swiping: boolean } | undefined>(undefined);
  const armed = useRef<SwipeAction | undefined>(undefined);
  const reset = () => {
    start.current = undefined;
    armed.current = undefined;
    const element = row.current;
    if (!element) return;
    delete element.dataset.swipe;
    delete element.dataset.swipeArmed;
    element.style.removeProperty("--tsk-swipe");
  };
  return {
    start(event: TouchEvent) {
      reset();
      const [touch, second] = [event.touches[0], event.touches[1]];
      if (!onSwipe || !touch || second) return;
      start.current = { x: touch.clientX, y: touch.clientY, swiping: false };
    },
    move(event: TouchEvent) {
      const from = start.current;
      const touch = event.touches[0];
      const element = row.current;
      if (!from || !touch || !element) return;
      // A second finger is a pinch; a row picked up by a long press is being dragged.
      if (event.touches.length > 1 || element.dataset.dragging) return reset();
      const [x, y] = [touch.clientX - from.x, touch.clientY - from.y];
      if (!from.swiping) {
        if (Math.hypot(x, y) < SLOP) return;
        if (Math.abs(x) < Math.abs(y) * 1.5) return reset();
        from.swiping = true;
      }
      const action: SwipeAction = x > 0 ? "complete" : "reschedule";
      armed.current = Math.abs(x) >= ARMED ? action : undefined;
      element.dataset.swipe = action;
      if (armed.current) element.dataset.swipeArmed = "";
      else delete element.dataset.swipeArmed;
      element.style.setProperty("--tsk-swipe", `${Math.max(-LIMIT, Math.min(LIMIT, x))}px`);
    },
    end(event: TouchEvent) {
      const action = armed.current;
      // The click that can follow must not open the task as well.
      if (start.current?.swiping && event.cancelable) event.preventDefault();
      reset();
      if (action) onSwipe?.(action);
    },
    cancel: reset,
  };
}
