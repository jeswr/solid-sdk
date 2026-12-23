// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
"use client";
import { Button, formatBytes, Input, TagInput, Textarea } from "@jeswr/suite-ui";
import { ArrowUpRight, Calendar, Camera, FileImage, MapPin, Pencil } from "lucide-react";
import Link from "next/link";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { encodeRef } from "@/lib/refs";
import type { LibraryPhoto } from "../lib/data/library";
import { toOpenStreetMapUrl } from "../lib/geo/coordinates";
import { dateLabels, takenAt } from "../lib/library/dates";
import { usePhotos } from "../state/photos-context";
import { usePlaceNames } from "../state/places";
import { usePhotoUrl } from "./photo-image";
import { placeHref } from "./place-href";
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
  const labels = useMemo(() => dateLabels(), []);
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
  const { editPhoto } = usePhotos();
  const [text, setText] = useState(photo.description ?? "");
  const saved = useRef(photo.description ?? "");
  const latest = useRef({ text, photo, editPhoto });
  latest.current = { text, photo, editPhoto };
  const save = useRef(() => {
    const { text: current, photo: item, editPhoto: edit } = latest.current;
    const next = current.trim();
    if (next === saved.current) return;
    const before = saved.current;
    saved.current = next;
    void edit(item, { description: next }).then((ok) => {
      if (!ok) saved.current = before;
    });
  });
  useEffect(() => {
    const flush = save.current;
    return flush;
  }, []);
  return (
    <Textarea
      className="pho-caption"
      aria-label="Caption"
      placeholder="Add a caption"
      rows={2}
      maxLength={2000}
      value={text}
      onChange={(event) => setText(event.target.value)}
      onBlur={() => save.current()}
      onKeyDown={(event) => {
        if (event.key === "Enter" && !event.shiftKey) {
          event.preventDefault();
          event.currentTarget.blur();
        }
      }}
    />
  );
}
function DateTaken({ photo }: { photo: LibraryPhoto }) {
  const { editPhoto } = usePhotos();
  const labels = useMemo(() => dateLabels(), []);
  const taken = takenAt(photo);
  const [value, setValue] = useState<string>();
  if (value === undefined)
    return (
      <div className="pho-date">
        <p>{taken ? labels.moment(taken) : "No date"}</p>
        <Button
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
      onSubmit={(event) => {
        event.preventDefault();
        if (!value) return;
        void editPhoto(photo, {
          exif: { ...photo.exif, dateTimeOriginal: `${value.slice(0, 16)}:00.000Z` },
        }).then((ok) => ok && setValue(undefined));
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
        <Button type="button" variant="ghost" size="sm" onClick={() => setValue(undefined)}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
export function PhotoInfo({ photo }: { photo: LibraryPhoto }) {
  const state = usePhotos();
  const [tag, setTag] = useState("");
  const options = useMemo(
    () =>
      [...new Set(state.photos.flatMap(({ keywords }) => keywords))].map((value) => ({
        id: value,
        label: value,
      })),
    [state.photos],
  );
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
          <TagInput
            label="Keywords"
            value={photo.keywords}
            options={options}
            disabled={!editable}
            onChange={(keywords) => {
              void state.editPhoto(photo, { keywords });
            }}
          />
          {editable && (
            <form
              className="pho-add-keyword"
              onSubmit={(event) => {
                event.preventDefault();
                const keyword = tag.trim();
                if (!keyword) return;
                void state.editPhoto(photo, { keywords: [...photo.keywords, keyword] });
                setTag("");
              }}
            >
              <Input
                aria-label="New keyword"
                placeholder="New keyword"
                value={tag}
                onChange={(event) => setTag(event.target.value)}
              />
              <Button type="submit" variant="outline" disabled={!tag.trim()}>
                Add
              </Button>
            </form>
          )}
        </section>
      )}
      {photo.source === "google-photos" && (
        <p className="pho-meta">Details of imported photos can't be changed here.</p>
      )}
    </>
  );
}
