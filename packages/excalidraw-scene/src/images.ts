// AUTHORED-BY Claude Opus 5.6
import { type Bounds, LIMITS, type Scene, type SceneElement } from "./types.js";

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
const inRange = (n: unknown) =>
  typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= LIMITS.coordinate;
/** How a picture sits in its element: the part of it that shows, and which ways it is turned over. */
export interface PictureView {
  /** The part shown, and the whole picture's size in the same units; null when all of it shows. */
  crop: (Bounds & { naturalWidth: number; naturalHeight: number }) | null;
  /** An SVG transform for a picture turned over, or null. */
  flip: string | null;
}
export function pictureView(e: SceneElement): PictureView {
  const [across, down] = Array.isArray(e.scale) ? e.scale : [];
  const flip =
    across < 0 || down < 0
      ? `translate(${across < 0 ? e.width : 0} ${down < 0 ? e.height : 0}) scale(${across < 0 ? -1 : 1} ${down < 0 ? -1 : 1})`
      : null;
  const { x, y, width, height, naturalWidth, naturalHeight } = (e.crop ?? {}) as Record<
    string,
    unknown
  >;
  const sizes = [width, height, naturalWidth, naturalHeight];
  const crop =
    [x, y, ...sizes].every(inRange) && !sizes.includes(0)
      ? ({ x, y, width, height, naturalWidth, naturalHeight } as PictureView["crop"])
      : null;
  return { crop, flip };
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
