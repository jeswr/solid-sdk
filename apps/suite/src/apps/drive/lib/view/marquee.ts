// AUTHORED-BY Claude Opus 5.6
/** Dragging a box over empty space selects what it touches, as in Finder and Google Drive. */

export interface Point {
  readonly x: number;
  readonly y: number;
}
export interface Box {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

/** Movement below this is a click on empty space, not a box. */
export const MARQUEE_SLOP = 4;
/** Pointer distance from an edge of the scrolling area at which it scrolls. */
const EDGE = 40;
const MAX_STEP = 18;

export function boxBetween(a: Point, b: Point): Box {
  return {
    left: Math.min(a.x, b.x),
    top: Math.min(a.y, b.y),
    right: Math.max(a.x, b.x),
    bottom: Math.max(a.y, b.y),
  };
}

/** The items a box touches, in the order given. */
export function touched(box: Box, items: readonly { id: string; box: Box }[]): string[] {
  return items
    .filter(
      ({ box: item }) =>
        item.left < box.right &&
        item.right > box.left &&
        item.top < box.bottom &&
        item.bottom > box.top,
    )
    .map(({ id }) => id);
}

/** With Ctrl/Cmd or Shift the box adds to what was selected, and takes back what it leaves. */
export function marqueeSelection(
  before: readonly string[],
  hits: readonly string[],
  additive: boolean,
): readonly string[] {
  return additive ? [...new Set([...before, ...hits])] : hits;
}

/** Pixels to scroll this frame: faster the nearer the pointer is to, or past, an edge. */
export function edgeScroll(y: number, top: number, bottom: number): number {
  const over = y < top + EDGE ? y - (top + EDGE) : y > bottom - EDGE ? y - (bottom - EDGE) : 0;
  return Math.sign(over) * Math.min(MAX_STEP, Math.ceil(Math.abs(over) / 3));
}
