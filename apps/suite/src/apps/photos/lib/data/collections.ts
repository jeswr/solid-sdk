// AUTHORED-BY Claude Opus 5.6
import { decodeRef } from "@/lib/refs";
import { normalizePathname } from "@/lib/route-params";
import type { PlaceMap } from "../../state/places";
import { dateLabels, dayOf, UNDATED } from "../library/dates";
import type { StoredAlbum } from "./albums";
import type { LibraryPhoto } from "./library";
import { searchPhotos } from "./search";

/** The photos of an album, in its order. A photo that is gone from the library is left out. */
export function albumPhotos(album: StoredAlbum, photos: readonly LibraryPhoto[]): LibraryPhoto[] {
  const known = new Map(photos.map((photo) => [photo.ref, photo]));
  return album.members.flatMap((ref) => known.get(ref) ?? []);
}
/** What the collection at an address holds, for its page and for browsing in the viewer. */
export function collectionPhotos(
  photos: LibraryPhoto[],
  albums: StoredAlbum[],
  favourites: string[],
  from: string,
  places?: PlaceMap,
): LibraryPhoto[] {
  const url = new URL(from, "https://suite.invalid");
  const pathname = normalizePathname(url.pathname);
  if (pathname === "/photos/favourites") {
    const marked = new Set(favourites);
    return photos.filter((photo) => marked.has(photo.ref));
  }
  if (pathname === "/photos/search")
    return searchPhotos(photos, albums, url.searchParams.get("q") ?? "", {
      favourites,
      ...(places ? { places } : {}),
    });
  if (pathname === "/photos/places") {
    const key = url.searchParams.get("place");
    return photos.filter((photo) => places?.get(photo.ref)?.key === key);
  }
  if (pathname.startsWith("/photos/a/")) {
    try {
      const wanted = decodeRef(pathname.slice("/photos/a/".length));
      const album = albums.find((item) => item.url === wanted);
      return album ? albumPhotos(album, photos) : [];
    } catch {
      return [];
    }
  }
  return photos;
}
/** Whether a collection's photos depend on the names of places. */
export function needsPlaces(from: string): boolean {
  return from.startsWith("/photos/search") || from.startsWith("/photos/places");
}
/** A collection address that the viewer may return to; anything else becomes the timeline. */
export function safeFrom(value: string | null): string {
  return value &&
    (/^\/photos(?:\/favourites)?$/.test(value) ||
      /^\/photos\/(?:search|places)\?/.test(value) ||
      /^\/photos\/a\/[A-Za-z0-9_-]+$/.test(value))
    ? value
    : "/photos";
}
/** "4 – 6 Dec 2026": the days that some photos were taken. */
export function dateRange(photos: readonly LibraryPhoto[]): string | undefined {
  let newest = "";
  let oldest = "~";
  for (const photo of photos) {
    const day = dayOf(photo);
    if (day === UNDATED) continue;
    if (day > newest) newest = day;
    if (day < oldest) oldest = day;
  }
  return newest ? dateLabels().range(newest, oldest) : undefined;
}
export function countItems(photos: readonly LibraryPhoto[]): string {
  const videos = photos.filter(({ kind }) => kind === "video").length;
  const parts = [
    [photos.length - videos, "photo"],
    [videos, "video"],
  ] as const;
  return (
    parts
      .filter(([count]) => count)
      .map(([count, noun]) => `${count} ${noun}${count === 1 ? "" : "s"}`)
      .join(", ") || "No photos"
  );
}
/** Albums with the newest photos first; an empty one by when it was made. */
export function recentAlbums(albums: readonly StoredAlbum[], photos: readonly LibraryPhoto[]) {
  const days = new Map(photos.map((photo) => [photo.ref, dayOf(photo)]));
  const latest = (album: StoredAlbum) =>
    album.members.reduce(
      (newest, ref) => {
        const day = days.get(ref);
        return day && day !== UNDATED && day > newest ? day : newest;
      },
      album.members.length ? "" : (album.dateCreated?.slice(0, 10) ?? ""),
    );
  return albums
    .map((album) => ({ album, latest: latest(album) }))
    .sort((a, b) => b.latest.localeCompare(a.latest) || a.album.name.localeCompare(b.album.name))
    .map(({ album }) => album);
}
