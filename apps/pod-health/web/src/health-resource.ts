// AUTHORED-BY Claude Opus 4.8 (Fable unavailable) — re-review/upgrade candidate
// AUTHORED-BY Claude Fable 5.2 (public profile read, storage confinement through guarded-fetch,
// fallback reasons)
//
// health-resource.ts — discover WHICH health resource to show the logged-in user.
//
// Unlike Pod Docs (whose DocsStore owns container discovery internally), the
// pod-health data layer reads a SINGLE resource URL handed to it — it does no
// discovery. So the host shell derives that resource URL here, the Solid way:
//
//   1. TYPE-INDEX discovery (the interop convention). Read the profile's
//      `solid:publicTypeIndex` / `solid:privateTypeIndex`, fetch each index
//      document, and `locate(health:HealthRecord)`. A registration's
//      `solid:instance` IS a single record DOCUMENT → use it directly. A
//      registration with only a `solid:instanceContainer` points at a CONTAINER,
//      but the pod-health data layer reads a single record DOCUMENT (it does a
//      plain `fetchRdf` GET and deliberately does NOT trailing-slash the URL), so
//      a bare container URL is the WRONG shape — we resolve the conventional
//      record document INSIDE that container (`${container}record.ttl`).
//   2. FALLBACK to the conventional `${podRoot}health/record.ttl` DOCUMENT when no
//      usable registration is found. (NOT the `${podRoot}health/` container — the
//      data layer reads a record document, never a container listing.) Discovery
//      is a HINT, not a grant — the data layer still WAC-checks every GET.
//
// HOUSE-RULE CONTRACT: all RDF is read through @jeswr/fetch-rdf (fetch + parse)
// and typed accessors (@rdfjs/wrapper for the profile pointers; pod-health's own
// TypeIndexDataset for the registry). Never parse Turtle by hand, never build
// triples by string concatenation.
import { fetchRdf } from "@jeswr/fetch-rdf";
import { normalizePodBase, podScopedUrl } from "@jeswr/guarded-fetch";
import type { DatasetCore } from "@rdfjs/types";
import { NamedNodeAs, NamedNodeFrom, SetFrom, TermWrapper } from "@rdfjs/wrapper";
import { DataFactory } from "n3";
import { HealthClass, TypeIndexDataset } from "pod-health";

const SOLID = "http://www.w3.org/ns/solid/terms#";

/** The outcome of resource discovery: the URL to show + whether it is a fallback. */
export interface HealthResource {
  /**
   * The health RECORD DOCUMENT URL to pass to <HealthRecords resourceUrl> (e.g.
   * `${podRoot}health/record.ttl`). Always a single LDP resource the data layer
   * can GET — never a container.
   */
  resourceUrl: string;
  /**
   * True when `resourceUrl` came from the conventional `${podRoot}health/record.ttl`
   * fallback rather than a Type-Index registration — the host surfaces a banner.
   */
  isFallback: boolean;
  /**
   * Why the fallback was used: nothing is registered (`unregistered`), the profile or an index
   * could not be read (`unreadable`), or the only registration points outside the session's
   * pod root (`outside`). Absent when the record was discovered.
   */
  reason?: "unregistered" | "unreadable" | "outside";
}

/**
 * Whether `url` is in the pod rooted at `podRoot`. Health data is read only from there. The
 * decision is guarded-fetch's `podScopedUrl` (same HTTP(S) origin, path prefix on a segment
 * boundary after dot segments are resolved, no credentials, no percent-encoded separator). Three
 * refusals this check always made are kept on top of it: a relative reference, the root written
 * without its trailing slash, and a percent-encoded dot left in the path.
 */
export function isInPod(url: string, podRoot: string): boolean {
  const scoped = URL.canParse(url) ? podScopedUrl(podRoot, url) : undefined;
  if (scoped === undefined) return false;
  // `https:other.example/x` parses alone as another host but resolves against the root as a
  // relative path. The address callers go on to use is the one parsed alone, so it must be the
  // address that was checked.
  const given = new URL(url);
  const { origin, pathname } = new URL(scoped);
  return (
    given.origin === origin &&
    given.pathname === pathname &&
    pathname.startsWith(new URL(normalizePodBase(podRoot)).pathname) &&
    !/%2e/i.test(pathname)
  );
}

/** The conventional record-document filename inside a health container. */
const RECORD_DOC = "record.ttl";

/**
 * Read the `solid:publicTypeIndex` + `solid:privateTypeIndex` pointers off the
 * WebID subject of an already-fetched profile dataset, via a @rdfjs/wrapper
 * TermWrapper (no `@solid/object` accessor ships for the type index). Returns a
 * de-duplicated list of index-document URLs (0–2).
 */
function typeIndexUrls(webId: string, dataset: DatasetCore): string[] {
  const subject = new TermWrapper(webId, dataset, DataFactory);
  const out = new Set<string>();
  for (const pred of [`${SOLID}publicTypeIndex`, `${SOLID}privateTypeIndex`]) {
    for (const url of SetFrom.subjectPredicate(
      subject,
      pred,
      NamedNodeAs.string,
      NamedNodeFrom.string,
    )) {
      out.add(url);
    }
  }
  return [...out];
}

/** Ensure a container URL ends in a single trailing slash. */
function asContainer(url: string): string {
  return url.endsWith("/") ? url : `${url}/`;
}

/**
 * Discover the health RECORD DOCUMENT URL to show. Reads the WebID profile with
 * the PUBLIC fetch (a WebID document is public; the session credential is never
 * offered to it), then tries Type-Index discovery against every index the profile
 * advertises, preferring a `solid:instance` (a real single record document) over
 * a `solid:instanceContainer` (a container — resolved to `${container}record.ttl`
 * since the data layer reads a document, not a container listing). Falls back to
 * the conventional `${podRoot}health/record.ttl` document when the profile can't
 * be read, nothing usable is registered, or an index document can't be read (a
 * private index may be WAC-gated, or absent — CSS does not seed type indexes),
 * and records which in `reason`.
 *
 * CONFINEMENT: the profile and its indexes are data other apps (and, for a public
 * index with a loose ACL, other people) can write, and the result is read with
 * the session's authenticated fetch and shown as "Your health records". So an
 * index document is read with the session fetch only when it lies inside
 * `podRoot` (otherwise with the public fetch), and a registered record is
 * accepted only inside `podRoot`.
 *
 * The returned `resourceUrl` is ALWAYS a single document, never a container.
 * Never throws: discovery failure degrades to the convention, never an error
 * screen.
 *
 * @param webId       the authenticated user's WebID.
 * @param podRoot     the derived pod root (always ends in "/").
 * @param fetchImpl   the session's authenticated fetch, for index documents inside the pod.
 * @param publicFetch credential-free fetch for the profile and for index documents outside
 *   the pod; defaults to the global fetch.
 */
export async function discoverHealthResource(
  webId: string,
  podRoot: string,
  fetchImpl?: typeof fetch,
  publicFetch?: typeof fetch,
): Promise<HealthResource> {
  // The conventional fallback is the record DOCUMENT, not the container: the data
  // layer reads a single resource (`readHealth` → `fetchRdf` GET, no trailing
  // slash), so a bare `${podRoot}health/` container would be the wrong shape.
  const conventional = (reason: NonNullable<HealthResource["reason"]>): HealthResource => ({
    resourceUrl: `${asContainer(podRoot)}health/${RECORD_DOC}`,
    isFallback: true,
    reason,
  });
  const read = (url: string, fetcher: typeof fetch | undefined) =>
    fetchRdf(url, fetcher ? { fetch: fetcher } : undefined);

  let profileDataset: DatasetCore;
  try {
    ({ dataset: profileDataset } = await read(webId, publicFetch));
  } catch {
    // The profile is unreadable here (it was readable at login, so this is a
    // transient/permission edge) — degrade to the convention.
    return conventional("unreadable");
  }

  let containerHit: string | undefined;
  let reason: NonNullable<HealthResource["reason"]> = "unregistered";

  for (const indexUrl of typeIndexUrls(webId, profileDataset)) {
    let indexDataset: DatasetCore;
    try {
      ({ dataset: indexDataset } = await read(
        indexUrl,
        isInPod(indexUrl, podRoot) ? fetchImpl : publicFetch,
      ));
    } catch (error) {
      // An unreadable index (403 on a private index, network) is "may exist", not
      // authoritative — skip it and try the next / fall back. One that does not exist
      // registers nothing.
      const status = (error as { status?: unknown } | null)?.status;
      if (status !== 404 && status !== 410) reason = "unreadable";
      continue;
    }
    for (const loc of new TypeIndexDataset(indexDataset, DataFactory).locate(
      HealthClass.HealthRecord,
    )) {
      const target = loc.instance ?? loc.container;
      if (target && !isInPod(target, podRoot)) {
        // Never read a registration that points out of the pod; keep looking.
        reason = "outside";
        continue;
      }
      // A `solid:instance` is already a single record DOCUMENT — the ideal match,
      // return it immediately.
      if (loc.instance) return { resourceUrl: loc.instance, isFallback: false };
      // A `solid:instanceContainer` is a CONTAINER, not a document. Remember it as
      // a weaker hit; keep scanning for an instance.
      if (loc.container && !containerHit) containerHit = loc.container;
    }
  }

  // A container-only registration → resolve the conventional record document
  // INSIDE it (the data layer reads a document, not a container listing).
  if (containerHit) {
    return {
      resourceUrl: new URL(RECORD_DOC, normalizePodBase(containerHit)).href,
      isFallback: false,
    };
  }
  return conventional(reason);
}
