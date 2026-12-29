// AUTHORED-BY Claude Opus 5.6
import { orientation } from "exifr";

/**
 * The EXIF orientation that a browser applies by itself when it shows or decodes this picture.
 * A WebP counts as upright: Photos doesn't read its metadata, and shows it as the browser does.
 */
export async function fileOrientation(blob: Blob): Promise<number> {
  if (blob.type === "image/webp") return 1;
  try {
    return (await orientation(await blob.slice(0, 256 * 1024).arrayBuffer())) ?? 1;
  } catch {
    return 1; // No metadata, or none that can be read: the browser finds none either.
  }
}
