// AUTHORED-BY Claude Opus 5.6
/** What a shared folder should hold, worked out from the owner's library. */
import { createPodScopedFetch, podScopedUrl } from "@jeswr/guarded-fetch";
import { mapConcurrent } from "@/lib/parallel";
import { listContainer } from "../../../drive/lib/model/drive";
import type { Library, MusicTrack } from "../data/library";
import type { LibraryAlbum } from "../library";
import { S } from "../model/vocab";
import {
  albumOrder,
  count,
  LIST_KEY,
  LIST_LIMITS,
  label,
  paragraph,
  type SharedAlbum,
  type SharedList,
  type SharedSong,
} from "./list";

/** The list with the library's own files where the copies' names will be. */
export interface WantedList {
  readonly list: SharedList;
  /** Songs left out because the library has no file for them. */
  readonly unplayable: number;
}

/** A name for something in the library that means nothing to anyone without the key. */
export async function keyed(key: string, text: string): Promise<string> {
  const secret = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(key),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const digest = await crypto.subtle.sign("HMAC", secret, new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest).subarray(0, 12), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

/** The playlist or album with this identity as others may see it, or undefined when it is gone. */
export async function wantedList(
  library: Library,
  storage: string,
  id: string,
  key: string,
): Promise<WantedList | undefined> {
  const playlist = library.models.playlists.find(({ value }) => value === id);
  const album = playlist ? undefined : library.albums.find((entry) => entry.id === id);
  if (!playlist && !album) return undefined;
  const byId = new Map(library.tracks.map((track) => [track.id, track]));
  const all = playlist
    ? playlist.tracks.flatMap((track) => byId.get(track) ?? [])
    : ((album as LibraryAlbum).tracks as readonly MusicTrack[]);
  const own = (url: string | undefined) =>
    url === undefined ? undefined : podScopedUrl(storage, url, { allowRoot: false });
  const playable = all.filter(({ contentUrl }) => own(contentUrl)).slice(0, LIST_LIMITS.songs);

  const artistNames = new Map(library.artists.map((artist) => [artist.id, artist.name]));
  const artistsOf = (ids: readonly string[], joined: string) => {
    const names = ids.flatMap((artist) => artistNames.get(artist) ?? []);
    return [
      ...new Set((names.length ? names : [joined]).map((name) => label(name, "Unknown artist"))),
    ].slice(0, LIST_LIMITS.artists);
  };
  const credits = new Map(
    library.models.albums.map((entry) => [
      entry.value,
      entry.artists.flatMap(({ iri }) => iri ?? []),
    ]),
  );
  const albumsById = new Map(library.albums.map((entry) => [entry.id, entry]));
  const albums = new Map<string, SharedAlbum>();
  const albumKey = async (track: MusicTrack) => {
    const from = album ?? albumsById.get(track.albumId);
    if (!from) return undefined;
    const known = albums.get(from.id);
    if (known) return known.key;
    const shown = {
      key: album ? LIST_KEY : `album-${await keyed(key, from.id)}`,
      title: label(from.title, "Untitled"),
      artists: artistsOf(credits.get(from.id) ?? [], from.artist),
      ...(from.year ? { year: from.year } : {}),
      ...optional("cover", own(from.imageUrl)),
    };
    albums.set(from.id, shown);
    return shown.key;
  };
  const songs = new Map<string, SharedSong>();
  const order: string[] = [];
  for (const track of playable) {
    const known = songs.get(track.id);
    if (known) {
      order.push(known.key);
      continue;
    }
    const song: SharedSong = {
      key: `song-${await keyed(key, track.id)}`,
      title: label(track.title, "Untitled"),
      artists: artistsOf(track.artistIds, track.artist),
      ...optional("album", await albumKey(track)),
      ...optional("seconds", track.durationSeconds),
      ...optional("track", count(track.trackNumber)),
      ...optional("disc", count(track.discNumber)),
      ...optional("audio", own(track.contentUrl)),
      ...optional("cover", own(track.imageUrl)),
      ...optional("lyrics", own(track.lyricsUrl)),
    };
    songs.set(track.id, song);
    order.push(song.key);
  }
  // An album without a playable song is still that album.
  if (album && !albums.size)
    albums.set(album.id, {
      key: LIST_KEY,
      title: label(album.title, "Untitled"),
      artists: artistsOf(credits.get(album.id) ?? [], album.artist),
      ...(album.year ? { year: album.year } : {}),
    });
  const unique = [...songs.values()];
  return {
    list: {
      kind: playlist ? "playlist" : "album",
      name: label(playlist ? playlist.title : album?.title, "Untitled"),
      description: playlist ? paragraph(playlist.strings(`${S}description`)[0]) : "",
      order: playlist ? order : albumOrder(unique),
      songs: unique,
      albums: [...albums.values()],
    },
    unplayable: new Set(all.map((track) => track.id)).size - unique.length,
  };
}
function optional<K extends string, V>(name: K, value: V | undefined): { [P in K]?: V } {
  return value === undefined ? {} : ({ [name]: value } as { [P in K]?: V });
}

/** How much there is to copy, from what the folders of the originals say about them. */
export async function copySize(
  fetch: typeof globalThis.fetch,
  storage: string,
  urls: Iterable<string>,
  signal?: AbortSignal,
): Promise<{ bytes: number; unknown: number }> {
  const scoped = createPodScopedFetch(storage, { fetch });
  const files = new Set(urls);
  const sizes = new Map<string, number>();
  const folders = [...new Set([...files].map((url) => new URL(".", url).href))];
  await mapConcurrent(folders, async (folder) => {
    const listing = await listContainer(scoped, folder, signal ? { signal } : {}).catch(() => null);
    for (const { url, size } of listing?.container.entries ?? [])
      if (size !== undefined && files.has(url)) sizes.set(url, size);
  });
  // A server that doesn't say so in a folder does say so for each file.
  const left = [...files].filter((url) => !sizes.has(url)).slice(0, 200);
  await mapConcurrent(left, async (url) => {
    const response = await scoped(url, { method: "HEAD", ...(signal ? { signal } : {}) }).catch(
      () => null,
    );
    const length = response?.ok ? response.headers.get("content-length") : null;
    if (length && /^\d+$/u.test(length)) sizes.set(url, Number(length));
  });
  signal?.throwIfAborted();
  return {
    bytes: [...sizes.values()].reduce((sum, size) => sum + size, 0),
    unknown: files.size - sizes.size,
  };
}
