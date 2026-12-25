// AUTHORED-BY Claude Opus 5.6
/** Arranging several shapes: align, distribute, scale, turn and snap. */
import {
  absolutePoints,
  fitLabels,
  followArrows,
  type Measure,
  pathThrough,
  withLabels,
} from "./connect.js";
import {
  elementBounds,
  elementCentre,
  isRenderable,
  rotatePoint,
  sceneBounds,
} from "./geometry.js";
import { shiftElements, updateElements } from "./operations.js";
import { polygonOf } from "./shapes.js";
import type { Bounds, Point, Revision, Scene, SceneElement } from "./types.js";

export type Alignment = "left" | "centre" | "right" | "top" | "middle" | "bottom";
/** What arranging treats as one thing: a group, or a shape outside any group. */
function units(scene: Scene, ids: readonly string[]): { ids: string[]; bounds: Bounds }[] {
  const chosen = new Set(ids);
  const found = new Map<string, SceneElement[]>();
  for (const e of scene.elements) {
    // Labels go with their shape and attached arrows follow theirs.
    if (!chosen.has(e.id) || !isRenderable(e) || e.containerId || e.startBinding || e.endBinding)
      continue;
    const key = e.groupIds.at(-1) ?? e.id;
    const unit = found.get(key);
    if (unit) unit.push(e);
    else found.set(key, [e]);
  }
  return [...found.values()].map((elements) => ({
    ids: elements.map((e) => e.id),
    bounds: sceneBounds({ ...scene, elements }),
  }));
}
export function alignElements(
  scene: Scene,
  ids: readonly string[],
  to: Alignment,
  revision: Revision = {},
): Scene {
  const all = units(scene, ids);
  const horizontal = to === "left" || to === "centre" || to === "right";
  const [at, size] = horizontal ? (["x", "width"] as const) : (["y", "height"] as const);
  const share = to === "left" || to === "top" ? 0 : to === "right" || to === "bottom" ? 1 : 0.5;
  const start = Math.min(...all.map((unit) => unit.bounds[at]));
  const end = Math.max(...all.map((unit) => unit.bounds[at] + unit.bounds[size]));
  const moves = new Map<string, Point>();
  for (const { ids: unit, bounds } of all) {
    const by = start + (end - start) * share - (bounds[at] + bounds[size] * share);
    if (by) for (const id of unit) moves.set(id, horizontal ? [by, 0] : [0, by]);
  }
  return moves.size ? shiftElements(scene, moves, revision) : scene;
}
/** Evens out the space between shapes. The first and last stay where they are. */
export function distributeElements(
  scene: Scene,
  ids: readonly string[],
  axis: "x" | "y",
  revision: Revision = {},
): Scene {
  const size = axis === "x" ? "width" : "height";
  const all = units(scene, ids).sort(
    (a, b) => a.bounds[axis] + a.bounds[size] / 2 - (b.bounds[axis] + b.bounds[size] / 2),
  );
  const [first, last] = [all[0], all.at(-1)];
  if (!first || !last || all.length < 3) return scene;
  const span = last.bounds[axis] + last.bounds[size] - first.bounds[axis];
  const gap = (span - all.reduce((sum, unit) => sum + unit.bounds[size], 0)) / (all.length - 1);
  // Shapes that overlap have no space between them to share out, so their middles are spaced.
  const middle = (unit: (typeof all)[number]) => unit.bounds[axis] + unit.bounds[size] / 2;
  const step = (middle(last) - middle(first)) / (all.length - 1);
  let at = first.bounds[axis];
  const moves = new Map<string, Point>();
  for (const [i, unit] of all.entries()) {
    const by = gap < 0 ? middle(first) + step * i - middle(unit) : at - unit.bounds[axis];
    at += unit.bounds[size] + gap;
    if (by) for (const id of unit.ids) moves.set(id, axis === "x" ? [by, 0] : [0, by]);
  }
  return moves.size ? shiftElements(scene, moves, revision) : scene;
}
/** Scales shapes together about a fixed point, text sizes included. */
export function scaleElements(
  scene: Scene,
  ids: readonly string[],
  anchor: Point,
  scale: number,
  revision: Revision = {},
): Scene {
  if (!Number.isFinite(scale) || scale <= 0) throw new TypeError("Invalid scale");
  const next = updateElements(
    scene,
    withLabels(scene, ids),
    (e) => ({
      x: anchor[0] + (e.x - anchor[0]) * scale,
      y: anchor[1] + (e.y - anchor[1]) * scale,
      width: e.width * scale,
      height: e.height * scale,
      ...(e.points ? { points: e.points.map(([x, y]) => [x * scale, y * scale] as const) } : {}),
      ...(e.fontSize ? { fontSize: Math.min(1000, Math.max(1, e.fontSize * scale)) } : {}),
    }),
    revision,
  );
  return followArrows(next, ids, revision);
}
/** Turns shapes together about a point, by an angle in radians. */
export function rotateElements(
  scene: Scene,
  ids: readonly string[],
  about: Point,
  by: number,
  revision: Revision = {},
): Scene {
  const turn = Math.PI * 2;
  const arrows = new Set(scene.elements.filter((e) => e.type === "arrow").map((e) => e.id));
  const next = updateElements(
    scene,
    withLabels(scene, ids),
    (e) => {
      const from = elementCentre(e);
      const to = rotatePoint(from, about, by);
      return {
        x: e.x + to[0] - from[0],
        y: e.y + to[1] - from[1],
        // An arrow's label stays upright.
        ...(arrows.has(e.containerId as string)
          ? {}
          : { angle: (((e.angle + by) % turn) + turn) % turn }),
      };
    },
    revision,
  );
  return followArrows(next, ids, revision);
}
/** Moves one point of a line or arrow, leaving the others where they are on the board. */
export function movePoint(
  scene: Scene,
  id: string,
  index: number,
  to: Point,
  measure?: Measure,
  revision: Revision = {},
): Scene {
  const next = updateElements(
    scene,
    [id],
    (e) => pathThrough(absolutePoints(e).map((point, i) => (i === index ? to : point))),
    revision,
  );
  return fitLabels(next, [id], measure, revision);
}

/** Adds a point to a line or arrow, after the point at `index`. */
export function insertPoint(
  scene: Scene,
  id: string,
  index: number,
  to: Point,
  revision: Revision = {},
): Scene {
  return updateElements(
    scene,
    [id],
    (e) => pathThrough(absolutePoints(e).toSpliced(index + 1, 0, to)),
    revision,
  );
}
const TIDY_GAP = 20;
/**
 * Lays shapes out in even rows and columns, in the order they are read now. Shapes piled up in one
 * row are given as many columns as rows.
 */
export function tidyElements(scene: Scene, ids: readonly string[], revision: Revision = {}): Scene {
  const all = units(scene, ids).sort((a, b) => a.bounds.y - b.bounds.y || a.bounds.x - b.bounds.x);
  const first = all[0];
  if (!first || all.length < 2) return scene;
  const rows: (typeof all)[] = [];
  for (const unit of all) {
    const row = rows.at(-1);
    const top = row?.[0]?.bounds;
    // A new row starts where a shape's middle is under the row's first one.
    if (row && top && unit.bounds.y + unit.bounds.height / 2 <= top.y + top.height) row.push(unit);
    else rows.push([unit]);
  }
  for (const row of rows) row.sort((a, b) => a.bounds.x - b.bounds.x);
  const widest = Math.max(...rows.map((row) => row.length));
  const piled =
    rows.length === 1 &&
    all.reduce((sum, unit) => sum + unit.bounds.width, 0) > sceneBounds(scene, ids).width;
  const columns = piled ? Math.ceil(Math.sqrt(all.length)) : widest;
  const order = rows.flat();
  const lines = piled
    ? Array.from({ length: Math.ceil(order.length / columns) }, (_, i) =>
        order.slice(i * columns, (i + 1) * columns),
      )
    : rows;
  const widths = Array.from({ length: columns }, (_, i) =>
    Math.max(...lines.map((row) => row[i]?.bounds.width ?? 0)),
  );
  const left = Math.min(...all.map((unit) => unit.bounds.x));
  let y = first.bounds.y;
  const moves = new Map<string, Point>();
  for (const row of lines) {
    let x = left;
    for (const [i, unit] of row.entries()) {
      for (const id of unit.ids) moves.set(id, [x - unit.bounds.x, y - unit.bounds.y]);
      x += (widths[i] as number) + TIDY_GAP;
    }
    y += Math.max(...row.map((unit) => unit.bounds.height)) + TIDY_GAP;
  }
  return shiftElements(scene, moves, revision);
}
/**
 * Puts each of these shapes in the topmost section its middle is over, or in none. Changing a
 * section itself looks at every shape again.
 */
export function settleFrames(scene: Scene, ids: readonly string[], revision: Revision = {}): Scene {
  const frames = scene.elements.filter((e) => e.type === "frame" && isRenderable(e)).reverse();
  if (!frames.length) return scene;
  const chosen = new Set(ids);
  const all = frames.some((e) => chosen.has(e.id));
  const boxes = frames.map((e) => ({ id: e.id, box: elementBounds(e) }));
  const homes = new Map<string, string | null>();
  for (const e of scene.elements) {
    if (!(all || chosen.has(e.id)) || e.type === "frame" || e.containerId || !isRenderable(e))
      continue;
    const b = elementBounds(e);
    const [x, y] = [b.x + b.width / 2, b.y + b.height / 2];
    const home = boxes.find(
      ({ box }) => x >= box.x && y >= box.y && x <= box.x + box.width && y <= box.y + box.height,
    );
    if ((home?.id ?? null) !== (e.frameId ?? null)) homes.set(e.id, home?.id ?? null);
  }
  if (!homes.size) return scene;
  return updateElements(
    scene,
    withLabels(scene, [...homes.keys()]),
    (e) => ({ frameId: homes.get(homes.has(e.id) ? e.id : (e.containerId as string)) ?? null }),
    revision,
  );
}

/** A straight line on the board, at `at` on one axis and running from `from` to `to` on the other. */
export interface Guide {
  axis: "x" | "y";
  at: number;
  from: number;
  to: number;
}
/** The edges and middles of the shapes that others can line up with. */
export function snapGuides(scene: Scene, moving: readonly string[], within?: Bounds): Guide[] {
  const skip = new Set(withLabels(scene, moving));
  const overlaps = (b: Bounds) =>
    !within ||
    (b.x < within.x + within.width &&
      b.x + b.width > within.x &&
      b.y < within.y + within.height &&
      b.y + b.height > within.y);
  return scene.elements
    .filter(
      (e: SceneElement) =>
        !skip.has(e.id) && isRenderable(e) && (!e.points || polygonOf(e)) && !e.containerId,
    )
    .map(elementBounds)
    .filter(overlaps)
    .flatMap((b) =>
      [0, 0.5, 1].flatMap((share): Guide[] => [
        { axis: "x", at: b.x + b.width * share, from: b.y, to: b.y + b.height },
        { axis: "y", at: b.y + b.height * share, from: b.x, to: b.x + b.width },
      ]),
    );
}
/** The smallest shift that lines a box up with a guide, and the lines to draw for it. */
export function snapBox(
  box: Bounds,
  guides: readonly Guide[],
  tolerance: number,
): { dx: number; dy: number; lines: Guide[] } {
  const shift = (axis: "x" | "y") => {
    const size = axis === "x" ? box.width : box.height;
    let best: { by: number; guide: Guide } | undefined;
    for (const guide of guides) {
      if (guide.axis !== axis) continue;
      for (const share of [0, 0.5, 1]) {
        const by = guide.at - (box[axis] + size * share);
        if (Math.abs(by) <= tolerance && (!best || Math.abs(by) < Math.abs(best.by)))
          best = { by, guide };
      }
    }
    return best;
  };
  const x = shift("x"),
    y = shift("y");
  const [dx, dy] = [x?.by ?? 0, y?.by ?? 0];
  const lines: Guide[] = [];
  if (x)
    lines.push({
      ...x.guide,
      from: Math.min(x.guide.from, box.y + dy),
      to: Math.max(x.guide.to, box.y + dy + box.height),
    });
  if (y)
    lines.push({
      ...y.guide,
      from: Math.min(y.guide.from, box.x + dx),
      to: Math.max(y.guide.to, box.x + dx + box.width),
    });
  return { dx, dy, lines };
}
