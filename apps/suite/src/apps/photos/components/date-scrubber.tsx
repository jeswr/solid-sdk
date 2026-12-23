// AUTHORED-BY Claude Opus 5.6
"use client";
import { type KeyboardEvent, type PointerEvent, type RefObject, useRef, useState } from "react";
import { type Flow, type FlowSection, sectionAt } from "../lib/library/flow";
import type { Viewport } from "./use-viewport";

/** Shown once the timeline is this many screens tall. */
const SCREENS = 3;

/** A rail along the timeline's edge that jumps to any month, like the thumb of a scroll bar. */
export function DateScrubber({
  flow,
  viewport,
  scroller,
  grid,
  label,
}: {
  flow: Flow;
  viewport: Viewport;
  scroller: RefObject<HTMLElement | null>;
  grid: RefObject<HTMLElement | null>;
  label: (section: FlowSection) => string;
}) {
  const rail = useRef<HTMLDivElement>(null);
  const [dragging, setDragging] = useState(false);
  if (flow.height < viewport.height * SCREENS) return null;
  const reach = flow.height - viewport.height;
  const current = sectionAt(flow, Math.max(0, viewport.top + 80));
  const go = (y: number) => {
    const parent = scroller.current;
    if (!parent || !grid.current) return;
    const origin =
      grid.current.getBoundingClientRect().top -
      (parent === document.scrollingElement ? 0 : parent.getBoundingClientRect().top) +
      parent.scrollTop;
    parent.scrollTop = origin + y;
  };
  const drag = (event: PointerEvent<HTMLDivElement>) => {
    const box = rail.current?.getBoundingClientRect();
    if (box) go(Math.min(1, Math.max(0, (event.clientY - box.top) / box.height)) * reach);
  };
  const key = (event: KeyboardEvent) => {
    const step: Record<string, number> = {
      ArrowUp: -1,
      ArrowLeft: -1,
      ArrowDown: 1,
      ArrowRight: 1,
      PageUp: -12,
      PageDown: 12,
      Home: -flow.sections.length,
      End: flow.sections.length,
    };
    const by = step[event.key];
    if (by === undefined) return;
    event.preventDefault();
    const next = Math.min(flow.sections.length - 1, Math.max(0, current + by));
    go((flow.sections[next] as FlowSection).top);
  };
  // A year is marked where it begins, unless the one before it would be underneath.
  let marked = -1;
  let year = "";
  const years = flow.sections.flatMap((section) => {
    const name = section.newest.slice(0, 4);
    const at = Math.min(1, section.top / reach);
    if (!/^\d{4}$/.test(name) || name === year || at - marked < 0.045) return [];
    year = name;
    marked = at;
    return [{ name, at }];
  });
  const section = flow.sections[current] as FlowSection;
  const at = Math.min(1, Math.max(0, viewport.top / reach));
  return (
    <div className="pho-scrub" style={{ height: viewport.height }} data-dragging={dragging}>
      <div
        ref={rail}
        className="pho-scrub-rail"
        role="slider"
        tabIndex={0}
        aria-label="Jump to a month"
        aria-orientation="vertical"
        aria-valuemin={1}
        aria-valuemax={flow.sections.length}
        aria-valuenow={current + 1}
        aria-valuetext={label(section)}
        onKeyDown={key}
        onPointerDown={(event) => {
          event.currentTarget.setPointerCapture(event.pointerId);
          setDragging(true);
          drag(event);
        }}
        onPointerMove={(event) => {
          if (dragging) drag(event);
        }}
        onPointerUp={() => setDragging(false)}
        onPointerCancel={() => setDragging(false)}
      >
        {years.map(({ name, at: place }) => (
          <span key={name} className="pho-scrub-year" style={{ top: `${place * 100}%` }}>
            {name}
          </span>
        ))}
        <span className="pho-scrub-thumb" style={{ top: `${at * 100}%` }}>
          <span>{label(section)}</span>
        </span>
      </div>
    </div>
  );
}
