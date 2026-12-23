// AUTHORED-BY Claude Opus 5.6
"use client";
import { type MouseEvent, type PointerEvent, useEffect, useRef } from "react";

export const LONG_PRESS_MS = 450;
const SLOP = 10;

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
    /** Whether the click now arriving is only the end of a long press; asking clears it. */
    consumeClick: () => {
      const was = pressed.current;
      pressed.current = false;
      return was;
    },
    handlers: {
      onPointerDown: (event: PointerEvent) => {
        cancel();
        pressed.current = false;
        if (event.pointerType === "mouse" || !event.isPrimary) return;
        start.current = { x: event.clientX, y: event.clientY };
        timer.current = setTimeout(() => {
          pressed.current = true;
          latest.current();
          navigator.vibrate?.(10);
        }, LONG_PRESS_MS);
      },
      onPointerMove: (event: PointerEvent) => {
        if (Math.hypot(event.clientX - start.current.x, event.clientY - start.current.y) > SLOP)
          cancel();
      },
      onPointerUp: cancel,
      onPointerCancel: cancel,
      onContextMenu: (event: MouseEvent) => {
        // The browser's own long-press menu would cover the selection.
        if (pressed.current) event.preventDefault();
      },
    },
  };
}
