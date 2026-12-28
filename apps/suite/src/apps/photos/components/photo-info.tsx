// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
"use client";
import { Button, formatBytes, Input, Textarea, toast } from "@jeswr/suite-ui";
import { ArrowUpRight, Calendar, Camera, FileImage, MapPin, Pencil, X } from "lucide-react";
import Link from "next/link";
import {
  type ReactNode,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { encodeRef } from "@/lib/refs";
import type { LibraryPhoto } from "../lib/data/library";
import { toOpenStreetMapUrl } from "../lib/geo/coordinates";
import { takenAt } from "../lib/library/dates";
import {
  captionDraft,
  captionKey,
  saveCaption,
  subscribeCaptions,
  typeCaption,
} from "../state/caption-drafts";
import { usePhotos } from "../state/photos-context";
import { usePlaceNames } from "../state/places";
import { usePhotoUrl } from "./photo-image";
import { placeHref } from "./place-href";
import { useDateLabels } from "./use-date-labels";
import { videoDuration } from "./video-badge";

function shutter(seconds: number) {
  return seconds >= 0.3 ? `${Number(seconds.toFixed(1))} s` : `1/${Math.round(1 / seconds)} s`;
}
/** "FUJIFILM X-T5", without the maker twice when the model already says it. */
export function cameraName({ make, model }: { make?: string; model?: string }) {
  if (!make || !model) return make ?? model;
  return model.toLowerCase().startsWith(make.split(" ")[0]?.toLowerCase() ?? make)
    ? model
    : `${make} ${model}`;
}
function Row({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return (
    <li>
      {icon}
      <div>{children}</div>
    </li>
  );
}
/** What is known about a photo. Something that isn't known has no row. */
export function PhotoFacts({ photo, date }: { photo: LibraryPhoto; date?: ReactNode }) {
  const { session, photos } = usePhotos();
  const { exif } = photo;
  const only = useMemo(() => [photo], [photo]);
  const { places } = usePlaceNames(session, only);
  const place = places.get(photo.ref);
  const mine = photos.some(({ ref }) => ref === photo.ref);
  const file = usePhotoUrl(photo.kind === "video" ? undefined : photo.contentUrl);
  const labels = useDateLabels();
  const taken = takenAt(photo);
  const swapped = (exif.orientation ?? 1) >= 5;
  const [width, height] = swapped
    ? [exif.pixelHeight, exif.pixelWidth]
    : [exif.pixelWidth, exif.pixelHeight];
  const camera = cameraName(exif);
  const settings = [
    exif.fNumber && `ƒ/${exif.fNumber}`,
    exif.exposureTimeSec && shutter(exif.exposureTimeSec),
    exif.focalLengthMm && `${exif.focalLengthMm} mm`,
    exif.iso && `ISO ${exif.iso}`,
  ].filter(Boolean);
  const details = [
    photo.kind === "video" &&
      photo.durationSeconds !== undefined &&
      videoDuration(photo.durationSeconds),
    width && height && `${width} × ${height}`,
    file.size && formatBytes(file.size),
  ].filter(Boolean);
  return (
    <ul className="pho-facts">
      {(date ?? taken) && (
        <Row icon={<Calendar size={18} aria-hidden="true" />}>
          {date ?? <p>{labels.moment(taken as string)}</p>}
        </Row>
      )}
      {(camera || settings.length > 0) && (
        <Row icon={<Camera size={18} aria-hidden="true" />}>
          {camera && <p>{camera}</p>}
          {exif.lensModel && <small>{exif.lensModel}</small>}
          {settings.length > 0 && <small>{settings.join(" · ")}</small>}
        </Row>
      )}
      <Row icon={<FileImage size={18} aria-hidden="true" />}>
        <p>{photo.name}</p>
        {details.length > 0 && <small>{details.join(" · ")}</small>}
        {photo.source === "google-photos" && <small>From Google Photos</small>}
      </Row>
      {exif.location && (
        <Row icon={<MapPin size={18} aria-hidden="true" />}>
          <p>
            {place && (mine ? <Link href={placeHref(place.key)}>{place.name}</Link> : place.name)}
            {place?.detail && <small>{place.detail}</small>}
          </p>
          <small>
            <a
              href={toOpenStreetMapUrl({
                latitude: exif.location.lat,
                longitude: exif.location.long,
              })}
              target="_blank"
              rel="noopener noreferrer"
              title="OpenStreetMap then sees where this was taken"
            >
              {exif.location.lat.toFixed(4)}, {exif.location.long.toFixed(4)} on OpenStreetMap{" "}
              <ArrowUpRight size={12} aria-hidden="true" />
            </a>
          </small>
        </Row>
      )}
    </ul>
  );
}
/** The caption saves itself when the person leaves it, closes the viewer or moves on. */
function Caption({ photo }: { photo: LibraryPhoto }) {
  const { session, editPhoto } = usePhotos();
  const key = captionKey(session.webId, photo.ref);
  const read = () => captionDraft(key);
  const draft = useSyncExternalStore(subscribeCaptions, read, read);
  const shown = useRef(true);
  const save = async () => {
    const ok = await saveCaption(key, photo.description ?? "", (description) =>
      editPhoto(photo, { description }),
    );
    if (!ok && !shown.current)
      toast.error(`The caption of “${photo.name}” isn't saved. It is still in its information.`);
  };
  const latest = useRef(save);
  latest.current = save;
  useEffect(() => {
    shown.current = true;
    return () => {
      shown.current = false;
      void latest.current();
    };
  }, []);
  return (
    <>
      <Textarea
        className="pho-caption"
        aria-label="Caption"
        placeholder="Add a caption"
        rows={2}
        maxLength={2000}
        value={draft?.text ?? photo.description ?? ""}
        onChange={(event) => typeCaption(key, event.target.value)}
        onBlur={() => void save()}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !event.shiftKey) {
            event.preventDefault();
            event.currentTarget.blur();
          }
        }}
      />
      {draft?.state === "failed" && (
        <div role="alert" className="pho-unsaved">
          <p>Couldn't save the caption. It is still here.</p>
          <Button size="sm" variant="outline" onClick={() => void save()}>
            Try again
          </Button>
        </div>
      )}
    </>
  );
}
function DateTaken({ photo }: { photo: LibraryPhoto }) {
  const { editPhoto } = usePhotos();
  const labels = useDateLabels();
  const taken = takenAt(photo);
  const [value, setValue] = useState<string>();
  const change = useRef<HTMLButtonElement>(null);
  const leave = () => {
    setValue(undefined);
    // The field goes, so the focus returns to the button that opened it.
    requestAnimationFrame(() => change.current?.focus());
  };
  if (value === undefined)
    return (
      <div className="pho-date">
        <p>{taken ? labels.moment(taken) : "No date"}</p>
        <Button
          ref={change}
          variant="ghost"
          size="sm"
          aria-label="Change date"
          onClick={() => setValue(taken?.slice(0, 16) ?? "")}
        >
          <Pencil size={14} aria-hidden="true" />
        </Button>
      </div>
    );
  return (
    <form
      className="pho-date"
      data-own-escape
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.stopPropagation();
        leave();
      }}
      onSubmit={(event) => {
        event.preventDefault();
        if (!value) return;
        void editPhoto(photo, {
          exif: { ...photo.exif, dateTimeOriginal: `${value.slice(0, 16)}:00.000Z` },
        }).then((ok) => ok && leave());
      }}
    >
      <Input
        type="datetime-local"
        aria-label="Date and time taken"
        value={value}
        required
        autoFocus
        onChange={(event) => setValue(event.target.value)}
      />
      <div>
        <Button type="submit" size="sm" disabled={!value}>
          Save
        </Button>
        <Button type="button" variant="ghost" size="sm" onClick={leave}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
function Keywords({ photo, editable }: { photo: LibraryPhoto; editable: boolean }) {
  const { photos, editPhoto } = usePhotos();
  const id = useId();
  const [value, setValue] = useState("");
  const used = useMemo(
    () => [...new Set(photos.flatMap(({ keywords }) => keywords))].sort(),
    [photos],
  );
  const add = () => {
    const words = value.split(",").flatMap((word) => word.trim() || []);
    if (words.length)
      void editPhoto(photo, { keywords: [...photo.keywords, ...words] }).then((ok) => {
        // What couldn't be saved is offered again, unless another keyword is being typed.
        if (!ok) setValue((typed) => typed || value);
      });
    setValue("");
  };
  return (
    <>
      {photo.keywords.length > 0 && (
        <ul className="pho-chips pho-keywords">
          {photo.keywords.map((keyword) => (
            <li key={keyword}>
              {keyword}
              {editable && (
                <button
                  type="button"
                  aria-label={`Remove ${keyword}`}
                  onClick={() => {
                    void editPhoto(photo, {
                      keywords: photo.keywords.filter((item) => item !== keyword),
                    });
                  }}
                >
                  <X size={14} aria-hidden="true" />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {editable && (
        <form
          className="pho-add-keyword"
          onSubmit={(event) => {
            event.preventDefault();
            add();
          }}
        >
          <Input
            aria-label="New keyword"
            placeholder="Add a keyword"
            list={id}
            value={value}
            enterKeyHint="done"
            onChange={(event) => setValue(event.target.value)}
          />
          <datalist id={id}>
            {used
              .filter((word) => !photo.keywords.includes(word))
              .map((word) => (
                <option key={word} value={word} />
              ))}
          </datalist>
          {value.trim() && (
            <Button type="submit" variant="outline">
              Add
            </Button>
          )}
        </form>
      )}
    </>
  );
}
export function PhotoInfo({ photo }: { photo: LibraryPhoto }) {
  const state = usePhotos();
  const albums = state.albums.filter((album) => album.members.includes(photo.ref));
  const editable = !photo.readOnly;
  return (
    <>
      {editable ? <Caption photo={photo} /> : photo.description && <p>{photo.description}</p>}
      <PhotoFacts photo={photo} {...(editable ? { date: <DateTaken photo={photo} /> } : {})} />
      {albums.length > 0 && (
        <section aria-label="Albums">
          <h3>Albums</h3>
          <ul className="pho-chips">
            {albums.map((album) => (
              <li key={album.url}>
                <Link href={`/photos/a/${encodeRef(album.url)}`}>{album.name}</Link>
              </li>
            ))}
          </ul>
        </section>
      )}
      {(editable || photo.keywords.length > 0) && (
        <section aria-label="Keywords">
          <h3>Keywords</h3>
          <Keywords photo={photo} editable={editable} />
        </section>
      )}
      {photo.source === "google-photos" && (
        <p className="pho-meta">Details of imported photos can't be changed here.</p>
      )}
    </>
  );
}
