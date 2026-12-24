// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Codex GPT-6

import { buildPhoto, type Photo } from "@jeswr/solid-photos";
import { isomorphic } from "rdf-isomorphic";
import { groupPhotos, PhotoIoError, type PhotoStorage } from "../model";
import type { googlePhotosStorage } from "./google-photos";
import { type KnownLibrary, stampOf } from "./library-copy";
import { confirmedRevisions } from "./revisions";
import { childEntries, collect, requireEtag } from "./shared";

export interface LibraryPhoto extends Photo {
  url: string;
  ref: string;
  etag: string | null;
  readOnly: boolean;
  source?: "google-photos";
}
export function dayGroups(photos: readonly LibraryPhoto[]) {
  return [...groupPhotos(photos, "day")].map(([key, items]) => ({ key, photos: items }));
}
/** Newest day first, as the library shows them. */
export const orderLibrary = (photos: readonly LibraryPhoto[]): LibraryPhoto[] =>
  dayGroups(photos).flatMap((group) => group.photos);
/** The photos of one document. */
export async function loadLibraryPhotos(io: PhotoStorage, url: string): Promise<LibraryPhoto[]> {
  const { photos, etag } = await io.loadPhotos(url);
  return photos.map(({ subject, photo }) => ({
    ...photo,
    url,
    ref: subject,
    etag,
    readOnly: photos.length !== 1 || subject !== `${url}#it`,
  }));
}
/** `known`: what was read before, which this brings up to date. */
export async function listLibrary(
  io: PhotoStorage & { googlePhotos?: ReturnType<typeof googlePhotosStorage> },
  known: KnownLibrary = new Map(),
) {
  // Read beside the user's own photos; a failure is raised below, after theirs.
  const importing = io.googlePhotos?.listPhotos();
  importing?.catch(() => {});
  const entries = await childEntries(io, "items/");
  const now = Date.now();
  const stamps = new Map(entries.map((entry) => [entry.url, stampOf(entry, now)]));
  const result = await collect(
    entries.map(({ url }) => url),
    async (url) => {
      const stamp = stamps.get(url);
      const before = known.get(url);
      if (before && before.stamp === stamp) return [...before.photos];
      known.delete(url);
      const photos = await loadLibraryPhotos(io, url);
      if (stamp) known.set(url, { stamp, photos });
      return photos;
    },
  );
  for (const url of known.keys()) if (!stamps.has(url)) known.delete(url);
  const imported = await importing;
  if (imported) {
    result.items.push(...imported.items);
    result.failures.push(...imported.failures);
  }
  const groups = dayGroups(result.items);
  return { ...result, items: groups.flatMap((group) => group.photos), groups };
}
/** What a person can change about a photo in the library. */
export type PhotoChanges = Partial<Pick<Photo, "description" | "keywords" | "exif">>;
export function changePhoto<T extends Photo>(photo: T, changes: PhotoChanges): T {
  const { description, keywords } = { ...photo, ...changes };
  const next = { ...photo, ...changes, keywords: [...new Set(keywords)] };
  const caption = description?.trim();
  if (caption) next.description = caption;
  else delete next.description;
  return next;
}
export async function savePhotoChanges(
  io: PhotoStorage,
  photo: LibraryPhoto,
  changes: PhotoChanges,
) {
  if (photo.readOnly || photo.ref !== `${photo.url}#it`)
    throw new TypeError("Imported multi-photo documents are read-only");
  return io.savePhoto(photo.url, changePhoto(photo, changes), { etag: requireEtag(photo.etag) });
}
/** Follow only this client's successful revisions; external changes still fail If-Match. */
export function createPhotoWriter(io: PhotoStorage) {
  const revisions = confirmedRevisions<LibraryPhoto>();
  return async (photo: LibraryPhoto, changes: PhotoChanges): Promise<LibraryPhoto> => {
    const source = revisions.latest(photo);
    const changed = changePhoto(source, changes);
    const result = await savePhotoChanges(io, source, changes);
    let etag = result.etag;
    if (!etag) {
      const loaded = await io.loadPhoto(photo.url);
      if (
        !loaded.photo ||
        !isomorphic([...buildPhoto(photo.url, changed)], [...buildPhoto(photo.url, loaded.photo)])
      )
        throw new PhotoIoError(photo.url, 412);
      etag = loaded.etag;
    }
    return revisions.confirm(source, { ...changed, etag });
  };
}
