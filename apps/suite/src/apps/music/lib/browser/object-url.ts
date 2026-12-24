// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6 (covers for lock screens)

import { createPodScopedFetch } from "@jeswr/guarded-fetch";
import { imageBlobUrl, rasterBlobUrl } from "@jeswr/suite-ui/blob-url";
/** Caller owns revocation, including results that arrive after cancellation. */
export async function podImageUrl(
  fetch: typeof globalThis.fetch,
  storage: string,
  url: string,
  signal: AbortSignal,
): Promise<string> {
  const response = await createPodScopedFetch(storage, { fetch })(url, { signal });
  if (!response.ok) throw new Error("File unavailable");
  return imageBlobUrl(await response.blob());
}

/** A drawn cover as pixels, for lock screens and other places that can't show a drawing. */
export async function pixelCover(drawing: string, size = 512): Promise<string> {
  const image = new Image();
  image.src = drawing;
  await image.decode();
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  canvas.getContext("2d")?.drawImage(image, 0, 0, size, size);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!blob) throw new Error("The cover could not be drawn");
  return rasterBlobUrl(blob);
}

const COVER_SIZE = 1000;
/** A chosen picture as a cover: square, no larger than one needs to be, and without its metadata. */
export async function coverPicture(file: Blob): Promise<Blob> {
  const url = rasterBlobUrl(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const side = Math.min(image.naturalWidth, image.naturalHeight);
    const size = Math.min(side, COVER_SIZE);
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    const context = canvas.getContext("2d");
    if (!context || !size) throw new Error("The picture could not be drawn");
    // A JPEG has no transparency, which would come out black.
    context.fillStyle = "white";
    context.fillRect(0, 0, size, size);
    const [x, y] = [(image.naturalWidth - side) / 2, (image.naturalHeight - side) / 2];
    context.drawImage(image, x, y, side, side, 0, 0, size, size);
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/jpeg", 0.88),
    );
    if (!blob) throw new Error("The picture could not be drawn");
    return blob;
  } finally {
    URL.revokeObjectURL(url);
  }
}

interface SharedObjectUrl {
  users: number;
  controller: AbortController;
  promise: Promise<string>;
  url?: string;
}
// Authenticated fetch identity keeps cached bytes isolated between sessions.
const covers = new WeakMap<typeof globalThis.fetch, Map<string, SharedObjectUrl>>();
export function acquireCoverUrl(fetch: typeof globalThis.fetch, storage: string, url: string) {
  let cache = covers.get(fetch);
  if (!cache) {
    cache = new Map();
    covers.set(fetch, cache);
  }
  const key = `${storage}\n${url}`;
  let entry = cache.get(key);
  if (!entry) {
    const controller = new AbortController();
    const created: SharedObjectUrl = {
      users: 0,
      controller,
      promise: podImageUrl(fetch, storage, url, controller.signal).then((objectUrl) => {
        if (!created.users) URL.revokeObjectURL(objectUrl);
        else created.url = objectUrl;
        return objectUrl;
      }),
    };
    entry = created;
    cache.set(key, entry);
  }
  entry.users++;
  let released = false;
  return {
    promise: entry.promise,
    release() {
      if (released) return;
      released = true;
      if (--entry.users) return;
      cache.delete(key);
      entry.controller.abort();
      if (entry.url) URL.revokeObjectURL(entry.url);
    },
  };
}
