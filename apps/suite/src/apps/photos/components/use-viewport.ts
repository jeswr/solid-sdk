// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
"use client";
import { type RefObject, useLayoutEffect, useRef, useState } from "react";

/** The element that scrolls `node`: a page's main area, or a dialog's body. */
export function scrollerOf(node: HTMLElement): HTMLElement {
  for (let parent = node.parentElement; parent; parent = parent.parentElement)
    if (/auto|scroll/.test(getComputedStyle(parent).overflowY)) return parent;
  return (document.scrollingElement as HTMLElement | null) ?? document.documentElement;
}
export interface Viewport {
  readonly width: number;
  /** The visible part of the node, in its own coordinates; in steps, to limit redraws. */
  readonly top: number;
  readonly height: number;
}
// Move the window a few rows at a time. The grid draws this much extra below the
// last screen so a fractional step never leaves a gap. The date rail follows every pixel.
export const VIEWPORT_STEP = 480;

/** Follows which part of an element is on the screen. Undefined until it has been measured. */
export function useViewport(ref: RefObject<HTMLElement | null>) {
  const [viewport, setViewport] = useState<Viewport>();
  const scroller = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return;
    const parent = scrollerOf(node);
    scroller.current = parent;
    const page = parent === document.scrollingElement || parent === document.documentElement;
    let frame = 0;
    const measure = () => {
      frame = 0;
      const width = node.clientWidth || 300;
      const height = parent.clientHeight || window.innerHeight;
      const offset =
        node.getBoundingClientRect().top - (page ? 0 : parent.getBoundingClientRect().top);
      const top = Math.floor(-offset / VIEWPORT_STEP) * VIEWPORT_STEP;
      setViewport((current) =>
        current?.width === width && current.top === top && current.height === height
          ? current
          : { width, top, height },
      );
    };
    const schedule = () => {
      frame ||= requestAnimationFrame(measure);
    };
    measure();
    const target: EventTarget = page ? window : parent;
    target.addEventListener("scroll", schedule, { passive: true });
    const observer = new ResizeObserver(schedule);
    observer.observe(node);
    observer.observe(parent);
    return () => {
      cancelAnimationFrame(frame);
      target.removeEventListener("scroll", schedule);
      observer.disconnect();
    };
  }, [ref]);
  return { viewport, scroller };
}
