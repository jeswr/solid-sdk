// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
/** Labels inside shapes and arrows attached to shapes, stored the way Excalidraw stores them. */
import {
  elementBounds,
  elementCentre,
  isInside,
  isNear,
  isRenderable,
  localBounds,
  rotatePoint,
} from "./geometry.js";
import {
  changed,
  createElement,
  deleteElements,
  isFull,
  resizePatch,
  updateElements,
} from "./operations.js";
import { validateScene } from "./parse.js";
import { POLYGONS, polygonOf } from "./shapes.js";
import {
  type Bounds,
  FRAME_TYPES,
  type Point,
  type Revision,
  type Scene,
  type SceneElement,
} from "./types.js";

/** The width of one row of text. Browsers pass a real measurement; the default is an estimate. */
export type Measure = (row: string, style: { fontSize?: number; fontFamily?: unknown }) => number;
export const estimateWidth: Measure = (row, { fontSize = 24 }) => row.length * fontSize * 0.65;

const LABEL_PADDING = 5;
const LABEL_SIZE = 20;
const GAP = 5;
const apart = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const ENDS = ["startBinding", "endBinding"] as const;
type End = (typeof ENDS)[number];
/** The words in a text element as they were typed, before any wrapping. */
export const writtenIn = (e: SceneElement): string =>
  typeof e.originalText === "string" ? e.originalText : typeof e.text === "string" ? e.text : "";
interface Link {
  [key: string]: unknown;
  id: string;
}
interface Binding {
  [key: string]: unknown;
  elementId: string;
}
/** Shapes that can hold a label. */
export const canHoldLabel = (e: SceneElement) =>
  isRenderable(e) &&
  (["rectangle", "ellipse", "diamond", "arrow"].includes(e.type) || polygonOf(e) !== undefined);
/** Shapes an arrow can attach to. */
export const canAttach = (e: SceneElement) =>
  isRenderable(e) &&
  !e.containerId &&
  (["rectangle", "ellipse", "diamond", "text", "image"].includes(e.type) ||
    polygonOf(e) !== undefined);

const isFrameType = (type: string) => (FRAME_TYPES as readonly string[]).includes(type);

/** What a shape says is attached to it, without entries that name nothing. */
export const boundLinks = (e: SceneElement): Link[] =>
  Array.isArray(e.boundElements)
    ? e.boundElements.filter((b) => b !== null && typeof b === "object" && "id" in b)
    : [];
function bindingOf(e: SceneElement, end: End): Binding | null {
  const binding = e[end] as Binding | null | undefined;
  return e.type === "arrow" && binding && typeof binding.elementId === "string" ? binding : null;
}
/** The live label of a shape. */
export function labelOf(scene: Scene, id: string): SceneElement | undefined {
  return scene.elements.find((e) => e.type === "text" && !e.isDeleted && e.containerId === id);
}
/** These ids and the labels inside them. */
export function withLabels(scene: Scene, ids: readonly string[]): string[] {
  const all = new Set(ids);
  for (const e of scene.elements)
    if (e.type === "text" && typeof e.containerId === "string" && all.has(e.containerId))
      all.add(e.id);
  return [...all];
}
/** These ids with what is in any sections among them, and every label. */
export function withMembers(scene: Scene, ids: readonly string[]): string[] {
  const chosen = new Set(ids);
  const inside = scene.elements
    .filter((e) => typeof e.frameId === "string" && chosen.has(e.frameId))
    .map((e) => e.id);
  return withLabels(scene, inside.length ? [...chosen, ...inside] : ids);
}
/** These ids with each label swapped for the shape that holds it, so a label is never moved alone. */
export function withoutLabels(scene: Scene, ids: readonly string[]): string[] {
  if (!ids.length) return [];
  const chosen = new Set(ids);
  const held = scene.elements.filter((e) => chosen.has(e.id) && !e.isDeleted);
  // Asked for at every move of the pointer, so the whole board is looked at only for a label.
  if (!held.some((e) => typeof e.containerId === "string")) return held.map((e) => e.id);
  const live = new Set(scene.elements.filter((e) => !e.isDeleted).map((e) => e.id));
  return [
    ...new Set(
      held.map((e) =>
        typeof e.containerId === "string" && live.has(e.containerId) ? e.containerId : e.id,
      ),
    ),
  ];
}

/** Breaks text into rows no wider than `width`, between words where it can. */
export function wrapText(value: string, width: number, measure: (row: string) => number): string {
  const rows: string[] = [];
  for (const paragraph of value.split("\n")) {
    let row = "";
    for (const word of paragraph.split(/(?<=\s)(?=\S)/)) {
      if (measure((row + word).trimEnd()) <= width) {
        row += word;
        continue;
      }
      if (row) rows.push(row.trimEnd());
      row = "";
      for (const character of word) {
        if (row && measure((row + character).trimEnd()) > width) {
          rows.push(row.trimEnd());
          row = "";
        }
        row += character;
      }
    }
    rows.push(row.trimEnd());
  }
  return rows.join("\n");
}
/** The middle of a path, where an arrow's label sits. */
function midpoint(e: SceneElement): Point {
  const points = absolutePoints(e);
  const middle = (points.length - 1) / 2;
  const [a, b] = [points[Math.floor(middle)] as Point, points[Math.ceil(middle)] as Point];
  return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
}
/** How much of a shape's box its label may fill. */
function inset(e: SceneElement): Bounds {
  const kind = polygonOf(e);
  if (kind) return POLYGONS[kind].label;
  const share = e.type === "ellipse" ? Math.SQRT1_2 : e.type === "diamond" ? 0.5 : 1;
  return { x: (1 - share) / 2, y: (1 - share) / 2, width: share, height: share };
}
/** Where a shape's label may go: the box it can fill before the shape has to grow. */
export function labelBox(container: SceneElement, fontSize: number): Bounds {
  if (container.type === "arrow") {
    const [x, y] = midpoint(container);
    const width = Math.max(localBounds(container).width * 0.7, fontSize * 11);
    return { x: x - width / 2, y, width, height: 0 };
  }
  const share = inset(container);
  const { x: left, y: top, ...size } = localBounds(container);
  const width = Math.max(fontSize, size.width * share.width - LABEL_PADDING * 2);
  const height = Math.max(0, size.height * share.height - LABEL_PADDING * 2);
  // A label turns about its own middle, which in a triangle is not the shape's.
  const [x, y] = rotatePoint(
    [
      container.x + left + size.width * (share.x + share.width / 2),
      container.y + top + size.height * (share.y + share.height / 2),
    ],
    elementCentre(container),
    container.angle,
  );
  return { x: x - width / 2, y: y - height / 2, width, height };
}
/** Re-wraps the labels of these shapes and centres them, growing a shape its label no longer fits. */
export function fitLabels(
  scene: Scene,
  ids: readonly string[],
  measure: Measure = estimateWidth,
  revision: Revision = {},
): Scene {
  const chosen = new Set(ids);
  const patches = new Map<string, Partial<SceneElement>>();
  const containers = new Map(
    scene.elements.filter((e) => chosen.has(e.id) && canHoldLabel(e)).map((e) => [e.id, e]),
  );
  for (const label of scene.elements) {
    const container = containers.get(label.containerId as string);
    if (!container || label.type !== "text" || label.isDeleted) continue;
    const size = label.fontSize as number;
    const lineHeight = typeof label.lineHeight === "number" ? label.lineHeight : 1.25;
    let box = labelBox(container, size);
    const value = wrapText(writtenIn(label), box.width, (row) => measure(row, label));
    const rows = value.split("\n");
    const height = rows.length * size * lineHeight;
    const width = Math.max(1, ...rows.map((row) => measure(row, label)));
    let { y } = box;
    if (container.type === "arrow") y -= height / 2;
    else if (height > box.height) {
      const grown = resizePatch(
        container,
        localBounds(container).width,
        (height + LABEL_PADDING * 2) / inset(container).height,
      );
      patches.set(container.id, grown);
      box = labelBox({ ...container, ...grown }, size);
      y = box.y;
    }
    const room = Math.max(height, box.height);
    const spareX = box.width - width,
      spareY = room - height;
    patches.set(label.id, {
      text: value,
      width,
      height,
      x: box.x + (label.textAlign === "left" ? 0 : label.textAlign === "right" ? 1 : 0.5) * spareX,
      y:
        y +
        (label.verticalAlign === "top" ? 0 : label.verticalAlign === "bottom" ? 1 : 0.5) * spareY,
      angle: container.type === "arrow" ? 0 : container.angle,
    });
  }
  return patches.size
    ? updateElements(
        scene,
        [...patches.keys()],
        (e) => patches.get(e.id) as Partial<SceneElement>,
        revision,
      )
    : scene;
}
/** Writes, rewrites or (with blank text) removes the label inside a shape. */
export function setLabel(
  scene: Scene,
  id: string,
  value: string,
  options: { labelId?: string; measure?: Measure; style?: Partial<SceneElement> } = {},
  revision: Revision = {},
): Scene {
  const container = scene.elements.find((e) => e.id === id);
  if (!container || !canHoldLabel(container)) return scene;
  const label = labelOf(scene, id);
  if (!value.trim()) return label ? deleteElements(scene, [label.id], revision) : scene;
  let next = scene;
  if (label) next = updateElements(scene, [label.id], { originalText: value }, revision);
  else {
    if (isFull(scene)) throw new TypeError("Too many elements");
    const added = createElement("text", container.x, container.y, 1, 1, {
      fontSize: LABEL_SIZE,
      textAlign: "center",
      verticalAlign: "middle",
      strokeColor: container.strokeColor,
      ...options.style,
      ...(options.labelId ? { id: options.labelId } : {}),
      text: value,
      originalText: value,
      containerId: id,
      groupIds: [...container.groupIds],
    });
    // Excalidraw keeps a label directly above the shape that holds it.
    next = {
      ...scene,
      elements: scene.elements.flatMap((e) =>
        e.id === id
          ? [
              changed(
                e,
                { boundElements: [...boundLinks(e), { id: added.id, type: "text" }] },
                revision,
              ),
              added,
            ]
          : [e],
      ),
    };
  }
  next = fitLabels(next, [id], options.measure, { ...revision, preview: true });
  next = followArrows(next, [id], { ...revision, preview: true });
  if (!revision.preview) validateScene(next);
  return next;
}

/** A path's points on the board, with any rotation applied. */
export function absolutePoints(e: SceneElement): Point[] {
  const centre = elementCentre(e);
  return (e.points as Point[]).map(([x, y]) => rotatePoint([e.x + x, e.y + y], centre, e.angle));
}
/** The change that puts a path through these points on the board. */
export function pathThrough(points: readonly Point[]): Partial<SceneElement> {
  const [x, y] = points[0] as Point;
  const local = points.map(([px, py]) => [px - x, py - y] as const);
  const { width, height } = localBounds({ points: local } as unknown as SceneElement);
  return { x, y, points: local, width, height, angle: 0 };
}
/** Whether a point is in a shape's outline, or within `margin` of it. */
function encloses(e: SceneElement, point: Point, margin: number): boolean {
  const centre = elementCentre(e);
  const [px, py] = rotatePoint(point, centre, -e.angle);
  const x = Math.abs(px - centre[0]) / Math.max(0.001, e.width / 2 + margin),
    y = Math.abs(py - centre[1]) / Math.max(0.001, e.height / 2 + margin);
  if (polygonOf(e)) {
    const [at, corners] = [[px - e.x, py - e.y] as const, e.points as Point[]];
    return isInside(at, corners) || isNear(at, corners, margin);
  }
  if (e.type === "ellipse") return Math.hypot(x, y) <= 1;
  return e.type === "diamond" ? x + y <= 1 : Math.max(x, y) <= 1;
}
/**
 * The shape an arrow drawn to `point` attaches to: the smallest one there, so a shape on top of a
 * large background wins. Shapes that also hold `other`, the arrow's far end, are left out.
 */
export function attachTarget(
  scene: Scene,
  point: Point,
  tolerance: number,
  other?: Point,
): SceneElement | undefined {
  return scene.elements
    .filter(
      (e) => canAttach(e) && encloses(e, point, tolerance) && !(other && encloses(e, other, 0)),
    )
    .sort((a, b) => a.width * a.height - b.width * b.height)[0];
}
/** The smallest shape around `point` that can hold a label, filled or not. */
export function labelTarget(scene: Scene, point: Point): SceneElement | undefined {
  return scene.elements
    .filter((e) => canHoldLabel(e) && e.type !== "arrow" && encloses(e, point, 0))
    .sort((a, b) => a.width * a.height - b.width * b.height)[0];
}
/** Where a binding aims, and whether the arrow must end exactly there rather than at the outline. */
function aim(shape: SceneElement, binding: Binding, elbowed: boolean) {
  const at = binding.fixedPoint;
  const fixed = Array.isArray(at) && at.length === 2 && at.every((n) => Number.isFinite(n));
  const centre = elementCentre(shape);
  const { x, y, width, height } = localBounds(shape);
  return {
    point: fixed
      ? rotatePoint(
          [shape.x + x + width * at[0], shape.y + y + height * at[1]],
          centre,
          shape.angle,
        )
      : centre,
    exact: fixed && (elbowed || binding.mode === "inside"),
  };
}
/** From inside a shape towards a point outside it, stopping `gap` short of the outline. */
function clip(shape: SceneElement, from: Point, to: Point, gap: number): Point {
  if (encloses(shape, to, gap) || !encloses(shape, from, gap)) return from;
  let inside = 0,
    outside = 1;
  for (let i = 0; i < 24; i++) {
    const t = (inside + outside) / 2;
    if (encloses(shape, [from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t], gap))
      inside = t;
    else outside = t;
  }
  return [from[0] + (to[0] - from[0]) * outside, from[1] + (to[1] - from[1]) * outside];
}
/** Marks an arrow whose corners this package chose, and so may choose again. */
export const ELBOW_DATA = "elbow";
const isOwnElbow = (e: SceneElement) =>
  e.elbowed === true && (e.customData as { route?: unknown } | null)?.route === ELBOW_DATA;
interface ElbowRoute {
  points: Point[];
  sides: [Point, Point];
}
const middle = (b: Bounds): Point => [b.x + b.width / 2, b.y + b.height / 2];
/** The middle of a shape's edge, on the way the path goes. Not quite half, as Excalidraw writes it. */
const edge = (sideways: boolean, way: number): Point =>
  sideways ? [way > 0 ? 1 : 0, 0.5001] : [0.5001, way > 0 ? 1 : 0];
/**
 * A path of level and upright runs between two shapes, or the points an arrow has where it is loose.
 * It leaves and arrives on the sides that face each other across the wider gap.
 */
function elbowRoute(from: Bounds, to: Bounds, gaps: Point): ElbowRoute {
  const [a, b] = [middle(from), middle(to)];
  const across = Math.max(to.x - from.x - from.width, from.x - to.x - to.width);
  const down = Math.max(to.y - from.y - from.height, from.y - to.y - to.height);
  // Everything is worked out for a path that sets off sideways, and turned over for the other.
  const sideways = across >= down;
  const turn = ([x, y]: Point): Point => (sideways ? [x, y] : [y, x]);
  const half = (box: Bounds) => (sideways ? box.width : box.height) / 2;
  const [[ax, ay], [bx, by]] = [turn(a), turn(b)];
  const way = bx < ax ? -1 : 1;
  // Shapes one over the other have no gap to cross, so the path goes round their far side.
  const round = Math.max(across, down) < 0;
  const back = round ? way : -way;
  const start = ax + way * (half(from) + gaps[0]);
  const end = bx + back * (half(to) + gaps[1]);
  const turnAt = round ? way * (Math.max(way * start, way * end) + 30) : (start + end) / 2;
  const points: Point[] =
    Math.abs(ay - by) < 1 && !round
      ? [
          [start, ay],
          [end, ay],
        ]
      : [
          [start, ay],
          [turnAt, ay],
          [turnAt, by],
          [end, by],
        ];
  return { points: points.map(turn), sides: [edge(sideways, way), edge(sideways, back)] };
}
/** The paths with one corner, for two shapes with room between them both across and down. */
function cornerRoutes(from: Bounds, to: Bounds, gaps: Point): ElbowRoute[] {
  const [[ax, ay], [bx, by]] = [middle(from), middle(to)];
  const [right, down] = [bx < ax ? -1 : 1, by < ay ? -1 : 1];
  const room =
    Math.abs(bx - ax) > (from.width + to.width) / 2 + gaps[0] + gaps[1] &&
    Math.abs(by - ay) > (from.height + to.height) / 2 + gaps[0] + gaps[1];
  if (!room) return [];
  return [
    {
      points: [
        [ax, ay + down * (from.height / 2 + gaps[0])],
        [ax, by],
        [bx - right * (to.width / 2 + gaps[1]), by],
      ],
      sides: [edge(false, down), edge(true, -right)],
    },
    {
      points: [
        [ax + right * (from.width / 2 + gaps[0]), ay],
        [bx, ay],
        [bx, by - down * (to.height / 2 + gaps[1])],
      ],
      sides: [edge(true, right), edge(false, -down)],
    },
  ];
}
/** Whether a path runs through any of the boxes. Its runs are level or upright. */
const crosses = (points: Point[], boxes: Bounds[]) =>
  points.some((p, i) => {
    const q = points[Math.max(0, i - 1)] as Point;
    return boxes.some(
      (b) =>
        Math.max(p[0], q[0]) > b.x &&
        Math.min(p[0], q[0]) < b.x + b.width &&
        Math.max(p[1], q[1]) > b.y &&
        Math.min(p[1], q[1]) < b.y + b.height,
    );
  });
function routeElbow(
  e: SceneElement,
  shapes: Map<string, SceneElement>,
  old: Point[],
  anchors: SectionAnchors | undefined,
): Partial<SceneElement> | null {
  const ends = ENDS.map((end, i) => {
    const binding = bindingOf(e, end);
    const point = anchors?.[end];
    const shape = point ? undefined : binding && shapes.get(binding.elementId);
    const [x, y] = point || (old.at(i ? -1 : 0) as Point);
    return {
      end,
      binding,
      shape,
      box: shape ? elementBounds(shape) : { x, y, width: 0, height: 0 },
    };
  });
  const [from, to] = ends as [(typeof ends)[number], (typeof ends)[number]];
  const gaps: Point = [from.shape ? GAP : 0, to.shape ? GAP : 0];
  const usual = elbowRoute(from.box, to.box, gaps);
  const others = cornerRoutes(from.box, to.box, gaps);
  const inTheWay = others.length
    ? [...shapes.values()]
        .filter((e) => canAttach(e) && e !== from.shape && e !== to.shape)
        .map(elementBounds)
    : [];
  // Round by one corner when the usual path would go through another shape.
  const { points, sides } =
    [usual, ...others].find((way) => !crosses(way.points, inTheWay)) ?? usual;
  // The side of a triangle or a star is further in than its box.
  for (const [i, { shape, box }] of ends.entries()) {
    const at = i ? points.length - 1 : 0;
    if (shape && polygonOf(shape) && encloses(shape, middle(box), GAP))
      points[at] = clip(shape, middle(box), points[at] as Point, GAP);
  }
  const patch: Partial<SceneElement> = {};
  // Excalidraw holds an elbow arrow to a place on the shape's edge, and lets go of one without it.
  for (const [i, { end, binding, shape }] of ends.entries()) {
    const side = sides[i] as Point;
    const held = binding?.fixedPoint as unknown[] | undefined;
    if (shape && !side.every((n, axis) => held?.[axis] === n))
      patch[end] = { ...binding, fixedPoint: [...side] };
  }
  const same =
    points.length === old.length && points.every((p, i) => apart(p, old[i] as Point) < 0.01);
  if (same) return Object.keys(patch).length ? patch : null;
  return { ...patch, ...pathThrough(points) };
}
/** Gives an arrow corners, a bend, or neither. */
export function shapeArrow(
  scene: Scene,
  ids: readonly string[],
  shape: "straight" | "curved" | "elbow",
  revision: Revision = {},
): Scene {
  const next = updateElements(
    scene,
    ids,
    (e) => {
      if (e.type !== "arrow" && e.type !== "line") return {};
      const points = absolutePoints(e);
      const [a, b] = [points[0] as Point, points.at(-1) as Point];
      const { route: _, ...data } = (e.customData ?? {}) as Record<string, unknown>;
      const elbow = shape === "elbow" && e.type === "arrow";
      const bent = e.elbowed !== true && points.length > 2;
      const bow: Point = [
        (a[0] + b[0]) / 2 + (b[1] - a[1]) * 0.2,
        (a[1] + b[1]) / 2 - (b[0] - a[0]) * 0.2,
      ];
      // A loose end keeps its place on the shape only while the arrow has corners.
      const loosen = (end: End) => {
        const { fixedPoint: _place, ...binding } = (bindingOf(e, end) ?? {}) as Binding;
        return binding.elementId ? { [end]: binding } : {};
      };
      return {
        ...(elbow ? {} : { ...loosen("startBinding"), ...loosen("endBinding") }),
        elbowed: elbow,
        fixedSegments: null,
        ...(e.type === "arrow" ? { startIsSpecial: null, endIsSpecial: null } : {}),
        customData: elbow ? { ...data, route: ELBOW_DATA } : data,
        roundness: shape === "curved" ? { type: 2 } : null,
        ...pathThrough(
          elbow
            ? elbowRoute(
                { x: a[0], y: a[1], width: 0, height: 0 },
                { x: b[0], y: b[1], width: 0, height: 0 },
                [0, 0],
              ).points
            : bent
              ? points
              : shape === "curved"
                ? [a, bow, b]
                : [a, b],
        ),
      };
    },
    revision,
  );
  return followArrows(next, ids, revision);
}
function route(
  e: SceneElement,
  shapes: Map<string, SceneElement>,
  offsets?: ReadonlyMap<string, Point>,
): Partial<SceneElement> | null {
  const old = absolutePoints(e);
  const anchors = sectionAnchors(e, old, shapes, offsets);
  if (isOwnElbow(e)) return routeElbow(e, shapes, old, anchors);
  const points = [...old];
  const last = points.length - 1;
  const bound = ENDS.map((end, i) => {
    const anchor = anchors?.[end];
    if (anchor) {
      points[i ? last : 0] = anchor;
      return null;
    }
    const binding = bindingOf(e, end);
    const shape = binding && shapes.get(binding.elementId);
    return binding && shape
      ? { end, binding, shape, ...aim(shape, binding, e.elbowed === true) }
      : null;
  });
  const indexes = [0, last];
  for (const [i, target] of bound.entries())
    if (target) points[indexes[i] as number] = target.point;
  const aimed = [...points];
  const patch: Partial<SceneElement> = {};
  for (const [i, target] of bound.entries()) {
    if (!target) continue;
    const { end, binding, shape, point, exact } = target;
    const gap =
      typeof binding.gap === "number" && binding.gap >= 0 && binding.gap <= 100 ? binding.gap : GAP;
    const next = aimed[i ? last - 1 : 1] as Point;
    if (!exact) points[indexes[i] as number] = clip(shape, point, next, gap);
    // An arrow drawn here aims at the middle of the shape, which Excalidraw writes as focus 0.
    if (binding.focus) patch[end] = { ...binding, focus: 0 };
  }
  if (e.elbowed === true && last > 1) {
    // Stretch the corners with the ends, so each run stays level or upright.
    for (const axis of [0, 1] as const) {
      const [a, b] = [old[0]?.[axis] as number, old[last]?.[axis] as number];
      const [c, d] = [points[0]?.[axis] as number, points[last]?.[axis] as number];
      for (let i = 1; i < last; i++) {
        const point = [...(points[i] as Point)] as [number, number];
        const value = old[i]?.[axis] as number;
        point[axis] = b === a ? value + c - a : c + ((value - a) * (d - c)) / (b - a);
        points[i] = point;
      }
    }
  }
  const moved = points.some((p, i) =>
    p.some((value, axis) => Math.abs(value - (old[i]?.[axis] as number)) > 0.01),
  );
  return moved ? { ...patch, ...pathThrough(points) } : null;
}
type SectionAnchors = Partial<Record<End, Point>>;
/**
 * From inside a section there is no facing edge to aim at. Keep its endpoint and
 * route the other end towards it. Where two sections overlap, a move carries
 * both endpoints by their known offsets, even when only their edges overlap.
 * For a redraw without offsets only the larger one surrounds the arrow.
 */
function sectionAnchors(
  e: SceneElement,
  points: Point[],
  shapes: Map<string, SceneElement>,
  offsets?: ReadonlyMap<string, Point>,
): SectionAnchors | undefined {
  let anchors: SectionAnchors | undefined;
  let largest = 0;
  for (const [i, end] of ENDS.entries()) {
    const shape = shapes.get(bindingOf(e, end)?.elementId as string);
    if (!shape || !isFrameType(shape.type)) continue;
    const other = shapes.get(bindingOf(e, ENDS[i ? 0 : 1] as End)?.elementId as string);
    const box = other && elementBounds(other);
    const [x, y] = box ? middle(box) : (points.at(i ? 0 : -1) as Point);
    const { x: left, y: top, width, height } = elementBounds(shape);
    const pair = offsets && other && isFrameType(other.type) && box;
    // Test the whole of another section, the centre of an ordinary shape or the loose end.
    const [rx, ry]: Point = pair ? [pair.width / 2, pair.height / 2] : [0, 0];
    if (x + rx <= left || x - rx >= left + width || y + ry <= top || y - ry >= top + height)
      continue;
    const here = points.at(i ? -1 : 0) as Point;
    let point = here;
    if (offsets && (pair || !encloses(shape, here, GAP))) {
      // Both ends between sections follow their own section. An arrow can
      // itself have moved with the selection or as a member of either section.
      const [dx, dy] = offsets.get(shape.id) ?? [0, 0];
      const [ax, ay] = offsets.get(e.id) ?? [0, 0];
      point = [here[0] + dx - ax, here[1] + dy - ay];
    }
    if (anchors && offsets) return { ...anchors, [end]: point };
    if (width * height > largest) {
      anchors = { [end]: point };
      largest = width * height;
    }
  }
  return anchors;
}
/** Re-routes every arrow attached to these shapes, and those of these ids that are attached. */
export function followArrows(scene: Scene, ids: readonly string[], revision: Revision = {}): Scene {
  return reroute(scene, ids, revision);
}
function reroute(
  scene: Scene,
  ids: readonly string[],
  revision: Revision,
  offsets?: ReadonlyMap<string, Point>,
): Scene {
  const chosen = new Set(ids);
  const attached = scene.elements.filter((e) => {
    if (e.isDeleted || !isRenderable(e)) return false;
    const bound = ENDS.flatMap((end) => bindingOf(e, end)?.elementId ?? []);
    return bound.length > 0 && (chosen.has(e.id) || bound.some((id) => chosen.has(id)));
  });
  if (!attached.length) return scene;
  // Excalidraw also attaches arrows to sections and web pages, which none is drawn to here.
  const shapes = new Map(
    scene.elements
      .filter((e) => canAttach(e) || (isRenderable(e) && isFrameType(e.type)))
      .map((e) => [e.id, e]),
  );
  const patches = new Map<string, Partial<SceneElement>>();
  for (const e of attached) {
    const patch = (e.points as Point[]).length > 1 && route(e, shapes, offsets);
    if (patch) patches.set(e.id, patch);
  }
  if (!patches.size) return scene;
  const routed = [...patches.keys()];
  const before = new Map(attached.map((e) => [e.id, midpoint(e)]));
  let next = updateElements(
    scene,
    routed,
    (e) => patches.get(e.id) as Partial<SceneElement>,
    revision,
  );
  const labels = new Map<string, Point>();
  for (const e of next.elements) {
    const from = before.get(e.id);
    if (!from || !patches.has(e.id)) continue;
    const to = midpoint(e);
    labels.set(e.id, [to[0] - from[0], to[1] - from[1]]);
  }
  next = updateElements(
    next,
    withLabels(next, routed).filter((id) => !labels.has(id)),
    (e) => {
      const [dx, dy] = labels.get(e.containerId as string) as Point;
      return { x: e.x + dx, y: e.y + dy };
    },
    revision,
  );
  return next;
}
/** After a move: arrows follow the shapes that moved, and an arrow moved by itself lets go. */
export function followMoved(
  scene: Scene,
  ids: readonly string[],
  revision: Revision,
  offsets?: ReadonlyMap<string, Point>,
): Scene {
  const moved = new Set(ids);
  const loose = scene.elements.filter((e) => {
    if (!moved.has(e.id)) return false;
    const bound = ENDS.flatMap((end) => bindingOf(e, end)?.elementId ?? []);
    return bound.length > 0 && !bound.some((id) => moved.has(id));
  });
  let next = scene;
  for (const e of loose)
    for (const end of ENDS) next = attachArrow(next, e.id, end, null, revision);
  return reroute(next, ids, revision, offsets);
}
/** Attaches one end of an arrow to a shape, or lets it go, keeping both sides of the link in step. */
export function attachArrow(
  scene: Scene,
  id: string,
  end: End,
  shapeId: string | null,
  revision: Revision = {},
): Scene {
  const arrow = scene.elements.find((e) => e.id === id && e.type === "arrow");
  if (!arrow) return scene;
  const previous = bindingOf(arrow, end)?.elementId ?? null;
  if (previous === shapeId) return scene;
  const other = bindingOf(arrow, end === "startBinding" ? "endBinding" : "startBinding")?.elementId;
  return updateElements(
    scene,
    [id, ...(previous && previous !== other ? [previous] : []), ...(shapeId ? [shapeId] : [])],
    (e) =>
      e.id === id
        ? { [end]: shapeId ? { elementId: shapeId, focus: 0, gap: GAP } : null }
        : {
            boundElements: [
              ...boundLinks(e).filter((link) => link.id !== id),
              ...(e.id === shapeId ? [{ id, type: "arrow" }] : []),
            ],
          },
    revision,
  );
}
/** Clears references to deleted shapes from the ones that stay. */
export function detachDeleted(scene: Scene, revision: Revision): Scene {
  const gone = new Set(scene.elements.filter((e) => e.isDeleted).map((e) => e.id));
  // What was in a section stays on the board without it.
  const homeless = (e: SceneElement) => gone.has(e.frameId as string);
  const stale = (e: SceneElement) =>
    ENDS.filter((end) => gone.has(bindingOf(e, end)?.elementId as string));
  const ids = scene.elements
    .filter(
      (e) =>
        !e.isDeleted &&
        (homeless(e) || stale(e).length || boundLinks(e).some((b) => gone.has(b.id))),
    )
    .map((e) => e.id);
  return ids.length
    ? updateElements(
        scene,
        ids,
        (e) => ({
          ...Object.fromEntries(stale(e).map((end) => [end, null])),
          ...(homeless(e) ? { frameId: null } : {}),
          ...(Array.isArray(e.boundElements)
            ? { boundElements: boundLinks(e).filter((b) => !gone.has(b.id)) }
            : {}),
        }),
        revision,
      )
    : scene;
}
