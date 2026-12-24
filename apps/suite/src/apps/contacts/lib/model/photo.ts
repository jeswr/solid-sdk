// AUTHORED-BY Claude Opus 5.6
import { ContactsWriteError } from "./transport";

/** The longest side a photo is kept at: several times the size of the largest one shown. */
export const PHOTO_SIDE = 800;
/** A picture up to this size is stored as it is; a larger one is drawn again, smaller. */
export const PHOTO_KEEP_BYTES = 300 * 1024;
/** The most a stored photo may take when this browser can't make it smaller. */
export const PHOTO_MAX_BYTES = 1024 * 1024;
/** The largest file that is opened at all. */
export const PHOTO_SOURCE_BYTES = 30 * 1024 * 1024;

/** The pixel formats every browser shows, and the name each is stored under. */
const EXTENSIONS = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/gif": "gif",
  "image/webp": "webp",
} as const;
export type PhotoType = keyof typeof EXTENSIONS;

/** Why a picture can't be a contact's photo, in words for the person. */
export class ContactPhotoError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ContactPhotoError";
  }
}

/** The format of a picture from its first bytes. What a file or sender calls it is not used. */
export async function photoType(blob: Blob): Promise<PhotoType | undefined> {
  const bytes = new Uint8Array(await blob.slice(0, 12).arrayBuffer());
  const start = String.fromCharCode(...bytes);
  if (start.startsWith("\xff\xd8\xff")) return "image/jpeg";
  if (start.startsWith("\x89PNG\r\n\x1a\n")) return "image/png";
  if (/^GIF8[79]a/.test(start)) return "image/gif";
  return /^RIFF[\s\S]{4}WEBP/.test(start) ? "image/webp" : undefined;
}

/** The picture drawn again, turned the right way up, or undefined when this browser can't. */
async function redrawn(blob: Blob): Promise<Blob | undefined> {
  if (typeof createImageBitmap !== "function" || typeof document === "undefined") return undefined;
  const bitmap = await createImageBitmap(blob, { imageOrientation: "from-image" }).catch(
    () => undefined,
  );
  if (!bitmap) return undefined;
  try {
    const scale = Math.min(1, PHOTO_SIDE / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext("2d");
    if (!context) return undefined;
    // JPEG has no transparency: without this, clear areas would turn black.
    context.fillStyle = "white";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const result = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/jpeg", 0.85),
    );
    return result ?? undefined;
  } finally {
    bitmap.close();
  }
}

/**
 * A picture ready to store, typed by its content. A large one is made smaller, which also leaves
 * out the place and camera details that phones put in photos. Other formats, such as HEIC, are
 * kept only when this browser can open them and draw them again. Throws `ContactPhotoError`.
 */
export async function preparePhoto(blob: Blob): Promise<Blob> {
  if (blob.size > PHOTO_SOURCE_BYTES) throw new ContactPhotoError("That picture is too large.");
  const type = await photoType(blob);
  if (type && blob.size <= PHOTO_KEEP_BYTES) return blob.slice(0, blob.size, type);
  // The bytes decide, so a file only named as a picture is never handed on as one.
  const made = await redrawn(blob);
  const madeType = made && (await photoType(made));
  if (made && madeType) return made.slice(0, made.size, madeType);
  if (!type) throw new ContactPhotoError("That file can't be used as a photo. Try a JPEG or PNG.");
  if (blob.size > PHOTO_MAX_BYTES) throw new ContactPhotoError("That picture is too large.");
  return blob.slice(0, blob.size, type);
}

const photosFolder = (book: string) => new URL("photos/", book).href;

/** A new address for a prepared photo, in the address book's own folder. */
export function newPhotoUrl(book: string, photo: Blob): string {
  const extension = EXTENSIONS[photo.type as PhotoType];
  if (!extension) throw new TypeError("Prepare the photo first.");
  return new URL(`${crypto.randomUUID()}.${extension}`, photosFolder(book)).href;
}

/** Whether `url` is a photo that this address book stores, as `newPhotoUrl` names them. */
export function isStoredPhoto(book: string, url: string | undefined): url is string {
  const folder = photosFolder(book);
  return (
    url?.startsWith(folder) === true &&
    /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\.(?:jpg|png|gif|webp)$/.test(
      url.slice(folder.length),
    )
  );
}

/** Store a prepared photo at an address from `newPhotoUrl`. */
export async function storePhoto(fetch: typeof globalThis.fetch, url: string, photo: Blob) {
  const response = await fetch(url, {
    method: "PUT",
    headers: { "Content-Type": photo.type, "If-None-Match": "*" },
    body: photo,
  });
  if (!response.ok)
    throw new ContactsWriteError(response.status, url, response.headers.get("etag"));
}

/**
 * Store a picture in the address book's own folder, for a contact's `photo`. Call `removePhoto`
 * with the result when the contact isn't saved after all.
 *
 * `fetch` must be the address book's transport (`model.transport.fetch`): it keeps requests
 * inside the pod, and nothing is saved while other people can read the Contacts folder.
 */
export async function savePhoto(
  fetch: typeof globalThis.fetch,
  book: string,
  blob: Blob,
): Promise<string> {
  const photo = await preparePhoto(blob);
  const url = newPhotoUrl(book, photo);
  await storePhoto(fetch, url, photo);
  return url;
}

/** Delete a photo that `savePhoto` stored. Any other address, such as a web link, is left alone. */
export async function removePhoto(
  fetch: typeof globalThis.fetch,
  book: string,
  url: string | undefined,
): Promise<void> {
  if (!isStoredPhoto(book, url)) return;
  const response = await fetch(url, { method: "DELETE" });
  if (!response.ok && response.status !== 404 && response.status !== 410)
    throw new ContactsWriteError(response.status, url, response.headers.get("etag"));
}

/**
 * A stored photo's bytes, typed by their content, to show through `rasterBlobUrl`. An `<img>`
 * can't load it by its address: the folder is private. Undefined for any other address.
 */
export async function readPhoto(
  fetch: typeof globalThis.fetch,
  book: string,
  url: string | undefined,
  signal?: AbortSignal,
): Promise<Blob | undefined> {
  if (!isStoredPhoto(book, url)) return undefined;
  const response = await fetch(url, signal ? { signal } : {});
  if (!response.ok) return undefined;
  const blob = await response.blob();
  const type = await photoType(blob);
  return type && blob.slice(0, blob.size, type);
}
