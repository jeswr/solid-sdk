// AUTHORED-BY Claude Opus 5.6
/** Sizes a chosen picture for a cover. Redrawing it also leaves its hidden details behind. */
const WIDTH = 600;
const HEIGHT = 900;
export const MAX_PICTURE_BYTES = 40 * 1024 * 1024;

export async function coverPicture(file: Blob): Promise<Blob> {
  if (!/^image\/(?:jpeg|png|webp|gif|avif)$/.test(file.type))
    throw new TypeError("Choose a JPEG, PNG, WebP, GIF or AVIF picture");
  if (file.size > MAX_PICTURE_BYTES) throw new TypeError("Choose a picture smaller than 40 MB");
  const bitmap = await createImageBitmap(file).catch(() => {
    throw new TypeError("This picture couldn't be read. Try another one.");
  });
  try {
    const scale = Math.min(1, Math.max(WIDTH / bitmap.width, HEIGHT / bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("No canvas");
    context.fillStyle = "white";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const encoded = async (type: string) =>
      new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, 0.85));
    // Browsers that cannot write WebP answer with a PNG, which is far larger than a JPEG.
    const webp = await encoded("image/webp");
    const picture = webp?.type === "image/webp" ? webp : await encoded("image/jpeg");
    if (!picture) throw new Error("No picture");
    return picture;
  } finally {
    bitmap.close();
  }
}
