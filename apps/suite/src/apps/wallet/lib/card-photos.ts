// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { MAX_FILE_BYTES } from "../state/offline-files";
import { freeCanvas } from "./code-picture";

/** One associatedMedia per card. The person can choose to join two photos in that image. */
export async function joinCardPhotos(front: Blob, back: Blob): Promise<Blob> {
  const canvas = document.createElement("canvas");
  const opened: ImageBitmap[] = [];
  async function side(photo: Blob) {
    const image = await createImageBitmap(photo);
    opened.push(image);
    // Bound the combined canvas even when both sides come from a high-resolution camera.
    const scale = Math.min(1, 2048 / Math.max(image.width, image.height));
    return {
      image,
      width: Math.max(1, Math.round(image.width * scale)),
      height: Math.max(1, Math.round(image.height * scale)),
    };
  }
  try {
    const top = await side(front);
    const bottom = await side(back);
    const gap = 8;
    canvas.width = Math.max(top.width, bottom.width);
    canvas.height = top.height + gap + bottom.height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error();
    context.fillStyle = "white";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.imageSmoothingQuality = "high";
    for (const [{ image, width, height }, y] of [
      [top, 0],
      [bottom, top.height + gap],
    ] as const)
      context.drawImage(image, Math.floor((canvas.width - width) / 2), y, width, height);
    const result = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/jpeg", 0.96),
    );
    if (!result?.size || result.size > MAX_FILE_BYTES) throw new Error();
    return result;
  } catch {
    throw new Error("Couldn't join these photos. Try two smaller pictures or remove the back.");
  } finally {
    for (const image of opened) image.close();
    freeCanvas(canvas);
  }
}
