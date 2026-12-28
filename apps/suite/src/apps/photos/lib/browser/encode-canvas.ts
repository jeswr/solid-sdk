// AUTHORED-BY Claude Opus 5.6
type AnyCanvas = HTMLCanvasElement | OffscreenCanvas;

/** The canvas as an image file; a browser that can't write `type` answers with a PNG. */
export function encodeCanvas(canvas: AnyCanvas, type: string, quality?: number): Promise<Blob> {
  if ("convertToBlob" in canvas)
    return canvas.convertToBlob({ type, ...(quality === undefined ? {} : { quality }) });
  return new Promise((resolve, reject) =>
    canvas.toBlob(
      (value) => (value ? resolve(value) : reject(new Error("Image encoding failed"))),
      type,
      quality,
    ),
  );
}
/** A small picture: WebP, or JPEG where the browser can't write WebP (Safari). */
export async function encodeThumbnail(canvas: AnyCanvas): Promise<Blob> {
  const webp = await encodeCanvas(canvas, "image/webp", 0.8);
  if (webp.type === "image/webp") return webp;
  const context = canvas.getContext("2d") as
    | CanvasRenderingContext2D
    | OffscreenCanvasRenderingContext2D
    | null;
  if (context) {
    // JPEG has no transparency, and would show it as black.
    context.resetTransform();
    context.globalCompositeOperation = "destination-over";
    context.fillStyle = "white";
    context.fillRect(0, 0, canvas.width, canvas.height);
  }
  const jpeg = await encodeCanvas(canvas, "image/jpeg", 0.8);
  if (jpeg.type !== "image/jpeg") throw new Error("This browser cannot encode this image format");
  return jpeg;
}
