// AUTHORED-BY Claude Opus 5.6
/** Hand-drawn outlines and line fills. Everything here returns SVG path data made of numbers only. */
import type { Point, SceneElement } from "./types.js";

const TILT = (-41 * Math.PI) / 180;
/** Two decimals keep exported files small. */
const n = (value: number) => Math.round(value * 100) / 100;
const at = ([x, y]: Point) => `${n(x)},${n(y)}`;

/** The same shape must look the same each time it is drawn, so the wobble comes from its seed. */
function wobble(seed: unknown): () => number {
  let state = typeof seed === "number" && Number.isFinite(seed) ? seed | 0 : 1;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2147483648 - 1;
  };
}
export const roughnessOf = (e: SceneElement) =>
  typeof e.roughness === "number" && e.roughness > 0 ? Math.min(e.roughness, 3) : 0;
/** Corner radius of a rounded rectangle, following Excalidraw's sizes. */
export function cornerRadius(e: SceneElement): number {
  const round = e.roundness as { type?: unknown; value?: unknown } | null | undefined;
  if (!round || typeof round !== "object") return 0;
  const share = Math.min(e.width, e.height) / 4;
  if (round.type !== 3) return share;
  return Math.min(share, typeof round.value === "number" && round.value >= 0 ? round.value : 32);
}
/** The outline as straight runs; curves are sampled closely enough to look smooth. */
export function outline(e: SceneElement): Point[] {
  const { width: w, height: h } = e;
  if (e.type === "diamond")
    return [
      [w / 2, 0],
      [w, h / 2],
      [w / 2, h],
      [0, h / 2],
    ];
  if (e.type === "ellipse")
    return Array.from({ length: 32 }, (_, i): Point => {
      const angle = (i / 16) * Math.PI;
      return [(w / 2) * (1 + Math.cos(angle)), (h / 2) * (1 + Math.sin(angle))];
    });
  const r = cornerRadius(e);
  if (!r)
    return [
      [0, 0],
      [w, 0],
      [w, h],
      [0, h],
    ];
  const corner = (cx: number, cy: number, from: number) =>
    Array.from({ length: 6 }, (_, i): Point => {
      const angle = (from + i / 5) * (Math.PI / 2);
      return [cx + r * Math.cos(angle), cy + r * Math.sin(angle)];
    });
  return [
    ...corner(r, r, 2),
    ...corner(w - r, r, 3),
    ...corner(w - r, h - r, 0),
    ...corner(r, h - r, 1),
  ];
}
/** A smooth curve through the points. */
export function curve(points: readonly Point[], closed = false): string {
  const count = points.length;
  const point = (i: number) =>
    points[closed ? (i + count) % count : Math.min(count - 1, Math.max(0, i))] as Point;
  let path = `M${at(point(0))}`;
  for (let i = 0; i < (closed ? count : count - 1); i++) {
    const [a, b, c, d] = [point(i - 1), point(i), point(i + 1), point(i + 2)];
    path += `C${at([b[0] + (c[0] - a[0]) / 6, b[1] + (c[1] - a[1]) / 6])} ${at([
      c[0] - (d[0] - b[0]) / 6,
      c[1] - (d[1] - b[1]) / 6,
    ])} ${at(c)}`;
  }
  return closed ? `${path}Z` : path;
}
/** Two loose strokes over the same line, the way a person goes over a pencil line. */
function sketchRun(a: Point, b: Point, amount: number, random: () => number): string {
  const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const slip = amount * Math.min(1.5, length / 25);
  const near = ([x, y]: Point, by: number): Point => [x + random() * by, y + random() * by];
  const along = (t: number): Point => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  return [slip, slip / 2]
    .map(
      (by) =>
        `M${at(near(a, by))}C${at(near(along(0.35), by * 1.5))} ${at(near(along(0.7), by * 1.5))} ${at(near(b, by))}`,
    )
    .join("");
}
export function sketchPath(points: readonly Point[], e: SceneElement, closed: boolean): string {
  const random = wobble(e.seed);
  const amount = roughnessOf(e);
  if (closed && points.length > 4) {
    const slip = amount * Math.min(1.2, Math.min(e.width, e.height) / 40);
    return [0, 1]
      .map(() =>
        curve(
          points.map(([x, y]) => [x + random() * slip, y + random() * slip] as const),
          true,
        ),
      )
      .join("");
  }
  const ends = closed ? [...points, points[0] as Point] : points;
  return ends
    .slice(1)
    .map((point, i) => sketchRun(ends[i] as Point, point, amount, random))
    .join("");
}
/** Parallel lines across a shape, clipped to its outline. */
function hatch(points: readonly Point[], tilt: number, e: SceneElement, random: () => number) {
  const turned = points.map(
    ([x, y]): Point => [
      x * Math.cos(-tilt) - y * Math.sin(-tilt),
      x * Math.sin(-tilt) + y * Math.cos(-tilt),
    ],
  );
  const rows = turned.map((p) => p[1]);
  const top = Math.min(...rows),
    bottom = Math.max(...rows);
  // Bounded, so a huge shape in an imported file cannot ask for millions of lines.
  const gap = Math.max(4, e.strokeWidth * 4, (bottom - top) / 300);
  const back = ([x, y]: Point): Point => [
    x * Math.cos(tilt) - y * Math.sin(tilt),
    x * Math.sin(tilt) + y * Math.cos(tilt),
  ];
  let path = "";
  for (let y = top + gap / 2; y < bottom; y += gap) {
    const crossings: number[] = [];
    for (const [i, b] of turned.entries()) {
      const a = turned.at(i - 1) as Point;
      if (a[1] <= y !== b[1] <= y)
        crossings.push(a[0] + ((y - a[1]) * (b[0] - a[0])) / (b[1] - a[1]));
    }
    // A line goes in and out of a shape such as a star more than once.
    crossings.sort((a, b) => a - b);
    const slip = roughnessOf(e);
    for (let i = 1; i < crossings.length; i += 2)
      path += `M${at(back([(crossings[i - 1] as number) + random() * slip, y]))}L${at(back([(crossings[i] as number) + random() * slip, y]))}`;
  }
  return path;
}
/** Path data for a line fill, or null when the shape is filled solid or not at all. */
export function hatchPath(points: readonly Point[], e: SceneElement): string | null {
  if (e.fillStyle === undefined || e.fillStyle === "solid" || e.backgroundColor === "transparent")
    return null;
  const random = wobble(e.seed);
  const path = hatch(points, TILT, e, random);
  return e.fillStyle === "cross-hatch" ? path + hatch(points, TILT + Math.PI / 2, e, random) : path;
}
