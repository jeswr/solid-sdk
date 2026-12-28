// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
import { getOrientationTransform } from "../library/orientation";
import { turnedBy, turnFrom } from "../library/turn";
import { type ImageEncoder, readExif, type ThumbnailPlan } from "../model";
import { stripVideoLocation } from "../model/mp4";
import { encodeCanvas, encodeThumbnail } from "./encode-canvas";
import { fileOrientation } from "./file-orientation";
import { readMovieInWorker } from "./movie";
import { videoDimensions, videoThumbnail } from "./video";

/**
 * Pixels as the browser shows them, with the file's own orientation already applied. Asking for
 * them unturned doesn't work: browsers now treat "none" as another name for "from-image".
 */
async function decode(blob: Blob) {
  return createImageBitmap(blob, { imageOrientation: "from-image" });
}
/** A thumbnail by its plan, or without one the whole picture again as a file of its own type. */
async function render(blob: Blob, plan?: ThumbnailPlan) {
  // Only what the person turned since is left to apply.
  const turn = plan ? turnFrom(await fileOrientation(blob), plan.orientation) : 0;
  const bitmap = await decode(blob);
  try {
    const transform = getOrientationTransform(bitmap.width, bitmap.height, turnedBy(turn));
    const width = plan?.width ?? bitmap.width;
    const height = plan?.height ?? bitmap.height;
    const canvas =
      typeof OffscreenCanvas === "undefined"
        ? document.createElement("canvas")
        : new OffscreenCanvas(width, height);
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d") as
      | CanvasRenderingContext2D
      | OffscreenCanvasRenderingContext2D
      | null;
    if (!context) throw new Error("Image encoding is unavailable in this browser");
    context.scale(width / transform.width, height / transform.height);
    context.transform(...transform.matrix);
    context.drawImage(bitmap, 0, 0);
    if (plan) return await encodeThumbnail(canvas);
    const encoded = await encodeCanvas(canvas, blob.type);
    if (encoded.type !== blob.type) throw new Error("This browser cannot encode this image format");
    return encoded;
  } finally {
    bitmap.close();
  }
}
/** Minimal EXIF TIFF, retaining only the display orientation. */
function orientationTiff(orientation: number) {
  return Uint8Array.from([
    73,
    73,
    42,
    0,
    8,
    0,
    0,
    0,
    1,
    0,
    18,
    1,
    3,
    0,
    1,
    0,
    0,
    0,
    orientation,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
  ]);
}
/** One part of bytes: Firefox can't recognise a picture whose file starts with a very short part. */
async function joined(parts: BlobPart[], type: string) {
  return new Blob([await new Blob(parts).arrayBuffer()], { type });
}
/** Walk every JPEG scan, preserving entropy bytes and removing inter-scan metadata too. */
async function stripJpeg(original: Blob) {
  const buffer = await original.arrayBuffer();
  const orientation = (await readExif(buffer)).orientation ?? 1;
  const bytes = new Uint8Array(buffer);
  if (bytes[0] !== 255 || bytes[1] !== 216) throw new Error("Invalid JPEG header");
  const parts: BlobPart[] = [bytes.slice(0, 2)];
  let inserted = false;
  let offset = 2;
  while (offset < bytes.length) {
    const start = offset;
    if (bytes[offset++] !== 255) throw new Error("Invalid JPEG header");
    while (bytes[offset] === 255) offset++;
    const marker = bytes[offset++];
    if (marker !== 224 && !inserted) {
      if (orientation !== 1)
        parts.push(
          Uint8Array.from([255, 225, 0, 34, 69, 120, 105, 102, 0, 0]),
          orientationTiff(orientation),
        );
      inserted = true;
    }
    if (marker === 217) {
      parts.push(bytes.slice(start, offset));
      return joined(parts, "image/jpeg");
    }
    if (marker === undefined || offset + 2 > bytes.length) throw new Error("Invalid JPEG segment");
    const length = ((bytes[offset] as number) << 8) | (bytes[offset + 1] as number);
    if (length < 2 || offset + length > bytes.length) throw new Error("Invalid JPEG segment");
    offset += length;
    // ICC profiles are APP2 chunks with this signature (possibly split across
    // several segments). Keep their complete payload, sequence and count bytes.
    const icc =
      marker === 226 &&
      length >= 16 &&
      String.fromCharCode(...bytes.slice(offset - length + 2, offset - length + 14)) ===
        "ICC_PROFILE\0";
    if (icc || !((marker >= 225 && marker <= 239 && marker !== 238) || marker === 254))
      parts.push(bytes.slice(start, offset));
    if (marker === 218) {
      const scan = offset;
      // FF00 is an escaped entropy byte; restart markers are part of the scan.
      while (offset < bytes.length) {
        if (bytes[offset] !== 255) {
          offset++;
          continue;
        }
        let next = offset + 1;
        while (bytes[next] === 255) next++;
        const code = bytes[next];
        if (code === 0 || (code !== undefined && code >= 208 && code <= 215)) offset = next + 1;
        else break;
      }
      parts.push(bytes.slice(scan, offset));
    }
  }
  throw new Error("Incomplete JPEG image");
}
/** Remove WebP metadata chunks without decoding or recompressing any image frame. */
async function stripWebp(original: Blob) {
  const buffer = await original.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);
  const tag = (start: number) => String.fromCharCode(...bytes.slice(start, start + 4));
  if (
    bytes.length < 12 ||
    tag(0) !== "RIFF" ||
    tag(8) !== "WEBP" ||
    view.getUint32(4, true) + 8 !== bytes.length
  )
    throw new Error("Invalid WebP container");
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let orientation = 1;
  let extended: Uint8Array<ArrayBuffer> | undefined;
  for (let offset = 12; offset < bytes.length; ) {
    if (offset + 8 > bytes.length) throw new Error("Invalid WebP chunk");
    const type = tag(offset);
    const size = view.getUint32(offset + 4, true);
    const end = offset + 8 + size + (size % 2);
    if (end > bytes.length) throw new Error("Invalid WebP chunk");
    if (type === "EXIF") {
      let tiff = bytes.slice(offset + 8, offset + 8 + size);
      if (String.fromCharCode(...tiff.slice(0, 6)) === "Exif\0\0") tiff = tiff.slice(6);
      orientation = (await readExif(tiff.buffer)).orientation ?? 1;
    } else if (["VP8X", "ICCP", "ANIM", "ANMF", "ALPH", "VP8 ", "VP8L"].includes(type)) {
      const chunk = bytes.slice(offset, end);
      if (type === "VP8X") {
        if (size !== 10) throw new Error("Invalid extended WebP header");
        extended = chunk;
        chunk[8] = (chunk[8] as number) & ~12;
      }
      chunks.push(chunk);
    }
    offset = end;
  }
  if (orientation !== 1) {
    if (!extended) throw new Error("WebP EXIF requires an extended header");
    extended[8] = (extended[8] as number) | 8;
    const tiff = orientationTiff(orientation);
    chunks.push(Uint8Array.from([69, 88, 73, 70, tiff.length, 0, 0, 0, ...tiff]));
  }
  const header = bytes.slice(0, 12);
  new DataView(header.buffer).setUint32(
    4,
    4 + chunks.reduce((sum, chunk) => sum + chunk.length, 0),
    true,
  );
  return joined([header, ...chunks], "image/webp");
}
export class LocationStripError extends Error {}
/** Canvas captures only one APNG frame. Refuse stripping before any upload. */
function assertStaticPng(buffer: ArrayBuffer) {
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);
  for (let offset = 8; offset + 12 <= bytes.length; ) {
    const size = view.getUint32(offset);
    if (offset + size + 12 > bytes.length) throw new Error("Invalid PNG chunk");
    if (String.fromCharCode(...bytes.slice(offset + 4, offset + 8)) === "acTL")
      throw new LocationStripError(
        "Animated PNGs cannot have location removed safely. Turn off Remove location from uploads to keep all frames and the original metadata, then upload again.",
      );
    offset += size + 12;
  }
}
export const browserEncoder: ImageEncoder = {
  readMovie: (original, strip) => readMovieInWorker(original, strip),
  async dimensions(original) {
    if (original.type.startsWith("video/")) return videoDimensions(original);
    const turned = (await fileOrientation(original)) >= 5;
    const image = await decode(original);
    try {
      return turned
        ? { width: image.height, height: image.width }
        : { width: image.width, height: image.height };
    } finally {
      image.close();
    }
  },
  thumbnail: (original, plan) =>
    original.type.startsWith("video/") ? videoThumbnail(original, plan) : render(original, plan),
  async stripLocation(original) {
    if (original.type === "video/mp4" || original.type === "video/quicktime")
      return new Blob([stripVideoLocation(await original.arrayBuffer())], { type: original.type });
    if (original.type.startsWith("video/"))
      throw new LocationStripError(
        "Location can't be removed from WebM videos here, so this video wasn't uploaded.",
      );
    if (original.type === "image/jpeg") return stripJpeg(original);
    if (original.type === "image/webp") return stripWebp(original);
    // PNG encoding is lossless and drops ancillary metadata. Reject other formats
    // instead of silently uploading location or changing their media type.
    if (original.type !== "image/png")
      throw new LocationStripError(
        "Location can't be removed from this format here. Turn off “Remove location from uploads”, then try again.",
      );
    const buffer = await original.arrayBuffer();
    assertStaticPng(buffer);
    const exif = await readExif(buffer);
    if ((exif.orientation ?? 1) !== 1)
      throw new LocationStripError(
        "Location can't be removed from this turned PNG here. Save it as a JPEG, or turn off “Remove location from uploads”, then try again.",
      );
    return render(original);
  },
};
