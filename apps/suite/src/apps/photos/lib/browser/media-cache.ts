// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
import { createPodScopedFetch } from "@jeswr/guarded-fetch";
import { rasterBlobUrl } from "@jeswr/suite-ui/blob-url";
import type { PodSession } from "@/lib/session/pod-session";
import { PhotoIoError } from "../model/io";
import { fileOrientation } from "./file-orientation";

/**
 * The pictures already downloaded in this visit, as object URLs. Scrolling back or paging
 * through the viewer shows them at once, and nothing is downloaded twice. A picture in use is
 * never dropped; the others go, oldest first, once they pass the limit.
 */
const LIMIT = 160 * 2 ** 20;
/**
 * Pictures that are only pixels. An SVG is a document: opened by itself from an object URL it
 * would run as part of the suite, so one is never given an address here.
 */
const PASSIVE = /^image\/(?:jpeg|png|webp|gif|avif|heic|heif|tiff|bmp)$/;

interface Entry {
  readonly url: string;
  readonly ready: Promise<LoadedImage>;
  readonly abort: AbortController;
  loaded?: LoadedImage;
  users: number;
}
export interface LoadedImage {
  readonly src: string;
  readonly size: number;
  /** The viewer needs this to apply edits relative to the file's own orientation. */
  readonly orientation: number | undefined;
  readOrientation(): Promise<number>;
}
type Media = Pick<PodSession, "fetch" | "storageUrl">;

export function createMediaCache({ fetch, storageUrl }: Media, limit = LIMIT) {
  const scoped = createPodScopedFetch(storageUrl, { fetch });
  const entries = new Map<string, Entry>();
  let bytes = 0;
  const drop = (entry: Entry) => {
    if (entries.get(entry.url) === entry) entries.delete(entry.url);
    entry.abort.abort();
    if (entry.loaded) {
      bytes -= entry.loaded.size;
      URL.revokeObjectURL(entry.loaded.src);
      delete entry.loaded;
    }
  };
  const trim = () => {
    for (const entry of entries.values()) {
      if (bytes <= limit) return;
      if (!entry.users && entry.loaded) drop(entry);
    }
  };
  const start = (url: string): Entry => {
    const abort = new AbortController();
    const entry: Entry = {
      url,
      abort,
      users: 0,
      ready: scoped(url, { signal: abort.signal }).then(async (response) => {
        if (!response.ok) throw new PhotoIoError(url, response.status);
        const blob = await response.blob();
        const type = blob.type.split(";", 1)[0]?.trim().toLowerCase() ?? "";
        if (!PASSIVE.test(type)) throw new Error("Unexpected media type");
        abort.signal.throwIfAborted();
        // Browsers already orient thumbnails. Read EXIF only if this file is opened
        // at full size, even when the same address serves both purposes.
        let orientation: number | undefined;
        let reading: Promise<number> | undefined;
        const loaded = {
          src: rasterBlobUrl(blob),
          size: blob.size,
          get orientation() {
            return orientation;
          },
          readOrientation() {
            reading ??= fileOrientation(blob).then((value) => {
              orientation = value;
              return value;
            });
            return reading;
          },
        };
        entry.loaded = loaded;
        bytes += loaded.size;
        trim();
        return loaded;
      }),
    };
    entry.ready.catch(() => {
      if (entries.get(url) === entry) entries.delete(url);
    });
    entries.set(url, entry);
    return entry;
  };
  return {
    /** What is already here, to draw without a loading state. */
    peek: (url: string): LoadedImage | undefined => entries.get(url)?.loaded,
    /** Load a picture and keep it until `release`. A load that nobody waits for is stopped. */
    use(url: string) {
      const entry = entries.get(url) ?? start(url);
      // Used last, so dropped last.
      entries.delete(url);
      entries.set(url, entry);
      entry.users += 1;
      let held = true;
      return {
        ready: entry.ready,
        release() {
          if (!held) return;
          held = false;
          entry.users -= 1;
          if (entry.users) return;
          // A picture replaced meanwhile, or not loaded yet, has no further use.
          if (!entry.loaded || entries.get(url) !== entry) drop(entry);
          else trim();
        },
      };
    },
    /** The file behind an address changed: load it again when it is next shown. */
    forget(url: string) {
      const entry = entries.get(url);
      if (!entry) return;
      entries.delete(url);
      if (!entry.users) drop(entry);
    },
    clear() {
      for (const entry of [...entries.values()]) drop(entry);
    },
  };
}
export type MediaCache = ReturnType<typeof createMediaCache>;

const caches = new Map<object, MediaCache>();
/** One cache for each session or shared folder that pictures are read from. */
export function mediaCache(source: Media): MediaCache {
  let cache = caches.get(source);
  if (!cache) {
    cache = createMediaCache(source);
    caches.set(source, cache);
  }
  return cache;
}
/** Frees every picture, of the person's own library and of what others shared. */
export function clearMediaCaches() {
  for (const cache of caches.values()) cache.clear();
  caches.clear();
}
