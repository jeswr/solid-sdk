// AUTHORED-BY Claude Opus 5.6
"use client";
import { mapLinks } from "@jeswr/solid-places";
import { isNativeApp } from "@jeswr/suite-native";
import { Button, EmptyState, LoadingSkeleton } from "@jeswr/suite-ui";
import { ArrowUpRight, MapPin } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useMemo, useState } from "react";
import { AppHeading } from "@/shell/app-frame";
import { collectionPhotos, countItems, dateRange } from "../lib/data/collections";
import type { LibraryPhoto } from "../lib/data/library";
import type { PhotoPlace } from "../lib/geo/places";
import { usePhotos } from "../state/photos-context";
import { usePlaceNames } from "../state/places";
import { PhotoCollection } from "./collections";
import { LibraryState } from "./library-state";
import { PhotoImage } from "./photo-image";
import { placeHref } from "./place-href";

export function PlacesScreen() {
  const { photos, albums, favourites, session } = usePhotos();
  const { status, places } = usePlaceNames(session, photos);
  const key = useSearchParams().get("place");
  const groups = useMemo(() => {
    const found = new Map<string, { place: PhotoPlace; photos: LibraryPhoto[] }>();
    for (const photo of photos) {
      const place = places.get(photo.ref);
      if (!place) continue;
      const group = found.get(place.key);
      if (group) group.photos.push(photo);
      else found.set(place.key, { place, photos: [photo] });
    }
    return [...found.values()].sort((a, b) => b.photos.length - a.photos.length);
  }, [photos, places]);
  const chosen = key ? groups.find(({ place }) => place.key === key) : undefined;
  if (key && (chosen || status === "ready")) {
    const from = placeHref(key);
    const found = collectionPhotos(photos, albums, favourites, from, places);
    return (
      <PhotoCollection
        photos={found}
        from={from}
        title={chosen?.place.name ?? "Place not found"}
        meta={
          <p className="pho-meta">
            {[chosen?.place.detail, countItems(found), dateRange(found)]
              .filter(Boolean)
              .join(" · ")}
          </p>
        }
        before={chosen && <PlaceMap key={key} name={chosen.place.name} photos={found} />}
        empty={
          <EmptyState
            icon={<MapPin size={24} />}
            title="No photos here"
            primaryAction={
              <Button asChild>
                <Link href="/photos/places">Go to Places</Link>
              </Button>
            }
          />
        }
      />
    );
  }
  return (
    <div className="pho-page">
      <header className="pho-page-header">
        <div className="pho-header-text">
          <AppHeading>Places</AppHeading>
        </div>
      </header>
      <LibraryState>
        {status === "loading" ? (
          <LoadingSkeleton preset="grid" label="Finding places…" />
        ) : !groups.length ? (
          <EmptyState
            icon={<MapPin size={24} />}
            title="No places yet"
            body="Photos that keep their location are grouped here. Uploads remove it unless you turn that off in the Upload menu."
            primaryAction={
              <Button asChild>
                <Link href="/photos">Go to Photos</Link>
              </Button>
            }
          />
        ) : (
          <ul className="pho-albums">
            {groups.map(({ place, photos: items }) => {
              const cover = items[0] as LibraryPhoto;
              return (
                <li key={place.key}>
                  <Link href={placeHref(place.key)} className="pho-album-card">
                    <div className="pho-album-cover" aria-hidden="true">
                      <PhotoImage
                        url={
                          cover.thumbnailUrl ??
                          (cover.kind === "video" ? undefined : cover.contentUrl)
                        }
                        name=""
                      />
                    </div>
                    <h2>{place.name}</h2>
                    <p>{[place.detail, countItems(items)].filter(Boolean).join(" · ")}</p>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </LibraryState>
    </div>
  );
}
/** OpenStreetMap learns the coordinates, so it is asked only when the person says so. */
function PlaceMap({ name, photos }: { name: string; photos: readonly LibraryPhoto[] }) {
  const [shown, setShown] = useState(false);
  const points = photos.flatMap(({ exif }) => exif.location ?? []);
  if (!points.length) return null;
  const middle = (values: number[]) =>
    values.reduce((sum, value) => sum + value, 0) / values.length;
  const links = mapLinks(
    middle(points.map(({ lat }) => lat)),
    middle(points.map(({ long }) => long)),
  );
  return (
    <div className="pho-map">
      {shown && (
        <iframe
          title={`Map of ${name}`}
          src={links.embed}
          referrerPolicy="no-referrer"
          sandbox="allow-scripts allow-same-origin"
          loading="lazy"
        />
      )}
      <div>
        {!isNativeApp() && (
          <Button
            variant="outline"
            size="sm"
            aria-pressed={shown}
            aria-describedby="pho-map-notice"
            onClick={() => setShown(!shown)}
          >
            <MapPin size={16} />
            {shown ? "Hide map" : "Show map"}
          </Button>
        )}
        <a href={links.open} target="_blank" rel="noopener noreferrer">
          Open in OpenStreetMap <ArrowUpRight size={14} aria-hidden="true" />
        </a>
        <p id="pho-map-notice">OpenStreetMap then sees where these photos were taken.</p>
      </div>
    </div>
  );
}
