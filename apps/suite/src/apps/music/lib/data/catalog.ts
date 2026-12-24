// AUTHORED-BY Claude Opus 5.6
/** Correcting what the library says about a song, album or artist, and taking songs out of it. */
import { createPodScopedFetch, normalizePodBase, podScopedUrl } from "@jeswr/guarded-fetch";
import { ShownError } from "../errors";
import { VARIOUS_ARTISTS } from "../library";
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
import { createMusicBinary } from "./owned";
import { listPlaylists } from "./playlists";
import { fingerprint } from "./scrobbles";

export interface TrackDetails {
  title: string;
  artist: string;
  album: string;
  /** Who the album belongs to. Left out, it stays as it was or follows the song's artist. */
  albumArtist?: string;
  genre: string;
  /** Its place on the album. Undefined takes the number away; left out, it stays as it was. */
  track?: number | undefined;
  disc?: number | undefined;
}
export interface AlbumDetails {
  title: string;
  artist: string;
  year: number | undefined;
  /** A new picture, when one was chosen. */
  cover?: Blob | undefined;
}

/** A track number is written as the first of these and read from any. */
const TRACK_NUMBERS = [`${S}trackNumber`, `${S}position`, `${MO}track_number`] as const;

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
    /** `last` waits until everything else is saved, because the rest still points to it. */
    async save(last?: string) {
      const docs = [...open.values()];
      if (last) docs.sort((a, b) => Number(a.url === last) - Number(b.url === last));
      for (const doc of docs) {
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

const albumBy = (library: Library, title: string, artist: string): Album | undefined =>
  library.models.albums.find(
    (node) =>
      nameKey(node.title) === nameKey(title) &&
      nameKey(node.artists[0]?.name ?? "Unknown artist") === nameKey(artist),
  );
/** The library's artist of this name, described in `doc` if there is none yet. */
function artistIn(library: Library, doc: MusicDocument, name: string): string {
  const known = library.models.artists.find((node) => nameKey(node.title) === nameKey(name));
  if (known) return known.value;
  const id = `${doc.url}#artist-${fingerprint(nameKey(name))}`;
  new Artist(id, doc.dataset).stampType().title = name;
  return id;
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
  const place = [
    [details.track, "track", known?.trackNumber, TRACK_NUMBERS],
    [details.disc, "disc", known?.discNumber, [`${S}discNumber`]],
  ] as const;
  for (const [number, name, former, terms] of place) {
    if (!(name in details) || number === former) continue;
    for (const term of terms) track.clear(term);
    if (number !== undefined) track.writeString(terms[0], String(number));
  }
  let artistId = track.artists[0]?.iri;
  if (artist !== known?.artist) {
    artistId = artistIn(library, doc, artist);
    track.setArtist(artistId);
  }
  const from = known && library.albums.find((album) => album.id === known.albumId);
  // An album by the song's own artist follows a correction of the name; a compilation does not.
  const own = !from || nameKey(from.artist) === nameKey(known.artist);
  const albumArtist = details.albumArtist?.trim() || (own ? artist : from.artist);
  if (album !== known?.albumTitle || !from || nameKey(albumArtist) !== nameKey(from.artist)) {
    // An album belongs to its artist: the same title by someone else is another album.
    let albumId = (
      albumBy(library, album, albumArtist) ??
      (details.albumArtist?.trim() ? undefined : albumBy(library, album, VARIOUS_ARTISTS))
    )?.value;
    if (!albumId) {
      albumId = `${doc.url}#album-${fingerprint(`${nameKey(albumArtist)}\u0000${nameKey(album)}`)}`;
      const node = new Album(albumId, doc.dataset).stampType();
      node.title = album;
      node.setArtist(
        nameKey(albumArtist) === nameKey(artist) ? artistId : artistIn(library, doc, albumArtist),
      );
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

/**
 * Change an album. Given the title and artist of another album it joins that one, which is how
 * the parts of a compilation that arrived as many albums become one. Answers where its songs are.
 */
export async function editAlbum(
  fetch: typeof globalThis.fetch,
  storage: string,
  library: Library,
  id: string,
  details: AlbumDetails,
): Promise<string> {
  const { cover } = details;
  if (!cover) return changeAlbum(fetch, storage, library, id, details);
  // The picture goes first, so that the album never names one that is not there.
  const url = `${musicRoot(storage)}files/${crypto.randomUUID()}-cover.jpg`;
  await createMusicBinary(fetch, storage, url, await cover.arrayBuffer(), cover.type);
  try {
    const now = await changeAlbum(fetch, storage, library, id, details, url);
    // The picture that this one replaces, on this album or the one that it joined.
    const former = library.models.albums.filter(({ value }) => value === id || value === now);
    await discard(
      fetch,
      storage,
      former.map((album) => album.imageUrl),
    );
    return now;
  } catch (error) {
    await discard(fetch, storage, [url]);
    throw error;
  }
}
async function changeAlbum(
  fetch: typeof globalThis.fetch,
  storage: string,
  library: Library,
  id: string,
  details: AlbumDetails,
  coverUrl?: string,
): Promise<string> {
  const files = workspace(fetch, storage);
  const doc = await files.document(id);
  const album = new Album(id, doc.dataset);
  if (coverUrl) album.imageUrl = coverUrl;
  const [title, artist] = [details.title.trim(), details.artist.trim()];
  const known = library.albums.find((album) => album.id === id);
  const other = albumBy(library, title, artist);
  if (known && other && other.value !== id) {
    const target = new Album(other.value, (await files.document(other.value)).dataset);
    // The songs come from the pod, where another device may have added one to this album.
    const now = await readWhole(fetch, storage, library, "changed", "may be on this album");
    const songs = now.albums.flatMap((album) => (album.id === id ? album.tracks : []));
    if ((coverUrl || !target.imageUrl) && album.imageUrl) target.imageUrl = album.imageUrl;
    if (!target.year && details.year) target.year = details.year;
    for (const { id: song } of songs)
      new Track(song, (await files.document(song)).dataset).setAlbum(other.value);
    remove(id, doc.dataset);
    await files.save(doc.url);
    return other.value;
  }
  if (title !== album.title) album.title = title;
  if (known && nameKey(artist) !== nameKey(known.artist))
    album.setArtist(artistIn(library, doc, artist));
  if (details.year !== album.year) album.year = details.year;
  await files.save();
  return id;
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

/** Names what could not be read, so that a person knows which playlist or file to look at. */
function unreadable(storage: string, urls: readonly string[], shown?: Library): string {
  const names = [...new Set(urls)].map((url) => {
    const doc = shown?.documents.get(url);
    const inside = (nodes: readonly { value: string; title: string }[]) =>
      doc ? nodes.filter((node) => node.value.split("#")[0] === url) : [];
    const [playlist] = inside(shown?.models.playlists ?? []);
    if (playlist) return `the playlist “${playlist.title}”`;
    const songs = inside(shown?.models.tracks ?? []);
    if (songs[0])
      return songs.length === 1
        ? `the song “${songs[0].title}”`
        : `the details of ${songs.length} songs (${place(storage, url)})`;
    const [album] = inside(shown?.models.albums ?? []);
    if (album) return `the album “${album.title}”`;
    return `${url.endsWith("/") ? "the folder" : "the file"} ${place(storage, url)}`;
  });
  const more = names.length - 2;
  return more > 0 ? `${names.slice(0, 2).join(", ")} and ${more} more` : names.join(" and ");
}
/** The library as it is in the pod now. A part that can't be read stops the change, by name. */
async function readWhole(
  fetch: typeof globalThis.fetch,
  storage: string,
  shown: Library | undefined,
  done: "changed" | "deleted",
  why: string,
): Promise<Library> {
  const unread: string[] = [];
  const library = await loadLibrary(fetch, storage, ({ url }) => unread.push(url)).catch(() => {
    throw new ShownError(
      `Your music library couldn’t be read, so nothing was ${done}. Try again in a moment.`,
    );
  });
  if (unread.length)
    throw new ShownError(
      `Nothing was ${done}, because ${unreadable(storage, unread, shown)} couldn’t be read and ${why}. Try again in a moment.`,
    );
  return library;
}
/** Where a document is, as Drive shows it. */
const place = (storage: string, url: string) =>
  decodeURI(url.slice(normalizePodBase(storage).length)).replace(/\/$/u, "");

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
  /** The library as it was last read, for the names of what can't be read now. */
  shown?: Library,
): Promise<void> {
  const files = workspace(fetch, storage);
  const library = await readWhole(fetch, storage, shown, "deleted", "may still need these files");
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
  await discard(fetch, storage, [
    ...removed.flatMap((track) => [track.contentUrl, track.lyricsUrl, track.imageUrl]),
    ...albums.map((album) => album.imageUrl),
  ]);
}

/** Deletes those of Music's own files that nothing in the library uses any more. */
async function discard(
  fetch: typeof globalThis.fetch,
  storage: string,
  urls: readonly (string | undefined)[],
): Promise<void> {
  const own = new URL("files/", musicRoot(normalizePodBase(storage))).href;
  const unused = new Set(
    urls.filter((url): url is string =>
      Boolean(url && podScopedUrl(own, url, { allowRoot: false })),
    ),
  );
  if (!unused.size) return;
  // Asked again after the save. A file left behind is only wasted space, so any doubt keeps it.
  const now = await loadLibrary(fetch, storage).catch(() => undefined);
  if (!now) return;
  for (const track of now.models.tracks)
    for (const url of [track.contentUrl, track.lyricsUrl, track.imageUrl]) unused.delete(url ?? "");
  for (const album of now.models.albums) unused.delete(album.imageUrl ?? "");
  const { scoped } = workspace(fetch, storage);
  await Promise.allSettled([...unused].map((url) => scoped(url, { method: "DELETE" })));
}
