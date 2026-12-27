// AUTHORED-BY Claude Opus 5.6
import { fileName, MAX_FILE_BYTES } from "../lib/files";

export const PICTURE_ACCEPT = "image/png,image/jpeg,image/webp,image/gif";
export interface ReadyPicture {
  blob: Blob;
  width: number;
  height: number;
}
/** What is wrong with the picture that was chosen, in words for the person who chose it. */
export class PictureError extends Error {}

/**
 * A picture as Publish keeps one: no larger than a page needs, and drawn again so that where it was
 * taken doesn't go with it. That part loads only when somebody adds a picture.
 */
export async function readyPicture(file: File): Promise<ReadyPicture> {
  const { preparePicture } = await import("../../publish/components/prepare-picture");
  const blob = await preparePicture(file).catch((error: unknown) => {
    throw error instanceof TypeError ? new PictureError(error.message) : error;
  });
  const name = fileName(file.name);
  // Only a moving picture is kept as it is, and can still be this large.
  if (blob.size > MAX_FILE_BYTES)
    throw new PictureError(`“${name}” is too large. Choose one under 10 MB.`);
  const bitmap = await createImageBitmap(blob).catch(() => {
    throw new PictureError(`“${name}” couldn't be read as a picture.`);
  });
  const { width, height } = bitmap;
  bitmap.close();
  return { blob, width, height };
}
