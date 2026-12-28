// AUTHORED-BY Claude Opus 5.6
/** PowerPoint keeps a cropped picture whole and hides its edges; a slide here shows all of it. */
import { PICTURE_LIMIT } from "../picture-files";

/** How much of a picture is hidden at each side, as a share of its width or height. */
export interface Crop {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** The part of a picture that was shown, or undefined where this browser can't cut it out. */
export async function croppedPicture(file: Blob, crop: Crop): Promise<Blob | undefined> {
  // A canvas would keep one frame of a moving picture.
  if (file.type === "image/gif") return undefined;
  try {
    const picture = await createImageBitmap(file);
    try {
      const canvas = document.createElement("canvas");
      const { width, height } = picture;
      canvas.width = Math.round(width * (1 - crop.left - crop.right));
      canvas.height = Math.round(height * (1 - crop.top - crop.bottom));
      const context = canvas.getContext("2d");
      if (!context || !canvas.width || !canvas.height) return undefined;
      context.drawImage(picture, -Math.round(width * crop.left), -Math.round(height * crop.top));
      const cut = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, file.type, 0.92),
      );
      return cut && cut.size <= PICTURE_LIMIT ? cut : undefined;
    } finally {
      picture.close();
    }
  } catch {
    return undefined;
  }
}
