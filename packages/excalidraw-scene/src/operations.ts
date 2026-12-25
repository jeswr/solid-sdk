// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex (GPT-6.1 Sol)
import { boundLinks, detachDeleted, followMoved, withLabels, withMembers } from "./connect.js";
import { elementCentre, localBounds, rotatePoint } from "./geometry.js";
import { pruneFiles } from "./images.js";
import { isKnown, validateScene } from "./parse.js";
import { polygonOf } from "./shapes.js";
import {
  DEFAULT_STYLE,
  type ElementType,
  LIMITS,
  type Point,
  type Revision,
  type Scene,
  type SceneElement,
} from "./types.js";
export function newId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}
/** What Excalidraw draws the edge of a section in. */
const FRAME_COLOUR = "#bbb";
const randomNonce = () => Math.floor(Math.random() * 2147483647);
export function createElement(
  type: ElementType,
  x: number,
  y: number,
  width = 1,
  height = 1,
  options: Partial<SceneElement> = {},
): SceneElement {
  const element: SceneElement = {
    type,
    id: newId(),
    x,
    y,
    width,
    height,
    angle: 0,
    ...DEFAULT_STYLE,
    fillStyle: "solid",
    strokeStyle: "solid",
    roughness: 0,
    seed: randomNonce(),
    version: 1,
    versionNonce: randomNonce(),
    updated: Date.now(),
    isDeleted: false,
    groupIds: [],
    frameId: null,
    roundness: null,
    boundElements: null,
    link: null,
    locked: false,
    ...(type === "text"
      ? {
          text: "Text",
          originalText: "Text",
          fontSize: 24,
          fontFamily: 2,
          textAlign: "left",
          verticalAlign: "top",
          containerId: null,
          autoResize: true,
          lineHeight: 1.25,
        }
      : {}),
    ...(["line", "arrow", "freedraw"].includes(type)
      ? {
          points: [
            [0, 0],
            [width, height],
          ],
          lastCommittedPoint: null,
          startBinding: null,
          endBinding: null,
          startArrowhead: null,
          endArrowhead: type === "arrow" ? "arrow" : null,
          ...(type === "arrow" ? { elbowed: false } : {}),
        }
      : {}),
    ...(type === "freedraw" ? { pressures: [], simulatePressure: true } : {}),
    ...(type === "frame" ? { name: null, strokeWidth: 2, strokeColor: FRAME_COLOUR } : {}),
    ...(type === "image" ? { fileId: null, status: "saved", scale: [1, 1] } : {}),
    // Copied, so two shapes made with the same options never share an object.
    ...structuredClone(options),
  };
  validateScene({ type: "excalidraw", version: 2, elements: [element], appState: {}, files: {} });
  return element;
}
export const rectangle = (
  x: number,
  y: number,
  w: number,
  h: number,
  style?: Partial<SceneElement>,
) => createElement("rectangle", x, y, w, h, style);
export const ellipse = (
  x: number,
  y: number,
  w: number,
  h: number,
  style?: Partial<SceneElement>,
) => createElement("ellipse", x, y, w, h, style);
export const diamond = (
  x: number,
  y: number,
  w: number,
  h: number,
  style?: Partial<SceneElement>,
) => createElement("diamond", x, y, w, h, style);
export function linear(
  type: "line" | "arrow" | "freedraw",
  x: number,
  y: number,
  points: Point[],
  style?: Partial<SceneElement>,
) {
  if (!Array.isArray(points) || !points.length || points.length > LIMITS.points)
    throw new TypeError("Invalid path point count");
  const xs = points.map((p) => p[0]),
    ys = points.map((p) => p[1]);
  return createElement(
    type,
    x,
    y,
    Math.max(0, ...xs) - Math.min(0, ...xs),
    Math.max(0, ...ys) - Math.min(0, ...ys),
    {
      ...style,
      points: points.map((p) => [...p]),
      width: Math.max(0, ...xs) - Math.min(0, ...xs),
      height: Math.max(0, ...ys) - Math.min(0, ...ys),
    },
  );
}
export const line = (x: number, y: number, points: Point[], style?: Partial<SceneElement>) =>
  linear("line", x, y, points, style);
export const arrow = (x: number, y: number, points: Point[], style?: Partial<SceneElement>) =>
  linear("arrow", x, y, points, style);
export const freedraw = (x: number, y: number, points: Point[], style?: Partial<SceneElement>) =>
  linear("freedraw", x, y, points, style);
export function text(x: number, y: number, value: string, style: Partial<SceneElement> = {}) {
  const size = style.fontSize ?? 24;
  return createElement(
    "text",
    x,
    y,
    Math.max(1, ...value.split("\n").map((row) => row.length * size * 0.65)),
    Math.max(1, value.split("\n").length * size * 1.25),
    { ...style, text: value, originalText: value, fontSize: size },
  );
}
export const imageReference = (x: number, y: number, w: number, h: number, fileId: string) =>
  createElement("image", x, y, w, h, { fileId });
/** A revised copy: the version always advances, and identity never changes. */
export function changed(
  e: SceneElement,
  patch: Partial<SceneElement>,
  revision: Revision,
): SceneElement {
  return {
    ...e,
    ...patch,
    id: e.id,
    type: e.type,
    version: (e.version ?? 0) + 1,
    versionNonce: revision.nonce ?? randomNonce(),
    updated: revision.now ?? Date.now(),
  };
}
/** Whether the scene has no room for this many more shapes. Deleted ones take none. */
export function isFull(scene: Scene, more = 1): boolean {
  return dropDeleted(scene).elements.length + more > LIMITS.elements;
}
/**
 * The scene without shapes already deleted, as Excalidraw writes its files: they would count
 * towards the limit, and their text could still be read. Element types this package does not know
 * are left alone.
 */
export function dropDeleted(scene: Scene): Scene {
  const elements = scene.elements.filter((e) => !(e.isDeleted === true && isKnown(e)));
  return elements.length === scene.elements.length ? scene : { ...scene, elements };
}
export function addElement(scene: Scene, element: SceneElement, revision: Revision = {}): Scene {
  if (isFull(scene)) throw new TypeError("Too many elements");
  const next = { ...scene, elements: [...scene.elements, element] };
  if (!revision.preview) validateScene(next);
  return next;
}
export function updateElements(
  scene: Scene,
  ids: readonly string[],
  patch: Partial<SceneElement> | ((e: SceneElement) => Partial<SceneElement>),
  revision: Revision = {},
): Scene {
  const selected = new Set(ids);
  const elements = scene.elements.map((e) =>
    selected.has(e.id) && !e.isDeleted
      ? changed(e, typeof patch === "function" ? patch(e) : patch, revision)
      : e,
  );
  const next = { ...scene, elements };
  if (!revision.preview) validateScene(next);
  return next;
}
/** Deletes shapes with their labels, and releases arrows and picture data that relied on them. */
export function deleteElements(scene: Scene, ids: readonly string[], revision: Revision = {}) {
  const next = updateElements(scene, withLabels(scene, ids), { isDeleted: true }, revision);
  return pruneFiles(detachDeleted(next, revision));
}
/** Moves shapes with their labels. Arrows attached to them follow; an arrow moved alone lets go. */
export function moveElements(
  scene: Scene,
  ids: readonly string[],
  dx: number,
  dy: number,
  revision: Revision = {},
) {
  return shiftElements(scene, new Map(ids.map((id) => [id, [dx, dy]])), revision);
}
/** Moves each shape by its own amount, in one step however many there are. */
export function shiftElements(
  scene: Scene,
  by: ReadonlyMap<string, Point>,
  revision: Revision = {},
) {
  const all = withMembers(scene, [...by.keys()]);
  const holders = new Map(scene.elements.map((e) => [e.id, e.frameId]));
  const offsets = new Map<string, Point>();
  const next = updateElements(
    scene,
    all,
    (e) => {
      const offset = (by.get(e.id) ??
        by.get(e.containerId as string) ??
        by.get(e.frameId as string) ??
        by.get(holders.get(e.containerId as string) as string)) as Point;
      offsets.set(e.id, offset);
      const [dx, dy] = offset;
      return { x: e.x + dx, y: e.y + dy };
    },
    revision,
  );
  return followMoved(next, all, revision, offsets);
}
function checkSize(width: number, height: number) {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width < 0 || height < 0)
    throw new TypeError("Invalid dimensions");
}

/** What changes to give a shape another size. A path keeps its first point where it is. */
export function resizePatch(
  e: SceneElement,
  width: number,
  height: number,
  slope = 1,
): Partial<SceneElement> {
  // One squeezed flat would have no shape left to come back to.
  if (polygonOf(e)) [width, height] = [Math.max(1, width), Math.max(1, height)];
  const patch: Partial<SceneElement> = { width, height };
  if (e.points?.length) {
    const bounds = localBounds(e);
    const [x0, y0] = e.points[0] as Point;
    // Scale around the first point. On a flat axis use progress along the
    // other axis, keeping arrow direction even on a reversed path.
    const segments = Math.max(1, e.points.length - 1);
    patch.points = e.points.map(([x, y], i) => {
      const dy = bounds.height ? (y - y0) / bounds.height : undefined;
      const dx = bounds.width
        ? (x - x0) / bounds.width
        : dy === undefined
          ? i / segments
          : slope * dy;
      return [x0 + dx * width, y0 + (dy ?? slope * dx) * height];
    });
  }
  if (e.type === "text") {
    patch.fontSize = Math.min(
      1000,
      Math.max(1, (e.fontSize ?? 24) * (e.height ? height / e.height : 1)),
    );
  }
  return patch;
}

export function resizeElement(
  scene: Scene,
  id: string,
  width: number,
  height: number,
  revision: Revision = {},
): Scene {
  checkSize(width, height);
  return updateElements(scene, [id], (e) => resizePatch(e, width, height), revision);
}
export function reorderElements(
  scene: Scene,
  ids: readonly string[],
  direction: "front" | "back",
  revision: Revision = {},
): Scene {
  const selected = new Set(withLabels(scene, ids));
  const rest = scene.elements.filter((e) => !selected.has(e.id));
  const chosen = scene.elements
    .filter((e) => selected.has(e.id))
    .map((e) => changed(e, { index: null }, revision));
  const next = {
    ...scene,
    elements: direction === "front" ? [...rest, ...chosen] : [...chosen, ...rest],
  };
  if (!revision.preview) validateScene(next);
  return next;
}
export function groupElements(
  scene: Scene,
  ids: readonly string[],
  groupId: string | null = newId(),
  revision?: Revision,
) {
  return updateElements(
    scene,
    withLabels(scene, ids),
    (e) => ({ groupIds: groupId === null ? [] : [...e.groupIds, groupId] }),
    revision,
  );
}
export function duplicateElements(
  scene: Scene,
  ids: readonly string[],
  offset: number | Point = 24,
  revision: Revision = {},
  destination: Scene = scene,
): { scene: Scene; ids: string[] } {
  const [dx, dy] = typeof offset === "number" ? [offset, offset] : offset;
  const selected = new Set(withMembers(scene, ids));
  const chosen = scene.elements.filter((e) => selected.has(e.id) && !e.isDeleted);
  const there = new Set(destination.elements.map((e) => e.id));
  if (isFull(destination, chosen.length)) throw new TypeError("Too many elements");
  const mapping = new Map(chosen.map((e) => [e.id, newId()]));
  const groups = new Map(chosen.flatMap((e) => e.groupIds ?? []).map((g) => [g, newId()]));
  const copies = chosen.map((e) => {
    const copy = JSON.parse(JSON.stringify(e)) as SceneElement;
    if (!isKnown(e)) return { ...copy, id: mapping.get(e.id) as string };
    for (const key of ["startBinding", "endBinding"]) {
      const binding = copy[key] as { elementId?: string } | null;
      if (binding)
        copy[key] = mapping.has(binding.elementId ?? "")
          ? { ...binding, elementId: mapping.get(binding.elementId as string) }
          : null;
    }
    copy.boundElements = Array.isArray(copy.boundElements)
      ? boundLinks(copy)
          .filter((b) => mapping.has(b.id))
          .map((b) => ({ ...b, id: mapping.get(b.id) }))
      : null;
    copy.containerId =
      typeof copy.containerId === "string" ? (mapping.get(copy.containerId) ?? null) : null;
    // A copy stays in its section, or goes with the section's own copy.
    if (typeof copy.frameId === "string")
      copy.frameId = mapping.get(copy.frameId) ?? (there.has(copy.frameId) ? copy.frameId : null);
    return {
      ...changed(
        copy,
        {
          x: e.x + dx,
          y: e.y + dy,
          groupIds: e.groupIds.map((g) => groups.get(g) as string),
          index: null,
        },
        revision,
      ),
      id: mapping.get(e.id) as string,
      seed: randomNonce(),
    };
  });
  const next = { ...destination, elements: [...destination.elements, ...copies] };
  if (!revision.preview) validateScene(next);
  return { scene: next, ids: copies.map((e) => e.id) };
}

/**
 * Resize around the opposite rotated handle, using point bounds for linear elements.
 * `ratio` keeps the shape's proportions.
 */
export function resizeFromHandle(
  scene: Scene,
  id: string,
  handle: string,
  point: Point,
  revision: Revision & { ratio?: boolean } = {},
): Scene {
  const e = scene.elements.find((e) => e.id === id);
  if (!e) return scene;
  const b = localBounds(e),
    centre = elementCentre(e);
  let p = rotatePoint(point, centre, -e.angle);
  const anchor: Point = [
    e.x + b.x + (handle.includes("w") ? b.width : 0),
    e.y + b.y + (handle.includes("n") ? b.height : 0),
  ];
  if (revision.ratio && b.width && b.height) {
    const [dx, dy] = [p[0] - anchor[0], p[1] - anchor[1]];
    const scale = Math.max(Math.abs(dx) / b.width, Math.abs(dy) / b.height);
    p = [
      anchor[0] + (dx < 0 ? -1 : 1) * scale * b.width,
      anchor[1] + (dy < 0 ? -1 : 1) * scale * b.height,
    ];
  }
  const width = Math.abs(p[0] - anchor[0]),
    height = Math.abs(p[1] - anchor[1]);
  checkSize(width, height);
  const slope = (p[0] - anchor[0]) * (p[1] - anchor[1]) < 0 ? -1 : 1;
  const patch = resizePatch(e, width, height, slope);
  const rb = localBounds({ ...e, ...patch });
  const nextCentre = rotatePoint([(p[0] + anchor[0]) / 2, (p[1] + anchor[1]) / 2], centre, e.angle);
  return updateElements(
    scene,
    [id],
    { ...patch, x: nextCentre[0] - rb.x - rb.width / 2, y: nextCentre[1] - rb.y - rb.height / 2 },
    revision,
  );
}
