// AUTHORED-BY Claude Opus 5.6
/**
 * A finger scrolls the cells. The engine takes every drag for a selection, so on a phone the only
 * way down a sheet was its thin scroll bar. A tap still selects a cell, and a drag that starts on
 * the selected cells still selects more of them or fills from their corner. Two taps open the cell
 * with its text: the engine counts them for a mouse only, and what was typed next replaced it.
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
  { wheel, open }: Pick<GridView, "wheel"> & { open(at: Point, first: Point): void },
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
  const onCells = ({ target }: Event) =>
    (target as HTMLElement).id.startsWith("univer-sheet-main-canvas");
  const within = ({ target, clientX, clientY }: PointerEvent) => {
    const { left, top } = (target as HTMLElement).getBoundingClientRect();
    return { x: clientX - left, y: clientY - top };
  };
  const far = (a: PointerEvent, b: PointerEvent, distance: number) =>
    Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) >= distance;
  const touched = (event: PointerEvent) => {
    if (sent.has(event) || event.pointerType !== "touch") return;
    const first = tapped;
    tapped = undefined;
    if (event.type === "pointerdown") {
      tapped = first;
      pressed = event.isPrimary && onCells(event) ? event : undefined;
      return;
    }
    if (event.type !== "pointerup" || !pressed || far(event, pressed, SLACK)) return;
    if (
      !first ||
      event.timeStamp - first.timeStamp > DOUBLE.time ||
      far(event, first, DOUBLE.distance)
    ) {
      tapped = event;
      return;
    }
    // The engine has to hear first that the finger was lifted.
    setTimeout(open, 0, within(event), within(first));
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
    if (event.timeStamp - time > 5 * FRAME) return;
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
  for (const type of ["pointerdown", "pointerup", "pointercancel"] as const)
    container.addEventListener(type, touched, on);
  container.addEventListener("pointerdown", down, on);
  container.addEventListener("pointermove", move, on);
  container.addEventListener("pointerup", up, on);
  container.addEventListener("pointercancel", up, on);
  return () => {
    cancelAnimationFrame(frame);
    for (const type of ["pointerdown", "pointerup", "pointercancel"] as const)
      container.removeEventListener(type, touched, on);
    container.removeEventListener("pointerdown", down, on);
    container.removeEventListener("pointermove", move, on);
    container.removeEventListener("pointerup", up, on);
    container.removeEventListener("pointercancel", up, on);
  };
}
