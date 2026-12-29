// AUTHORED-BY Claude Opus 5.6
/** Pictures live inside the board file, which is saved whole, so large ones are made smaller first. */
export const IMAGE_BYTES = 400 * 1024;
const LONGEST_SIDE = 1600;
const TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"];
export interface BoardImage {
  id: string;
  width: number;
  height: number;
  file: { id: string; mimeType: string; dataURL: string; created: number };
}
async function dataUrl(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = "";
  for (let i = 0; i < bytes.length; i += 32768)
    binary += String.fromCharCode(...bytes.subarray(i, i + 32768));
  return `data:${blob.type};base64,${btoa(binary)}`;
}
function encode(
  bitmap: ImageBitmap,
  scale: number,
  type: string,
  quality: number,
): Promise<Blob | null> {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const context = canvas.getContext("2d");
  if (!context) return Promise.resolve(null);
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve) => canvas.toBlob(resolve, type, quality));
}
/** A picture that moves, which drawing it again would stop. */
function isAnimated(type: string, bytes: Uint8Array): boolean {
  if (type === "image/gif") return true;
  const word = (at: number) => String.fromCharCode(...bytes.subarray(at, at + 4));
  // An extended WebP says so in its header.
  if (type === "image/webp") return word(12) === "VP8X" && ((bytes[20] as number) & 2) !== 0;
  if (type !== "image/png") return false;
  // An animated PNG says so before its first frame.
  const view = new DataView(bytes.buffer);
  for (let at = 8; at + 8 <= bytes.length; at += 12 + view.getUint32(at)) {
    if (word(at + 4) === "acTL") return true;
    if (word(at + 4) === "IDAT") return false;
  }
  return false;
}
/**
 * Reads a picture for a board. It is drawn again, which drops the place and camera details a photo
 * carries. Only a small moving picture is kept as it is.
 */
export async function readImage(source: Blob): Promise<BoardImage> {
  const bitmap = await createImageBitmap(source).catch(() => {
    throw new Error("This picture can't be opened. Try a PNG, JPEG, GIF or WebP file.");
  });
  try {
    const small = source.size <= IMAGE_BYTES;
    let blob: Blob | null =
      small && isAnimated(source.type, new Uint8Array(await source.arrayBuffer())) ? source : null;
    if (!blob && small && source.type === "image/png") {
      // A drawing or a screenshot stays sharp as a PNG, if it still fits.
      const again = await encode(bitmap, 1, "image/png", 1);
      if (again && again.size <= IMAGE_BYTES) blob = again;
    }
    let scale = Math.min(1, LONGEST_SIDE / Math.max(bitmap.width, bitmap.height));
    const type = source.type === "image/jpeg" ? "image/jpeg" : "image/webp";
    for (let i = 0; !blob && i < 6; i++, scale *= 0.7) {
      const smaller = await encode(bitmap, scale, type, 0.85);
      if (smaller && TYPES.includes(smaller.type) && smaller.size <= IMAGE_BYTES) blob = smaller;
    }
    if (!blob) throw new Error("This picture is too large for a board. Try a smaller one.");
    const digest = await crypto.subtle.digest("SHA-1", await blob.arrayBuffer());
    const id = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
    // On the board it takes up to 480 across, whatever its own size.
    const shown = Math.min(1, 480 / Math.max(bitmap.width, bitmap.height));
    return {
      id,
      width: Math.max(1, bitmap.width * shown),
      height: Math.max(1, bitmap.height * shown),
      file: { id, mimeType: blob.type, dataURL: await dataUrl(blob), created: Date.now() },
    };
  } finally {
    bitmap.close();
  }
}
