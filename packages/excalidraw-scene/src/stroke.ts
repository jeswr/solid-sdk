// AUTHORED-BY Claude Opus 5.6
/** Pen strokes drawn as ink: wider where pressed, or where the hand went slowly. */
import type { Point, SceneElement } from "./types.js";

const n = (value: number) => Math.round(value * 100) / 100;
const at = (x: number, y: number) => `${n(x)} ${n(y)}`;
/** Excalidraw's own proportions, so a stroke is as wide there as here. */
const SIZE = 4.25;
const THINNING = 0.6;
const STREAMLINE = 0.575;
const radiusAt = (size: number, pressure: number) =>
  size * Math.sin(((0.5 - THINNING * (0.5 - pressure)) * Math.PI) / 2);

/**
 * Strokes made here before pressure was kept are one even line. They say so by having no pressure
 * and none of the roughness that Excalidraw gives its own.
 */
export const isInk = (e: SceneElement): boolean =>
  e.type === "freedraw" &&
  ((Array.isArray(e.pressures) && e.pressures.length > 0) ||
    (typeof e.roughness === "number" && e.roughness > 0));

interface Dab {
  x: number;
  y: number;
  r: number;
}
/** The stroke's middle line, steadied, with how wide the pen is at each place. */
function dabs(e: SceneElement): Dab[] {
  const size = Math.max(0.1, e.strokeWidth) * SIZE;
  const given = e.simulatePressure === false && Array.isArray(e.pressures) ? e.pressures : [];
  const line: Dab[] = [];
  let pressure = 0.25;
  let [x, y] = (e.points as Point[])[0] as Point;
  for (const [i, [px, py]] of (e.points as Point[]).entries()) {
    const [nx, ny] = [x + (px - x) * STREAMLINE, y + (py - y) * STREAMLINE];
    const moved = Math.hypot(nx - x, ny - y);
    if (i && moved < 0.05) continue;
    [x, y] = [nx, ny];
    const told = given[i];
    if (typeof told === "number") pressure = Math.min(1, Math.max(0, told));
    // Drawn with nothing to say how hard: the same all the way along.
    else if (e.simulatePressure === false) pressure = 0.5;
    else {
      const speed = Math.min(1, moved / size);
      pressure = Math.min(1, pressure + (1 - speed - pressure) * speed * 0.275);
    }
    line.push({ x, y, r: radiusAt(size, pressure) });
  }
  // Steadying lags behind the pen, which must still reach where it was lifted.
  const [ex, ey] = (e.points as Point[]).at(-1) as Point;
  if (Math.hypot(ex - x, ey - y) >= 0.05) line.push({ x: ex, y: ey, r: radiusAt(size, pressure) });
  return line;
}
const disc = ({ x, y, r }: Dab) =>
  `M${at(x - r, y)}A${n(r)} ${n(r)} 0 1 0 ${at(x + r, y)}A${n(r)} ${n(r)} 0 1 0 ${at(x - r, y)}Z`;
/** One side of the stroke as a smooth line through the middles between its points. */
const side = (points: Point[]) =>
  points
    .slice(1)
    .map(([x, y], i) => {
      const [px, py] = points[i] as Point;
      return `Q${at(px, py)} ${at((px + x) / 2, (py + y) / 2)}`;
    })
    .join("");
/** Path data for a filled stroke, made of numbers only. */
export function inkPath(e: SceneElement): string {
  const line = dabs(e);
  const first = line[0] as Dab,
    last = line.at(-1) as Dab;
  if (line.length === 1) return disc(first);
  const left: Point[] = [],
    right: Point[] = [];
  let corners = "";
  for (const [i, dab] of line.entries()) {
    const before = line[Math.max(0, i - 1)] as Dab,
      after = line[Math.min(line.length - 1, i + 1)] as Dab;
    const [ax, ay] = [dab.x - before.x, dab.y - before.y];
    const [bx, by] = [after.x - dab.x, after.y - dab.y];
    // A sharp turn gets a round corner, as two edges crossing would leave a notch.
    if (ax * bx + ay * by < 0) corners += disc(dab);
    const [dx, dy] = [after.x - before.x, after.y - before.y];
    const length = Math.hypot(dx, dy) || 1;
    const [ox, oy] = [(-dy / length) * dab.r, (dx / length) * dab.r];
    left.push([dab.x + ox, dab.y + oy]);
    right.push([dab.x - ox, dab.y - oy]);
  }
  right.reverse();
  const cap = (r: number, to: Point) => `A${n(r)} ${n(r)} 0 0 0 ${at(...to)}`;
  const start = left[0] as Point;
  const outline = `M${at(...start)}${side(left)}L${at(...(left.at(-1) as Point))}${cap(last.r, right[0] as Point)}${side(right)}L${at(...(right.at(-1) as Point))}${cap(first.r, start)}Z`;
  return outline + corners;
}
