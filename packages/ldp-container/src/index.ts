// AUTHORED-BY Codex GPT-6.1-Sol
import { type DatasetCore, parseRdf } from "@jeswr/fetch-rdf";
import { assertWithinPodScope, isContainerUrl } from "@jeswr/guarded-fetch";
import { containedResources } from "./membership.js";

export { buildListingDataset, type ListingMetadata } from "./listing.js";
export { containedResources } from "./membership.js";

/** A checked, canonical member URL and its trailing-slash container classification. */
export interface ContainerMember {
  readonly url: string;
  readonly container: boolean;
}

/**
 * Read what a dataset says `containerUrl` contains, skipping unsafe entries independently.
 * Statements about any other subject are ignored.
 */
export function parseContainerMembers(
  dataset: DatasetCore,
  containerUrl: string,
  options: { scope: string; allowRoot?: boolean },
): ContainerMember[] {
  const base = new URL(containerUrl);
  const seen = new Set<string>();
  const members: ContainerMember[] = [];
  for (const resource of containedResources(dataset, containerUrl)) {
    try {
      if (resource.termType !== "NamedNode") continue;
      const absolute = new URL(resource.id, containerUrl).href;
      // Use the guard's returned value, including when stricter root handling is requested.
      const url = assertWithinPodScope(options.scope, absolute, {
        allowRoot: options.allowRoot ?? true,
      });
      assertWithinPodScope(containerUrl, url, { allowRoot: false });
      const member = new URL(url);
      if (member.origin === base.origin && member.pathname === base.pathname) continue;
      if (seen.has(url)) continue;
      seen.add(url);
      members.push({ url, container: isContainerUrl(url) });
    } catch {
      // A malformed identifier must not abort other members of an untrusted listing.
    }
  }
  return members;
}

/**
 * GET and parse an LDP listing; missing containers return null.
 * Inject a fetch that enforces the caller's redirect and credential policy.
 */
export async function readContainerMembers(
  fetch: typeof globalThis.fetch,
  containerUrl: string,
  options: {
    scope: string;
    package?: string;
    signal?: AbortSignal;
    /** Maximum listing bytes; defaults to 16 MiB. */
    maxBytes?: number;
    /** Maximum parsed quads; defaults to fetch-rdf's limit (1,000,000). */
    maxQuads?: number;
  },
): Promise<ContainerMember[] | null> {
  const url = assertWithinPodScope(options.scope, containerUrl, { allowRoot: true });
  const res = await fetch(url, {
    method: "GET",
    headers: { accept: "text/turtle, application/ld+json;q=0.9" },
    ...(options.signal !== undefined && { signal: options.signal }),
  });
  if (res.status === 404 || res.status === 410) {
    cancelBody(res);
    return null;
  }
  if (!res.ok) {
    cancelBody(res);
    throw new Error(
      `[${options.package ?? "ldp-container"}] listing container ${url} failed: ${res.status} ${res.statusText}`,
    );
  }
  const listed = finalUrl(res, url, options.scope);
  const dataset = await parseRdf(res.body ?? "", res.headers.get("content-type"), {
    baseIRI: listed,
    maxBytes: options.maxBytes ?? 16 * 1024 * 1024,
    ...(options.maxQuads !== undefined && { maxQuads: options.maxQuads }),
    ...(options.signal !== undefined && { signal: options.signal }),
  });
  return parseContainerMembers(dataset, listed, { scope: options.scope });
}

/** Where a redirect ended, if within the scope: the listing names that address as its subject. */
function finalUrl(response: Response, requested: string, scope: string): string {
  try {
    return assertWithinPodScope(scope, response.url, { allowRoot: true });
  } catch {
    // Empty for a constructed response; a proxying transport may report its own address.
    return requested;
  }
}

/** Best-effort cleanup must not delay a missing result or the original HTTP error. */
function cancelBody(response: Response): void {
  try {
    void response.body?.cancel().catch(() => {});
  } catch {
    // A locked or already-errored body must not replace the HTTP result.
  }
}
