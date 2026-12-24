// AUTHORED-BY Claude Opus 5.6
/** Pixels to look for a code in. They stay in memory and are never stored. */

/** The longest side looked at: enough for a small code in a phone's photo. */
export const LONGEST_SIDE = 2600;

/** A picture or a camera frame, scaled down when it is larger than a reader needs. */
export function pixelsOf(
  source: CanvasImageSource,
  width: number,
  height: number,
  longest = LONGEST_SIDE,
): ImageData {
  const scale = Math.min(1, longest / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("No canvas to draw on");
  // A see-through picture is read as if it lay on paper.
  context.fillStyle = "white";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(source, 0, 0, canvas.width, canvas.height);
  return context.getImageData(0, 0, canvas.width, canvas.height);
}
/** Rejects when the browser can't open the file as a picture. */
export async function pixelsOfPhoto(photo: Blob): Promise<ImageData> {
  const picture = await createImageBitmap(photo);
  try {
    return pixelsOf(picture, picture.width, picture.height);
  } finally {
    picture.close();
  }
}
