// AUTHORED-BY Claude Opus 5.6
import { MAX_PICTURE_BYTES } from "@jeswr/solid-events";

/**
 * Longest sides and qualities to try, best first, until the picture fits in the event. It is shown
 * at most 384 CSS pixels wide on a desktop and as wide as the window on a phone, so 1200 is sharp
 * on any screen. JPEG, for browsers that can't write WebP, needs a third more for the same look.
 */
const TRIES = [
  [1200, 0.75],
  [1200, 0.65],
  [1200, 0.55],
  [960, 0.6],
  [960, 0.45],
  [720, 0.5],
  [480, 0.5],
  [320, 0.4],
] as const;

const encoded = (canvas: HTMLCanvasElement, type: string, quality: number) =>
  new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, quality));
const asUrl = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("Couldn't read that picture."));
    reader.readAsDataURL(blob);
  });

/**
 * A picture small enough to keep in the event itself, as a `data:` URL. It is drawn again, so
 * nothing hidden in the file (where it was taken, on which phone) goes to the guests.
 */
export async function eventPicture(file: Blob): Promise<string> {
  const photo = await createImageBitmap(file, { imageOrientation: "from-image" }).catch(() => {
    throw new Error("This browser can't open that picture. Try a JPEG or PNG.");
  });
  try {
    for (const [longest, quality] of TRIES) {
      const scale = Math.min(1, longest / Math.max(photo.width, photo.height));
      const canvas = Object.assign(document.createElement("canvas"), {
        width: Math.max(1, Math.round(photo.width * scale)),
        height: Math.max(1, Math.round(photo.height * scale)),
      });
      const pen = canvas.getContext("2d");
      if (!pen) break;
      // JPEG, which some browsers fall back to, would turn clear areas black.
      pen.fillStyle = "white";
      pen.fillRect(0, 0, canvas.width, canvas.height);
      pen.imageSmoothingQuality = "high";
      pen.drawImage(photo, 0, 0, canvas.width, canvas.height);
      const webp = await encoded(canvas, "image/webp", quality);
      const made =
        webp?.type === "image/webp" ? webp : await encoded(canvas, "image/jpeg", quality);
      if (made && made.size <= MAX_PICTURE_BYTES) return await asUrl(made);
    }
  } finally {
    photo.close();
  }
  throw new Error("Couldn't make that picture small enough. Try another one.");
}
