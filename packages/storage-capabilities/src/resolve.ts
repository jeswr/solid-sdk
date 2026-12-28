// AUTHORED-BY GPT-6.1-Sol
import { parseRdf } from "@jeswr/fetch-rdf";
import { createMemoryCache } from "./cache.js";
import { CapabilitiesError } from "./errors.js";
import { discardBody, httpUrl, readBody, request } from "./http.js";
import { parseLinkHeaders } from "./link.js";
import { parseLwsDescription } from "./lws-description.js";
import { notificationDocumentLoader } from "./notification-context.js";
import { isWithinRoot } from "./prefix.js";
import { parseSolidDescription } from "./solid-description.js";
import { inTurn } from "./turns.js";
import type { DescriptionCache, ResolveOptions, StorageDescription } from "./types.js";
import { PIM, SOLID, SSD } from "./vocab.js";

const DEFAULT_TTL_MS = 3_600_000;
const LWS_STORAGE = "https://www.w3.org/ns/lws#storage";
// Increment whenever parser changes invalidate previously derived feature evidence.
const PARSED_CACHE_VERSION = 4;
/** Shared module default so `capabilities()` and the resolver see the same records. */
export const defaultCache = createMemoryCache();

function linksFor(url: string, headers: Headers) {
  return parseLinkHeaders(headers.get("link"), url).filter((link) => link.context === url);
}

function maxAge(headers: Headers, fallback = DEFAULT_TTL_MS): number {
  const match = /(?:^|,)\s*max-age\s*=\s*(?:"(\d+)"|(\d+))\s*(?=,|$)/i.exec(
    headers.get("cache-control") ?? "",
  );
  const milliseconds = match ? Number(match[1] ?? match[2]) * 1000 : Number.NaN;
  return Number.isSafeInteger(milliseconds) ? milliseconds : fallback;
}

async function head(url: string, options: ResolveOptions): Promise<Headers> {
  const response = await request(url, options, { method: "HEAD" });
  await discardBody(response);
  return response.headers;
}

async function solidRoot(url: string, headers: Headers, options: ResolveOptions) {
  let candidate = httpUrl(url);
  candidate.search = "";
  if (
    linksFor(url, headers).some((link) => link.rel.includes("type") && link.target === PIM.Storage)
  ) {
    // Without its query, the root is another request than the one these headers answered.
    return {
      root: candidate.href,
      headers: candidate.href === url ? headers : undefined,
      evidence: [],
    };
  }
  const limit = options.maxAncestorProbes ?? 8;
  if (!Number.isSafeInteger(limit) || limit < 0) {
    throw new CapabilitiesError(
      "description-invalid",
      url,
      "maxAncestorProbes must be a nonnegative integer",
    );
  }
  for (let count = 0; count < limit && candidate.pathname !== "/"; count++) {
    // Path arithmetic is only for Solid; LWS containment comes from its CID instead.
    candidate = new URL(candidate.pathname.endsWith("/") ? "../" : "./", candidate);
    const parent = candidate.href;
    const headers = await head(parent, options);
    if (
      linksFor(parent, headers).some(
        (link) => link.rel.includes("type") && link.target === PIM.Storage,
      )
    ) {
      return { root: parent, headers, evidence: [] };
    }
  }
  return { root: `${candidate.origin}/`, headers: undefined, evidence: ["assumed-origin-root"] };
}

async function fetchDescription(
  base: StorageDescription,
  descriptionUrl: string,
  resourceUrl: string,
  options: ResolveOptions,
  refreshing: boolean,
): Promise<StorageDescription> {
  const destination = httpUrl(descriptionUrl);
  const foreign = destination.origin !== httpUrl(resourceUrl).origin;
  // SSD-CLI-18 applies to both protocols, including direct cached refreshes.
  if (foreign) {
    throw new CapabilitiesError(
      "root-mismatch",
      descriptionUrl,
      "Storage description has a foreign origin",
    );
  }
  const headers = new Headers({
    accept:
      base.protocol === "lws"
        ? "application/lws+cid, application/cid;q=0.9, application/ld+json;q=0.8"
        : "application/ld+json, text/turtle;q=0.9",
  });
  if (refreshing && base.etag !== null) headers.set("if-none-match", base.etag);
  const response = await request(destination.href, options, {
    method: "GET",
    headers,
  });
  if (response.status === 304 && refreshing) {
    await discardBody(response);
    return {
      ...base,
      fetchedAt: (options.now ?? Date.now)(),
      etag: response.headers.get("etag") ?? base.etag,
      maxAgeMs: maxAge(response.headers, base.maxAgeMs),
    };
  }
  if (!response.ok) {
    await discardBody(response);
    throw new CapabilitiesError(
      "description-unreachable",
      descriptionUrl,
      "Storage description is unreachable",
      response.status,
    );
  }
  const body = await readBody(response, descriptionUrl);
  let parsed: StorageDescription;
  try {
    if (base.protocol === "lws") {
      parsed = parseLwsDescription(JSON.parse(body), destination.href, resourceUrl);
    } else {
      const dataset = await parseRdf(body, response.headers.get("content-type"), {
        baseIRI: destination.href,
        documentLoader: notificationDocumentLoader,
      });
      parsed = {
        ...base,
        // SSD-CLI-16: an assumed origin root cannot authorize root-scoped entries.
        ...parseSolidDescription(
          dataset,
          base.root,
          base.evidence?.includes("assumed-origin-root") ?? false,
        ),
      };
    }
  } catch (error) {
    if (error instanceof CapabilitiesError) throw error;
    throw new CapabilitiesError(
      "description-invalid",
      descriptionUrl,
      "Storage description could not be parsed",
    );
  }
  return {
    ...parsed,
    fetchedAt: (options.now ?? Date.now)(),
    etag: response.headers.get("etag"),
    maxAgeMs: maxAge(response.headers),
  };
}

/**
 * Resolve ADR-002's storage description from any resource, reusing cached root prefixes.
 * Uses only the injected fetch and clock; fresh cache hits make no requests. Expired
 * descriptions refresh directly with a conditional GET, without repeating discovery.
 * Calls made together for one `url` and cache take turns, so the server is asked once.
 * @throws {CapabilitiesError} For missing links, transport, parsing or origin failures.
 */
export async function resolveStorageDescription(
  url: string,
  options: ResolveOptions,
): Promise<StorageDescription> {
  return resolveAnnouncing(url, options);
}

/**
 * {@link resolveStorageDescription}, telling `onSolidRoot` the root of a Solid storage as soon as
 * discovery has found it, before the description is read. `head` is the root's own HEAD response
 * when discovery made one. A cached description announces nothing.
 */
export async function resolveAnnouncing(
  url: string,
  options: ResolveOptions,
  onSolidRoot?: (root: string, head: Headers | undefined) => void,
): Promise<StorageDescription> {
  const resource = httpUrl(url).href;
  const cache = options.cache ?? defaultCache;
  return inTurn(cache, `description ${resource}`, options.signal, () =>
    discover(resource, options, cache, onSolidRoot),
  );
}

async function discover(
  resource: string,
  options: ResolveOptions,
  cache: DescriptionCache,
  onSolidRoot?: (root: string, head: Headers | undefined) => void,
): Promise<StorageDescription> {
  const storageId = await cache.lookupPrefix(resource);
  let cached = storageId === undefined ? undefined : await cache.get(storageId);
  let invalidationId = storageId;
  try {
    if (
      cached &&
      (cached.version !== PARSED_CACHE_VERSION ||
        cached.description.evidence?.includes("assumed-origin-root"))
    ) {
      // Assumed roots retain their provenance in the cached description, but cannot
      // establish storage containment for a prefix hit, even at the current version.
      await cache.delete(cached.description.id);
      cached = undefined;
    }
    if (cached) {
      if (
        httpUrl(cached.description.root).origin !== httpUrl(resource).origin ||
        (cached.description.descriptionUrl !== null &&
          httpUrl(cached.description.descriptionUrl).origin !== httpUrl(resource).origin)
      ) {
        throw new CapabilitiesError(
          "root-mismatch",
          resource,
          "Cached storage has a foreign origin",
        );
      }
      if (!isWithinRoot(resource, cached.description.root)) {
        // A stale prefix (the storage root moved): rediscover instead of misattributing.
        cached = undefined;
        invalidationId = undefined;
      }
    }
    if (cached) {
      if (
        (options.now ?? Date.now)() <
        cached.description.fetchedAt + cached.description.maxAgeMs
      ) {
        return cached.description;
      }
      if (cached.description.descriptionUrl !== null) {
        const description = await fetchDescription(
          cached.description,
          cached.description.descriptionUrl,
          resource,
          options,
          true,
        );
        await cache.set(description.id, {
          version: PARSED_CACHE_VERSION,
          description,
          // A 304 keeps the original entry arrays; a replacement body must be probed anew.
          ...(description.services === cached.description.services && cached.probe
            ? { probe: cached.probe }
            : {}),
        });
        await cache.rememberPrefix(description.root, description.id);
        if (isWithinRoot(resource, description.root)) return description;
        // The refreshed root no longer contains this resource: discover its storage afresh.
        invalidationId = undefined;
      }
    }
    const headers = options.seedHeaders ?? (await head(resource, options));
    const links = linksFor(resource, headers);
    const lws = links.find((link) => link.rel.includes(LWS_STORAGE));
    const solid = links.find((link) => link.rel.includes(SOLID.storageDescription.toLowerCase()));
    const legacy =
      headers.get("updates-via") ??
      links.find(
        (link) =>
          link.rel.includes("updates-via") ||
          link.rel.includes("http://www.w3.org/ns/solid/terms#updatesvia"),
      )?.target;
    // SSD-CLI-18: a description on another origin is never read. A Solid server may still link one
    // (CSS with a hostname per pod serves a single description from its own), so such a pod is
    // taken as one without a description, and its features come from its own headers.
    const foreign =
      !lws && solid !== undefined && httpUrl(solid.target).origin !== httpUrl(resource).origin;
    if (!lws && !solid && !legacy) throw new CapabilitiesError("no-storage-link", resource);
    const discovery = lws
      ? { root: resource, headers: undefined, evidence: [] }
      : await solidRoot(resource, headers, options);
    const evidence = [...discovery.evidence, ...(foreign ? ["foreign-description-ignored"] : [])];
    let description: StorageDescription = {
      protocol: lws ? "lws" : "solid",
      id: lws ? lws.target : discovery.root,
      root: discovery.root,
      owner: null,
      descriptionUrl: lws?.target ?? (foreign ? null : solid?.target) ?? null,
      services: [],
      capabilities: [],
      verificationMethods: [],
      sources: [lws ? "lws-cid" : solid && !foreign ? "solid-description" : "probe"],
      fetchedAt: (options.now ?? Date.now)(),
      etag: null,
      maxAgeMs: maxAge(headers),
      ...(evidence.length ? { evidence } : {}),
    };
    invalidationId = description.id;
    const announce = () => {
      // Seeded headers are the caller's, from a response this discovery did not see.
      const { headers: seen } = discovery;
      if (!lws) onSolidRoot?.(discovery.root, seen === options.seedHeaders ? undefined : seen);
    };
    if (description.descriptionUrl !== null) {
      const reading = fetchDescription(
        description,
        description.descriptionUrl,
        resource,
        options,
        false,
      );
      announce();
      description = await reading;
    } else if (legacy) {
      let endpoint: URL;
      try {
        endpoint = new URL(legacy, resource);
        if (!["ws:", "wss:"].includes(endpoint.protocol) || endpoint.username || endpoint.password)
          throw new Error();
      } catch {
        throw new CapabilitiesError(
          "description-invalid",
          resource,
          "Invalid Updates-Via endpoint",
        );
      }
      description.services = [
        {
          type: [SSD.SolidNotificationService, SSD.LegacyUpdatesVia],
          endpoint: endpoint.href,
          extra: {},
        },
      ];
    }
    if (description.descriptionUrl === null) announce();
    await cache.set(description.id, { version: PARSED_CACHE_VERSION, description });
    if (!description.evidence?.includes("assumed-origin-root")) {
      await cache.rememberPrefix(description.root, description.id);
    }
    return description;
  } catch (error) {
    if (
      invalidationId !== undefined &&
      error instanceof CapabilitiesError &&
      (error.code === "root-mismatch" || error.status === 404 || error.status === 410)
    ) {
      await cache.delete(invalidationId);
    }
    throw error;
  }
}
