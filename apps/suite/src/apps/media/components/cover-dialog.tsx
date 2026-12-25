// AUTHORED-BY Claude Opus 5.6
"use client";
import { type MediaRecord, mediaUrl } from "@jeswr/solid-media-log";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  LoadingSkeleton,
} from "@jeswr/suite-ui";
import { Images, Upload } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { listLibrary } from "@/apps/photos/lib/data/library";
import { photoDataStorage } from "@/apps/photos/lib/data/storage";
import type { PodSession } from "@/lib/session/pod-session";
import { useMediaApp } from "../state/media-context";
import { podImage, useLocalImage, useNear } from "./cover";
import { coverPicture } from "./cover-image";
import { Field, formReader, saveError } from "./fields";
import { useLeaving } from "./leaving";

interface Choice {
  id: string;
  name: string;
  picture: string;
  thumbnail: string;
}
/** The newest pictures in Photos, read only. */
async function newestPhotos(session: PodSession): Promise<Choice[]> {
  // This client never writes, and refuses if it is ever asked to.
  const photos = photoDataStorage(session.fetch, session.storageUrl, {
    verifyDestination: async () => false,
  });
  const { items } = await listLibrary(photos);
  return items
    .filter((photo) => photo.kind !== "video" && photo.contentUrl.startsWith(session.storageUrl))
    .slice(0, 60)
    .map((photo) => ({
      id: photo.ref,
      name: photo.name || "Untitled photo",
      picture: photo.contentUrl,
      thumbnail: photo.thumbnailUrl ?? photo.contentUrl,
    }));
}
function PhotoChoice({
  choice,
  disabled,
  onChoose,
}: {
  choice: Choice;
  disabled: boolean;
  onChoose: () => void;
}) {
  const { files } = useMediaApp();
  const [ref, near] = useNear<HTMLButtonElement>();
  const { src } = useLocalImage(near ? choice.thumbnail : undefined, podImage(files));
  return (
    <button ref={ref} type="button" disabled={disabled} aria-label={choice.name} onClick={onChoose}>
      {/* biome-ignore lint/performance/noImgElement: local object URL */}
      {src && <img src={src} alt="" />}
    </button>
  );
}
/** Choose a picture for an item: a file, one from Photos, or an address. */
export function CoverDialog({
  record,
  session,
  onClose,
}: {
  record: MediaRecord;
  session: PodSession;
  onClose: () => void;
}) {
  const { coverNeeded, files, change, offline, storageUrl, allowCover } = useMediaApp();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [canStore, setCanStore] = useState(true);
  const [photos, setPhotos] = useState<Choice[] | "loading" | "failed">();
  const previous = record.data.cover;
  const [typed, setTyped] = useState(false);
  const { onOpenChange, question } = useLeaving({ entered: typed, saving: busy, onClose });
  useEffect(() => {
    void files().then(
      (opened) => setCanStore(opened.canStore),
      () => setCanStore(false),
    );
  }, [files]);
  const save = async (cover: () => Promise<string | undefined>) => {
    setBusy(true);
    setError("");
    try {
      const next = await cover();
      await change(record, { cover: next });
      // Nothing shows the old picture any more, unless another item needs it.
      if (previous && previous !== next && !coverNeeded(previous, record.id))
        void files()
          .then((opened) => opened.removeCover(previous))
          .catch(() => {});
      onClose();
    } catch (cause) {
      setError(saveError(cause));
      setBusy(false);
    }
  };
  const store = (read: () => Promise<Blob>) =>
    save(async () => (await files()).saveCover(await coverPicture(await read())));
  const ready = canStore && !busy && !offline;
  /** The first picture among what was pasted or dropped. */
  const take = (data: DataTransfer | null) => {
    const picture = [...(data?.files ?? [])].find(({ type }) => type.startsWith("image/"));
    if (picture) void store(async () => picture);
    return !!picture;
  };
  const pasted = useRef<(event: ClipboardEvent) => void>(undefined);
  pasted.current = (event) => {
    if (ready && take(event.clipboardData)) event.preventDefault();
  };
  useEffect(() => {
    const listen = (event: ClipboardEvent) => pasted.current?.(event);
    document.addEventListener("paste", listen);
    return () => document.removeEventListener("paste", listen);
  }, []);
  return (
    <Dialog open backLayer onOpenChange={onOpenChange}>
      <DialogContent
        className="media-dialog"
        onDragOver={(event) => {
          if (event.dataTransfer.types.includes("Files")) event.preventDefault();
        }}
        onDrop={(event) => {
          // Without this the browser would leave the page to show the picture.
          event.preventDefault();
          if (ready && !take(event.dataTransfer))
            setError("That isn't a picture that can be used here.");
        }}
      >
        <DialogHeader>
          <DialogTitle>Cover</DialogTitle>
          <DialogDescription>
            {canStore
              ? "A small copy is kept in your pod, where only you can see it."
              : "This storage can't keep a copy of a picture. You can still use a picture's address."}
          </DialogDescription>
        </DialogHeader>
        {canStore && (
          <div className="media-actions">
            <input
              ref={input}
              type="file"
              className="sr-only"
              tabIndex={-1}
              aria-label="Picture file"
              accept="image/jpeg,image/png,image/webp,image/gif,image/avif"
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = "";
                if (file) void store(async () => file);
              }}
            />
            <Button disabled={busy || offline} onClick={() => input.current?.click()}>
              <Upload size={16} aria-hidden="true" />
              Upload a picture
            </Button>
            {!photos && (
              <Button
                variant="outline"
                disabled={busy || offline}
                onClick={() => {
                  setPhotos("loading");
                  newestPhotos(session).then(setPhotos, () => setPhotos("failed"));
                }}
              >
                <Images size={16} aria-hidden="true" />
                Choose from Photos
              </Button>
            )}
          </div>
        )}
        {canStore && (
          <p className="media-small media-paste-hint">
            You can also copy a picture anywhere and paste it here, or drop a file.
          </p>
        )}
        {photos === "loading" && <LoadingSkeleton preset="grid" label="Loading your photos" />}
        {photos === "failed" && (
          <p role="alert">Couldn't open your photos. Close this and try again.</p>
        )}
        {Array.isArray(photos) &&
          (photos.length ? (
            <fieldset className="media-photo-choices">
              <legend className="sr-only">Newest photos</legend>
              {photos.map((choice) => (
                <PhotoChoice
                  key={choice.id}
                  choice={choice}
                  disabled={busy}
                  onChoose={() => void store(async () => (await files()).readImage(choice.picture))}
                />
              ))}
            </fieldset>
          ) : (
            <p>There are no pictures in Photos yet.</p>
          ))}
        <details className="media-more-fields">
          <summary>Use an address</summary>
          <form
            className="media-form"
            onInput={(event) => setTyped(!!formReader(event.currentTarget).text("address"))}
            onSubmit={(event) => {
              event.preventDefault();
              const address = formReader(event.currentTarget).text("address");
              if (!address || !mediaUrl(address)) {
                setError("Enter a full address that starts with https://");
                return;
              }
              // Pasting an address here is asking for its picture.
              if (!address.startsWith(storageUrl)) allowCover(address);
              void save(async () => address);
            }}
          >
            <Field
              label="Picture address"
              name="address"
              type="url"
              required
              placeholder="https://"
              defaultValue={previous && !previous.includes("/media/covers/") ? previous : undefined}
              hint="A picture in your Drive, or on another site. That site will see that you looked at it."
            />
            <div className="media-dialog-actions">
              <Button type="submit" variant="outline" disabled={busy || offline}>
                Use this address
              </Button>
            </div>
          </form>
        </details>
        {error && (
          <p role="alert" className="media-form-error">
            {error}
          </p>
        )}
        {busy && <p role="status">Saving the cover…</p>}
        {previous && (
          <Button
            variant="ghost"
            disabled={busy || offline}
            onClick={() => void save(async () => undefined)}
          >
            Remove this cover
          </Button>
        )}
        {question}
      </DialogContent>
    </Dialog>
  );
}
