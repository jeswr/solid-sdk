// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
"use client";
import { Button } from "@jeswr/suite-ui";
import { rasterBlobUrl } from "@jeswr/suite-ui/blob-url";
import { useEffect, useRef, useState } from "react";
import type { Picture } from "../lib/questions";

/** Gets a picture of the form by its name, in the way this page reaches the form. */
export type LoadPicture = (name: string) => Promise<Blob>;

/**
 * A picture that belongs to a form. The page fetches it itself, from beside the form, and shows the
 * bytes: an address in an `<img>` would send cookies and follow redirects. It waits until it is
 * nearly in view, and keeps its place until then.
 */
export function FormPicture({
  picture: { name, width, height, description },
  load,
  small = false,
}: {
  picture: Picture;
  load: LoadPicture;
  small?: boolean;
}) {
  const place = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [shown, setShown] = useState<{ url?: string; failed?: true }>({});
  useEffect(() => {
    const element = place.current;
    if (!element || typeof IntersectionObserver === "undefined") return setNear(true);
    const watch = new IntersectionObserver(
      (entries) => {
        if (entries.some(({ isIntersecting }) => isIntersecting)) setNear(true);
      },
      { rootMargin: "400px" },
    );
    watch.observe(element);
    return () => watch.disconnect();
  }, []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a picture never changes, so its name is enough; attempt retries
  useEffect(() => {
    if (!near) return;
    let live = true;
    let url: string | undefined;
    setShown({});
    load(name)
      .then((blob) => {
        if (!live) return;
        url = rasterBlobUrl(blob);
        setShown({ url });
      })
      .catch(() => {
        if (live) setShown({ failed: true });
      });
    return () => {
      live = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [near, name, attempt]);
  const words = description?.trim() || "Picture without a description";
  if (shown.failed)
    return (
      <div ref={place} className="fm-picture fm-notice">
        <p>This picture couldn't be shown. {description?.trim() && `It shows: ${words}`}</p>
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => setAttempt((count) => count + 1)}
        >
          Try the picture again
        </Button>
      </div>
    );
  return (
    <div
      ref={place}
      className="fm-picture"
      data-small={small || undefined}
      // Until it has arrived, its words say what comes here.
      {...(!shown.url && { role: "img", "aria-label": words })}
      style={{
        aspectRatio: `${width} / ${height}`,
        ["--fm-width" as string]: `${width}px`,
        ["--fm-shape" as string]: width / height,
      }}
    >
      {shown.url && (
        // biome-ignore lint/performance/noImgElement: a picture held in memory, not at an address
        <img
          src={shown.url}
          alt={words}
          width={width}
          height={height}
          onError={() => setShown({ failed: true })}
        />
      )}
    </div>
  );
}
