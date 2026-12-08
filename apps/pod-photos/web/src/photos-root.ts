// AUTHORED-BY Claude Opus 4.8 (Fable unavailable) — re-review/upgrade candidate
// AUTHORED-BY Claude Fable 5.2 (storage confinement through guarded-fetch, fallback reasons,
// session fetch for an index on any verified storage)
//
// photos-root.ts — derive the gallery ROOT container <PhotoGallery rootUrl> needs
// from the authenticated session.
//
// WHY THIS LIVES IN THE HOST (not the auth seam): the auth seam's deriveSession()
// is app-agnostic — it only yields a correct POD ROOT + WebID. WHERE this app's
// photos live under that pod root is a Pod-Photos concern, so it is resolved here,
// using the library's own read-only Type-Index primitives — NEVER a bespoke
// parser, and NEVER the write/bootstrap path (`ensureTypeRegistrations`, which
// would mint a private index just to read it).
//
// DISCOVERY (first that yields a value):
//   1. the user's Type Index: read the profile's solid:*TypeIndex links
//      (`typeIndexLinks`), fetch the index, and `locate(schema:Photograph)` for a
//      registered `solid:instanceContainer` — the canonical cross-app discovery
//      signal, so photos registered by Pod Photos (or any other app) are found
//      wherever the owner chose to store them.
//   2. fallback: the conventional `${podRoot}photos/` slug (PHOTOS_SLUG). The view
//      surfaces a small banner when this fallback is used (see App.tsx).
//
// Reads go through the library's `freshRdf` with the host's explicit pod-auth
// fetch. Omitting it uses the unauthenticated global fetch. A Type Index outside
// the account's verified storages is never read with the session fetch: it gets
// the public fetch.

import {
  freshRdf,
  PHOTOGRAPH_CLASS,
  PHOTOS_SLUG,
  podScopedUrl,
  TypeIndexDataset,
  typeIndexLinks,
} from "@jeswr/pod-photos";
import { DataFactory } from "n3";

export interface PhotosRoot {
  /** The container URL passed to <PhotoGallery rootUrl> (always ends in "/"). */
  rootUrl: string;
  /** True when the root came from the conventional fallback, not the Type Index. */
  isFallback: boolean;
  /**
   * Why the fallback was used: no index registers the class (`unregistered`), an advertised
   * index or the profile could not be read (`unreadable`), or the registration points
   * outside the session's pod root (`outside`). Absent when the root was discovered.
   */
  reason?: "unregistered" | "unreadable" | "outside";
}

/**
 * True when `url` is `root` or below it. The decision is guarded-fetch's `podScopedUrl` (same
 * HTTP(S) origin, path prefix on a segment boundary after dot segments are resolved, no
 * credentials, no percent-encoded separator a server might decode). Two refusals are kept on
 * top of it, because a registered container is an absolute, slash-terminated address: a
 * relative reference, and the root written without its trailing slash.
 */
export function isInsidePodRoot(url: string, root: string): boolean {
  const scoped = URL.canParse(url) ? podScopedUrl(root, url) : undefined;
  if (scoped === undefined) return false;
  // `https:other.example/x` parses alone as another host but resolves against the root as a
  // relative path. The address callers go on to use is the one parsed alone, so it must be the
  // address that was checked.
  const given = new URL(url);
  const { origin, pathname } = new URL(scoped);
  return (
    given.origin === origin &&
    given.pathname === pathname &&
    pathname.startsWith(new URL(asContainer(root)).pathname)
  );
}

/** Ensure a container URL ends in a single trailing slash. */
function asContainer(url: string): string {
  return url.endsWith("/") ? url : `${url}/`;
}

/** The conventional fallback container: `${podRoot}photos/`. */
function conventionalRoot(podRoot: string): string {
  return asContainer(new URL(PHOTOS_SLUG, asContainer(podRoot)).toString());
}

/**
 * Resolve the photos gallery root for a session. Tries Type-Index discovery of
 * the `schema:Photograph` container first; on ANY discovery failure (no index,
 * unreadable index, no registration, a registration outside the pod root) it
 * falls back to `${podRoot}photos/` and flags `isFallback` with the `reason`, so
 * the UI can say which. Discovery is best-effort: a failure to read the index
 * must never block the gallery.
 *
 * The located container comes from profile and index data that other apps (or,
 * for a public index with a loose ACL, other people) can write, and the gallery
 * then reads it with the session's authenticated fetch under the title "Your
 * photos". It is therefore accepted only inside `podRoot`.
 *
 * The indexes themselves are named by the profile, so one is read with the session
 * fetch only inside one of `credentialRoots`; anywhere else it is read with
 * `publicFetch`. A private index on a storage that is not among them counts as
 * unreadable. `credentialRoots` decide only which fetch reads an index: a located
 * container is still accepted only inside `podRoot`.
 *
 * @param opts.fetchImpl - authenticated transport for the profile and for index
 *   documents inside `credentialRoots`; omit to use the unauthenticated global fetch.
 * @param opts.publicFetch - credential-free transport for every other index
 *   document; omit to use the unauthenticated global fetch.
 * @param opts.credentialRoots - the storages the sign-in core has verified for this
 *   account (never storages the profile merely claims); defaults to `podRoot` alone.
 */
export async function resolvePhotosRoot(opts: {
  webId: string;
  podRoot: string;
  fetchImpl?: typeof fetch;
  publicFetch?: typeof fetch;
  credentialRoots?: readonly string[];
}): Promise<PhotosRoot> {
  const { webId, podRoot, fetchImpl, publicFetch, credentialRoots = [podRoot] } = opts;
  const fallback = (reason: NonNullable<PhotosRoot["reason"]>): PhotosRoot => ({
    rootUrl: conventionalRoot(podRoot),
    isFallback: true,
    reason,
  });
  let indexUrls: string[];
  try {
    const { dataset: profile } = await freshRdf(webId, fetchImpl);
    const links = typeIndexLinks(webId, profile);
    // Try BOTH advertised indexes in priority order (private first, then public): a private
    // index may lack the registration (or be unreadable) while the public one has it.
    indexUrls = [links.privateIndex, links.publicIndex].filter(
      (u): u is string => typeof u === "string" && u.length > 0,
    );
  } catch {
    return fallback("unreadable");
  }
  let reason: NonNullable<PhotosRoot["reason"]> = "unregistered";
  for (const indexUrl of indexUrls) {
    const located = await locatePhotographContainer(
      indexUrl,
      credentialRoots.some((root) => isInsidePodRoot(indexUrl, root)) ? fetchImpl : publicFetch,
    );
    if (located === "unreadable") {
      reason = "unreadable";
    } else if (located !== undefined) {
      if (isInsidePodRoot(located, podRoot))
        return { rootUrl: asContainer(located), isFallback: false };
      // Keep looking: the other index may hold a usable registration.
      reason = "outside";
    }
  }
  return fallback(reason);
}

/**
 * Locate the first registered `schema:Photograph` `solid:instanceContainer` in one
 * Type Index document. Returns `undefined` when the index has no usable
 * registration (or does not exist), and `"unreadable"` when it is forbidden / failing / unparseable —
 * so the caller can try the NEXT advertised index (an unreadable private index
 * must not stop the public index from being consulted) and still tell the user
 * the truth afterwards.
 */
async function locatePhotographContainer(
  indexUrl: string,
  fetchImpl?: typeof fetch,
): Promise<string | undefined> {
  try {
    const { dataset: indexDs } = await freshRdf(indexUrl, fetchImpl);
    const index = new TypeIndexDataset(indexDs, DataFactory);
    return index
      .locate(PHOTOGRAPH_CLASS)
      .map((l) => l.container)
      .find((c): c is string => typeof c === "string" && c.length > 0);
  } catch (error) {
    // An advertised index that does not exist registers nothing; anything else (401, 403,
    // 5xx, network, parse) means we could not look.
    const status = (error as { status?: unknown } | null)?.status;
    return status === 404 || status === 410 ? undefined : "unreadable";
  }
}
