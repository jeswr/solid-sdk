// AUTHORED-BY Claude Opus 5.6
/**
 * An event's own cover photo: one picture in the event's folder, beside the invitation, named by
 * what is in it. Saving the same photo again after a failure therefore names the same file.
 */
import type { EventData } from "./generated/model.js";

/** What a guest's reader accepts, so nothing larger is stored. */
export const MAX_COVER_BYTES = 2 * 1024 * 1024;

const EXTENSIONS = {
  "image/avif": "avif",
  "image/gif": "gif",
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
} as const;
type CoverType = keyof typeof EXTENSIONS;
const COVER = /^cover-[0-9a-f]{32}\.(?:avif|gif|jpg|png|webp)$/;

/** The picture format that bytes start as, whatever their name or their server says. */
function formatOf(bytes: Uint8Array): CoverType | undefined {
  const text = (from: number, to: number) => String.fromCharCode(...bytes.subarray(from, to));
  if (text(0, 3) === "\xff\xd8\xff") return "image/jpeg";
  if (text(0, 8) === "\x89PNG\r\n\x1a\n") return "image/png";
  if (/^GIF8[79]a$/.test(text(0, 6))) return "image/gif";
  if (text(0, 4) === "RIFF" && text(8, 12) === "WEBP") return "image/webp";
  if (/^ftypavi[fs]$/.test(text(4, 12))) return "image/avif";
  return undefined;
}

/** Whether an address is a cover photo in the folder of the event at `eventUrl`. */
export function isCoverOf(eventUrl: string, url: string): boolean {
  const folder = new URL(".", eventUrl).href;
  return url.startsWith(folder) && COVER.test(url.slice(folder.length));
}
/** The event's cover when it is its own photo; undefined for none, or one on another website. */
export function ownCover({
  url,
  image,
}: Pick<EventData, "image"> & { url: string }): string | undefined {
  return image && isCoverOf(url, image) ? image : undefined;
}

/** A photo's file name and type. Refuses anything that isn't a picture, or is too large. */
export async function describeCover(cover: Blob): Promise<{ name: string; type: string }> {
  if (cover.size > MAX_COVER_BYTES) throw new RangeError("Choose a photo under 2 MB");
  const bytes = new Uint8Array(await cover.arrayBuffer());
  const type = formatOf(bytes);
  if (!type) throw new TypeError("Choose a JPEG, PNG, WebP, GIF or AVIF photo");
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  const name = Array.from(hash.subarray(0, 16), (byte) => byte.toString(16).padStart(2, "0"));
  return { name: `cover-${name.join("")}.${EXTENSIONS[type]}`, type };
}

/** Where a photo goes when it is saved as the cover of the event at `eventUrl`. */
export async function coverAddress(eventUrl: string, cover: Blob): Promise<string> {
  return new URL((await describeCover(cover)).name, eventUrl).href;
}

/** Read an event's own cover through the transport that reads the event. The bytes decide whether
 * it is a picture; what the server calls it is not believed. */
export async function readCover(
  fetch: typeof globalThis.fetch,
  event: Pick<EventData, "image"> & { url: string },
): Promise<Blob> {
  const url = ownCover(event);
  if (!url) throw new TypeError("This event has no photo of its own");
  const response = await fetch(url, {
    headers: { accept: "image/*" },
    redirect: "error",
    referrerPolicy: "no-referrer",
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok || Number(response.headers.get("content-length") ?? 0) > MAX_COVER_BYTES) {
    await response.body?.cancel();
    throw Object.assign(new Error("Couldn't load the photo"), { status: response.status });
  }
  const parts: Uint8Array<ArrayBuffer>[] = [];
  let size = 0;
  const reader = response.body?.getReader();
  for (;;) {
    const part = await reader?.read();
    if (!part || part.done) break;
    size += part.value.byteLength;
    if (size > MAX_COVER_BYTES) {
      await reader?.cancel();
      throw new RangeError("The photo is too large");
    }
    parts.push(part.value);
  }
  const whole = new Blob(parts);
  const type = formatOf(new Uint8Array(await whole.slice(0, 16).arrayBuffer()));
  if (!type) throw new TypeError("This isn't a picture");
  return whole.slice(0, whole.size, type);
}
