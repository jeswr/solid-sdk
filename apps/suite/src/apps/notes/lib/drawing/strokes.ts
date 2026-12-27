// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
/** A drawing as the strokes it is made of, and the text that keeps them inside its picture. */
import { freedraw, isNear, type Point, type SceneElement } from "@jeswr/excalidraw-scene";
import { z } from "zod";

export interface Stroke {
  readonly tool: "pen" | "marker";
  readonly colour: string;
  readonly width: number;
  readonly points: readonly Point[];
  /** How hard a pen pressed at each point, from 0 to 1, when it said so. */
  readonly pressures?: readonly number[] | undefined;
}
export interface Drawing {
  /** The size of the paper it was drawn on. */
  readonly width: number;
  readonly height: number;
  readonly strokes: readonly Stroke[];
}

/** What one drawing may hold. A file that says more is shown as a plain picture. */
export const DRAWING_LIMITS = { side: 4096, strokes: 2000, strokePoints: 5000, points: 60_000 };
/** More text than the limits above can fill. */
export const DRAWING_TEXT_LIMIT = 2 * 1024 * 1024;
/** Places are kept to a tenth of a pixel, as whole numbers. */
const TENTHS = 10;

const side = z.number().int().min(1).max(DRAWING_LIMITS.side);
// Stop at the first invalid coordinate or pressure. A corrupt file mustn't allocate a
// separate validation error for each of hundreds of thousands of invalid numbers.
const numbers = (length: number, max: number) =>
  z.custom<number[]>(
    (values) =>
      Array.isArray(values) &&
      values.length <= length &&
      values.every((n) => Number.isInteger(n) && n >= 0 && n <= max),
  );
const lines = z.custom<unknown[]>(
  (value) => Array.isArray(value) && value.length <= DRAWING_LIMITS.strokes,
);
/**
 * Somebody else can have written the file, so nothing but numbers, a colour and a tool in these
 * bounds is taken from it.
 */
const stored = z.strictObject({
  v: z.literal(1),
  w: side,
  h: side,
  s: lines.pipe(
    z
      .array(
        z
          .strictObject({
            t: z.enum(["pen", "marker"]),
            c: z.string().regex(/^#[0-9a-f]{6}$/),
            w: z.number().min(0.1).max(20),
            p: numbers(DRAWING_LIMITS.strokePoints * 2, DRAWING_LIMITS.side * TENTHS),
            f: numbers(DRAWING_LIMITS.strokePoints, 100).optional(),
          })
          .refine(
            ({ p, f }) => p.length >= 2 && p.length % 2 === 0 && (!f || f.length * 2 === p.length),
          ),
      )
      .min(1),
  ),
});

export const countPoints = (strokes: readonly Stroke[]) =>
  strokes.reduce((sum, { points }) => sum + points.length, 0);
/** Nothing more can be drawn. */
export const isFull = (strokes: readonly Stroke[]) =>
  strokes.length >= DRAWING_LIMITS.strokes ||
  countPoints(strokes) > DRAWING_LIMITS.points - DRAWING_LIMITS.strokePoints;

const tenths = (value: number) =>
  Math.round(Math.min(DRAWING_LIMITS.side, Math.max(0, value)) * TENTHS);

export const drawingText = ({ width, height, strokes }: Drawing): string =>
  JSON.stringify({
    v: 1,
    w: Math.ceil(width),
    h: Math.ceil(height),
    s: strokes.map(({ tool, colour, width, points, pressures }) => ({
      t: tool,
      c: colour,
      w: width,
      p: points.flatMap(([x, y]) => [tenths(x), tenths(y)]),
      ...(pressures ? { f: pressures.map((value) => Math.round(value * 100)) } : {}),
    })),
  } satisfies z.input<typeof stored>);

/** Undefined for anything that `drawingText` could not have written. */
export function parseDrawing(text: string): Drawing | undefined {
  if (text.length > DRAWING_TEXT_LIMIT) return undefined;
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return undefined;
  }
  const { data } = stored.safeParse(value);
  if (!data) return undefined;
  if (data.s.reduce((sum, line) => sum + line.p.length, 0) > DRAWING_LIMITS.points * 2)
    return undefined;
  const strokes = data.s.map(({ t, c, w, p, f }): Stroke => {
    const points: Point[] = [];
    for (let at = 0; at < p.length; at += 2)
      points.push([(p[at] as number) / TENTHS, (p[at + 1] as number) / TENTHS]);
    return {
      tool: t,
      colour: c,
      width: w,
      points,
      ...(f ? { pressures: f.map((value) => value / 100) } : {}),
    };
  });
  return { width: data.w, height: data.h, strokes };
}

/** A stroke as the ink that Whiteboard draws. A marker is as wide all the way along. */
export const inkOf = ({ tool, width, points, pressures }: Stroke): SceneElement =>
  freedraw(0, 0, [...points], {
    strokeWidth: width,
    simulatePressure: tool === "pen" && !pressures,
    pressures: pressures ? [...pressures] : [],
  });
/** How many pixels wide ink of width 1 is at most. */
const SPREAD = 4.25;

/** The sign says which side of the line through a and b the point is on. */
const sideOf = (a: Point, b: Point, point: Point) =>
  (b[0] - a[0]) * (point[1] - a[1]) - (b[1] - a[1]) * (point[0] - a[0]);

/** The strokes that an eraser of this radius leaves when it goes from one place to another. */
export function rub(
  strokes: readonly Stroke[],
  from: Point,
  to: Point,
  radius: number,
): readonly Stroke[] {
  const sweep = [from, to];
  const length = Math.hypot(to[0] - from[0], to[1] - from[1]);
  const left = strokes.filter(({ width, points }) => {
    // At half pressure (the marker) inkPath gives a radius of size × sin(π/4).
    const reach = radius + (width * SPREAD) / Math.SQRT2;
    if (!length) return !isNear(from, points, reach);
    // Two segments either cross or come closest at an end of one of them. Check the
    // whole sweep once, even if the pen moved across the screen between events.
    return !points.some((point, index) => {
      const before = points[index - 1] ?? point;
      const a = sideOf(from, to, before);
      const b = sideOf(from, to, point);
      // A whole segment outside the eraser's path needs no distance checks.
      if (Math.min(a, b) > reach * length || Math.max(a, b) < -reach * length) return false;
      if (a * b < 0 && sideOf(before, point, from) * sideOf(before, point, to) < 0) return true;
      const segment = [before, point];
      return (
        isNear(point, sweep, reach) || isNear(from, segment, reach) || isNear(to, segment, reach)
      );
    });
  });
  return left.length === strokes.length ? strokes : left;
}

/** White space around the ink, and the smallest picture made. */
const MARGIN = 16;
const SMALLEST = { width: 320, height: 200 };
/** The part of the paper that its picture shows: the ink, with some room around it. */
export function inkArea(strokes: readonly Stroke[]) {
  let [left, top, right, bottom] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const { width, points } of strokes) {
    const room = width * SPREAD + MARGIN;
    for (const [x, y] of points) {
      left = Math.min(left, x - room);
      top = Math.min(top, y - room);
      right = Math.max(right, x + room);
      bottom = Math.max(bottom, y + room);
    }
  }
  const width = Math.ceil(Math.max(SMALLEST.width, right - left));
  const height = Math.ceil(Math.max(SMALLEST.height, bottom - top));
  return { x: (left + right - width) / 2, y: (top + bottom - height) / 2, width, height };
}

/**
 * How paper is laid on a surface: whole, never enlarged, from the top left corner. What is left of
 * the surface is more paper.
 */
export const fitPaper = (
  paper: { width: number; height: number },
  surface: { width: number; height: number },
) => Math.min(1, surface.width / paper.width, surface.height / paper.height);

/** Paper that holds these strokes, however small the size its file gives. */
export function paperOf({ width, height, strokes }: Drawing) {
  const points = strokes.flatMap((stroke) => stroke.points);
  return points.reduce(
    (paper, [x, y]) => ({ width: Math.max(paper.width, x), height: Math.max(paper.height, y) }),
    { width, height },
  );
}
