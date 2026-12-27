// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
"use client";
import {
  type KeyboardEvent,
  type PointerEvent,
  type RefObject,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { type Flow, type FlowSection, sectionAt } from "../lib/library/flow";
import type { Viewport } from "./use-viewport";

/** Shown once the timeline is this many screens tall. */
const SCREENS = 3;

interface ScrubberProps {
  flow: Flow;
  viewport: Viewport;
  scroller: RefObject<HTMLElement | null>;
  grid: RefObject<HTMLElement | null>;
  label: (section: FlowSection) => string;
}
/** A rail along the timeline's edge that jumps to any month, like the thumb of a scroll bar. */
export function DateScrubber(props: ScrubberProps) {
  return props.flow.height < props.viewport.height * SCREENS ? null : <Rail {...props} />;
}
const LEAD = 80;
/** Keep the thumb in step with the scroll, but only redraw the labels when the month changes. */
function useRail(
  { scroller, grid, viewport, flow }: ScrubberProps,
  reach: number,
  drift: number,
  pages: number,
) {
  const rail = useRef<HTMLDivElement>(null);
  const thumb = useRef<HTMLSpanElement>(null);
  const [section, setSection] = useState(() =>
    sectionAt(flow, Math.max(0, viewport.top * drift + LEAD)),
  );
  const [moving, setMoving] = useState(false);
  useLayoutEffect(() => {
    const parent = scroller.current;
    if (!parent) return;
    const page = parent === document.scrollingElement;
    const target: EventTarget = page ? window : parent;
    let frame = 0;
    let still: ReturnType<typeof setTimeout>;
    const measure = () => {
      frame = 0;
      if (!grid.current || !rail.current || !thumb.current) return;
      const origin = page ? 0 : parent.getBoundingClientRect().top;
      const top = origin - grid.current.getBoundingClientRect().top;
      const at = Math.min(1, Math.max(0, top / reach));
      thumb.current.style.transform = `translateY(${at * rail.current.clientHeight}px)`;
      setSection(pages ? Math.round(at * pages) : sectionAt(flow, Math.max(0, top * drift + LEAD)));
    };
    const scrolled = () => {
      frame ||= requestAnimationFrame(measure);
      setMoving(true);
      clearTimeout(still);
      still = setTimeout(() => setMoving(false), 900);
    };
    measure();
    target.addEventListener("scroll", scrolled, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(still);
      target.removeEventListener("scroll", scrolled);
    };
  }, [scroller, grid, flow, drift, reach, pages]);
  return { rail, thumb, current: Math.min(section, pages || flow.sections.length - 1), moving };
}
function Rail(props: ScrubberProps) {
  const { flow, viewport, scroller, grid, label } = props;
  const [dragging, setDragging] = useState(false);
  const reach = flow.height - viewport.height;
  /**
   * The month being looked at sits near the top of the window at first and at its foot at the
   * end, so that the last months can be reached though they never scroll to the top.
   */
  const drift = 1 + Math.max(0, viewport.height - LEAD * 1.5) / reach;
  // When everything is from one month, give the keyboard one stop per screen.
  const pages = flow.sections.length === 1 ? Math.ceil(reach / viewport.height) : 0;
  const count = pages ? pages + 1 : flow.sections.length;
  const { rail, thumb, current, moving } = useRail(props, reach, drift, pages);
  const startOf = (section: FlowSection) =>
    Math.min(reach, Math.max(0, (section.top + 4 - LEAD) / drift + 1));
  // biome-ignore lint/correctness/useExhaustiveDependencies: only the layout and the window's height move the years, not each scroll
  const years = useMemo(() => {
    // A year is marked where it begins, unless the one before it would be underneath.
    let marked = -1;
    let year = "";
    return flow.sections.flatMap((section) => {
      const name = section.newest.slice(0, 4);
      const at = startOf(section) / reach;
      if (!/^\d{4}$/.test(name) || name === year || at - marked < 0.045) return [];
      year = name;
      marked = at;
      return [
        <span key={name} className="pho-scrub-year" style={{ top: `${at * 100}%` }}>
          {name}
        </span>,
      ];
    });
  }, [flow, viewport.height]);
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
      Home: -count,
      End: count,
    };
    const by = step[event.key];
    if (by === undefined) return;
    event.preventDefault();
    const next = Math.min(count - 1, Math.max(0, current + by));
    if (pages) go((reach * next) / pages);
    else go(next === count - 1 ? reach : startOf(flow.sections[next] as FlowSection));
  };
  const month = label(flow.sections[pages ? 0 : current] as FlowSection);
  return (
    <div
      className="pho-scrub"
      style={{ height: viewport.height }}
      data-dragging={dragging}
      data-moving={moving}
    >
      <div
        ref={rail}
        className="pho-scrub-rail"
        role="slider"
        tabIndex={0}
        aria-label={pages ? "Scroll through photos" : "Jump to a month"}
        aria-orientation="vertical"
        aria-valuemin={1}
        aria-valuemax={count}
        aria-valuenow={current + 1}
        aria-valuetext={pages ? `${month}, ${current + 1} of ${count}` : month}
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
        {years}
        <span ref={thumb} className="pho-scrub-thumb">
          <span>{month}</span>
        </span>
      </div>
    </div>
  );
}
