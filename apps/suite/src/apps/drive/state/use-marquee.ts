// AUTHORED-BY Claude Opus 5.6
"use client";
/** The pointer side of selecting with a box: see `lib/view/marquee.ts` for the rules. */
import { type PointerEvent, type RefObject, useCallback, useEffect, useRef, useState } from "react";
import {
  type Box,
  boxBetween,
  edgeScroll,
  MARQUEE_SLOP,
  marqueeSelection,
  type Point,
  touched,
} from "../lib/view/marquee";

/** Anything that already answers a press: an item, a control or a heading. */
const BUSY =
  "[data-url], [data-drive-row], thead, a, button, input, textarea, select, [role='alert']";

function scrollParent(element: HTMLElement): HTMLElement {
  for (let node = element.parentElement; node; node = node.parentElement)
    if (/auto|scroll/.test(getComputedStyle(node).overflowY)) return node;
  return document.documentElement;
}

export function useMarquee({
  area,
  selected,
  onSelect,
  onClear,
}: {
  area: RefObject<HTMLElement | null>;
  selected: readonly string[];
  onSelect(ids: readonly string[]): void;
  /** A plain press on empty space. */
  onClear(): void;
}) {
  const [box, setBox] = useState<Box>();
  const stop = useRef<() => void>(undefined);
  useEffect(() => () => stop.current?.(), []);
  const latest = useRef({ selected, onSelect, onClear });
  useEffect(() => {
    latest.current = { selected, onSelect, onClear };
  });

  const onPointerDown = useCallback(
    (event: PointerEvent<HTMLElement>) => {
      const element = area.current;
      const target = event.target as HTMLElement;
      if (
        !element ||
        event.pointerType !== "mouse" ||
        event.button !== 0 ||
        !element.contains(target) ||
        target.closest(BUSY)
      )
        return;
      const additive = event.ctrlKey || event.metaKey || event.shiftKey;
      const before = latest.current.selected;
      const scroller = scrollParent(element);
      // Coordinates inside the listing, so the start stays put while the page scrolls.
      const inside = (x: number, y: number): Point => {
        const rect = element.getBoundingClientRect();
        return { x: x - rect.left, y: y - rect.top };
      };
      const start = inside(event.clientX, event.clientY);
      let pointer = { x: event.clientX, y: event.clientY };
      let active = false;
      let frame = 0;
      let hits = "";
      const update = () => {
        const rect = element.getBoundingClientRect();
        const next = boxBetween(start, inside(pointer.x, pointer.y));
        setBox({
          left: Math.max(0, next.left),
          top: Math.max(0, next.top),
          right: Math.min(rect.width, next.right),
          bottom: Math.min(rect.height, next.bottom),
        });
        const rows = [...element.querySelectorAll<HTMLElement>("[data-drive-row], tr[data-url]")];
        const ids = marqueeSelection(
          before,
          touched(
            next,
            rows.map((row) => {
              const item = row.getBoundingClientRect();
              return {
                id: (row.dataset.driveRow ?? row.dataset.url) as string,
                box: {
                  left: item.left - rect.left,
                  right: item.right - rect.left,
                  top: item.top - rect.top,
                  bottom: item.bottom - rect.top,
                },
              };
            }),
          ),
          additive,
        );
        const key = ids.join("\n");
        if (key === hits) return;
        hits = key;
        latest.current.onSelect(ids);
      };
      const tick = () => {
        const view =
          scroller === document.documentElement
            ? { top: 0, bottom: innerHeight }
            : scroller.getBoundingClientRect();
        const step = edgeScroll(pointer.y, view.top, view.bottom);
        if (step) {
          scroller.scrollTop += step;
          update();
        }
        frame = requestAnimationFrame(tick);
      };
      const move = (next: globalThis.PointerEvent) => {
        pointer = { x: next.clientX, y: next.clientY };
        if (!active) {
          const now = inside(pointer.x, pointer.y);
          if (Math.hypot(now.x - start.x, now.y - start.y) < MARQUEE_SLOP) return;
          active = true;
          frame = requestAnimationFrame(tick);
        }
        update();
      };
      const finish = () => {
        stop.current?.();
        if (!active && !additive) latest.current.onClear();
      };
      const cancel = () => {
        stop.current?.();
        if (active) latest.current.onSelect(before);
      };
      const key = (next: globalThis.KeyboardEvent) => {
        if (next.key !== "Escape" || !active) return;
        next.preventDefault();
        next.stopPropagation();
        cancel();
      };
      stop.current?.();
      stop.current = () => {
        stop.current = undefined;
        cancelAnimationFrame(frame);
        delete element.dataset.marquee;
        removeEventListener("pointermove", move);
        removeEventListener("pointerup", finish);
        removeEventListener("pointercancel", cancel);
        removeEventListener("keydown", key, true);
        setBox(undefined);
      };
      // Text under the box is not selected while it is dragged.
      element.dataset.marquee = "";
      addEventListener("pointermove", move);
      addEventListener("pointerup", finish);
      addEventListener("pointercancel", cancel);
      addEventListener("keydown", key, true);
    },
    [area],
  );
  return { box, onPointerDown };
}
