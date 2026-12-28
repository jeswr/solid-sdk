// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Claude Opus 5.6
"use client";
import { Button } from "@jeswr/suite-ui";
import { imageBlobUrl } from "@jeswr/suite-ui/blob-url";
import { createContext, useContext, useEffect, useState, useSyncExternalStore } from "react";
import type { PodSession } from "@/lib/session/pod-session";
import {
  choosePicture,
  isChosen,
  loadPicture,
  onChosen,
  type PictureKind,
  picturePlace,
  privatePicture,
} from "../lib/data/pictures";

/** The pod session images load through. The presenter window supplies it without the store. */
export const SlideSessionContext = createContext<PodSession | null>(null);
/** Set around a presentation from another person's pod. */
export const SharedDeckContext = createContext<{
  url: string;
  /** Goes up when the reader allows more addresses, so refused pictures are asked for again. */
  allowed: number;
  onPrivate?: (address: string) => void;
} | null>(null);

/** Shown on the canvas when a linked board has no title of its own. */
export const DRAWING_ALT = "Drawing linked to this slide";
/**
 * - `stage`: read by a person, so it says what is loading or missing.
 * - `thumbnail`: decorative. It loads once it scrolls into view and never explains itself.
 * - `print`: loads at once, and leaves out what can't be shown.
 */
export type PictureMode = "stage" | "thumbnail" | "print";
/**
 * Whether an element is on screen yet. Without IntersectionObserver everything counts as visible.
 */
function useVisible(element: Element | null, wait: boolean): boolean {
  const [visible, setVisible] = useState(
    () => !wait || typeof IntersectionObserver === "undefined",
  );
  useEffect(() => {
    if (visible || !element) return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        setVisible(true);
        observer.disconnect();
      }
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [element, visible]);
  return visible;
}
/**
 * A picture loaded through the pod session: a slide's raster image, or its linked drawing
 * rendered as SVG. Both are shown through an <img> on a temporary blob URL, where an SVG can
 * neither run scripts nor load anything else. An image stored elsewhere (for example from an
 * imported deck) waits for a click before anything is requested, so opening a deck can't reveal
 * the viewer's address to a third-party host (sst-lxmv).
 */
export function SlidePicture({
  url,
  alt,
  kind,
  mode,
  onSize,
}: {
  url: string;
  alt: string;
  kind: PictureKind;
  mode: PictureMode;
  /** Told how large the picture is by itself, once it is known. */
  onSize?: ((size: { width: number; height: number }) => void) | undefined;
}) {
  const session = useContext(SlideSessionContext);
  const shared = useContext(SharedDeckContext);
  const [slot, setSlot] = useState<HTMLSpanElement | null>(null);
  const visible = useVisible(slot, mode === "thumbnail");
  const [source, setSource] = useState<string>();
  const [title, setTitle] = useState<string>();
  const [failure, setFailure] = useState<"private" | "failed">();
  const place = session ? picturePlace(session, shared?.url, kind, url) : "own";
  const picked = useSyncExternalStore(
    onChosen,
    () => !!session && isChosen(session, url),
    () => false,
  );
  const waiting = place === "outside" && kind === "image" && !picked;
  const attempt = shared?.allowed ?? 0;
  const onPrivate = shared?.onPrivate;
  // biome-ignore lint/correctness/useExhaustiveDependencies: attempt asks again after consent.
  useEffect(() => {
    let objectUrl: string | undefined;
    let active = true;
    setFailure(undefined);
    setSource(undefined);
    setTitle(undefined);
    if (!session || !visible || waiting) return;
    loadPicture(session, place, kind, url)
      .then(async ({ picture, title }) => {
        const loaded = await imageBlobUrl(picture);
        if (!active) {
          URL.revokeObjectURL(loaded);
          return;
        }
        objectUrl = loaded;
        setTitle(title);
        setSource(loaded);
      })
      .catch((error: unknown) => {
        if (!active) return;
        const address = place === "beside" ? privatePicture(error, url) : undefined;
        setFailure(address ? "private" : "failed");
        if (address) onPrivate?.(address);
      });
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [session, url, kind, place, visible, waiting, attempt, onPrivate]);
  if (source && !failure)
    return (
      // biome-ignore lint/performance/noImgElement: authenticated pod images use temporary blob URLs.
      <img
        src={source}
        alt={mode === "thumbnail" ? "" : kind === "drawing" && title ? `Drawing: ${title}` : alt}
        className={kind === "drawing" ? "sld-drawing" : undefined}
        onLoad={({ currentTarget: { naturalWidth: width, naturalHeight: height } }) => {
          if (width && height) onSize?.({ width, height });
        }}
        onError={() => setFailure("failed")}
      />
    );
  if (mode !== "stage")
    return (
      <span
        ref={setSlot}
        className="sld-picture-slot"
        data-sld-loading={session && !waiting && !failure ? "" : undefined}
      />
    );
  if (waiting)
    return (
      <div className="sld-picture-note">
        <p>This picture is on another website, {new URL(url).host}.</p>
        <Button
          variant="outline"
          onClick={() => {
            if (session) choosePicture(session, url);
          }}
        >
          Load picture
        </Button>
      </div>
    );
  const what = kind === "drawing" ? "Drawing" : "Picture";
  return (
    <p className="sld-picture-note" role="status">
      {failure === "private"
        ? `This ${what.toLowerCase()} is private.`
        : failure
          ? `${what} unavailable. Check that it still exists, or reconnect.`
          : `Loading ${what.toLowerCase()}…`}
    </p>
  );
}
