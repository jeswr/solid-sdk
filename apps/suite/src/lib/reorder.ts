// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
"use client";
/**
 * Moving a row of a list by its handle, with a mouse or a finger. The browser's own drag and drop
 * needs a long press on phones, and not all of them have it.
 */
import { type PointerEvent, type RefObject, useEffect, useRef, useState } from "react";

/** Where the row would land: before or after the row that is under it now. */
export interface Landing {
  readonly index: number;
  readonly side: "before" | "after";
}
/** This close to the edge of what scrolls, the list moves along. */
const EDGE = 56;
const FASTEST = 14;

function scroller(element: Element): HTMLElement | undefined {
  for (let node = element.parentElement; node; node = node.parentElement)
    if (
      node.scrollHeight > node.clientHeight &&
      /auto|scroll/u.test(getComputedStyle(node).overflowY)
    )
      return node;
  return undefined;
}

/**
 * Rows carry their place in `data-row`; `move` takes places in the whole list. Rows stand under
 * each other, or "across": beside each other, and on as many lines as they need.
 */
export function useReorder(
  list: RefObject<HTMLElement | null>,
  move: (from: number, to: number) => void,
  direction: "down" | "across" = "down",
) {
  const [landing, setLanding] = useState<Landing>();
  const end = useRef<(() => void) | undefined>(undefined);
  const latest = useRef(move);
  latest.current = move;
  useEffect(() => () => end.current?.(), []);

  function start(event: PointerEvent, from: number) {
    const row = (event.target as Element).closest<HTMLElement>("[data-row]");
    if (event.button || !row || end.current) return;
    const { pointerId, clientX: startX, clientY: startY, currentTarget: handle } = event;
    const box = scroller(row);
    const across = direction === "across";
    const rtl = across && getComputedStyle(row).direction === "rtl";
    const scrolled = box?.scrollTop ?? 0;
    let x = startX;
    let y = startY;
    let to: number | undefined;
    let frame = 0;
    const follow = () => {
      const by = y - startY + (box?.scrollTop ?? 0) - scrolled;
      const aside = across ? x - startX : 0;
      row.style.transform = across ? `translate(${aside}px, ${by}px)` : `translateY(${by}px)`;
      row.dataset.dragging = "";
      // The other rows stay where they are: the one that is pointed at is the target.
      const rows = [...(list.current?.querySelectorAll<HTMLElement>("[data-row]") ?? [])];
      const target =
        rows.find((other) => {
          // Its own place is where it was, without the shift it has now.
          const shift = other === row ? by : 0;
          const { top, bottom, left, right } = other.getBoundingClientRect();
          if (!across) return y < bottom - shift;
          // Reading order: an item further along this line, or any on a line below.
          const point = x + (other === row ? aside : 0);
          return y < top - shift || (y < bottom - shift && (rtl ? point > left : point < right));
        }) ?? rows.at(-1);
      const next = target && Number(target.dataset.row);
      if (next === undefined || next === to) return;
      to = next;
      setLanding(to === from ? undefined : { index: to, side: to < from ? "before" : "after" });
    };
    const along = () => {
      frame = requestAnimationFrame(along);
      if (!box) return;
      const { top, bottom } = box.getBoundingClientRect();
      const over = y < top + EDGE ? y - top - EDGE : y > bottom - EDGE ? y - bottom + EDGE : 0;
      if (!over) return;
      const before = box.scrollTop;
      box.scrollTop += Math.max(-1, Math.min(1, over / EDGE)) * FASTEST;
      if (box.scrollTop !== before) follow();
    };
    const moved = (event: globalThis.PointerEvent) => {
      if (event.pointerId !== pointerId) return;
      x = event.clientX;
      y = event.clientY;
      // A press that hardly moves is a press.
      if (to === undefined && Math.abs(y - startY) < 4 && !(across && Math.abs(x - startX) >= 4))
        return;
      if (!frame) frame = requestAnimationFrame(along);
      follow();
    };
    const stop = () => {
      end.current = undefined;
      cancelAnimationFrame(frame);
      for (const [type, handler] of handlers) window.removeEventListener(type, handler, true);
      row.style.transform = "";
      delete row.dataset.dragging;
      setLanding(undefined);
    };
    const dropped = (event: globalThis.PointerEvent) => {
      if (event.pointerId !== pointerId) return;
      stop();
      if (to !== undefined && to !== from) latest.current(from, to);
    };
    const cancelled = (event: globalThis.PointerEvent) => {
      if (event.pointerId === pointerId) stop();
    };
    const key = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      stop();
    };
    const handlers = [
      ["pointermove", moved],
      ["pointerup", dropped],
      ["pointercancel", cancelled],
      ["keydown", key],
    ] as [string, EventListener][];
    for (const [type, handler] of handlers) window.addEventListener(type, handler, true);
    end.current = stop;
    // Pressing it selects no text, and it can still be moved with the keyboard afterwards.
    event.preventDefault();
    const grip = handle as HTMLElement;
    grip.focus({ preventScroll: true });
    // The handles it passes over are not being pointed at.
    grip.setPointerCapture?.(pointerId);
  }
  return { landing, start };
}
