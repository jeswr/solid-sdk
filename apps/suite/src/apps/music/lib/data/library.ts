// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6 (overlapping reads)
import { extractMediaType, RdfFetchError, SUPPORTED_RDF_MEDIA_TYPES } from "@jeswr/fetch-rdf";
import {
  assertWithinPodScope,
  createPodScopedFetch,
  normalizePodBase,
  readBoundedText,
} from "@jeswr/guarded-fetch";
import { parseContainerMembers } from "@jeswr/ldp-container";
import { containerExists } from "@/lib/existing-container";
import { completeRepresentation, listingStamps, type mediaIndex, type mediaReferences } from "@/lib/media-references";
import { createConcurrentMapper } from "@/lib/parallel";
import { type ContainerOwner, privateContainerCheck } from "@/lib/private-container";
import { isStrongEtag } from "@/lib/strong-etag";
import { ShownError } from "../errors";
import {
  createNameComparator,
  type LibraryAlbum,
  type LibraryTrack,
  trackComparator,
} from "../library";
import {
  loadMusic,
  type MusicDocument,
  MusicWriteError,
  putConfirmed,
  readLibrary,
  Store,
  saveMusic,
} from "../model";
import { normalizeLibrary } from "./normalize";

const rdfMediaTypes = new Set<string>(SUPPORTED_RDF_MEDIA_TYPES);

export interface MusicTrack extends LibraryTrack {
  contentUrl?: string | undefined;
  lyricsUrl?: string | undefined;
  genre?: string | undefined;
  artistId: string;
  artistIds: string[];
  loved: boolean;
  imageUrl: string | undefined;
  sourceUrl: string | undefined;
  added: string;
  /** The folder it is in, for a song that someone else shared: it is not in the library. */
  shared?: string;
}
export interface Library {
  tracks: MusicTrack[];
  albums: LibraryAlbum[];
  artists: {
    id: string;
    /** The model's statistics key: an IRI, or a literal-only credit. */
    key: string;
    name: string;
    albumIds: string[];
    tracks: MusicTrack[];
    durationSeconds: number | undefined;
  }[];
  models: ReturnType<typeof readLibrary>;
  documents: Map<string, MusicDocument>;
}
/** Interactive readers can retain readable documents while reporting failed members. */
export type MusicReadFailure = {
  url: string;
  error: unknown;
  area: "library" | "history" | "preferences";
};
export type ReportMusicFailure = (failure: MusicReadFailure) => void;
export const musicRoot = (storage: string): string =>
  new URL("music/", normalizePodBase(storage)).href;

/** The trusted session's owner and mode, for the owner-only check on provisioned containers. */
export type MusicOwner = Pick<ContainerOwner, "webId" | "mode">;
/**
 * Create absent containers. Each container this call creates is sealed owner-only and each
 * existing one is verified, so library and listening history are never written into a
 * container that is not the owner's alone.
 */
export async function provision(
  fetch: typeof globalThis.fetch,
  storage: string,
  owner: MusicOwner,
): Promise<void> {
  await createPrivateContainers(fetch, storage, owner, [
    "music/",
    "music/tracks/",
    "music/albums/",
    "music/artists/",
    "music/playlists/",
    "music/history/",
    "music/files/",
  ]);
}
/** Each of these paths in turn: created and closed to others, or proven to be closed already. */
export async function createPrivateContainers(
  fetch: typeof globalThis.fetch,
  storage: string,
  owner: MusicOwner,
  paths: readonly string[],
): Promise<void> {
  const root = normalizePodBase(storage);
  const requirePrivate = privateContainerCheck({ ...owner, fetch, storageUrl: root }, "Music");
  const scoped = createPodScopedFetch(root, { fetch, maxRedirects: 0 });
  for (const path of paths) {
    const response = await scoped(new URL(path, root).href, {
      method: "PUT",
      headers: {
        "If-None-Match": "*",
        "Content-Type": "text/turtle",
        Link: '<http://www.w3.org/ns/ldp#BasicContainer>; rel="type"',
      },
      body: "",
    });
    const created = putConfirmed(response.status);
    if (!created && !containerExists(response))
      throw new MusicWriteError(response.status, response.headers.get("etag"));
    await requirePrivate(new URL(path, root).href, created);
  }
}

/** Library documents read at the same time. */
const READS_AT_ONCE = 12;
// A song can share a document with thousands of other songs. Limit the
// number of documents requested, and stop an endless chain of folders.
const MAX_MEMBERS = 50_000;
const MAX_DEPTH = 32;
/** A read whose failure is handled when its turn comes, not when it happens. */
function started<T>(read: Promise<T>): Promise<T> {
  read.catch(() => {});
  return read;
}

/**
 * Listings are untrusted. Only descendants are followed, and only RDF documents are read.
 *
 * With `report`, a member that fails to read is reported and skipped. `retained` (the
 * documents of the last readable library) then keeps that member's last readable copy, so its
 * tracks and playlists stay visible behind the read notice instead of vanishing. Writes are
 * unaffected: they re-read the document or send its stored ETag conditionally.
 */
export async function loadLibrary(
  fetch: typeof globalThis.fetch,
  storage: string,
  report?: ReportMusicFailure,
  retained?: ReadonlyMap<string, MusicDocument>,
): Promise<Library> {
  const { dataset, documents } = await readDocuments(fetch, storage, report, retained);
  const models = readLibrary(dataset);
  const { tracks, albums, artists } = normalizeLibrary(models, musicRoot(storage));
  return { tracks, models, documents, albums, artists };
}

/** Use the same traversal for cleanup, keeping raw references without
 * reconstructing every playlist, artist and album per removed file. */
export async function checkMusicReferences(
  fetch: typeof globalThis.fetch,
  storage: string,
  index: ReturnType<typeof mediaIndex>,
  used: ReturnType<typeof mediaReferences>,
) {
  await readDocuments(fetch, storage, undefined, undefined, { index, used });
}

async function readDocuments(
  fetch: typeof globalThis.fetch,
  storage: string,
  report?: ReportMusicFailure,
  retained?: ReadonlyMap<string, MusicDocument>,
  inspect?: { index: ReturnType<typeof mediaIndex>; used: ReturnType<typeof mediaReferences> },
) {
  const root = normalizePodBase(storage);
  const scoped = createPodScopedFetch(root, { fetch, maxRedirects: 0 });
  const dataset = new Store();
  const documents = new Map<string, MusicDocument>();
  /** Fold back the last readable copies of a failed document, or of everything under a failed container. */
  function retain(failed: string) {
    for (const [url, doc] of retained ?? []) {
      if (
        documents.has(url) ||
        !(url === failed || (failed.endsWith("/") && url.startsWith(failed)))
      )
        continue;
      dataset.addQuads([...doc.dataset]);
      documents.set(url, doc);
    }
  }
  const base = musicRoot(root);
  // Audio is only read when it plays, and Music's own settings are read by themselves. What is
  // shared with others is a copy of songs that the library already has.
  const separate = ["history/", "files/", "shared/", "playback/", "trash/"].map(
    (name) => new URL(name, base).href,
  );
  const apart = new Set(
    ["preferences.json", "smart-playlists.json", "sharing.json"].map(
      (name) => new URL(name, base).href,
    ),
  );
  const visited = new Set<string>();
  const limited = createConcurrentMapper(READS_AT_ONCE);
  /** A readable document and, for a container, its members being read. */
  type Branch = { url: string; doc: MusicDocument; members: Member[] };
  type Member = { url: string; branch: Promise<Branch | undefined> };
  async function read(url: string): Promise<MusicDocument | undefined> {
    const response = await scoped(url, {
      headers: { Accept: "text/turtle, application/ld+json;q=0.9" },
    });
    if (inspect && response.ok && !completeRepresentation(response)) {
      void response.body?.cancel();
      throw new Error("Only part of the music library was returned.");
    }
    if (
      response.ok &&
      !rdfMediaTypes.has(extractMediaType(response.headers.get("content-type")) ?? "text/turtle")
    ) {
      await response.body?.cancel();
      if (inspect && (url.endsWith("/") || url.endsWith(".ttl")))
        throw new Error("Music couldn't read a library document.");
      return undefined;
    }
    // Reuse the response; the model still owns parsing and blank-node scoping.
    return loadMusic(async () => response, url);
  }
  /** Read a document and everything below it. Reads overlap; `collect` takes them in order. */
  async function walk(url: string, depth = 0, stamp?: string): Promise<Branch | undefined> {
    const cached = inspect?.index.get(url, stamp);
    if (cached && inspect) {
      inspect.used.add(cached);
      return undefined;
    }
    let doc: MusicDocument | undefined;
    try {
      [doc] = await limited([url], read);
    } catch (error) {
      if (
        error instanceof RdfFetchError &&
        error.status === 404 &&
        (inspect ? url === integration : depth === 0 || !report)
      )
        return undefined;
      throw error;
    }
    if (!doc) return undefined;
    if (inspect) {
      inspect.used.add(inspect.index.record(url, stamp, doc.dataset));
      if (!url.endsWith("/")) return undefined;
    }
    const members: Member[] = [];
    if (url.endsWith("/")) {
      const children = parseContainerMembers(doc.dataset, url, { scope: root }).filter(
        ({ url }) =>
          !visited.has(url) &&
          !apart.has(url) &&
          !separate.some((folder) => url.startsWith(folder)),
      );
      if (visited.size + children.length > MAX_MEMBERS || depth >= MAX_DEPTH)
        throw new ShownError(
          "Your music library has too many files or nested folders to read safely.",
        );
      const stamps = inspect ? listingStamps(doc.dataset, url) : undefined;
      for (const { url: child, container } of children) {
        visited.add(child);
        members.push({ url: child, branch: started(walk(child, depth + 1, container ? undefined : stamps?.get(child))) });
      }
    }
    return { url, doc, members };
  }
  /** Fold what was read into the library in listing order, however the answers arrived. */
  async function collect(branch: Branch | undefined): Promise<void> {
    if (!branch) return;
    dataset.addQuads([...branch.doc.dataset]);
    if (!branch.url.endsWith("/")) {
      documents.set(branch.url, branch.doc);
      return;
    }
    for (const member of branch.members) {
      try {
        await collect(await member.branch);
      } catch (error) {
        if (!report) throw error;
        report({ url: member.url, error, area: "library" });
        // A member deleted elsewhere (404, 410) is still reported, but its last copy is not
        // kept: that would bring the deleted track back behind the read notice.
        if (!(error instanceof RdfFetchError && (error.status === 404 || error.status === 410)))
          retain(member.url);
      }
    }
  }
  const integration = new URL("integrations/spotify/music/", root).href;
  const imported = started(walk(integration));
  await collect(await walk(base));
  try {
    await collect(await imported);
  } catch (error) {
    if (!report) throw error;
    report({ url: integration, error, area: "library" });
    retain(integration);
  }
  return { dataset, documents };
}

/**
 * Refreshes rendered tracks from the live library while keeping each row's album context:
 * album views pass album-specific copies of tracks that appear on several albums.
 */
export function withLiveState(
  tracks: MusicTrack[],
  live: readonly MusicTrack[] = [],
): MusicTrack[] {
  const current = new Map(live.map((track) => [track.id, track]));
  return tracks.map((track) => {
    const fresh = current.get(track.id);
    return fresh ? { ...fresh, albumId: track.albumId, albumTitle: track.albumTitle } : track;
  });
}

/** Names as people type them: "beyonce" finds "Beyoncé" and "dont" finds "Don’t". */
function fold(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/[\p{Mn}'’‘`]/gu, "")
    .toLocaleLowerCase();
}
/** Every word must appear somewhere in the text, in any order and any case. */
export function matcher(query: string): (text: string) => boolean {
  const words = fold(query).split(/\s+/u).filter(Boolean);
  return (text) => {
    const folded = fold(text);
    return words.every((word) => folded.includes(word));
  };
}
/** The songs that match, those with the words in their own title first. */
export function search(library: Library, query: string): MusicTrack[] {
  const matches = matcher(query);
  const start = fold(query).trim();
  const rank = (title: string) => (fold(title).startsWith(start) ? 0 : matches(title) ? 1 : 2);
  return library.tracks
    .filter((track) => matches(`${track.title} ${track.artist} ${track.albumTitle}`))
    .map((track) => ({ track, rank: rank(track.title) }))
    .sort((a, b) => a.rank - b.rank)
    .map(({ track }) => track);
}
export type TrackSort = "title" | "artist" | "albumTitle" | "added";
export function trackOrder(by: TrackSort): (a: MusicTrack, b: MusicTrack) => number {
  const compare = createNameComparator();
  // Within an album, songs follow its order; the title only decides between equals.
  const onAlbum = trackComparator(compare);
  const inAlbums = (a: MusicTrack, b: MusicTrack) =>
    compare(a.albumTitle, b.albumTitle) || a.albumId.localeCompare(b.albumId) || onAlbum(a, b);
  return (a, b) => {
    if (by === "title") return compare(a.title, b.title) || compare(a.artist, b.artist);
    if (by === "added") return b.added.localeCompare(a.added) || inAlbums(a, b);
    return (by === "artist" ? compare(a.artist, b.artist) : 0) || inAlbums(a, b);
  };
}
export const sortTracks = (tracks: readonly MusicTrack[], by: TrackSort): MusicTrack[] =>
  [...tracks].sort(trackOrder(by));

export function requireEtag(etag: string | null): string {
  if (!isStrongEtag(etag))
    throw new ShownError(
      "Your pod didn’t provide a version Music can use (a strong ETag). Refresh to check what was saved.",
    );
  return etag;
}
/** Settings and saved rules have the same version and size requirements on write and read. */
export async function saveMusicJson(
  scoped: typeof globalThis.fetch,
  url: string,
  current: string | null,
  value: unknown,
  maxBytes: number,
): Promise<string> {
  const body = JSON.stringify(value);
  if (new TextEncoder().encode(body).length > maxBytes)
    throw new ShownError("This is too large for Music to read back. Nothing was saved.");
  const headers = new Headers({ "Content-Type": "application/json" });
  if (current === null) headers.set("If-None-Match", "*");
  else headers.set("If-Match", requireEtag(current));
  const response = await scoped(url, { method: "PUT", headers, body });
  const tag = response.headers.get("etag");
  if (!putConfirmed(response.status)) throw new MusicWriteError(response.status, tag);
  if (isStrongEtag(tag)) return tag;
  const saved = await scoped(url, { cache: "no-cache" });
  const version = saved.headers.get("etag");
  if (saved.status !== 200) throw new MusicWriteError(saved.status, version);
  if ((await readBoundedText(saved, maxBytes)) !== body) throw new MusicWriteError(412, version);
  return requireEtag(version);
}
/** A queued deletion (202) or a multi-status result (207) can still fail. */
export const deletionConfirmed = (status: number) => [200, 204, 205].includes(status);
export function documentUrl(storage: string, iri: string): string {
  const target = new URL(
    assertWithinPodScope(normalizePodBase(storage), iri, { allowRoot: false }),
  );
  target.hash = "";
  return target.href;
}
export async function createDocument(
  fetch: typeof globalThis.fetch,
  storage: string,
  url: string,
  dataset: Store,
): Promise<void> {
  await saveMusic(fetch, storage, url, dataset, { ifNoneMatch: "*" });
}
