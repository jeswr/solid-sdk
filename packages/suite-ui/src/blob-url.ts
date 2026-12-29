// AUTHORED-BY Claude Opus 5.6
/**
 * Every blob: URL is a page of the app's own origin when it is opened on its own, so the type a
 * server or a sender gave a file must not decide what that page is. These are the only places
 * that turn such bytes into a URL: each one publishes a type that cannot be a document.
 */

const RASTER =
  /^image\/(?:png|apng|jpe?g|pjpeg|gif|webp|avif|bmp|x-ms-bmp|x-icon|vnd\.microsoft\.icon|hei[cf](?:-sequence)?|tiff|jxl)$/;
const PLAYABLE = /^(?:(?:audio|video)\/[\w.-]+|application\/ogg)$/;

/** Formats a browser shows or saves without running anything in them. */
const PASSIVE_FILE =
  /^(?:text\/(?:plain|csv|markdown|calendar|vcard)|message\/rfc822|application\/(?:pdf|zip|(?:[\w.-]+\+)?json|vnd\.(?:openxmlformats-officedocument|oasis\.opendocument)\.[\w.-]+))$/;

/** The media type without its parameters, in lower case. */
const essence = (type: string) => type.split(";")[0]?.trim().toLowerCase() ?? "";

/** The bytes were not the kind of file the caller asked to show. */
export class BlobTypeError extends TypeError {
  override readonly name = "BlobTypeError";
}

function publish(blob: Blob, type: string): string {
  // Same type: the original blob is published, so nothing is copied.
  return URL.createObjectURL(blob.type === type ? blob : blob.slice(0, blob.size, type));
}

/**
 * For a `download` link. Known passive formats keep their type, which phones use to choose an app
 * for the saved file; anything else (HTML, SVG, XML, no type) is only bytes to save.
 */
export function downloadBlobUrl(blob: Blob): string {
  const type = essence(blob.type);
  const passive = RASTER.test(type) || PLAYABLE.test(type) || PASSIVE_FILE.test(type);
  return publish(blob, passive ? blob.type : "application/octet-stream");
}

const untyped = (type: string) => type === "" || type === "application/octet-stream";

/** For an `<img>` that shows pixel formats only. Throws `BlobTypeError` for any other type. */
export function rasterBlobUrl(blob: Blob): string {
  const type = essence(blob.type);
  if (!RASTER.test(type)) throw new BlobTypeError("Not a pixel image");
  return publish(blob, type);
}

/**
 * For an `<img>` that shows any image. SVG and unknown image formats become a `data:` URL, whose
 * origin is opaque; they stay sharp at any size. Untyped bytes stay untyped. The caller revokes the result either way
 * (revoking a `data:` URL does nothing) and checks that it is still wanted after the await.
 */
export async function imageBlobUrl(blob: Blob): Promise<string> {
  const type = essence(blob.type);
  if (RASTER.test(type)) return publish(blob, type);
  if (untyped(type)) return downloadBlobUrl(blob);
  if (!type.startsWith("image/")) throw new BlobTypeError("Not an image");
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = "";
  // In parts: one argument per byte would overflow the stack.
  for (let start = 0; start < bytes.length; start += 8192)
    binary += String.fromCharCode(...bytes.subarray(start, start + 8192));
  return `data:${type};base64,${btoa(binary)}`;
}

/** For `<audio>` and `<video>`. Untyped bytes stay untyped; any other type throws. */
export function mediaBlobUrl(blob: Blob): string {
  const type = essence(blob.type);
  if (PLAYABLE.test(type)) return publish(blob, type);
  if (untyped(type)) return downloadBlobUrl(blob);
  throw new BlobTypeError("Not audio or video");
}

/** For the browser's PDF viewer. The type is forced, so other bytes only fail to open. */
export function pdfBlobUrl(blob: Blob): string {
  return publish(blob, "application/pdf");
}
