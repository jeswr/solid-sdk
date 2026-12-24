// AUTHORED-BY Claude Opus 5.6
const LONGEST = 1600;

/**
 * A photo ready to store: at most 1600 pixels on its longer side, turned the right way up. Drawing
 * it again also leaves behind the location and camera details that phones put in their photos.
 */
export async function shrinkPicture(file: Blob): Promise<Blob> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    throw new Error("This browser can't open that picture. Try a JPEG or PNG.");
  }
  try {
    const scale = Math.min(1, LONGEST / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("This browser can't resize pictures.");
    // JPEG has no transparency: without this, clear areas would turn black.
    context.fillStyle = "white";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const encode = (type: string) =>
      new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, 0.82));
    const webp = await encode("image/webp");
    // Browsers that can't write WebP answer with PNG, which is far larger than a JPEG photo.
    const result = webp?.type === "image/webp" ? webp : await encode("image/jpeg");
    if (!result) throw new Error("This browser can't resize pictures.");
    return result;
  } finally {
    bitmap.close();
  }
}
