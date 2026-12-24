// AUTHORED-BY Codex (GPT-6.1 Sol)
import type { Bounds, Point } from "@jeswr/excalidraw-scene";
export interface Viewport {
  x: number;
  y: number;
  zoom: number;
}
export const INITIAL_VIEW: Viewport = { x: 80, y: 80, zoom: 1 };
export function canvasPoint(view: Viewport, x: number, y: number): Point {
  return [(x - view.x) / view.zoom, (y - view.y) / view.zoom];
}
export function zoomAt(view: Viewport, factor: number, point: Point): Viewport {
  const zoom = Math.min(8, Math.max(0.1, view.zoom * factor));
  const p = canvasPoint(view, point[0], point[1]);
  return { zoom, x: point[0] - p[0] * zoom, y: point[1] - p[1] * zoom };
}
/** Shows a whole drawing in the space the floating controls leave, never larger than life. */
export function fitView(
  bounds: Bounds,
  size: { width: number; height: number },
  edge: { top: number; right: number; bottom: number; left: number },
): Viewport {
  const width = Math.max(40, size.width - edge.left - edge.right),
    height = Math.max(40, size.height - edge.top - edge.bottom);
  const zoom = Math.min(1, Math.max(0.1, Math.min(width / bounds.width, height / bounds.height)));
  return {
    zoom,
    x: edge.left + (width - bounds.width * zoom) / 2 - bounds.x * zoom,
    y: edge.top + (height - bounds.height * zoom) / 2 - bounds.y * zoom,
  };
}
/** The point on the 15 degree line nearest to `to`, seen from `from`. */
export function straighten(from: Point, to: Point): Point {
  const step = Math.PI / 12;
  const angle = Math.round(Math.atan2(to[1] - from[1], to[0] - from[0]) / step) * step;
  const length = Math.hypot(to[0] - from[0], to[1] - from[1]);
  return [from[0] + Math.cos(angle) * length, from[1] + Math.sin(angle) * length];
}
/** The corner that makes a square of the box dragged from `from` to `to`. */
export function squareOff(from: Point, to: Point): Point {
  const side = Math.max(Math.abs(to[0] - from[0]), Math.abs(to[1] - from[1]));
  return [from[0] + (to[0] < from[0] ? -side : side), from[1] + (to[1] < from[1] ? -side : side)];
}
export function dragBox(a: Point, b: Point): Bounds {
  return {
    x: Math.min(a[0], b[0]),
    y: Math.min(a[1], b[1]),
    width: Math.abs(a[0] - b[0]),
    height: Math.abs(a[1] - b[1]),
  };
}
