// AUTHORED-BY Claude Opus 5.6
/**
 * A picture drawn again as a JPEG whose longest side is at most `longest` pixels, never enlarged.
 * Undefined when this browser can't draw or write it.
 */
export async function drawAsJpeg(
  bitmap: ImageBitmap,
  longest: number,
  quality: number,
): Promise<Blob | undefined> {
  const scale = Math.min(1, longest / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const context = canvas.getContext("2d");
  if (!context) return undefined;
  // JPEG has no transparency: without this, clear areas would turn black.
  context.fillStyle = "white";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  const made = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, "image/jpeg", quality),
  );
  return made ?? undefined;
}
