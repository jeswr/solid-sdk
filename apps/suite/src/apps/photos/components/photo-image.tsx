// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
"use client";
import { createPodScopedFetch } from "@jeswr/guarded-fetch";
import { mediaBlobUrl } from "@jeswr/suite-ui/blob-url";
import { ImageOff } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { mediaCache } from "../lib/browser/media-cache";
import { canStream, openVideo, type VideoStream } from "../lib/browser/video-stream";
import { useMediaSource } from "./media-source";

/**
 * Where a video can't be played while it loads, one larger than this is not read unless the person
 * asks (sst-cs81 F5): the whole file is then held in memory, so a very large one could exhaust it.
 */
export const VIDEO_PLAYBACK_LIMIT = 512 * 2 ** 20;

/**
 * The body, read in chunks so that one growing past `limit` is cancelled without being kept
 * (`undefined`): a missing or understated Content-Length cannot get past the limit.
 */
async function readCapped(response: Response, limit: number | undefined) {
  const type = response.headers.get("content-type") ?? "";
  if (limit === undefined || !response.body) return response.blob();
  const reader = response.body.getReader();
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let read = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    read += value.byteLength;
    if (read > limit) {
      await reader.cancel();
      return undefined;
    }
    chunks.push(value);
  }
  return new Blob(chunks, { type });
}

interface LoadedPhoto {
  url?: string;
  size?: number;
  /** The file's own EXIF orientation, already applied by the browser. */
  orientation?: number;
  error?: boolean;
}
/** A picture from the pod, shown at once when it was already downloaded in this visit. */
export function usePhotoUrl(url: string | undefined) {
  const source = useMediaSource();
  const cache = mediaCache(source);
  const [state, setState] = useState<LoadedPhoto & { key: string }>();
  const [attempt, setAttempt] = useState(0);
  const key = `${attempt}:${url}`;
  useEffect(() => {
    // Model values are already http(s)-only; never fetch anything else for an <img>.
    if (!url || !/^https?:\/\//i.test(url)) return;
    let live = true;
    const use = cache.use(url);
    use.ready.then(
      ({ src, ...loaded }) => live && setState({ key, url: src, ...loaded }),
      () => live && setState({ key, error: true }),
    );
    return () => {
      live = false;
      use.release();
    };
  }, [url, cache, key]);
  const ready = url ? cache.peek(url) : undefined;
  const loaded: LoadedPhoto =
    state?.key === key
      ? state
      : ready
        ? { url: ready.src, size: ready.size, orientation: ready.orientation }
        : {};
  return { ...loaded, retry: () => setAttempt((value) => value + 1) };
}
/**
 * A video from the pod, kept only while it is on the screen. A long one plays while it loads,
 * where the browser and the pod can do that; otherwise it is read whole first.
 */
export function useVideoUrl(url: string | undefined) {
  const source = useMediaSource();
  const [state, setState] = useState<{
    key: string;
    url?: string;
    size?: number;
    error?: boolean;
    /** Set while it plays part by part. */
    stream?: VideoStream;
    /** The video is over the playback limit and was not loaded; `size` is set when declared. */
    tooLarge?: boolean;
  }>();
  const [attempt, setAttempt] = useState(0);
  const [unlimited, setUnlimited] = useState(false);
  const [whole, setWhole] = useState(false);
  const key = `${attempt}:${unlimited}:${whole}:${url}`;
  useEffect(() => {
    // Model values are already http(s)-only; never fetch anything else for a <video>.
    if (!url || !/^https?:\/\//i.test(url)) return;
    let live = true;
    let objectUrl: string | undefined;
    const controller = new AbortController();
    const fetch = createPodScopedFetch(source.storageUrl, { fetch: source.fetch });
    const limit = unlimited ? undefined : VIDEO_PLAYBACK_LIMIT;
    const { signal } = controller;
    const ready = (blob: Blob) => {
      objectUrl = mediaBlobUrl(blob);
      setState({ key, url: objectUrl, size: blob.size });
    };
    // A server that refuses the question for a part may still give the file.
    const opened =
      canStream() && !whole
        ? openVideo(fetch, url, signal).catch(() => undefined)
        : Promise.resolve();
    void opened
      .then(async (video) => {
        if (!live) return;
        if (video && "broken" in video) {
          setState({ key, url: video.url, size: video.size, stream: video });
          return;
        }
        if (video instanceof Blob) return ready(video);
        const response = video ?? (await fetch(url, { signal }));
        if (!response.ok) throw new Error("Media unavailable");
        const declared = Number(response.headers.get("content-length"));
        if (limit !== undefined && declared > limit) {
          controller.abort();
          if (live) setState({ key, tooLarge: true, size: declared });
          return;
        }
        const blob = await readCapped(response, limit);
        if (!blob) {
          if (live) setState({ key, tooLarge: true });
          return;
        }
        if (!blob.type.startsWith("video/")) throw new Error("Unexpected media type");
        if (!live) return;
        ready(blob);
      })
      .catch(() => {
        if (live) setState({ key, error: true });
      });
    return () => {
      live = false;
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [url, source, key, unlimited, whole]);
  return {
    ...(state?.key === key ? state : {}),
    /** From the start, part by part again where that is possible. */
    retry: () => {
      setWhole(false);
      setAttempt((value) => value + 1);
    },
    /** Read the file whole after all: playing it part by part didn't work. */
    readWhole: () => setWhole(true),
    /** Load a video over the playback limit anyway, at the person's request. */
    loadAnyway: () => setUnlimited(true),
  };
}
const waiting = new Map<Element, () => void>();
let observer: IntersectionObserver | undefined;
/** Calls `arrived` once `node` comes close to the window. All pictures share one observer. */
function whenNear(node: Element, arrived: () => void) {
  observer ??= new IntersectionObserver(
    (entries) => {
      for (const { isIntersecting, target } of entries) if (isIntersecting) waiting.get(target)?.();
    },
    { rootMargin: "400px" },
  );
  waiting.set(node, arrived);
  observer.observe(node);
  return () => {
    waiting.delete(node);
    observer?.unobserve(node);
  };
}
export function PhotoImage({ url, name }: { url: string | undefined; name: string }) {
  const frame = useRef<HTMLSpanElement>(null);
  const source = useMediaSource();
  const [near, setNear] = useState(() => Boolean(url && mediaCache(source).peek(url)));
  useEffect(() => {
    const node = frame.current;
    if (!node || near) return;
    if (typeof IntersectionObserver === "undefined") {
      setNear(true);
      return;
    }
    return whenNear(node, () => setNear(true));
  }, [near]);
  const image = usePhotoUrl(near ? url : undefined);
  const [broken, setBroken] = useState<string>();
  const missing = !url || Boolean(image.error || broken);
  return (
    <span className="pho-image" ref={frame}>
      {image.url && broken !== image.url ? (
        // biome-ignore lint/performance/noImgElement: authenticated object URLs must stay in this browser
        <img
          src={image.url}
          alt={name}
          decoding="async"
          draggable={false}
          onError={() => setBroken(image.url)}
        />
      ) : (
        <span
          role="img"
          className="pho-image-placeholder"
          data-missing={missing}
          aria-label={missing ? `${name}: preview unavailable` : `Loading ${name}`}
        >
          {missing && <ImageOff size={24} aria-hidden="true" />}
        </span>
      )}
    </span>
  );
}
