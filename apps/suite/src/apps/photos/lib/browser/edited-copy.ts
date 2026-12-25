// AUTHORED-BY Claude Opus 5.6
import { applyLight, drawMatrix, type Edit, outputSize } from "../library/edit";
import { encodeCanvas } from "./encode-canvas";

/** Rows of pixels changed at a time, so that a large photo isn't held in memory twice. */
const ROWS = 256;

/** The edited photo as a new file. `photo` is the picture as the browser decodes it. */
export async function editedCopy(photo: ImageBitmap, edit: Edit, type: string): Promise<Blob> {
  const { width, height } = outputSize(photo, edit);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("Image editing is unavailable in this browser");
  context.imageSmoothingQuality = "high";
  context.setTransform(...drawMatrix(photo, edit, { width, height }));
  context.drawImage(photo, 0, 0);
  context.resetTransform();
  if (edit.light.brightness || edit.light.contrast || edit.light.colour)
    for (let top = 0; top < height; top += ROWS) {
      const part = context.getImageData(0, top, width, Math.min(ROWS, height - top));
      applyLight(part.data, edit.light);
      context.putImageData(part, 0, top);
    }
  // Only a PNG may have see-through parts to keep.
  const wanted = type === "image/png" ? type : "image/jpeg";
  if (wanted === "image/jpeg") {
    context.globalCompositeOperation = "destination-over";
    context.fillStyle = "white";
    context.fillRect(0, 0, width, height);
  }
  const copy = await encodeCanvas(canvas, wanted, 0.92);
  // Gives a phone its memory back at once.
  canvas.width = 0;
  canvas.height = 0;
  if (copy.type !== wanted) throw new Error("This browser cannot encode this image format");
  return copy;
}
