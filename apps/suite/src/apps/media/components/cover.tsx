// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
"use client";
import { createGuardedFetch } from "@jeswr/guarded-fetch";
import type { MediaEntry } from "@jeswr/solid-media-log";
import { rasterBlobUrl } from "@jeswr/suite-ui/blob-url";
import { useEffect, useRef, useState } from "react";
import type { MediaFiles } from "../lib/pod-files";
import { useMediaApp } from "../state/media-context";
import { CoverArt } from "./cover-art";

/** Covers on other sites: no cookies, no referrer, no redirects, images only. */
const fetchCover = createGuardedFetch({
  fetch: (input, init) => globalThis.fetch(input, init),
  dnsLookup: null,
  maxRedirects: 0,
  maxBytes: 2 * 1024 * 1024,
  allowedContentTypes: ["image/jpeg", "image/png", "image/webp", "image/avif", "image/gif"],
});
export async function webCover(url: string, signal: AbortSignal): Promise<Blob> {
  const response = await fetchCover(url, {
    signal,
    credentials: "omit",
    referrerPolicy: "no-referrer",
    redirect: "error",
  });
  if (!response.ok || !response.body) throw new Error("No cover");
  return response.blob();
}

/** True once the element has come near the screen. */
export function useNear<T extends Element>() {
  const ref = useRef<T>(null);
  const [near, setNear] = useState(false);
  useEffect(() => {
    if (typeof IntersectionObserver === "undefined" || !ref.current) {
      setNear(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        setNear(true);
        observer.disconnect();
      },
      { rootMargin: "300px" },
    );
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, []);
  return [ref, near] as const;
}
/** A picture's bytes as a local address, released when it is no longer shown. */
export function useLocalImage(
  url: string | undefined,
  read: (url: string, signal: AbortSignal) => Promise<Blob>,
) {
  const [shown, setShown] = useState<{ url: string; src?: string; failed?: boolean }>();
  const reader = useRef(read);
  reader.current = read;
  useEffect(() => {
    if (!url) return;
    const controller = new AbortController();
    let src: string | undefined;
    void (async () => {
      try {
        const blob = await reader.current(url, controller.signal);
        if (controller.signal.aborted || !blob.size) return;
        src = rasterBlobUrl(blob);
        setShown({ url, src });
      } catch {
        // The drawn cover stays when a picture can't be loaded safely.
        if (!controller.signal.aborted) setShown({ url, failed: true });
      }
    })();
    return () => {
      controller.abort();
      if (src) URL.revokeObjectURL(src);
    };
  }, [url]);
  return {
    src: shown?.url === url ? shown?.src : undefined,
    failed: shown?.url === url && !!shown?.failed,
    fail: () => url && setShown({ url, failed: true }),
  };
}
export const podImage =
  (files: () => Promise<MediaFiles>) =>
  async (url: string): Promise<Blob> =>
    (await files()).readImage(url);

/**
 * An item's cover: the picture the person chose, or one drawn from its title. A picture on
 * another site is loaded only after the person has asked for it on the item's page.
 */
export function MediaCover({ data }: { data: MediaEntry }) {
  const { storageUrl, files, allowed } = useMediaApp();
  const [ref, near] = useNear<HTMLDivElement>();
  const url = data.cover;
  const own = !!url?.startsWith(storageUrl);
  const picture = useLocalImage(
    url && near && (own || allowed.has(url)) ? url : undefined,
    (address, signal) => (own ? podImage(files)(address) : webCover(address, signal)),
  );
  return (
    <div className="media-cover" ref={ref}>
      {picture.src ? (
        // Authenticated bytes and local object URLs cannot go through Next's image proxy.
        // biome-ignore lint/performance/noImgElement: local object URL
        <img src={picture.src} alt="" draggable={false} onError={picture.fail} />
      ) : (
        <CoverArt title={data.title} kind={data.kind} creator={data.creator} />
      )}
    </div>
  );
}
