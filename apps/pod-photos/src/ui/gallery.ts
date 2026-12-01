// AUTHORED-BY Claude Opus 4.8 (Fable unavailable) — re-review/upgrade candidate
// (newest-first bounded shard walk + truncation flag by Claude Opus 5.5)
//
// The photo-gallery READ facade — the single place the gallery view enters the
// data layer. It composes the EXISTING data-layer primitives (`listContainer`
// for the LDP listing, `readResource` + `parsePhoto` for each photo document)
// into the shape one gallery screen needs: the sub-folders to navigate into,
// plus the photos (name + image `contentUrl` for a thumbnail) to lay out in a
// grid. It NEVER re-implements LDP/RDF reading and NEVER hand-builds quads.
//
// ── WAC-aware ────────────────────────────────────────────────────────────────
// The data layer's `listContainer` deliberately maps a 401/403/404 on the
// *container itself* to `[]` (a freshly-provisioned pod may register a container
// in the type index before it is created, or a reader may lack access to a
// sibling). A gallery screen, though, wants to tell "this folder is empty" apart
// from "you can't see this folder", so this facade does its OWN container GET
// and raises a typed {@link GalleryAccessError} on 401/403 — exactly the
// branch the view needs (401 → prompt login, 403 → "no access"). A 404 is a
// genuinely-missing container and surfaces as the underlying RdfFetchError.
//
// ── AUTH SEAM ────────────────────────────────────────────────────────────────
// Pass the host's pod-auth session fetch explicitly. The data layer defaults to
// unauthenticated global fetch and stays independent of the sign-in flow.

import { RdfFetchError } from '@jeswr/fetch-rdf';
import { ContainerDataset } from '@solid/object';
import { DataFactory } from 'n3';
import { type Photo, parsePhoto, thumbnailDocuments } from '../photos/photograph.js';
import { freshRdf } from '../pod/rdf.js';

/** A sub-folder to navigate into (an LDP sub-container of the current view). */
export interface FolderEntry {
  /** The sub-container URL (always ends in `/`). */
  url: string;
  /** Friendly name from the listing (else the URL tail). */
  name: string;
}

/** A photo tile: its document URL, ETag, and the parsed {@link Photo}. */
export interface PhotoEntry {
  /** The photo document URL (the RDF resource describing the photo). */
  url: string;
  /** ETag from the read — kept for a later conditional write. */
  etag: string | null;
  /** The parsed photo (name, `contentUrl` for the thumbnail, keywords, …). */
  photo: Photo;
}

/** One gallery screen: the sub-folders + the photos in the current container. */
export interface GalleryListing {
  /** The container being viewed (normalised, trailing slash). */
  url: string;
  /** Sub-containers, sorted by name — navigable folder tiles. */
  folders: FolderEntry[];
  /** Photos in this container, sorted by name — the thumbnail grid. */
  photos: PhotoEntry[];
  /**
   * True when an {@link ListGalleryOptions.aggregateShards} walk stopped at one of
   * its bounds, so older photos in the library are not in {@link photos}.
   */
  truncated: boolean;
}

/**
 * Bounds for {@link ListGalleryOptions.aggregateShards}: `@jeswr/pod-media-store` writes
 * `<library>/<yyyy>/<mm>/<document>`, so a library root holds year containers that hold
 * month containers. Two levels, a bounded number of containers and of documents read.
 */
export const SHARD_MAX_DEPTH = 2;
export const SHARD_MAX_CONTAINERS = 120;
/** At most this many photos are shown (binaries and thumbnail documents do not count). */
export const SHARD_MAX_DOCUMENTS = 1000;
/** At most this many documents are read, whatever they turn out to be. */
export const SHARD_MAX_READS = 3 * SHARD_MAX_DOCUMENTS;
const SHARD_NAME = [/\/\d{4}\/$/, /\/\d{2}\/$/] as const;

/** Listed media types that are never an RDF photo document (binaries). */
const BINARY_MEDIA_TYPE = /^(?:image|video|audio|model|font)\/|^application\/octet-stream$/;
/** `@solid/object` 0.6 returns the whole IANA type IRI as `mimeType`; take the type from it. */
const IANA_MEDIA_TYPE_IRI = /^http:\/\/www\.w3\.org\/ns\/iana\/media-types\/(.+)#Resource$/;

/** The media type a container listing advertises for a member, lower-cased, if any. */
function listedMediaType(advertised: string | undefined): string | undefined {
  if (advertised === undefined) return undefined;
  return (IANA_MEDIA_TYPE_IRI.exec(advertised)?.[1] ?? advertised).toLowerCase();
}

/** Options for {@link listGallery}. */
export interface ListGalleryOptions {
  /**
   * List a media-store library root: follow `ldp:contains` from the listing into
   * `<yyyy>/` then `<yyyy>/<mm>/` containers (no URL is constructed) and show their
   * photos in one grid, newest month first. Those shard containers are not shown as
   * folders. The walk is bounded ({@link SHARD_MAX_CONTAINERS},
   * {@link SHARD_MAX_DOCUMENTS}, {@link SHARD_MAX_READS}); when a bound cuts it short
   * the listing says so in {@link GalleryListing.truncated}.
   */
  aggregateShards?: boolean;
  /** Authenticated transport for pod reads; defaults to unauthenticated global fetch. */
  fetch?: typeof fetch;
  /**
   * A cooperative cancellation signal. The data layer's `freshRdf` does not (yet)
   * forward a signal to the underlying fetch, so this does NOT abort an in-flight
   * GET mid-byte; instead it is checked before the container read and before each
   * photo read, so an already-cancelled (or mid-walk cancelled) call rejects
   * promptly with an `AbortError` rather than completing wasted work. The hook's
   * request-id staleness guard is the real defence against stale state — this is
   * a best-effort early-out on top of it. (If `freshRdf` gains signal support,
   * thread it through here.)
   */
  signal?: AbortSignal;
}

/**
 * Raised when the pod refuses access (HTTP 401/403) to the container being
 * viewed. Distinct from a 404 (a genuinely-missing container, which surfaces as
 * the original {@link RdfFetchError}) so the view can branch: 401 → prompt
 * login, 403 → "you don't have access".
 */
export class GalleryAccessError extends Error {
  readonly status: 401 | 403;
  readonly url: string;
  constructor(status: 401 | 403, url: string, cause: unknown) {
    super(
      status === 401 ? `Authentication required to view ${url}` : `Forbidden: no access to ${url}`,
    );
    this.name = 'GalleryAccessError';
    this.status = status;
    this.cause = cause;
    this.url = url;
  }
}

interface Members {
  folders: FolderEntry[];
  documents: string[];
}

/** Split a container listing into sub-containers and documents (containment only). */
function readMembers(dataset: import('@rdfjs/types').DatasetCore, url: string): Members {
  const container = new ContainerDataset(dataset, DataFactory).container;
  const members: Members = { folders: [], documents: [] };
  for (const child of container?.contains ?? []) {
    if (child.id === url) continue; // the container's self-description
    if (!child.id.startsWith(url)) continue; // never leave the container we listed
    if (child.isContainer) {
      members.folders.push({ url: child.id, name: child.name });
      continue;
    }
    // The listing may advertise a member's media type (e.g. CSS's
    // `iana/media-types/image/png#Resource`); a binary is never a photo document.
    const mediaType = listedMediaType(child.mimeType);
    if (mediaType !== undefined && BINARY_MEDIA_TYPE.test(mediaType)) continue;
    members.documents.push(child.id);
  }
  return members;
}

/** One shard container's listing; an unreadable shard is skipped, a cancel is not. */
async function readShard(
  shardUrl: string,
  authedFetch: typeof fetch | undefined,
  signal: AbortSignal | undefined,
): Promise<Members | undefined> {
  try {
    const { dataset } = await freshRdf(shardUrl, authedFetch);
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    return readMembers(dataset, shardUrl);
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error;
    return undefined;
  }
}

/** Stable order: alphabetical by name, locale-aware. */
function byName(a: { name: string }, b: { name: string }): number {
  return a.name.localeCompare(b.name);
}

/**
 * Build one gallery screen for `containerUrl`: its direct sub-folders plus every
 * `schema:Photograph` resource in it (with the image `contentUrl` for a
 * thumbnail). The container URL is normalised to a trailing slash (LDP
 * containers are slash-terminated). One GET reads the container listing; each
 * photo document is then read so its `contentUrl`/name/keywords are available —
 * an individual photo that 404s, fails to parse, or isn't a Photograph is
 * skipped (resilience over strictness), but a 401/403 on the *container itself*
 * raises {@link GalleryAccessError}.
 *
 * @throws {GalleryAccessError} on 401 / 403 reading the container.
 * @throws {RdfFetchError} on any other non-2xx / network / parse failure of the
 *   container GET (e.g. 404 for a missing container) — re-thrown unchanged.
 */
export async function listGallery(
  containerUrl: string,
  options: ListGalleryOptions = {},
): Promise<GalleryListing> {
  const url = containerUrl.endsWith('/') ? containerUrl : `${containerUrl}/`;
  const { fetch: authedFetch, signal } = options;

  // Early-out before doing any work if we were handed an already-aborted signal
  // (e.g. a navigation superseded this load before its effect even ran).
  if (signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }

  // ONE GET for the container listing, with our own WAC branch (the data layer's
  // `listContainer` would have swallowed a 401/403 into `[]`).
  let containerDataset: import('@rdfjs/types').DatasetCore;
  try {
    ({ dataset: containerDataset } = await freshRdf(url, authedFetch));
  } catch (error) {
    if (error instanceof RdfFetchError && (error.status === 401 || error.status === 403)) {
      throw new GalleryAccessError(error.status, url, error);
    }
    throw error;
  }

  const root = readMembers(containerDataset, url);
  const folders: FolderEntry[] = [];
  const photoUrls: string[] = [];
  let truncated = false;
  // Containers still to read, with their depth below the root. Shards are queued
  // newest first (`<yyyy>/` and `<mm>/` names sort as numbers), so the bounds below
  // cut off the OLDEST photos rather than whichever the server listed last.
  const pending: { depth: number; members: Members }[] = [{ depth: 0, members: root }];
  let visited = 0;
  for (const next of pending) {
    photoUrls.push(...next.members.documents);
    const shards: FolderEntry[] = [];
    for (const folder of next.members.folders) {
      const isShard =
        options.aggregateShards === true &&
        next.depth < SHARD_MAX_DEPTH &&
        SHARD_NAME[next.depth]?.test(folder.url) === true;
      if (isShard) shards.push(folder);
      else if (next.depth === 0) folders.push(folder);
    }
    shards.sort((a, b) => (a.url < b.url ? 1 : a.url > b.url ? -1 : 0));
    for (const shard of shards) {
      if (visited >= SHARD_MAX_CONTAINERS) {
        truncated = true;
        break;
      }
      visited++;
      const members = await readShard(shard.url, authedFetch, signal);
      if (members) pending.push({ depth: next.depth + 1, members });
    }
  }

  // Read each photo document for its contentUrl/name/keywords. A per-item
  // failure (vanished, forbidden, not-a-photo, unparseable) is skipped so a
  // single bad resource never blanks the whole gallery — the same resilience
  // the data layer's PodStore.list() applies. An aggregated walk stops once it
  // has SHARD_MAX_DOCUMENTS photos to show, or after SHARD_MAX_READS reads.
  const photos: PhotoEntry[] = [];
  const parsed = new Set<string>();
  const thumbnails = new Set<string>();
  let shownCount = 0;
  let reads = 0;
  for (const photoUrl of photoUrls) {
    if (
      options.aggregateShards === true &&
      (shownCount >= SHARD_MAX_DOCUMENTS || reads >= SHARD_MAX_READS)
    ) {
      truncated = true;
      break;
    }
    reads++;
    try {
      const { dataset, etag } = await freshRdf(photoUrl, authedFetch);
      // Abort cooperatively between reads (freshRdf doesn't take a signal; this
      // stops the N+1 walk promptly when a newer navigation supersedes us).
      if (signal?.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }
      for (const thumb of thumbnailDocuments(photoUrl, dataset)) {
        if (thumbnails.has(thumb)) continue;
        thumbnails.add(thumb);
        // A thumbnail document read earlier was counted as a photo; uncount it.
        if (parsed.has(thumb)) shownCount--;
      }
      const photo = parsePhoto(photoUrl, dataset);
      if (photo !== undefined) {
        photos.push({ url: photoUrl, etag, photo });
        parsed.add(photoUrl);
        if (!thumbnails.has(photoUrl)) shownCount++;
      }
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') {
        throw error; // a real cancellation — let the caller's staleness guard see it
      }
      // otherwise skip this one photo and keep loading the rest
    }
  }
  // A thumbnail kept in its own document is the same asset as the image naming it.
  const shown = photos.filter((entry) => !thumbnails.has(entry.url));

  folders.sort(byName);
  shown.sort((a, b) => byName({ name: a.photo.name }, { name: b.photo.name }));
  return { url, folders, photos: shown, truncated };
}
