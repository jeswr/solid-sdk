// AUTHORED-BY Codex (GPT-6.1 Sol)
import type { Photo } from "@jeswr/solid-photos";
import { dayOf, takenAt } from "../library/dates.js";

/** The day on the calendar where the photo was taken; the photo's stored date never changes. */
export function dayKey(photo: Photo): string {
  return dayOf(photo);
}
export function monthKey(photo: Photo): string {
  return dayKey(photo).slice(0, 7);
}

export function groupPhotos<T extends Photo>(
  photos: readonly T[],
  by: "day" | "month",
): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  const keyOf = by === "day" ? dayKey : monthKey;
  const sorted = photos
    .map((photo) => ({ photo, taken: takenAt(photo) ?? "" }))
    .sort(
      (a, b) =>
        (a.taken < b.taken ? 1 : a.taken > b.taken ? -1 : 0) ||
        // Photos of one second, like an upload of several: the last one added comes first.
        (b.photo.created ?? "").localeCompare(a.photo.created ?? "") ||
        a.photo.contentUrl.localeCompare(b.photo.contentUrl),
    );
  for (const { photo } of sorted) {
    const key = keyOf(photo);
    const group = groups.get(key) ?? [];
    group.push(photo);
    groups.set(key, group);
  }
  return groups;
}

/** Value for the later photos.favourites preference. No RDF or persistence. */
export function setFavourite(
  favourites: readonly string[],
  ref: string,
  enabled: boolean,
): string[] {
  const next = new Set(favourites);
  if (enabled) next.add(ref);
  else next.delete(ref);
  return [...next];
}
