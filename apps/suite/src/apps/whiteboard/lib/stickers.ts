// AUTHORED-BY Claude Opus 5.6
import {
  type Bounds,
  elementBounds,
  isRenderable,
  type Point,
  polygonOf,
  type Scene,
  type SceneElement,
  shiftElements,
} from "@jeswr/excalidraw-scene";

/** A sticker is ordinary text, a picture character, marked so that it goes with what it is on. */
export const STICKER_DATA = { whiteboard: "sticker" };
export const isSticker = (e: SceneElement) =>
  e.type === "text" &&
  (e.customData as { whiteboard?: unknown } | null | undefined)?.whiteboard === "sticker";
const LINES = new Set(["arrow", "line", "freedraw", "frame"]);
const canHold = (e: SceneElement) =>
  isRenderable(e) &&
  !e.containerId &&
  (!LINES.has(e.type) || polygonOf(e) !== undefined) &&
  !isSticker(e);
const middleOf = ({ x, y, width, height }: Bounds): Point => [x + width / 2, y + height / 2];

/**
 * What each sticker is stuck to: the topmost shape its middle is over. It is worked out from where
 * things are, so copies, other people's edits and older boards need no record of it.
 */
export function stickersOn(scene: Scene): Map<string, string> {
  const on = new Map<string, string>();
  if (!scene.elements.some((e) => isSticker(e))) return on;
  const below: { id: string; box: Bounds }[] = [];
  for (const e of scene.elements) {
    if (canHold(e)) below.push({ id: e.id, box: elementBounds(e) });
    if (!isSticker(e) || !isRenderable(e)) continue;
    const [x, y] = middleOf(elementBounds(e));
    const under = below.findLast(
      ({ box }) => x >= box.x && y >= box.y && x <= box.x + box.width && y <= box.y + box.height,
    );
    if (under) on.set(e.id, under.id);
  }
  return on;
}
/** These shapes and whatever is stuck to them. */
export function withStickers(scene: Scene, ids: readonly string[]): string[] {
  const chosen = new Set(ids);
  for (const [sticker, holder] of stickersOn(scene)) if (chosen.has(holder)) chosen.add(sticker);
  return chosen.size === ids.length ? [...ids] : [...chosen];
}
/** Lays shapes out by themselves, and brings along what is stuck to each. */
export function carryStickers(
  scene: Scene,
  ids: readonly string[],
  layOut: (scene: Scene, ids: string[]) => Scene,
): Scene {
  const chosen = new Set(ids);
  const stuck = [...stickersOn(scene)].filter(([, holder]) => chosen.has(holder));
  if (!stuck.length) return layOut(scene, [...ids]);
  const riding = new Set(stuck.map(([sticker]) => sticker));
  const next = layOut(
    scene,
    ids.filter((id) => !riding.has(id)),
  );
  const before = new Map(scene.elements.map((e) => [e.id, e]));
  const after = new Map(next.elements.map((e) => [e.id, e]));
  const moves = new Map<string, Point>();
  for (const [sticker, holder] of stuck) {
    const [from, to] = [before.get(holder) as SceneElement, after.get(holder) as SceneElement];
    if (from.x !== to.x || from.y !== to.y) moves.set(sticker, [to.x - from.x, to.y - from.y]);
  }
  return moves.size ? shiftElements(next, moves, { preview: true }) : next;
}
