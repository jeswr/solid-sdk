// AUTHORED-BY Claude Opus 5.6
"use client";
import { type Invitation, MAX_COVER_BYTES } from "@jeswr/solid-events";
import { Button } from "@jeswr/suite-ui";
import { rasterBlobUrl } from "@jeswr/suite-ui/blob-url";
import { Camera, ImagePlus, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { shrinkPicture } from "@/apps/recipes/components/shrink-picture";
import { EventPhoto } from "./event-photo";

/** Choose or take a photo for an event, see it, change it or take it off. */
export function PhotoField({
  photo,
  kept,
  fetch,
  shared,
  onChange,
  onBusy,
}: {
  /** One chosen here, not saved yet. */
  photo: Blob | undefined;
  /** The event whose own photo stays when none is chosen here. */
  kept: Pick<Invitation, "url" | "image"> | undefined;
  fetch: typeof globalThis.fetch;
  /** Guests can open the event, so a new photo is theirs to see as soon as it is saved. */
  shared: boolean;
  /** Undefined takes the photo off. */
  onChange(photo: Blob | undefined): void;
  /** While a photo is being made ready, saving would leave it out. */
  onBusy(busy: boolean): void;
}) {
  const [src, setSrc] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const latest = useRef<File>(undefined);
  const add = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!photo) return;
    const address = rasterBlobUrl(photo);
    setSrc(address);
    return () => {
      setSrc(undefined);
      URL.revokeObjectURL(address);
    };
  }, [photo]);
  const choose = async (input: HTMLInputElement) => {
    const file = input.files?.[0];
    // So that choosing the same file again, after taking it off, counts as a choice.
    input.value = "";
    if (!file) return;
    latest.current = file;
    setError("");
    setBusy(true);
    onBusy(true);
    try {
      const ready = await shrinkPicture(file);
      // Another one may have been chosen, or the photo taken off, meanwhile.
      if (latest.current !== file) return;
      if (ready.size > MAX_COVER_BYTES)
        throw new Error("That photo is too large. Try another one.");
      onChange(ready);
    } catch (reason) {
      if (latest.current === file) setError((reason as Error).message);
    } finally {
      if (latest.current === file) {
        setBusy(false);
        onBusy(false);
      }
    }
  };
  const some = !!photo || !!kept;
  return (
    <section className="ev-photo-field" aria-label="Photo">
      {photo
        ? src && (
            <div className="ev-photo ev-photo-preview">
              {/* biome-ignore lint/performance/noImgElement: a local blob that Next.js can't optimise */}
              <img src={src} alt="The event's new cover" />
            </div>
          )
        : kept && <EventPhoto event={kept} fetch={fetch} className="ev-photo-preview" />}
      <div className="ev-photo-buttons">
        <label className="ev-file">
          <input
            ref={add}
            type="file"
            accept="image/*"
            className="sr-only"
            onChange={(event) => void choose(event.currentTarget)}
          />
          <ImagePlus size={16} aria-hidden="true" />
          {busy ? "Adding the photo…" : some ? "Change photo" : "Add a photo"}
        </label>
        <label className="ev-file ev-camera">
          <input
            type="file"
            accept="image/*"
            capture="environment"
            className="sr-only"
            onChange={(event) => void choose(event.currentTarget)}
          />
          <Camera size={16} aria-hidden="true" />
          Take a photo
        </label>
        {some && !busy && (
          <Button
            type="button"
            variant="ghost"
            onClick={() => {
              onChange(undefined);
              // This button goes with the photo.
              add.current?.focus();
            }}
          >
            <X size={16} aria-hidden="true" />
            Remove photo
          </Button>
        )}
      </div>
      {error && (
        <p role="alert" className="ev-error">
          {error}
        </p>
      )}
      {shared && photo && (
        <p className="ev-muted" role="status">
          Your guests will see this photo once you save.
        </p>
      )}
    </section>
  );
}
