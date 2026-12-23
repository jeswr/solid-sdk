// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
"use client";
import { createPodScopedFetch } from "@jeswr/guarded-fetch";
import { imageBlobUrl, mediaBlobUrl } from "@jeswr/suite-ui/blob-url";
import { ImageOff } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { usePhotos } from "../state/photos-context";

/**
 * Videos larger than this are not buffered for playback unless the person asks (sst-cs81 F5):
 * playback still reads the whole file into memory, so a very large one could exhaust it.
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

export function usePhotoUrl(url: string | undefined, media: "image" | "video" = "image") {
  const { session } = usePhotos();
  const [state, setState] = useState<{
    key: string;
    url?: string;
    size?: number;
    error?: boolean;
    /** The video is over the playback limit and was not loaded; `size` is set when declared. */
    tooLarge?: boolean;
  }>();
  const [attempt, setAttempt] = useState(0);
  const [unlimited, setUnlimited] = useState(false);
  const key = `${media}:${attempt}:${unlimited}:${url}`;
  useEffect(() => {
    // Model values are already http(s)-only; never fetch anything else for an <img>.
    if (!url || !/^https?:\/\//i.test(url)) return;
    let live = true;
    let objectUrl: string | undefined;
    const controller = new AbortController();
    const fetch = createPodScopedFetch(session.storageUrl, { fetch: session.fetch });
    const limit = media === "video" && !unlimited ? VIDEO_PLAYBACK_LIMIT : undefined;
    void fetch(url, { signal: controller.signal })
      .then(async (response) => {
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
        if (!blob.type.startsWith(`${media}/`)) throw new Error("Unexpected media type");
        const loaded = await (media === "image" ? imageBlobUrl(blob) : mediaBlobUrl(blob));
        if (!live) {
          URL.revokeObjectURL(loaded);
          return;
        }
        objectUrl = loaded;
        setState({ key, url: loaded, size: blob.size });
      })
      .catch(() => {
        if (live) setState({ key, error: true });
      });
    return () => {
      live = false;
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [url, session, key, media, unlimited]);
  return {
    ...(state?.key === key ? state : {}),
    retry: () => setAttempt((value) => value + 1),
    /** Load a video over the playback limit anyway, at the person's request. */
    loadAnyway: () => setUnlimited(true),
  };
}
export function PhotoImage({ url, name }: { url: string | undefined; name: string }) {
  const frame = useRef<HTMLSpanElement>(null);
  const [near, setNear] = useState(false);
  useEffect(() => {
    const node = frame.current;
    if (!node) return;
    if (typeof IntersectionObserver === "undefined") {
      setNear(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setNear(true);
          observer.disconnect();
        }
      },
      { rootMargin: "400px" },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  const image = usePhotoUrl(near ? url : undefined);
  const [broken, setBroken] = useState<string>();
  return (
    <span className="pho-image" ref={frame}>
      {image.url && broken !== image.url ? (
        // biome-ignore lint/performance/noImgElement: authenticated object URLs must stay in this browser
        <img
          src={image.url}
          alt={name}
          loading="lazy"
          draggable={false}
          onError={() => setBroken(image.url)}
        />
      ) : (
        <span
          role="img"
          className="pho-image-placeholder"
          aria-label={
            !url || image.error || broken ? `${name}: preview unavailable` : `Loading ${name}`
          }
        >
          <ImageOff size={24} aria-hidden="true" />
        </span>
      )}
    </span>
  );
}
