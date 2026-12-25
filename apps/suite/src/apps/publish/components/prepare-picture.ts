// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
import { fitted, pictureProblem } from "../lib/pictures";

/**
 * A picture ready to keep: turned the right way up, no larger than a page needs, and drawn again
 * so that nothing hidden in the file (where it was taken, on which phone) is ever published.
 * A GIF is kept as it is, because drawing it again would stop it moving.
 */
export async function preparePicture(file: File): Promise<Blob> {
  const problem = pictureProblem(file);
  if (problem) throw new TypeError(problem);
  const unreadable = () => new TypeError(`“${file.name}” couldn't be read as a picture.`);
  const bitmap = await createImageBitmap(file).catch(() => {
    throw unreadable();
  });
  try {
    // Check the browser can decode a GIF before keeping it. Unlike a photo it
    // isn't resized, so its dimensions also have to fit a saved form.
    if (file.type === "image/gif") {
      if (
        Math.max(bitmap.width, bitmap.height) > 20_000 ||
        bitmap.width * bitmap.height > 40_000_000
      )
        throw new TypeError(`“${file.name}” is too large. Choose a smaller GIF.`);
      return file;
    }
    const size = fitted(bitmap.width, bitmap.height);
    const canvas = document.createElement("canvas");
    canvas.width = size.width;
    canvas.height = size.height;
    const context = canvas.getContext("2d");
    if (!context) throw unreadable();
    context.drawImage(bitmap, 0, 0, size.width, size.height);
    return await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob((made) => (made?.size ? resolve(made) : reject(unreadable())), file.type, 0.86),
    );
  } finally {
    bitmap.close();
  }
}
