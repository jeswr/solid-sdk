// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
/**
 * A finger scrolls the cells. The engine takes every drag for a selection, so on a phone the only
 * way down a sheet was its thin scroll bar. A tap still selects a cell, and a drag that starts on
 * the selected cells still selects more of them or fills from their corner. Two taps open the cell
 * with its text: the caret goes at the end so the next word keeps the existing value.
 */
import type { GridView } from "../contract";

/** Less than this and a press is a tap. */
const SLACK = 8;
/** What is left of the speed after each frame, once the finger has gone. */
const SLOWING = 0.94;
const STOPPED = 0.5;
const FRAME = 16;
/** Two taps within this time and distance are a double tap. */
const DOUBLE = { time: 400, distance: 24 };

interface Point {
  x: number;
  y: number;
}

interface Finger {
  pointer: number;
  down: PointerEvent;
  x: number;
  y: number;
  time: number;
  speed: { x: number; y: number };
  scrolls: boolean;
}

export function scrollByTouch(
  container: HTMLElement,
  { wheel, tap }: Pick<GridView, "wheel"> & { tap(at: Point, first?: Point): void },
  /** Whether a drag from here is the engine's: on the headings or the selected cells. */
  engines: (at: Point) => boolean,
): () => void {
  let finger: Finger | undefined;
  let frame = 0;
  /** Events this sends on, which are for the engine. */
  const sent = new WeakSet<Event>();
  /** Where a finger went down, and the last tap that could be the first of two. */
  let pressed: PointerEvent | undefined;
  let tapped: PointerEvent | undefined;
  let cancelRelease: (() => void) | undefined;
  const onCells = ({ target }: Event) =>
    (target as HTMLElement).id.startsWith("univer-sheet-main-canvas");
  const within = ({ target, clientX, clientY }: PointerEvent) => {
    const { left, top } = (target as HTMLElement).getBoundingClientRect();
    return { x: clientX - left, y: clientY - top };
  };
  const far = (a: PointerEvent, b: PointerEvent, distance: number) =>
    Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) >= distance;
  const touched = (event: PointerEvent) => {
    if (sent.has(event)) return;
    if (event.pointerType !== "touch") {
      tapped = pressed = undefined;
      return;
    }
    if (event.type === "pointermove") {
      if (pressed && far(event, pressed, SLACK)) tapped = pressed = undefined;
      return;
    }
    if (event.type === "pointerdown") {
      cancelRelease?.();
      pressed = event.isPrimary && onCells(event) ? event : undefined;
      if (!pressed) tapped = undefined;
      return;
    }
    const first = tapped;
    const start = pressed;
    tapped = pressed = undefined;
    if (
      event.type !== "pointerup" ||
      !start ||
      event.pointerId !== start.pointerId ||
      far(event, start, SLACK)
    )
      return;
    // The press is what selects a cell. A finger may lift a few pixels away.
    const previous =
      first &&
      first.target === start.target &&
      start.timeStamp - first.timeStamp <= DOUBLE.time &&
      !far(start, first, DOUBLE.distance)
        ? within(first)
        : undefined;
    // Let the canvas hear the release first, including a tap relayed below.
    // Stay inside the gesture so the keyboard can open on a phone.
    const canvas = event.target as HTMLElement;
    const at = within(start);
    const released = () => {
      cancelRelease = undefined;
      if (!previous) tapped = start;
      tap(at, previous);
    };
    canvas.addEventListener("pointerup", released, { once: true });
    cancelRelease = () => canvas.removeEventListener("pointerup", released);
  };
  const by = (x: number, y: number, { clientX, clientY }: PointerEvent) =>
    wheel({ deltaX: x, deltaY: y, clientX, clientY });
  const keep = (event: Event) => {
    event.stopImmediatePropagation();
  };
  const down = (event: PointerEvent) => {
    cancelAnimationFrame(frame);
    if (sent.has(event) || event.pointerType !== "touch") return;
    finger = undefined;
    if (!event.isPrimary || !onCells(event) || engines(within(event))) return;
    keep(event);
    finger = {
      pointer: event.pointerId,
      down: event,
      x: event.clientX,
      y: event.clientY,
      time: event.timeStamp,
      speed: { x: 0, y: 0 },
      scrolls: false,
    };
  };
  const move = (event: PointerEvent) => {
    if (finger?.pointer !== event.pointerId) return;
    keep(event);
    const x = finger.x - event.clientX;
    const y = finger.y - event.clientY;
    if (!finger.scrolls && Math.hypot(x, y) < SLACK) return;
    const frames = Math.max(1, event.timeStamp - finger.time) / FRAME;
    Object.assign(finger, {
      scrolls: true,
      x: event.clientX,
      y: event.clientY,
      time: event.timeStamp,
      speed: { x: x / frames, y: y / frames },
    });
    by(x, y, event);
  };
  const up = (event: PointerEvent) => {
    if (sent.has(event) || finger?.pointer !== event.pointerId) return;
    const { down: first, scrolls, speed, time } = finger;
    finger = undefined;
    keep(event);
    if (event.type === "pointercancel") return;
    if (!scrolls) {
      const canvas = event.target as HTMLElement;
      for (const type of ["pointerdown", "pointerup"]) {
        const { clientX, clientY, pointerId, pointerType, isPrimary, ctrlKey, shiftKey } = first;
        const tap = new PointerEvent(type, {
          bubbles: true,
          cancelable: true,
          clientX,
          clientY,
          pointerId,
          pointerType,
          isPrimary,
          ctrlKey,
          shiftKey,
          buttons: type === "pointerdown" ? 1 : 0,
        });
        sent.add(tap);
        canvas.dispatchEvent(tap);
      }
      return;
    }
    // A finger that stopped before it was lifted leaves the sheet where it is.
    if (
      event.timeStamp - time > 5 * FRAME ||
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
    )
      return;
    const glide = () => {
      if (Math.hypot(speed.x, speed.y) < STOPPED) return;
      by(speed.x, speed.y, event);
      speed.x *= SLOWING;
      speed.y *= SLOWING;
      frame = requestAnimationFrame(glide);
    };
    frame = requestAnimationFrame(glide);
  };
  const on = { capture: true };
  for (const type of ["pointerdown", "pointermove", "pointerup", "pointercancel"] as const)
    container.addEventListener(type, touched, on);
  container.addEventListener("pointerdown", down, on);
  container.addEventListener("pointermove", move, on);
  container.addEventListener("pointerup", up, on);
  container.addEventListener("pointercancel", up, on);
  return () => {
    cancelAnimationFrame(frame);
    cancelRelease?.();
    for (const type of ["pointerdown", "pointermove", "pointerup", "pointercancel"] as const)
      container.removeEventListener(type, touched, on);
    container.removeEventListener("pointerdown", down, on);
    container.removeEventListener("pointermove", move, on);
    container.removeEventListener("pointerup", up, on);
    container.removeEventListener("pointercancel", up, on);
  };
}
