// AUTHORED-BY Claude Opus 5.6
import { type Bounds, elementBounds, type SceneElement } from "@jeswr/excalidraw-scene";
import type { Viewport } from "./viewport";

/** The part of a board that is drawn: what is on screen and some way round it. */
export interface DrawnArea extends Bounds {
  /** The zoom it was worked out for, which says how much detail can be seen. */
  zoom: number;
}
/** How much more than the screen is drawn on each side, as a share of the screen. */
const MARGIN = 0.5;
/**
 * The area to draw. The last one is kept until the screen shows something outside it, or its detail
 * is wrong for the zoom, so moving round a board mostly draws nothing again.
 */
export function drawnArea(
  view: Viewport,
  size: { width: number; height: number },
  last: DrawnArea | null,
): DrawnArea | null {
  // Before the canvas has been measured, everything is drawn.
  if (!size.width || !size.height) return null;
  const [width, height] = [size.width / view.zoom, size.height / view.zoom];
  const [x, y] = [-view.x / view.zoom, -view.y / view.zoom];
  if (
    last &&
    view.zoom < last.zoom * 1.5 &&
    view.zoom > last.zoom / 2 &&
    x >= last.x &&
    y >= last.y &&
    x + width <= last.x + last.width &&
    y + height <= last.y + last.height
  )
    return last;
  return {
    x: x - width * MARGIN,
    y: y - height * MARGIN,
    width: width * (1 + MARGIN * 2),
    height: height * (1 + MARGIN * 2),
    zoom: view.zoom,
  };
}
/** Whether any of a shape, with its line and arrowheads, is in the area. */
export function isInArea(e: SceneElement, area: DrawnArea | null): boolean {
  if (!area) return true;
  const b = elementBounds(e);
  const edge = 16 + e.strokeWidth * 5;
  return (
    b.x - edge < area.x + area.width &&
    b.y - edge < area.y + area.height &&
    b.x + b.width + edge > area.x &&
    b.y + b.height + edge > area.y
  );
}
/** Letters smaller than this on screen can't be read, and are drawn as bars. */
const READABLE = 3.5;
export const isTooSmallToRead = (e: SceneElement, area: DrawnArea | null) =>
  area !== null && e.type === "text" && (e.fontSize as number) * area.zoom < READABLE;
