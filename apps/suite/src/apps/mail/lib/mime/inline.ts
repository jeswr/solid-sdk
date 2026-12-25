// AUTHORED-BY Claude Opus 5.6
import { type MimeInput, parseMimeMessage } from "./parse";

/** Pixel formats only: an image that is a document (SVG) is never shown inside a message. */
const RASTER = /^image\/(?:png|jpe?g|gif|webp|avif|bmp)$/;

/** The images a message carries for its own text, by the Content-ID its markup names. */
export async function inlineImages(original: MimeInput): Promise<Map<string, Blob>> {
  const { attachments } = await parseMimeMessage(original);
  const images = new Map<string, Blob>();
  for (const { contentId, contentType, content } of attachments) {
    const type = contentType.toLowerCase();
    if (contentId && RASTER.test(type) && !images.has(contentId))
      images.set(contentId, new Blob([content as Uint8Array<ArrayBuffer>], { type }));
  }
  return images;
}
