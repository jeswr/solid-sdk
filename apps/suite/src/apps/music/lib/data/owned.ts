// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6 (many files at once, album artists)
import { RdfFetchError } from "@jeswr/fetch-rdf";
import {
  assertWithinPodScope,
  createPodScopedFetch,
  normalizePodBase,
  podScopedUrl,
} from "@jeswr/guarded-fetch";
import { listContainer } from "@/apps/drive/lib/model/drive";
import { matchesBinary } from "@/lib/matches-binary";
import { completeRepresentation } from "@/lib/media-references";
import { isStrongEtag } from "@/lib/strong-etag";
import {
  type SongDetails,
  songDetails,
  songKey,
  UNKNOWN_ALBUM,
  UNKNOWN_ARTIST,
} from "../metadata/details";
import { extractAudioMetadata } from "../metadata/metadata";
import {
  Album,
  Artist,
  loadMusic,
  type MusicDocument,
  type MusicNode,
  MusicWriteError,
  nameKey,
  putConfirmed,
  Store,
  saveMusic,
  Track,
} from "../model";
import { M, MO, NS, S } from "../model/vocab";
import {
  documentUrl,
  type Library,
  loadLibrary,
  type MusicOwner,
  musicRoot,
  provision,
  requireEtag,
} from "./library";
import { fingerprint } from "./scrobbles";

/** Audio types that Music keeps, and the ending of their files. */
export const formats: Record<string, string> = {
  "audio/mpeg": "mp3",
  "audio/mp4": "m4a",
  "audio/x-m4a": "m4a",
  "audio/flac": "flac",
  "audio/ogg": "ogg",
  "audio/wav": "wav",
  "audio/x-wav": "wav",
  "audio/webm": "webm",
  "audio/aac": "aac",
};
const extensions: Record<string, string> = {
  mp3: "audio/mpeg",
  m4a: "audio/mp4",
  mp4: "audio/mp4",
  flac: "audio/flac",
  ogg: "audio/ogg",
  oga: "audio/ogg",
  opus: "audio/ogg",
  aac: "audio/aac",
  wav: "audio/wav",
  webm: "audio/webm",
};
export function audioType(name: string, type: string): string | undefined {
  return formats[type] ? type : extensions[name.slice(name.lastIndexOf(".") + 1).toLowerCase()];
}
export interface DriveAudio {
  url: string;
  name: string;
  type: string;
}

/** Read-only traversal using Drive's typed listing helper; never follows out-of-pod members. */
export async function listDriveAudio(
  fetch: typeof globalThis.fetch,
  storage: string,
): Promise<DriveAudio[]> {
  const root = new URL("drive/", normalizePodBase(storage)).href;
  const scoped = createPodScopedFetch(root, { fetch });
  const files: DriveAudio[] = [];
  const visited = new Set<string>();
  async function walk(url: string): Promise<void> {
    if (visited.has(url)) return;
    visited.add(url);
    let listing: Awaited<ReturnType<typeof listContainer>>;
    try {
      listing = await listContainer(scoped, url);
    } catch (error) {
      if (error instanceof RdfFetchError && error.status === 404) return;
      throw error;
    }
    for (const entry of listing.container.entries) {
      const child = podScopedUrl(root, entry.url, { allowRoot: false });
      if (!child) continue;
      if (child.endsWith("/")) await walk(child);
      else {
        const type = audioType(child, entry.contentType ?? "");
        if (type) files.push({ url: child, name: entry.name, type });
      }
    }
  }
  await walk(root);
  return files.sort((a, b) => a.name.localeCompare(b.name));
}

export { matchesBinary as matchesMusicBinary } from "@/lib/matches-binary";

/** An upload may have reached the pod, but we cannot safely take it back. */
export class UnconfirmedMusicBinary extends MusicWriteError {}

/** Create-only binary writes; an identical completed upload is safe to retry. */
export async function createMusicBinary(
  fetch: typeof globalThis.fetch,
  storage: string,
  url: string,
  bytes: ArrayBuffer | Blob,
  type: string,
  needed: (urls: readonly string[]) => Promise<void> = async () => {},
  created?: (etag: string) => void,
): Promise<boolean> {
  const scoped = createPodScopedFetch(storage, { fetch, maxRedirects: 0 });
  // This includes repairs and artwork. Another tab may still be finishing a deletion.
  await needed([url]);
  const response = await scoped(url, {
    method: "PUT",
    headers: { "Content-Type": type, "If-None-Match": "*" },
    body: bytes,
  }).catch(() => {
    throw new UnconfirmedMusicBinary(0, null);
  });
  if (putConfirmed(response.status)) {
    const version = response.headers.get("etag");
    // A later HEAD could name someone else's upload. Bind a missing
    // validator only to a fresh, complete read of these exact bytes.
    if (isStrongEtag(version)) created?.(version);
    else {
      const copy = await scoped(url, { cache: "no-store" }).catch(() => undefined);
      if (!copy) throw new UnconfirmedMusicBinary(0, null);
      const tag = copy.headers.get("etag");
      if (!completeRepresentation(copy)) {
        void copy.body?.cancel();
        throw new UnconfirmedMusicBinary(copy.ok ? 412 : copy.status, tag);
      }
      if (!(await matchesBinary(copy.body, bytes).catch(() => false)))
        throw new UnconfirmedMusicBinary(412, tag);
      if (isStrongEtag(tag)) created?.(tag);
    }
    return true;
  }
  if (response.status === 412) {
    const existing = await scoped(url, { cache: "no-store" });
    if (completeRepresentation(existing)) {
      if (await matchesBinary(existing.body, bytes)) return false;
    } else void existing.body?.cancel();
  }
  if (response.ok || (response.status >= 500 && response.status !== 507))
    throw new UnconfirmedMusicBinary(response.status, response.headers.get("etag"));
  throw new MusicWriteError(response.status, response.headers.get("etag"));
}
async function open(
  fetch: typeof globalThis.fetch,
  storage: string,
  url: string,
): Promise<MusicDocument> {
  try {
    return await loadMusic(createPodScopedFetch(storage, { fetch }), url);
  } catch (error) {
    if (!(error instanceof RdfFetchError) || error.status !== 404) throw error;
    return { dataset: new Store(), etag: null, url };
  }
}
async function save(fetch: typeof globalThis.fetch, storage: string, doc: MusicDocument) {
  return saveMusic(
    fetch,
    storage,
    doc.url,
    doc.dataset,
    doc.etag === null ? { ifNoneMatch: "*" } : { ifMatch: requireEtag(doc.etag) },
  );
}

async function fillAlbumCover(
  fetch: typeof globalThis.fetch,
  storage: string,
  doc: MusicDocument,
  albumId: string,
  coverUrl: string,
  deferSave: boolean,
): Promise<void> {
  const album = new Album(albumId, doc.dataset);
  if (album.imageUrl) return;
  album.imageUrl = coverUrl;
  if (deferSave) return;
  try {
    await save(fetch, storage, doc);
  } catch (error) {
    if (!(error instanceof MusicWriteError) || error.status !== 412) throw error;
    const fresh = await open(fetch, storage, doc.url);
    if (!new Album(albumId, fresh.dataset).imageUrl) throw error;
  }
}

/** A race after target selection must keep its specific message through the UI. */
export class OwnedRecordingConflictError extends MusicWriteError {
  constructor(etag: string | null) {
    super(412, etag);
    this.message = "This song already has an audio file. Its existing file was kept.";
  }
}

function hasTitle(node: MusicNode): boolean {
  return (
    node.strings(`${S}name`, `${NS.DCT}title`, `${NS.DC}title`, `${NS.FOAF}name`, `${NS.RDFS}label`)
      .length > 0
  );
}

/** An audio file in the pod and what the library should say about it. */
export interface OwnedSong {
  readonly contentUrl: string;
  readonly details: SongDetails;
  readonly coverUrl?: string | undefined;
  readonly lyricsUrl?: string | undefined;
  /** When it was added; songs added together share it. Default: now. */
  readonly added?: Date | undefined;
  /** The library's entry for this song, when it already has one without a file. */
  readonly targetId?: string | undefined;
}
interface KnownSong {
  readonly id: string;
  readonly contentUrl?: string | undefined;
  readonly lyricsUrl?: string | undefined;
  readonly album?: string | undefined;
  readonly albumId?: string | undefined;
  readonly duration?: number | undefined;
  readonly track?: number | undefined;
  readonly disc?: number | undefined;
}
const albumKey = (artist: string, album: string) => `${nameKey(artist)}\u0000${nameKey(album)}`;
const numbers = (values: string[]) => values.map(Number).find((value) => value > 0);
/** Two numbers that both sides know and disagree on. */
const differ = (a: number | null | undefined, b: number | null | undefined) =>
  a != null && b != null && a !== b;

/** Finds a file's song among thousands without going through all of them for each file. */
export class SongIndex {
  readonly #byFile = new Map<string, KnownSong>();
  readonly #byName = new Map<string, KnownSong[]>();
  readonly #albums = new Map<string, Album>();
  readonly #artists = new Map<string, string>();
  readonly #byId: ReadonlyMap<string, Album>;

  constructor(library: Library) {
    this.#byId = new Map(library.models.albums.map((album) => [album.value, album]));
    for (const album of library.models.albums) {
      const key = albumKey(album.artists[0]?.name ?? UNKNOWN_ARTIST, album.title);
      if (!this.#albums.has(key)) this.#albums.set(key, album);
    }
    for (const artist of library.models.artists) {
      const key = nameKey(artist.title);
      if (!this.#artists.has(key)) this.#artists.set(key, artist.value);
    }
    for (const track of library.models.tracks)
      this.add(songKey(track.title, track.artists[0]?.name ?? ""), {
        id: track.value,
        contentUrl: track.contentUrl,
        lyricsUrl: track.lyricsUrl,
        album: track.album?.name?.trim(),
        albumId: track.album?.iri,
        duration: track.durationSeconds,
        track: numbers(track.strings(`${S}trackNumber`, `${S}position`, `${MO}track_number`)),
        disc: numbers(track.strings(`${S}discNumber`)),
      });
  }
  private add(key: string, song: KnownSong): void {
    if (song.contentUrl) this.#byFile.set(song.contentUrl, song);
    const same = this.#byName.get(key);
    if (same) same.push(song);
    else this.#byName.set(key, [song]);
  }
  /** Remember a file that is on its way into the library, so its double is recognised. */
  claim(id: string, { contentUrl, details }: OwnedSong): void {
    this.add(songKey(details.title, details.artist), {
      id,
      contentUrl,
      album: details.album === UNKNOWN_ALBUM ? undefined : details.album,
      duration: details.duration ?? undefined,
      track: details.track ?? undefined,
      disc: details.disc ?? undefined,
    });
  }
  album({ albumArtist, album }: SongDetails): Album | undefined {
    return this.#albums.get(albumKey(albumArtist, album));
  }
  albumById(id: string): Album | undefined {
    return this.#byId.get(id);
  }
  artist(name: string): string | undefined {
    return this.#artists.get(nameKey(name));
  }
  song(contentUrl: string, details: SongDetails): KnownSong | undefined {
    // Exact resource identity makes retries safe even for files without tags.
    const linked = this.#byFile.get(contentUrl);
    if (linked || !details.tagged) return linked;
    const album = details.album === UNKNOWN_ALBUM ? undefined : details.album;
    const candidates = (this.#byName.get(songKey(details.title, details.artist)) ?? []).filter(
      (song) => {
        const together = album && song.album;
        if (together && nameKey(album) !== nameKey(song.album as string)) return false;
        // An album can hold two songs of the same name, such as an "Intro" on each disc.
        if (together && (differ(details.track, song.track) || differ(details.disc, song.disc)))
          return false;
        return (
          details.duration === null ||
          song.duration === undefined ||
          Math.abs(details.duration - song.duration) <= 3
        );
      },
    );
    if (candidates.length === 1) return candidates[0];
    const exact = candidates.filter(
      (song) => album && song.album && details.track !== null && song.track === details.track,
    );
    return exact.length === 1 ? exact[0] : undefined;
  }
}
/** The library's own name for a song that came with this file. */
export const ownedId = (storage: string, contentUrl: string) =>
  `${musicRoot(storage)}tracks/owned.ttl#song-${fingerprint(contentUrl)}`;

/**
 * Give files their place in the library, in as few writes as possible. Each answer is the song's
 * identity, or the reason that this one was left out; a failed write rejects for all of them.
 */
export async function linkOwnedSongs(
  fetch: typeof globalThis.fetch,
  storage: string,
  songs: readonly OwnedSong[],
): Promise<(string | OwnedRecordingConflictError)[]> {
  for (const { contentUrl } of songs)
    assertWithinPodScope(storage, contentUrl, { allowRoot: false });
  const targets = songs.map((song) => song.targetId);
  for (let attempt = 0; ; attempt++) {
    const library = await loadLibrary(fetch, storage);
    const index = new SongIndex(library);
    const tracks = new Map(library.models.tracks.map((track) => [track.value, track]));
    const docs = new Map<string, MusicDocument>();
    const document = async (iri: string) => {
      const url = documentUrl(storage, iri);
      const doc = docs.get(url) ?? (await open(fetch, storage, url));
      docs.set(url, doc);
      return doc;
    };
    const linked: (string | OwnedRecordingConflictError)[] = [];
    for (const [place, song] of songs.entries()) {
      const { contentUrl, coverUrl, lyricsUrl } = song;
      const known = targets[place] ?? index.song(contentUrl, song.details)?.id;
      const existing = known === undefined ? undefined : tracks.get(known)?.contentUrl;
      if (existing && existing !== contentUrl) {
        linked.push(new OwnedRecordingConflictError(null));
        continue;
      }
      const id = known ?? ownedId(storage, contentUrl);
      // A retried write must not move a song to another entry that has appeared meanwhile.
      targets[place] = id;
      linked.push(id);
      if (existing && !coverUrl && !lyricsUrl) continue;
      const doc = await document(id);
      if (!describeSong(new Track(id, doc.dataset), song, index, storage)) {
        linked[place] = new OwnedRecordingConflictError(doc.etag);
        continue;
      }
      const albumId = new Track(id, doc.dataset).album?.iri;
      if (!coverUrl || !albumId) continue;
      const albumUrl = documentUrl(storage, albumId);
      const changing = docs.get(albumUrl);
      const albumDoc = changing ?? (await open(fetch, storage, albumUrl));
      await fillAlbumCover(fetch, storage, albumDoc, albumId, coverUrl, changing !== undefined);
    }
    try {
      for (const doc of docs.values()) await save(fetch, storage, doc);
    } catch (error) {
      if (error instanceof MusicWriteError && error.status === 412 && attempt < 2) continue;
      throw error;
    }
    return linked;
  }
}

/** Fill in what the entry lacks. False: it has another file by now, which stays. */
function describeSong(
  track: Track,
  { contentUrl, details, lyricsUrl, added = new Date() }: OwnedSong,
  index: SongIndex,
  storage: string,
): boolean {
  if (track.contentUrl && track.contentUrl !== contentUrl) return false;
  const dataset = track.dataset as Store;
  const catalog = `${musicRoot(storage)}tracks/owned.ttl`;
  const artist = (name: string) => {
    const id = index.artist(name) ?? `${catalog}#artist-${fingerprint(nameKey(name))}`;
    if (id.startsWith(`${catalog}#`)) {
      const node = new Artist(id, dataset).stampType();
      if (!hasTitle(node)) node.title = name;
    }
    return id;
  };
  track.stampType();
  // Retain all imported credits/album identities; new entities use stable name identities.
  if (!hasTitle(track)) track.title = details.title;
  if (!track.artists.length) track.setArtist(artist(details.artist));
  if (!track.album) {
    // Without an artist of its own to go by, the album belongs to whom the song is credited.
    const albumId =
      index.album(details)?.value ??
      `${catalog}#album-${fingerprint(albumKey(details.albumArtist, details.album))}`;
    if (albumId.startsWith(`${catalog}#`)) {
      const album = new Album(albumId, dataset).stampType();
      if (!hasTitle(album)) album.title = details.album;
      if (!album.artists.length)
        album.setArtist(
          nameKey(details.albumArtist) === nameKey(details.artist)
            ? track.artists[0]?.iri
            : artist(details.albumArtist),
        );
      if (details.year !== null && details.year >= 1000 && !album.year) album.year = details.year;
    }
    track.setAlbum(albumId);
  }
  track.contentUrl = contentUrl;
  if (
    details.duration !== null &&
    !track.strings(`${S}duration`, `${M}durationSeconds`, `${MO}duration`).length
  )
    track.durationSeconds = details.duration;
  if (
    details.track !== null &&
    !track.strings(`${S}trackNumber`, `${S}position`, `${MO}track_number`).length
  ) {
    track.clear(`${S}trackNumber`);
    track.writeString(`${S}trackNumber`, String(details.track));
  }
  if (details.disc !== null && !track.strings(`${S}discNumber`).length) {
    track.clear(`${S}discNumber`);
    track.writeString(`${S}discNumber`, String(details.disc));
  }
  if (details.genre && !track.genre) track.genre = details.genre;
  if (!track.strings(`${S}dateCreated`).length)
    track.writeString(`${S}dateCreated`, added.toISOString());
  if (lyricsUrl && !track.lyricsUrl) track.lyricsUrl = lyricsUrl;
  return true;
}

/** No copy and no writes to Drive; metadata is read from the authenticated original. */
export async function readDriveAudio(
  fetch: typeof globalThis.fetch,
  storage: string,
  url: string,
): Promise<ArrayBuffer> {
  const root = new URL("drive/", normalizePodBase(storage)).href;
  const target = assertWithinPodScope(root, url, { allowRoot: false });
  const response = await createPodScopedFetch(root, { fetch })(target);
  if (!response.ok) throw new MusicWriteError(response.status, response.headers.get("etag"));
  if (!audioType(target, response.headers.get("content-type") ?? ""))
    throw new Error("Choose an audio file from Drive");
  return response.arrayBuffer();
}
/** Where a Drive file is, below the Drive folder. */
export function drivePath(storage: string, url: string): string {
  const root = new URL("drive/", normalizePodBase(storage)).href;
  return url.slice(root.length).split("/").map(decodeURIComponent).join("/");
}
export async function addDriveAudio(
  fetch: typeof globalThis.fetch,
  storage: string,
  url: string,
  owner: MusicOwner,
): Promise<string> {
  const metadata = await extractAudioMetadata(await readDriveAudio(fetch, storage, url));
  const [details] = songDetails([{ path: drivePath(storage, url), metadata }]);
  await provision(fetch, storage, owner);
  const [id] = await linkOwnedSongs(fetch, storage, [
    { contentUrl: url, details: details as SongDetails },
  ]);
  if (typeof id !== "string") throw id;
  return id;
}
