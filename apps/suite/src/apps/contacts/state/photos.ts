// AUTHORED-BY Claude Opus 5.6
import { rasterBlobUrl } from "@jeswr/suite-ui/blob-url";
import { photoType } from "../lib/model/photo";

/** How many photos are read at once, so that a long list never holds up what it is shown beside. */
export const PHOTOS_AT_ONCE = 4;
/** How many photos that no longer show are kept ready for the rest of the visit. */
export const PHOTOS_KEPT = 200;
/** A picture larger than this isn't shown beside a name. */
export const PHOTO_SHOWN_BYTES = 5 * 1024 * 1024;

/** One photo's bytes from the person's own storage, typed by their content, or undefined. */
export async function readPicture(
  fetch: typeof globalThis.fetch,
  url: string,
  signal: AbortSignal,
): Promise<Blob | undefined> {
  const response = await fetch(url, { signal });
  if (!response.ok || Number(response.headers.get("content-length")) > PHOTO_SHOWN_BYTES) {
    await response.body?.cancel();
    return undefined;
  }
  const blob = await response.blob();
  const type = blob.size <= PHOTO_SHOWN_BYTES ? await photoType(blob) : undefined;
  return type && blob.slice(0, blob.size, type);
}

interface Photo {
  /** What an `<img>` shows. Absent while it is read, or when it can't be shown. */
  shown?: string;
  state: "waiting" | "reading" | "done";
  readonly listeners: Set<() => void>;
}
/**
 * The contact photos in the person's own storage. Each is read when something first shows it, a
 * few at a time, and kept for the visit. One that scrolls away before its turn is not read.
 */
export class ContactPhotos {
  /** Least recently shown first. */
  private photos = new Map<string, Photo>();
  private reading = 0;
  private abort = new AbortController();
  constructor(
    private read: (url: string, signal: AbortSignal) => Promise<Blob | undefined>,
    /** Whether an address is in the person's own storage. Only those are read. */
    readonly holds: (url: string) => boolean,
  ) {}
  get(url: string): string | undefined {
    return this.photos.get(url)?.shown;
  }
  subscribe(url: string, listener: () => void): () => void {
    if (!this.holds(url)) return () => {};
    const photo: Photo = this.photos.get(url) ?? { state: "waiting", listeners: new Set() };
    this.photos.delete(url);
    this.photos.set(url, photo);
    photo.listeners.add(listener);
    this.next();
    return () => {
      photo.listeners.delete(listener);
      if (photo.listeners.size || this.photos.get(url) !== photo) return;
      // Nothing to keep: not begun, or it couldn't be shown and may be next time.
      if (photo.state !== "reading" && !photo.shown) this.photos.delete(url);
      this.trim();
    };
  }
  private next() {
    for (const [url, photo] of this.photos) {
      if (this.reading >= PHOTOS_AT_ONCE) return;
      if (photo.state === "waiting") void this.load(url, photo);
    }
  }
  private async load(url: string, photo: Photo) {
    const { signal } = this.abort;
    photo.state = "reading";
    this.reading++;
    const blob = await this.read(url, signal).catch(() => undefined);
    if (signal.aborted) return;
    this.reading--;
    photo.state = "done";
    if (blob) photo.shown = rasterBlobUrl(blob);
    else if (!photo.listeners.size) this.photos.delete(url);
    for (const listener of photo.listeners) listener();
    this.trim();
    this.next();
  }
  private trim() {
    const idle = [...this.photos].filter(([, photo]) => photo.shown && !photo.listeners.size);
    for (const [url, photo] of idle.slice(0, Math.max(0, idle.length - PHOTOS_KEPT))) {
      URL.revokeObjectURL(photo.shown as string);
      this.photos.delete(url);
    }
  }
  /** Leaving Contacts: let go of everything. What still shows is read again when it next shows. */
  clear() {
    this.abort.abort();
    this.abort = new AbortController();
    this.reading = 0;
    for (const { shown } of this.photos.values()) if (shown) URL.revokeObjectURL(shown);
    this.photos.clear();
  }
}
