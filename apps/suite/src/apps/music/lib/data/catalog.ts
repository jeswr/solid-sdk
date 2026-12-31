// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
/** Correcting what the library says about a song, album or artist, and taking songs out of it. */
import { RdfFetchError } from "@jeswr/fetch-rdf";
import { createPodScopedFetch, normalizePodBase, podScopedUrl } from "@jeswr/guarded-fetch";
import type { Term } from "@rdfjs/types";
import { isomorphic } from "rdf-isomorphic";
import { mediaIndex, mediaReferences } from "@/lib/media-references";
import { mapConcurrent } from "@/lib/parallel";
import { isStrongEtag } from "@/lib/strong-etag";
import { filesRoot, isMusicFile, neededInTrash, type TrashCheck } from "../../state/trash/item";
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
  readLibrary,
  Store,
  saveMusic,
  Track,
} from "../model";
import { MO, NS, S } from "../model/vocab";
import {
  checkMusicReferences,
  deletionConfirmed,
  documentUrl,
  type Library,
  loadLibrary,
  musicRoot,
  requireEtag,
} from "./library";
import { removingMusicFiles } from "./media-use";
import { createMusicBinary } from "./owned";
import { editedTracks, listPlaylists } from "./playlists";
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
  const open = new Map<string, MusicDocument & { etag: string }>();
  return {
    scoped,
    async document(iri: string): Promise<MusicDocument> {
      const url = documentUrl(storage, iri);
      let doc = open.get(url);
      if (!doc) {
        // Check every affected document before the first write or a copy to Trash.
        const read = await loadMusic(scoped, url);
        doc = { ...read, etag: requireEtag(read.etag) };
        open.set(url, doc);
      }
      return doc;
    },
    /** `last` waits until everything else is saved, because the rest still points to it. */
    async save(last?: string) {
      const docs = [...open.values()];
      if (last) docs.sort((a, b) => Number(a.url === last) - Number(b.url === last));
      for (const doc of docs) {
        const ifMatch = doc.etag;
        if (doc.dataset.size) await saveMusic(fetch, storage, doc.url, doc.dataset, { ifMatch });
        else {
          const response = await scoped(doc.url, {
            method: "DELETE",
            headers: { "If-Match": ifMatch },
          });
          if (!deletionConfirmed(response.status) && response.status !== 404)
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
  files?: {
    needed(urls: readonly string[]): Promise<void>;
    discard(urls: readonly string[], versions: Readonly<Record<string, string>>): Promise<void>;
  },
): Promise<string> {
  const { cover } = details;
  if (!cover) return changeAlbum(fetch, storage, library, id, details);
  const target = albumBy(library, details.title.trim(), details.artist.trim())?.value;
  const prior = library.models.albums.filter(({ value }) => value === id || value === target);
  const versions = await fileVersions(
    fetch,
    storage,
    ownFiles(
      storage,
      prior.map((album) => album.imageUrl),
    ),
  );
  const discard = (urls: readonly (string | undefined)[]) => {
    const own = ownFiles(storage, urls);
    return files ? files.discard(own, versions) : deleteUnused(fetch, storage, own, versions);
  };
  // The picture goes first, so that the album never names one that is not there.
  const url = `${musicRoot(storage)}files/${crypto.randomUUID()}-cover.jpg`;
  await createMusicBinary(
    fetch,
    storage,
    url,
    await cover.arrayBuffer(),
    cover.type,
    files?.needed,
    (etag) => {
      versions[url] = etag;
    },
  );
  try {
    const now = await changeAlbum(fetch, storage, library, id, details, url);
    // The picture that this one replaces, on this album or the one that it joined.
    await discard(prior.map((album) => album.imageUrl));
    return now;
  } catch (error) {
    await discard([url]);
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
/** Everything a document says about this, with the unnamed parts that only this refers to. */
function remove(id: string, dataset: Store): void {
  const subjects: Term[] = [DataFactory.namedNode(id)];
  for (let subject = subjects.pop(); subject; subject = subjects.pop()) {
    const said = dataset.getQuads(subject, null, null, null);
    dataset.removeQuads(said);
    for (const { object } of said)
      if (object.termType === "BlankNode" && !dataset.countQuads(null, null, object, null))
        subjects.push(object);
  }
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
  const library = await loadLibrary(
    fetch,
    storage,
    ({ url }) => unread.push(url),
  ).catch(() => {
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

/** What a deletion took out of the library, so that it can be put back exactly. */
export interface RemovedTracks {
  /** What each document no longer says. */
  readonly statements: readonly { url: string; quads: Store }[];
  /** Where the songs were in each playlist, which was this long afterwards. */
  readonly places: readonly { id: string; songs: readonly { position: number; track: string }[] }[];
  /** Files that nothing should need any more. They are still there: see `deleteUnused`. */
  readonly files: readonly string[];
  /** Albums that went with their last song. */
  readonly albums: readonly string[];
}
/**
 * Remove songs, the albums and artists left with nothing, and their places in playlists. The
 * files that Music itself stored are named in the answer, to be deleted once this is final; a
 * file that lives in Drive is only unlinked.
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
  /** Keep a recoverable copy before changing even the first document. */
  protect?: (tracks: RemovedTracks) => Promise<void>,
): Promise<RemovedTracks> {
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
  const before = new Map<string, Store>();
  // The set of songs, albums and files was decided from the first read.
  // A newer version must not authorize deletion of a replacement.
  const current = async (iri: string) => {
    const { url, dataset, etag } = await files.document(iri);
    if (
      library.documents.get(url)?.etag !== etag ||
      (shown && shown.documents.get(url)?.etag !== etag)
    )
      throw new MusicWriteError(412, etag);
    return { url, dataset };
  };
  /** The document to change, of which the first look is kept. */
  const change = async (iri: string) => {
    const { url, dataset } = await current(iri);
    if (!before.has(url)) before.set(url, new Store([...dataset]));
    return dataset;
  };
  for (const track of removed) remove(track.value, await change(track.value));
  for (const album of library.models.albums) {
    const lost = album.tracks.filter((id) => ids.has(id));
    if (!lost.length || albumIds.has(album.value)) continue;
    const dataset = await change(album.value);
    for (const id of lost) forget(id, dataset);
  }
  for (const { id } of [...albums, ...artists]) if (described(id)) remove(id, await change(id));
  const statements: { url: string; quads: Store }[] = [];
  for (const [url, quads] of before) {
    quads.removeQuads([...(await files.document(url)).dataset]);
    statements.push({ url, quads });
  }
  const places: { id: string; songs: { position: number; track: string }[] }[] = [];
  for (const { id, tracks } of listPlaylists(library)) {
    if (!tracks.some((track) => ids.has(track))) continue;
    const playlist = new Playlist(id, (await current(id)).dataset);
    const songs = playlist.tracks.flatMap((track, position) =>
      ids.has(track) ? [{ position, track }] : [],
    );
    places.push({ id, songs });
    playlist.setTracks(playlist.tracks.filter((track) => !ids.has(track)));
  }
  const deletion = {
    statements,
    places,
    albums: [...albumIds],
    files: ownFiles(storage, [
      ...removed.flatMap((track) => [track.contentUrl, track.lyricsUrl, track.imageUrl]),
      ...albums.map((album) => album.imageUrl),
    ]),
  };
  await protect?.(deletion);
  await files.save();
  return deletion;
}

/**
 * Undo a deletion. What has been saved since then stays, and trying again after a failure adds
 * nothing twice: what is described already is left as it is.
 */
export async function restoreTracks(
  fetch: typeof globalThis.fetch,
  storage: string,
  { statements, places }: RemovedTracks,
): Promise<void> {
  const scoped = createPodScopedFetch(storage, { fetch, maxRedirects: 0 });
  /** Changes a document as it is now, again if it has just changed. False leaves it alone. */
  const change = async (url: string, apply: (dataset: Store, there: boolean) => boolean) => {
    for (let attempt = 1; ; attempt++) {
      const doc = await loadMusic(scoped, url).catch((error: unknown) => {
        if (error instanceof RdfFetchError && (error.status === 404 || error.status === 410))
          return undefined;
        throw error;
      });
      const dataset = doc?.dataset ?? new Store();
      if (!apply(dataset, doc !== undefined)) return;
      try {
        await saveMusic(
          fetch,
          storage,
          url,
          dataset,
          doc ? { ifMatch: requireEtag(doc.etag) } : { ifNoneMatch: "*" },
        );
        return;
      } catch (error) {
        if (!(error instanceof MusicWriteError && error.status === 412) || attempt === 3)
          throw error;
      }
    }
  };
  for (const { url, quads } of statements)
    await change(url, (dataset) => {
      const type = DataFactory.namedNode(`${NS.RDF}type`);
      const back = new Store([...quads]);
      // A previous try may already have restored some subjects. A different
      // song at the same address is not a successful restore. Compare the
      // complete overlapping subjects, including their private blank nodes.
      const occupied = new Store([...dataset]);
      for (const subject of quads.getSubjects(type, null, null)) {
        if (subject.termType !== "NamedNode" || !dataset.countQuads(subject, null, null, null))
          continue;
        remove(subject.value, back);
        remove(subject.value, occupied);
      }
      if (occupied.size !== dataset.size) {
        const wanted = [...quads].filter((statement) => !back.has(statement));
        const there = [...dataset].filter((statement) => !occupied.has(statement));
        if (!isomorphic(wanted, there)) throw new MusicWriteError(412, null);
      }
      const size = dataset.size;
      dataset.addQuads([...back]);
      return dataset.size > size;
    });
  for (const { id, songs } of places)
    await change(documentUrl(storage, id), (dataset, there) => {
      // A former playlist's address may now describe a different resource.
      const playlist = readLibrary(dataset).playlists.find((p) => p.value === id);
      if (!there || !playlist) return false;
      const { tracks } = playlist;
      // Count occurrences: a playlist can include the same song more than once.
      const present = new Map<string, number>();
      for (const track of tracks) present.set(track, (present.get(track) ?? 0) + 1);
      const back = songs.filter(({ track }) => {
        const left = present.get(track);
        if (!left) return true;
        present.set(track, left - 1);
        return false;
      });
      if (!back.length) return false;
      playlist.setTracks(editedTracks(tracks, { kind: "insert", songs: back }));
      return true;
    });
}

/** Those of these files that Music itself stored. */
const ownFiles = (storage: string, urls: readonly (string | undefined)[]): string[] => {
  const own = new URL("files/", musicRoot(normalizePodBase(storage))).href;
  return [
    ...new Set(
      urls.filter((url): url is string =>
        Boolean(url && podScopedUrl(own, url, { allowRoot: false }) && isMusicFile(storage, url)),
      ),
    ),
  ];
};
/** Pin an immediate cleanup before changing or checking the library. Delayed work
 * carries those versions with it, even when the set of known versions is empty. */
async function fileVersions(
  fetch: typeof globalThis.fetch,
  storage: string,
  files: readonly string[],
) {
  const { scoped } = workspace(fetch, storage);
  const versions: Record<string, string> = {};
  await mapConcurrent(files, async (url) => {
    const reply = await scoped(url, { method: "HEAD", cache: "no-store" }).catch(() => undefined);
    const tag = reply?.status === 200 ? reply.headers.get("etag") : null;
    if (isStrongEtag(tag)) versions[url] = tag;
  });
  return versions;
}

/**
 * Deletes those of Music's own files that nothing in the library uses any more. The answer names
 * the ones for which that is still to be done.
 */
export async function deleteUnused(
  fetch: typeof globalThis.fetch,
  storage: string,
  urls: readonly string[],
  /** Only the versions copied to Trash, uploaded or replaced may be removed. */
  versions?: Readonly<Record<string, string>>,
  /** A pending deletion or an import must account for every retained file. */
  kept?: (url: string) => void,
  account?: TrashCheck,
): Promise<string[]> {
  const files = ownFiles(storage, urls);
  if (!files.length) return [];
  return removingMusicFiles(
    storage,
    async () => {
      const pinned = versions ?? (await fileVersions(fetch, storage, files));
      const { scoped } = workspace(fetch, storage);
      const protectedFile = await neededInTrash(scoped, storage, account, files, pinned).catch(
        () => undefined,
      );
      // Read the live library last. While checking copies a new playlist
      // or album could have started using one of these files.
      const used = mediaReferences(files);
      const complete = await checkMusicReferences(
        (input, init) => fetch(input, { ...init, cache: "no-store" }),
        storage,
        account?.library ?? mediaIndex(filesRoot(storage)),
        used,
      ).then(() => true, () => false);
      if (!complete || !protectedFile) return files;
      const left: string[] = [];
      await mapConcurrent(files, async (url) => {
        if (used.has(url)) {
          kept?.(url);
          return;
        }
        const etag = pinned[url] ?? null;
        if (!isStrongEtag(etag)) {
          if (kept) left.push(url);
          return;
        }
        if ((await protectedFile(url).catch(() => true)) || account?.active?.() === false) {
          left.push(url);
          return;
        }
        const status = await scoped(url, {
          method: "DELETE",
          headers: { "If-Match": etag },
        }).then(
          (response) => response.status,
          () => 0,
        );
        if (status === 412) {
          kept?.(url);
          return;
        }
        if (!deletionConfirmed(status) && status !== 404 && status !== 410) {
          left.push(url);
          return;
        }
        // A server may acknowledge a delete before it takes effect.
        const after = await scoped(url, { method: "HEAD", cache: "no-store" }).catch(
          () => undefined,
        );
        if (after?.status !== 404 && after?.status !== 410) left.push(url);
      });
      return left;
    },
    files,
  );
}
