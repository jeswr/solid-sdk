// AUTHORED-BY Claude Opus 5.6
"use client";
import type { Invitation } from "@jeswr/solid-events";
import { useRef } from "react";
import { usePhoto } from "../state/covers";

/**
 * An event's own photo, from the folder that holds the event. Its host has already been asked for
 * the event itself, so showing it tells nobody anything new. Always beside the event's name, so
 * it is decoration to a screen reader. Nothing is shown where there is none, or it can't be read.
 */
export function EventPhoto({
  event,
  fetch,
  className,
}: {
  event: Pick<Invitation, "url" | "image">;
  fetch: typeof globalThis.fetch;
  className: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const photo = usePhoto(fetch, event, box);
  if (photo === "none" || photo === "failed") return null;
  return (
    <div ref={box} className={`ev-photo ${className}`}>
      {photo !== "loading" && (
        // biome-ignore lint/performance/noImgElement: a local blob that Next.js can't optimise
        <img src={photo.src} alt="" draggable={false} />
      )}
    </div>
  );
}
