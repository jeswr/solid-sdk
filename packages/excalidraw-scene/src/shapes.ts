// AUTHORED-BY Claude Opus 5.6
/**
 * Shapes Excalidraw has no element for, such as a star or a speech bubble. Each is a closed line, so
 * Excalidraw and every other reader draws it the same, with its kind in the field kept for other
 * apps. Being marked is what lets it hold a label and have arrows attached.
 */
import { localBounds } from "./geometry.js";
import { createElement } from "./operations.js";
import type { Bounds, Point, SceneElement } from "./types.js";

interface PolygonShape {
  /** Corners as shares of the shape's box, starting at the top. */
  corners: readonly Point[];
  /** The part of the box that words can fill. */
  label: Bounds;
}
const regular = (count: number, turn = 0): Point[] =>
  Array.from({ length: count }, (_, i) => {
    const angle = ((i + turn) / count) * Math.PI * 2 - Math.PI / 2;
    return [Math.cos(angle), Math.sin(angle)] as const;
  });
/** Stretches corners to fill the box exactly, starting from a topmost one. */
function filling(points: readonly Point[]): Point[] {
  const box = localBounds({ points } as unknown as SceneElement);
  const corners = points.map(
    ([x, y]): Point => [(x - box.x) / box.width, (y - box.y) / box.height],
  );
  const top = corners.findIndex(([, y]) => y < 1e-9);
  return [...corners.slice(top), ...corners.slice(0, top)];
}
const star = regular(10).map(([x, y], i): Point => (i % 2 ? [x * 0.45, y * 0.45] : [x, y]));
/** Round bumps along an oval. */
const cloud = Array.from({ length: 72 }, (_, i): Point => {
  const angle = (i / 72) * Math.PI * 2 - Math.PI / 2;
  const reach = 1 + 0.32 * Math.sqrt(Math.abs(Math.sin(((angle + Math.PI / 2) * 7) / 2)));
  return [Math.cos(angle) * reach, Math.sin(angle) * reach];
});
const box = (x: number, y: number, width: number, height: number): Bounds => ({
  x,
  y,
  width,
  height,
});
export const POLYGONS = {
  triangle: { corners: filling(regular(3)), label: box(0.25, 0.48, 0.5, 0.5) },
  pentagon: { corners: filling(regular(5)), label: box(0.17, 0.25, 0.66, 0.65) },
  hexagon: {
    corners: [
      [0.25, 0],
      [0.75, 0],
      [1, 0.5],
      [0.75, 1],
      [0.25, 1],
      [0, 0.5],
    ],
    label: box(0.15, 0.2, 0.7, 0.6),
  },
  octagon: { corners: filling(regular(8, 0.5)), label: box(0.15, 0.15, 0.7, 0.7) },
  parallelogram: {
    corners: [
      [0.2, 0],
      [1, 0],
      [0.8, 1],
      [0, 1],
    ],
    label: box(0.18, 0.05, 0.64, 0.9),
  },
  trapezoid: {
    corners: [
      [0.2, 0],
      [0.8, 0],
      [1, 1],
      [0, 1],
    ],
    label: box(0.18, 0.05, 0.64, 0.9),
  },
  star: { corners: filling(star), label: box(0.3, 0.36, 0.4, 0.36) },
  cross: {
    corners: [
      [0.3, 0],
      [0.7, 0],
      [0.7, 0.3],
      [1, 0.3],
      [1, 0.7],
      [0.7, 0.7],
      [0.7, 1],
      [0.3, 1],
      [0.3, 0.7],
      [0, 0.7],
      [0, 0.3],
      [0.3, 0.3],
    ],
    label: box(0.05, 0.3, 0.9, 0.4),
  },
  "block-arrow": {
    corners: [
      [0.6, 0],
      [1, 0.5],
      [0.6, 1],
      [0.6, 0.75],
      [0, 0.75],
      [0, 0.25],
      [0.6, 0.25],
    ],
    label: box(0.02, 0.25, 0.78, 0.5),
  },
  chevron: {
    corners: [
      [0, 0],
      [0.8, 0],
      [1, 0.5],
      [0.8, 1],
      [0, 1],
      [0.2, 0.5],
    ],
    label: box(0.2, 0.05, 0.62, 0.9),
  },
  "speech-bubble": {
    corners: [
      [0, 0],
      [1, 0],
      [1, 0.75],
      [0.45, 0.75],
      [0.2, 1],
      [0.2, 0.75],
      [0, 0.75],
    ],
    label: box(0, 0, 1, 0.75),
  },
  cloud: { corners: filling(cloud), label: box(0.15, 0.18, 0.7, 0.64) },
} as const satisfies Record<string, PolygonShape>;
export type PolygonKind = keyof typeof POLYGONS;
export const isPolygonKind = (kind: unknown): kind is PolygonKind =>
  typeof kind === "string" && Object.hasOwn(POLYGONS, kind);

/** Whether a line comes back to where it began, which makes it a shape that may be filled. */
export function isClosed(e: SceneElement): boolean {
  const [first, last] = [e.points?.[0], e.points?.at(-1)];
  return (
    e.type === "line" &&
    (e.points as Point[]).length > 3 &&
    Math.hypot((first as Point)[0] - (last as Point)[0], (first as Point)[1] - (last as Point)[1]) <
      1
  );
}
/** Which of these shapes an element is, if it is one and has not been opened up since. */
export function polygonOf(e: SceneElement): PolygonKind | undefined {
  const kind = (e.customData as { shape?: unknown } | null | undefined)?.shape;
  return isPolygonKind(kind) && isClosed(e) ? kind : undefined;
}
/** The shape itself, filling this box. */
export function polygon(
  kind: PolygonKind,
  x: number,
  y: number,
  width: number,
  height: number,
  style: Partial<SceneElement> = {},
): SceneElement {
  const corners: readonly Point[] = POLYGONS[kind].corners;
  const [left, top] = corners[0] as Point;
  return createElement("line", x + left * width, y + top * height, width, height, {
    ...style,
    points: [...corners, corners[0] as Point].map(
      ([px, py]) => [(px - left) * width, (py - top) * height] as const,
    ),
    // Excalidraw's own mark for a line that stays closed.
    polygon: true,
    customData: { ...(style.customData as object | undefined), shape: kind },
  });
}
