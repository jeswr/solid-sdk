// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
"use client";
import { createPodScopedFetch } from "@jeswr/guarded-fetch";
import { classifyError, type ErrorCategory } from "@jeswr/suite-sdk/errors";
import { mediaBlobUrl } from "@jeswr/suite-ui/blob-url";
import { ImageOff } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { mediaCache } from "../lib/browser/media-cache";
import { canStream, openVideo, PATIENCE_MS, type VideoStream } from "../lib/browser/video-stream";
import { PhotoIoError } from "../lib/model/io";
import { usePhotos } from "../state/photos-context";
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
async function readCapped(
  response: Response,
  limit: number | undefined,
  signal: AbortSignal,
  progress: () => void,
) {
  const type = response.headers.get("content-type") ?? "";
  if (!response.body) return response.blob();
  const reader = response.body.getReader();
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let read = 0;
  // Some transports stop listening to the signal once headers arrive. This also
  // applies to the full download after the person chose to go over the limit.
  const cancel = () => void reader.cancel().catch(() => {});
  signal.addEventListener("abort", cancel, { once: true });
  try {
    for (;;) {
      const { done, value } = await reader.read();
      signal.throwIfAborted();
      if (done) break;
      read += value.byteLength;
      if (limit !== undefined && read > limit) {
        cancel();
        return undefined;
      }
      if (value.byteLength) {
        progress();
        chunks.push(value);
      }
    }
    return new Blob(chunks, { type });
  } finally {
    signal.removeEventListener("abort", cancel);
    reader.releaseLock();
  }
}

interface LoadedPhoto {
  url?: string;
  size?: number;
  /** The file's own EXIF orientation, already applied by the browser. */
  orientation?: number | undefined;
  error?: ErrorCategory;
}
/** A picture from the pod, shown at once when it was already downloaded in this visit. */
export function usePhotoUrl(url: string | undefined, { orient = false } = {}) {
  const source = useMediaSource();
  const cache = mediaCache(source);
  const [state, setState] = useState<LoadedPhoto & { key: string; cache: typeof cache }>();
  const [attempt, setAttempt] = useState(0);
  const key = `${attempt}:${orient}:${url}`;
  useEffect(() => {
    // Model values are already http(s)-only; never fetch anything else for an <img>.
    if (!url || !/^https?:\/\//i.test(url)) return;
    let live = true;
    const { ready, release } = cache.use(url);
    ready.then(
      async (image) => {
        if (!live) return;
        const orientation = orient ? await image.readOrientation() : undefined;
        if (live) setState({ key, cache, url: image.src, size: image.size, orientation });
      },
      (error: unknown) => live && setState({ key, cache, error: classifyError(error) }),
    );
    return () => {
      live = false;
      release();
    };
  }, [url, cache, key, orient]);
  const ready = url ? cache.peek(url) : undefined;
  const loaded: LoadedPhoto =
    state?.key === key && state.cache === cache
      ? state
      : ready && (!orient || ready.orientation !== undefined)
        ? { url: ready.src, size: ready.size, orientation: ready.orientation }
        : {};
  const { url: src, orientation, size, error } = loaded;
  return { url: src, orientation, size, error, retry: () => setAttempt((value) => value + 1) };
}
/**
 * A video from the pod, kept only while it is on the screen. A long one plays while it loads,
 * where the browser and the pod can do that; otherwise it is read whole first.
 */
export function useVideoUrl(url: string | undefined) {
  const source = useMediaSource();
  const { session } = usePhotos();
  // A shared address can stay the same when the person or the grant changes.
  // Never carry the previous stream or permission to load a large file across it.
  const scope = useMemo(() => ({ session, source, url }), [session, source, url]);
  const [choice, setChoice] = useState<{
    scope: typeof scope;
    unlimited: boolean;
    whole?: number | undefined;
  }>();
  const key = useMemo(() => ({ scope, choice }), [scope, choice]);
  const [state, setState] = useState<{
    key: typeof key;
    url?: string;
    /** Reuse the original for the device's app picker if decoding fails. */
    blob?: Blob;
    size?: number;
    error?: ErrorCategory;
    /** Set while it plays part by part. */
    stream?: VideoStream;
    /** The video is over the playback limit and was not loaded; `size` is set when declared. */
    tooLarge?: boolean;
  }>();
  // Remember the length we already know so fallback can ask before even starting
  // a download above the memory limit, including on a server with no Content-Length.
  const { unlimited = false, whole } = choice?.scope === scope ? choice : {};
  const streamSize = state?.key === key ? state.stream?.size : undefined;
  const readWhole = useCallback(
    // The error event and a failed part (or two parallel seeks) can report
    // the same interruption. Never restart a fallback already in progress.
    () =>
      setChoice((current) =>
        current?.scope === scope && current.whole !== undefined
          ? current
          : { scope, unlimited, whole: streamSize },
      ),
    [scope, unlimited, streamSize],
  );
  useEffect(() => {
    // Model values are already http(s)-only; never fetch anything else for a <video>.
    if (!url || !/^https?:\/\//i.test(url) || session.active?.() === false) return;
    let live = true;
    let objectUrl: string | undefined;
    const controller = new AbortController();
    const fetch = createPodScopedFetch(source.storageUrl, { fetch: source.fetch });
    const limit = unlimited ? undefined : VIDEO_PLAYBACK_LIMIT;
    if (limit !== undefined && whole !== undefined && whole > limit) {
      setState({ key, tooLarge: true, size: whole });
      return;
    }
    const { signal } = controller;
    // A whole download may take a long time. Bound how long it can make
    // no progress, including before the headers or the first byte arrive.
    let idle: ReturnType<typeof setTimeout> | undefined;
    const progress = () => {
      if (session.active?.() === false) {
        controller.abort();
        signal.throwIfAborted();
      }
      clearTimeout(idle);
      idle = setTimeout(() => {
        live = false;
        controller.abort();
        setState({ key, error: "unreachable" });
      }, PATIENCE_MS);
    };
    const ready = (blob: Blob) => {
      objectUrl = mediaBlobUrl(blob);
      setState({ key, url: objectUrl, blob, size: blob.size });
    };
    // A server that refuses the question for a part may still give the file.
    const opened =
      canStream() && whole === undefined
        ? openVideo(fetch, url, signal, "video", session.active).catch((error: unknown) => {
            const why = classifyError(error);
            if (why === "reauth" || why === "forbidden") throw error;
            return undefined;
          })
        : Promise.resolve();
    void opened
      .then(async (video) => {
        if (!live || session.active?.() === false) {
          if (video instanceof Response) void video.body?.cancel().catch(() => {});
          controller.abort();
          return;
        }
        if (video && "broken" in video) {
          setState({ key, url: video.url, size: video.size, stream: video });
          return;
        }
        if (video instanceof Blob) return ready(video);
        progress();
        const response = video ?? (await fetch(url, { signal, cache: "no-store" }));
        const declared = Number(response.headers.get("content-length"));
        if (
          !live ||
          session.active?.() === false ||
          response.status !== 200 ||
          (limit !== undefined && declared > limit)
        ) {
          void response.body?.cancel().catch(() => {});
          controller.abort();
          if (!live || session.active?.() === false) return;
          if (response.status !== 200) throw new PhotoIoError(url, response.status);
          setState({ key, tooLarge: true, size: declared });
          return;
        }
        progress();
        const blob = await readCapped(response, limit, signal, progress);
        if (!blob) {
          controller.abort();
          if (live) setState({ key, tooLarge: true });
          return;
        }
        if (!blob.type.startsWith("video/")) throw new Error("Unexpected media type");
        if (!live || session.active?.() === false) return;
        ready(blob);
      })
      .catch((error: unknown) => {
        controller.abort();
        if (live) setState({ key, error: classifyError(error) });
      })
      .finally(() => clearTimeout(idle));
    return () => {
      live = false;
      clearTimeout(idle);
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [url, source, session, key, unlimited, whole]);
  return {
    scope,
    ...(state?.key === key && session.active?.() !== false ? state : {}),
    /** From the start, part by part again where that is possible. */
    retry: () => setChoice({ scope, unlimited }),
    /** Read the file whole after all: playing it part by part didn't work. */
    readWhole,
    /** Load a video over the playback limit anyway, at the person's request. */
    loadAnyway: () => setChoice({ scope, whole, unlimited: true }),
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
    // The library scrolls inside the shell. The window margin alone is clipped
    // at the edge of that pane. Give each scroll container some lead too.
    { rootMargin: "720px", scrollMargin: "720px" },
  );
  waiting.set(node, arrived);
  observer.observe(node);
  return () => {
    waiting.delete(node);
    observer?.unobserve(node);
  };
}
export function PhotoImage({ url, name }: { url: string | undefined; name: string }) {
  const cache = mediaCache(useMediaSource());
  const [failed, setFailed] = useState<{ url: string; cache: typeof cache }>();
  const missing =
    !url || !/^https?:\/\//i.test(url) || (failed?.url === url && failed.cache === cache);
  // A thumbnail has no state to show when it arrives. Give the mounted image
  // its object URL directly, without another render or replacing the press target.
  const attach = useCallback(
    (node: HTMLImageElement | null) => {
      if (!node || !url) return;
      let stop: (() => void) | undefined;
      let release: (() => void) | undefined;
      const load = () => {
        stop?.();
        stop = undefined;
        const use = cache.use(url);
        release = use.release;
        use.ready.then(
          (image) => {
            if (release) node.src = image.src;
          },
          () => {
            if (release) setFailed({ url, cache });
          },
        );
      };
      // The frame always has dimensions, including while the image has no src.
      if (node.parentElement && typeof IntersectionObserver !== "undefined" && !cache.peek(url))
        stop = whenNear(node.parentElement, load);
      else load();
      return () => {
        stop?.();
        release?.();
        release = undefined;
        node.removeAttribute("src");
      };
    },
    [url, cache],
  );
  return (
    <span className="pho-image">
      {!missing && (
        // biome-ignore lint/performance/noImgElement: authenticated object URLs must stay in this browser
        <img
          key={url}
          ref={attach}
          alt={name}
          decoding="async"
          draggable={false}
          onError={() => setFailed({ url, cache })}
        />
      )}
      <span
        role="img"
        className="pho-image-placeholder"
        data-missing={missing}
        aria-label={missing ? `${name}: preview unavailable` : `Loading ${name}`}
      >
        {missing && <ImageOff size={24} aria-hidden="true" />}
      </span>
    </span>
  );
}
