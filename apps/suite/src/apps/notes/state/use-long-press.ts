// AUTHORED-BY Claude Opus 5.6
"use client";
import { type MouseEvent, type PointerEvent, useEffect, useRef } from "react";

export const LONG_PRESS_MS = 450;
export const LONG_PRESS_SLOP = 10;

/** Press and hold with a finger or pen. A scroll, a lift or a second finger cancels it. */
export function useLongPress(onLongPress: () => void) {
  const latest = useRef(onLongPress);
  latest.current = onLongPress;
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const start = useRef({ x: 0, y: 0 });
  const pressed = useRef(false);
  const cancel = () => clearTimeout(timer.current);
  useEffect(() => () => clearTimeout(timer.current), []);
  return {
    handlers: {
      /**
       * Lifting the finger can end in a click, on whatever is under it by then (the select tick,
       * which only just appeared). That click is the end of the press, so nothing may act on it.
       */
      onClickCapture: (event: MouseEvent) => {
        if (!pressed.current) return;
        pressed.current = false;
        event.preventDefault();
        event.stopPropagation();
      },
      onPointerDown: (event: PointerEvent) => {
        cancel();
        pressed.current = false;
        // Menus and dialogs of this element render elsewhere in the page but bubble through here.
        if (!event.currentTarget.contains(event.target as Node)) return;
        if (event.pointerType === "mouse" || !event.isPrimary) return;
        start.current = { x: event.clientX, y: event.clientY };
        timer.current = setTimeout(() => {
          pressed.current = true;
          latest.current();
          navigator.vibrate?.(10);
        }, LONG_PRESS_MS);
      },
      onPointerMove: (event: PointerEvent) => {
        if (
          Math.hypot(event.clientX - start.current.x, event.clientY - start.current.y) >
          LONG_PRESS_SLOP
        )
          cancel();
      },
      onPointerUp: () => {
        cancel();
        // Most browsers send no click after a long press; a later one is meant.
        timer.current = setTimeout(() => {
          pressed.current = false;
        }, 300);
      },
      onPointerCancel: cancel,
      onContextMenu: (event: MouseEvent) => {
        // The browser's own long-press menu would cover the selection.
        if (pressed.current) event.preventDefault();
      },
    },
  };
}
