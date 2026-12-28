// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Codex GPT-6

import {
  type Album,
  addMember,
  buildAlbum,
  removeMember,
  reorderMembers,
} from "@jeswr/solid-photos";
import { isomorphic } from "rdf-isomorphic";
import { PhotoIoError, type PhotoStorage } from "../model";
import { confirmedRevisions } from "./revisions";
import { children, collect, requireEtag, statusOf } from "./shared";

export interface StoredAlbum extends Album {
  url: string;
  etag: string | null;
}
/** Conditional creation never found a free address. No existing album was edited. */
export class AlbumAddressConflict extends PhotoIoError {}
export async function listAlbums(io: PhotoStorage) {
  return collect(await children(io, "albums/"), async (url) => {
    const { album, etag } = await io.loadAlbum(url);
    return album ? [{ ...album, url, etag }] : [];
  });
}
export async function createAlbum(
  io: PhotoStorage,
  name: string,
  now: string,
  members: readonly string[] = [],
): Promise<StoredAlbum> {
  name = name.trim();
  if (!name) throw new TypeError("Give the album a name");
  const slug =
    name
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 64) || "album";
  await io.ensureContainers(["", "albums/"]);
  for (let suffix = 1; ; suffix++) {
    // A server can reject every conditional create. After the usual numbered
    // names, try one fresh address and return the refusal to the dialog.
    const last = suffix === 8;
    const ending = last ? `-${crypto.randomUUID()}` : suffix === 1 ? "" : `-${suffix}`;
    const url = `${io.root}albums/${slug}${ending}.ttl`;
    const album: Album = { name, dateCreated: now, members: [...new Set(members)] };
    try {
      const { etag } = await io.saveAlbum(url, album, { create: true });
      return { ...album, url, etag };
    } catch (error) {
      if (statusOf(error) !== 412) throw error;
      if (last) throw new AlbumAddressConflict(url, 412);
    }
  }
}
export async function saveAlbum(io: PhotoStorage, album: StoredAlbum) {
  if (!album.name.trim()) throw new TypeError("Give the album a name");
  return io.saveAlbum(album.url, album, { etag: requireEtag(album.etag) });
}
export async function deleteAlbum(io: PhotoStorage, album: StoredAlbum) {
  await io.remove(album.url, requireEtag(album.etag));
}
/** Shared by all queued album edits and deletions for one client session. */
export function createAlbumWriter(io: PhotoStorage) {
  const revisions = confirmedRevisions<StoredAlbum>();
  return {
    async edit(url: string, transform: (album: StoredAlbum) => StoredAlbum) {
      const loaded = await io.loadAlbum(url);
      if (!loaded.album) throw new Error("Album is unavailable");
      const source = revisions.latest({ ...loaded.album, url, etag: loaded.etag });
      const changed = transform(source);
      const result = await saveAlbum(io, changed);
      let etag = result.etag;
      if (!etag || etag.startsWith("W/")) {
        const current = await io.loadAlbum(url);
        if (
          !current.album ||
          !isomorphic([...buildAlbum(url, changed)], [...buildAlbum(url, current.album)])
        )
          throw new PhotoIoError(url, 412);
        etag = current.etag;
      }
      return revisions.confirm(source, { ...changed, etag });
    },
    async remove(album: StoredAlbum) {
      await deleteAlbum(io, revisions.latest(album));
      revisions.forget(album.url);
    },
  };
}
export function changeMembers(
  album: StoredAlbum,
  members: readonly string[],
  add: boolean,
): StoredAlbum {
  let changed: Album = album;
  for (const member of members)
    changed = add ? addMember(changed, member) : removeMember(changed, member);
  const result = { ...album, ...changed };
  if (result.coverUrl && !result.members.includes(result.coverUrl)) delete result.coverUrl;
  return result;
}
export function orderAlbum(album: StoredAlbum, members: readonly string[]): StoredAlbum {
  return { ...album, ...reorderMembers(album, members) };
}
/** Explicit model cover term; member order remains independent. */
export function coverAlbum(album: StoredAlbum, ref: string): StoredAlbum {
  if (!album.members.includes(ref)) throw new TypeError("Cover must belong to this album");
  return { ...album, coverUrl: ref };
}
