// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY GPT-6.3 Astra
"use client";
import { rasterBlobUrl } from "@jeswr/suite-ui/blob-url";
import { useEffect, useRef, useState } from "react";
import { readPodImage } from "../../docs/lib/editor/image-upload";
import { isDrawing, strokesIn } from "../lib/drawing/png";
import type { Drawing } from "../lib/drawing/strokes";

/** Lazy authenticated bytes, with the pod URL kept out of the browser's image fetcher. */
export function NoteCover({
  src,
  alt,
  fetchImpl,
  onDrawing,
}: {
  src: string;
  alt: string;
  fetchImpl: typeof fetch;
  /** The capture box can reuse these bytes instead of requesting every photo twice. */
  onDrawing?: (drawing: Drawing) => void;
}) {
  const ref = useRef<HTMLImageElement>(null);
  const [blob, setBlob] = useState<{ source: string; url: string }>();
  /** Its address, once it turned out to be a drawing. */
  const [drawing, setDrawing] = useState<string>();
  useEffect(() => {
    let alive = true;
    let started = false;
    let objectUrl: string | undefined;
    const abort = new AbortController();
    const load = () => {
      if (started) return;
      started = true;
      observer?.disconnect();
      void readPodImage(src, fetchImpl, abort.signal)
        .then((bytes) => {
          if (!alive) return;
          objectUrl = rasterBlobUrl(bytes);
          setBlob({ source: src, url: objectUrl });
          return isDrawing(bytes).then(async (drawn) => {
            if (!drawn || !alive) return;
            setDrawing(src);
            if (!onDrawing) return;
            const found = await strokesIn(bytes);
            if (found && alive) onDrawing(found);
          });
        })
        .catch(() => {
          /* An unavailable cover must not interrupt the notes grid. */
        });
    };
    const observer =
      typeof IntersectionObserver === "undefined"
        ? undefined
        : new IntersectionObserver((entries) => {
            if (entries.some((entry) => entry.isIntersecting)) load();
          });
    if (observer && ref.current) observer.observe(ref.current);
    else load();
    return () => {
      alive = false;
      observer?.disconnect();
      abort.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [src, fetchImpl, onDrawing]);
  // Authenticated bytes cannot be loaded by Next’s image proxy.
  return (
    // biome-ignore lint/performance/noImgElement: authenticated blob URL
    <img
      ref={ref}
      className="notes-card-cover"
      data-drawing={drawing === src || undefined}
      src={blob?.source === src ? blob.url : undefined}
      alt={alt}
      loading="lazy"
    />
  );
}
