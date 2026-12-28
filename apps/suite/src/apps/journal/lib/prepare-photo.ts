// AUTHORED-BY Claude Opus 5.6
import { PHOTO_MAX_BYTES, PHOTO_TYPES } from "@jeswr/solid-journal";
import { drawAsJpeg } from "@/lib/draw-picture";

/** Longest sides to try, largest first: the first is as sharp as a phone's own screen can show. */
const SIDES = [4096, 3072, 2048];

/**
 * A photo the journal can keep. One that already fits stays exactly as it is. A larger one, or a
 * kind that only this device can read (such as an iPhone's HEIC in Safari), is drawn again as a
 * JPEG. Undefined when this browser can't read it as a picture, or it is a GIF that is too large.
 */
export async function preparePhoto(file: File): Promise<File | undefined> {
  if (!file.size) return undefined;
  if (PHOTO_TYPES.has(file.type) && file.size <= PHOTO_MAX_BYTES) return file;
  // Drawn again it would stand still.
  if (file.type === "image/gif") return undefined;
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    return undefined;
  }
  try {
    for (const side of SIDES) {
      const made = await drawAsJpeg(bitmap, side, 0.9);
      if (made && made.size <= PHOTO_MAX_BYTES)
        return new File([made], file.name.replace(/(\.[^.]*)?$/, ".jpg"), {
          type: "image/jpeg",
          lastModified: file.lastModified,
        });
    }
    return undefined;
  } finally {
    bitmap.close();
  }
}
