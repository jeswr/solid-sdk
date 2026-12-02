// AUTHORED-BY Claude Opus 4.8 (Fable unavailable) — re-review/upgrade candidate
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
import { type Photo, parsePhoto } from '../photos/photograph.js';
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
}

/** Options for {@link listGallery}. */
export interface ListGalleryOptions {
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

/** Stable order: alphabetical by name, locale-aware. */
function byName(a: { name: string }, b: { name: string }): number {
  return a.name.localeCompare(b.name);
}

/**
 * True when `child` names a direct member of the slash-terminated `container`: the
 * container URL plus exactly one path segment (optionally slash-terminated), with no
 * dot segment, query, fragment or percent-encoded separator a server might decode.
 */
function isDirectChild(child: string, container: string): boolean {
  if (!child.startsWith(container)) return false;
  const segment = child.slice(container.length);
  return /^(?!\.{1,2}\/?$)[^/?#]+\/?$/.test(segment) && !/%(2e|2f|5c)/i.test(segment);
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

  const container = new ContainerDataset(containerDataset, DataFactory).container;
  const folders: FolderEntry[] = [];
  const photoUrls: string[] = [];
  for (const child of container?.contains ?? []) {
    if (child.id === url) continue; // the container's self-description
    // The listing is pod data: a container the user can read but does not control could
    // list any URL. Only its own direct children are read (with the session fetch) or
    // offered as navigation targets.
    if (!isDirectChild(child.id, url)) continue;
    if (child.isContainer) {
      folders.push({ url: child.id, name: child.name });
    } else {
      photoUrls.push(child.id);
    }
  }

  // Read each photo document for its contentUrl/name/keywords. A per-item
  // failure (vanished, forbidden, not-a-photo, unparseable) is skipped so a
  // single bad resource never blanks the whole gallery — the same resilience
  // the data layer's PodStore.list() applies.
  const photos: PhotoEntry[] = [];
  for (const photoUrl of photoUrls) {
    try {
      const { dataset, etag } = await freshRdf(photoUrl, authedFetch);
      // Abort cooperatively between reads (freshRdf doesn't take a signal; this
      // stops the N+1 walk promptly when a newer navigation supersedes us).
      if (signal?.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }
      const photo = parsePhoto(photoUrl, dataset);
      if (photo !== undefined) {
        photos.push({ url: photoUrl, etag, photo });
      }
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') {
        throw error; // a real cancellation — let the caller's staleness guard see it
      }
      // otherwise skip this one photo and keep loading the rest
    }
  }

  folders.sort(byName);
  photos.sort((a, b) => byName({ name: a.photo.name }, { name: b.photo.name }));
  return { url, folders, photos };
}
