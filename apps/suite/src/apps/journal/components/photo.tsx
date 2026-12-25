// AUTHORED-BY Codex (GPT-6.1 Sol)
"use client";
import { Button, LoadingSkeleton } from "@jeswr/suite-ui";
import { rasterBlobUrl } from "@jeswr/suite-ui/blob-url";
import { useEffect, useRef, useState } from "react";
import { useJournal } from "../state/journal-context";

export function Photo({
  url,
  number,
  thumb = false,
  open,
}: {
  url: string;
  number: number;
  /** A small square that is only read from the pod once it is about to be seen. */
  thumb?: boolean;
  /** Makes the picture a button, once it is there. */
  open?: () => void;
}) {
  const { photo } = useJournal();
  const [src, setSrc] = useState("");
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const holder = useRef<HTMLSpanElement>(null);
  const [near, setNear] = useState(!thumb);
  useEffect(() => {
    const element = holder.current;
    if (near || !element) return;
    if (typeof IntersectionObserver === "undefined") {
      setNear(true);
      return;
    }
    const observer = new IntersectionObserver(
      (items) => items.some((item) => item.isIntersecting) && setNear(true),
      { rootMargin: "300px" },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [near]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: attempt retries a failed image
  useEffect(() => {
    if (!near) return;
    let live = true;
    let objectUrl: string | undefined;
    setFailed(false);
    setSrc("");
    void photo(url)
      .then((blob) => {
        if (!live) return;
        objectUrl = rasterBlobUrl(blob);
        setSrc(objectUrl);
      })
      .catch(() => {
        if (live) setFailed(true);
      });
    return () => {
      live = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [photo, url, attempt, near]);
  const alt = `Journal attachment ${number}`;
  if (thumb)
    return src ? (
      // biome-ignore lint/performance/noImgElement: private attachments use local object URLs
      <img className="jn-thumb" src={src} alt={alt} />
    ) : (
      <span ref={holder} className="jn-thumb jn-thumb-empty">
        {failed ? `Photo ${number} isn't available` : ""}
      </span>
    );
  if (failed)
    return (
      <div className="jn-photo-error">
        <p>Photo {number} isn't available. Your words are still here.</p>
        <Button variant="outline" onClick={() => setAttempt((value) => value + 1)}>
          Retry photo {number}
        </Button>
      </div>
    );
  if (!src) return <LoadingSkeleton preset="detail" label={`Loading photo ${number}`} />;
  // Authenticated blobs have no remote requests, cookies or bearer credentials in the img URL.
  // biome-ignore lint/performance/noImgElement: private attachments use local object URLs
  const picture = <img className="jn-photo" src={src} alt={alt} />;
  return open ? (
    <button
      type="button"
      className="jn-photo-open"
      aria-label={`Open photo ${number}`}
      data-photo={number}
      onClick={open}
    >
      {picture}
    </button>
  ) : (
    picture
  );
}
