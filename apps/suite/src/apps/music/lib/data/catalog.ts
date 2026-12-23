// AUTHORED-BY Claude Opus 5.6
/** Correcting what the library says about a song, album or artist, and taking songs out of it. */
import { createPodScopedFetch, normalizePodBase, podScopedUrl } from "@jeswr/guarded-fetch";
import { ShownError } from "../errors";
import {
  Album,
  Artist,
  DataFactory,
  loadMusic,
  type MusicDocument,
  MusicWriteError,
  nameKey,
  Playlist,
  type Store,
  saveMusic,
  Track,
} from "../model";
import { MO, S } from "../model/vocab";
import { documentUrl, type Library, loadLibrary, musicRoot, requireEtag } from "./library";
import { listPlaylists } from "./playlists";
import { fingerprint } from "./scrobbles";

export interface TrackDetails {
  title: string;
  artist: string;
  album: string;
  genre: string;
}
export interface AlbumDetails {
  title: string;
  year: number | undefined;
}

/** Documents changed together, each read once and saved once. */
function workspace(fetch: typeof globalThis.fetch, storage: string) {
  const scoped = createPodScopedFetch(storage, { fetch, maxRedirects: 0 });
  const open = new Map<string, MusicDocument>();
  return {
    scoped,
    async document(iri: string): Promise<MusicDocument> {
      const url = documentUrl(storage, iri);
      let doc = open.get(url);
      if (!doc) {
        doc = await loadMusic(scoped, url);
        open.set(url, doc);
      }
      return doc;
    },
    async save() {
      for (const doc of open.values()) {
        const ifMatch = requireEtag(doc.etag);
        if (doc.dataset.size) await saveMusic(fetch, storage, doc.url, doc.dataset, { ifMatch });
        else {
          const response = await scoped(doc.url, {
            method: "DELETE",
            headers: { "If-Match": ifMatch },
          });
          if (!response.ok && response.status !== 404)
            throw new MusicWriteError(response.status, response.headers.get("etag"));
        }
      }
    },
  };
}

export async function editTrack(
  fetch: typeof globalThis.fetch,
  storage: string,
  library: Library,
  id: string,
  details: TrackDetails,
): Promise<void> {
  const files = workspace(fetch, storage);
  const doc = await files.document(id);
  const track = new Track(id, doc.dataset);
  const known = library.tracks.find((track) => track.id === id);
  const [title, artist, album, genre] = [
    details.title,
    details.artist,
    details.album,
    details.genre,
  ].map((value) => value.trim()) as [string, string, string, string];
  if (title !== known?.title) track.title = title;
  if (genre !== (known?.genre ?? "")) track.genre = genre || undefined;
  let artistId = track.artists[0]?.iri;
  if (artist !== known?.artist) {
    artistId = library.models.artists.find(
      (node) => nameKey(node.title) === nameKey(artist),
    )?.value;
    if (!artistId) {
      artistId = `${doc.url}#artist-${fingerprint(nameKey(artist))}`;
      new Artist(artistId, doc.dataset).stampType().title = artist;
    }
    track.setArtist(artistId);
  }
  if (album !== known?.albumTitle || artist !== known?.artist) {
    // An album belongs to its artist: the same title by someone else is another album.
    let albumId = library.models.albums.find(
      (node) =>
        nameKey(node.title) === nameKey(album) &&
        nameKey(node.artists[0]?.name ?? "Unknown artist") === nameKey(artist),
    )?.value;
    if (!albumId) {
      albumId = `${doc.url}#album-${fingerprint(`${nameKey(artist)}\u0000${nameKey(album)}`)}`;
      const node = new Album(albumId, doc.dataset).stampType();
      node.title = album;
      node.setArtist(artistId);
      const cover = known && library.models.albums.find((node) => node.value === known.albumId);
      if (cover?.imageUrl) node.imageUrl = cover.imageUrl;
    }
    const former = known?.albumId;
    if (former && former !== albumId && library.models.albums.some((node) => node.value === former))
      forget(id, (await files.document(former)).dataset);
    track.setAlbum(albumId);
  }
  await files.save();
}

export async function editAlbum(
  fetch: typeof globalThis.fetch,
  storage: string,
  id: string,
  { title, year }: AlbumDetails,
): Promise<void> {
  const files = workspace(fetch, storage);
  const album = new Album(id, (await files.document(id)).dataset);
  if (title.trim() !== album.title) album.title = title.trim();
  if (year !== album.year) album.year = year;
  await files.save();
}

export async function renameArtist(
  fetch: typeof globalThis.fetch,
  storage: string,
  id: string,
  name: string,
): Promise<void> {
  const files = workspace(fetch, storage);
  new Artist(id, (await files.document(id)).dataset).title = name.trim();
  await files.save();
}

/** Take a song off an album's own list of tracks. */
function forget(trackId: string, dataset: Store): void {
  const track = DataFactory.namedNode(trackId);
  for (const property of [`${S}track`, `${MO}track`])
    dataset.removeQuads(dataset.getQuads(null, DataFactory.namedNode(property), track, null));
}
function remove(id: string, dataset: Store): void {
  dataset.removeQuads(dataset.getQuads(DataFactory.namedNode(id), null, null, null));
}

/**
 * Remove songs, the albums and artists left with nothing, and their places in playlists. Files
 * that Music itself stored go too; a file that lives in Drive is only unlinked.
 *
 * What is left with nothing is decided from the whole library as it is in the pod now: a song that
 * could not be read, or that another device has just added, may still need its album or file.
 */
export async function removeTracks(
  fetch: typeof globalThis.fetch,
  storage: string,
  ids: ReadonlySet<string>,
): Promise<void> {
  const files = workspace(fetch, storage);
  // Without a failure report, one unreadable document stops the whole read.
  const library = await loadLibrary(fetch, storage).catch(() => {
    throw new ShownError(
      "Some of your music couldn’t be read, so nothing was deleted. Try again in a moment.",
    );
  });
  const removed = library.models.tracks.filter((track) => ids.has(track.value));
  const albums = library.albums.filter(
    (album) => album.tracks.length > 0 && album.tracks.every((track) => ids.has(track.id)),
  );
  const albumIds = new Set(albums.map((album) => album.id));
  const artists = library.artists.filter(
    (artist) =>
      artist.tracks.length > 0 &&
      artist.tracks.every((track) => ids.has(track.id)) &&
      artist.albumIds.every((id) => albumIds.has(id)),
  );
  const described = (id: string) =>
    [...library.models.albums, ...library.models.artists].some((node) => node.value === id);
  for (const track of removed) remove(track.value, (await files.document(track.value)).dataset);
  for (const album of library.models.albums) {
    const lost = album.tracks.filter((id) => ids.has(id));
    if (!lost.length || albumIds.has(album.value)) continue;
    const { dataset } = await files.document(album.value);
    for (const id of lost) forget(id, dataset);
  }
  for (const { id } of [...albums, ...artists])
    if (described(id)) remove(id, (await files.document(id)).dataset);
  for (const { id, tracks } of listPlaylists(library)) {
    if (!tracks.some((track) => ids.has(track))) continue;
    const playlist = new Playlist(id, (await files.document(id)).dataset);
    playlist.setTracks(playlist.tracks.filter((track) => !ids.has(track)));
  }
  await files.save();

  const own = new URL("files/", musicRoot(normalizePodBase(storage))).href;
  const unused = new Set(
    [
      ...removed.flatMap((track) => [track.contentUrl, track.lyricsUrl, track.imageUrl]),
      ...albums.map((album) => album.imageUrl),
    ].filter((url): url is string => Boolean(url && podScopedUrl(own, url, { allowRoot: false }))),
  );
  if (!unused.size) return;
  // Asked again after the save. A file left behind is only wasted space, so any doubt keeps it.
  const now = await loadLibrary(fetch, storage).catch(() => undefined);
  if (!now) return;
  for (const track of now.models.tracks)
    for (const url of [track.contentUrl, track.lyricsUrl, track.imageUrl]) unused.delete(url ?? "");
  for (const album of now.models.albums) unused.delete(album.imageUrl ?? "");
  await Promise.allSettled([...unused].map((url) => files.scoped(url, { method: "DELETE" })));
}
