// AUTHORED-BY Claude Opus 5.6
import {
  type Bounds,
  frameName,
  isRenderable,
  type Scene,
  type SceneElement,
  withoutLabels,
  writtenIn,
} from "@jeswr/excalidraw-scene";
import type { Viewport } from "./viewport";

/** The shapes that say every word asked for, in the order a person reads: down, then across. */
export function findShapes(scene: Scene, query: string): string[] {
  const words = query.toLocaleLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const says = (e: SceneElement) => {
    const text = (e.type === "frame" ? frameName(e) : writtenIn(e)).toLocaleLowerCase();
    return words.every((word) => text.includes(word));
  };
  const found = scene.elements
    .filter((e) => (e.type === "text" || e.type === "frame") && isRenderable(e) && says(e))
    .sort((a, b) => a.y - b.y || a.x - b.x);
  return [...new Set(found.flatMap((e) => withoutLabels(scene, [e.id])))];
}
/** Puts a shape in the middle of the screen, close enough to read and no larger than the screen. */
export function centreOn(
  view: Viewport,
  box: Bounds,
  size: { width: number; height: number },
  /** How much of the left is covered. */
  left = 0,
): Viewport {
  const width = size.width - left;
  const room = Math.min(
    (width * 0.8) / Math.max(1, box.width),
    (size.height * 0.6) / Math.max(1, box.height),
  );
  const zoom = Math.max(0.1, Math.min(room, Math.max(view.zoom, 0.8)));
  return {
    zoom,
    x: left + width / 2 - (box.x + box.width / 2) * zoom,
    y: size.height / 2 - (box.y + box.height / 2) * zoom,
  };
}
