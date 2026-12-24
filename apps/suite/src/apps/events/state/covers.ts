// AUTHORED-BY Claude Opus 5.6
import { type Invitation, ownCover, readCover } from "@jeswr/solid-events";
import { rasterBlobUrl } from "@jeswr/suite-ui/blob-url";
import { type RefObject, useEffect, useState } from "react";

/** Photos by address for one session's fetch, so a card and the event it opens share a reading.
 * An address names what is in the file, so a photo that changes has another address. */
const photos = new WeakMap<typeof globalThis.fetch, Map<string, Promise<Blob>>>();

/** An event's own photo; a failed reading is tried again by the next thing that needs it. */
export function photoOf(
  fetch: typeof globalThis.fetch,
  event: Pick<Invitation, "url" | "image">,
): Promise<Blob> {
  let known = photos.get(fetch);
  if (!known) {
    known = new Map();
    photos.set(fetch, known);
  }
  const address = event.image as string;
  let reading = known.get(address);
  if (!reading) {
    reading = readCover(fetch, event);
    known.set(address, reading);
    reading.catch(() => known.delete(address));
  }
  return reading;
}

export type Photo = "none" | "loading" | "failed" | { src: string };
/**
 * An address for an <img> with the event's own photo, once `box` comes near the window. Nothing
 * is asked of any other website: `none` for an event without a photo in its own folder.
 */
export function usePhoto(
  fetch: typeof globalThis.fetch,
  event: Pick<Invitation, "url" | "image">,
  box: RefObject<Element | null>,
): Photo {
  const { url } = event;
  const image = ownCover(event);
  const [photo, setPhoto] = useState<{ image: string; state: Photo }>();
  useEffect(() => {
    if (!image) return;
    let live = true;
    let src: string | undefined;
    const load = () => {
      photoOf(fetch, { url, image })
        .then((blob) => {
          if (!live) return;
          src = rasterBlobUrl(blob);
          setPhoto({ image, state: { src } });
        })
        .catch(() => live && setPhoto({ image, state: "failed" }));
    };
    const observer =
      box.current && typeof IntersectionObserver !== "undefined"
        ? new IntersectionObserver(
            (entries) => {
              if (!entries.some((entry) => entry.isIntersecting)) return;
              observer?.disconnect();
              load();
            },
            { rootMargin: "400px" },
          )
        : undefined;
    if (observer) observer.observe(box.current as Element);
    else load();
    return () => {
      live = false;
      observer?.disconnect();
      if (src) URL.revokeObjectURL(src);
    };
  }, [fetch, url, image, box]);
  if (!image) return "none";
  return photo?.image === image ? photo.state : "loading";
}
