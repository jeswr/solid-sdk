// AUTHORED-BY Claude Opus 5.6
import type { Scene, SceneElement } from "./types.js";

const known = new WeakMap<object, string | null>();
/** Only raster pictures held in the file itself: no addresses, and no SVG, which can carry scripts. */
function rasterData(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const head = /^data:image\/(?:png|jpeg|gif|webp);base64,/.exec(value.slice(0, 40))?.[0];
  return head && value.length > head.length && !/[^A-Za-z0-9+/=]/.test(value.slice(head.length))
    ? value
    : null;
}
/** The picture an image element shows, or null when the file has none that is safe to draw. */
export function imageSource(
  files: Scene["files"],
  e: Pick<SceneElement, "type" | "fileId">,
): string | null {
  if (e.type !== "image" || !e.fileId || !Object.hasOwn(files, e.fileId)) return null;
  const file = files[e.fileId];
  if (!file || typeof file !== "object") return null;
  let source = known.get(file);
  if (source === undefined) {
    source = rasterData((file as { dataURL?: unknown }).dataURL);
    known.set(file, source);
  }
  return source;
}
/** Drops pictures that only deleted images still name. Files nothing names are left alone. */
export function pruneFiles(scene: Scene): Scene {
  const images = scene.elements.filter((e) => e.type === "image" && e.fileId);
  const kept = new Set(images.filter((e) => !e.isDeleted).map((e) => e.fileId));
  const dropped = new Set(
    images
      .map((e) => e.fileId as string)
      .filter((id) => !kept.has(id) && Object.hasOwn(scene.files, id)),
  );
  return dropped.size
    ? {
        ...scene,
        files: Object.fromEntries(Object.entries(scene.files).filter(([id]) => !dropped.has(id))),
      }
    : scene;
}
