// AUTHORED-BY Codex GPT-6
import { fetchRdf, RdfFetchError } from "@jeswr/fetch-rdf";
import { containedResources, parseContainerMembers } from "@jeswr/ldp-container";
import type { DatasetCore } from "@rdfjs/types";
import { DatasetWrapper, TermWrapper } from "@rdfjs/wrapper";
import { DataFactory } from "n3";

/** Only for comparing references. Requests always use the original, scoped address. */
export function mediaPath(value: string): string {
  const url = new URL(value);
  try {
    return url.origin + decodeURIComponent(url.pathname);
  } catch {
    return url.origin + url.pathname;
  }
}

class MediaDocument extends DatasetWrapper {
  *paths() {
    // A card may display only the first value, or skip an incomplete record.
    // Both IRI and literal URLs occur in imported libraries.
    for (const term of this.matchObjectsOf(TermWrapper)) {
      if (
        (term.termType === "NamedNode" || term.termType === "Literal") &&
        URL.canParse(term.value)
      )
        yield mediaPath(term.value);
    }
  }
}

/** Only reuse a read when a fresh listing describes the same settled file.
 * Some pods round modification times to a second. Never cache a read in
 * that window, or guess from the folder ETag or the file name. */
export function listingStamps(dataset: DatasetCore, folder: string) {
  const stamps = new Map<string, string>();
  const now = Date.now();
  for (const entry of containedResources(dataset, folder)) {
    try {
      const at = entry.modified?.getTime();
      const size = entry.size;
      if (at !== undefined && now - at >= 10_000 && Number.isSafeInteger(size))
        stamps.set(entry.id, `${at}:${size}`);
    } catch {
      // A missing or malformed hint costs one read.
    }
  }
  return stamps;
}

/** The caller supplies a pod-scoped transport that rejects partial listings. */
export async function mediaListing(fetch: typeof globalThis.fetch, folder: string, signal: AbortSignal) {
  try {
    const { dataset } = await fetchRdf(folder, {
      fetch: (input, init) => fetch(input, { ...init, method: "GET" }),
      signal,
    });
    const stamps = listingStamps(dataset, folder);
    return parseContainerMembers(dataset, folder, { scope: folder }).map((entry) => ({
      ...entry,
      stamp: stamps.get(entry.url),
    }));
  } catch (error) {
    if (error instanceof RdfFetchError && (error.status === 404 || error.status === 410)) return [];
    throw error;
  }
}

export function mediaPaths(dataset: DatasetCore, folder: string) {
  const prefix = mediaPath(folder);
  const paths = new Set<string>();
  for (const path of new MediaDocument(dataset, DataFactory).paths())
    if (path.startsWith(prefix)) paths.add(path);
  return paths;
}

/** Bounded in-memory summaries for one open library. */
export function documentIndex<T>(limit: number) {
  const documents = new Map<string, { stamp: string; value: T; size: number }>();
  let length = 0;
  return {
    get(url: string, stamp: string | undefined) {
      const known = documents.get(url);
      return known && known.stamp === stamp ? known.value : undefined;
    },
    set(url: string, stamp: string | undefined, value: T, cost: number) {
      const size = url.length + cost;
      if (!stamp || size > limit) return;
      length -= documents.get(url)?.size ?? 0;
      if (length + size > limit) {
        documents.clear();
        length = 0;
      }
      documents.set(url, { stamp, value, size });
      length += size;
    },
  };
}

/** Store only raw references in scope, including secondary values that
 * the cards don't display. */
export function mediaIndex(folder: string) {
  const documents = documentIndex<ReadonlySet<string>>(16 * 1024 * 1024);
  return {
    get: documents.get,
    record(url: string, stamp: string | undefined, dataset: DatasetCore) {
      const paths = mediaPaths(dataset, folder);
      let size = 0;
      for (const path of paths) size += path.length;
      documents.set(url, stamp, paths, size);
      return paths;
    },
  };
}

/** Index the candidates once, even when checking thousands of Trash records. */
export function matchingPaths(files: Iterable<string>) {
  const wanted = Map.groupBy(files, mediaPath);
  return function* matches(paths: Iterable<string>) {
    for (const path of paths) yield* wanted.get(path) ?? [];
  };
}

export function mediaReferences(files: Iterable<string>) {
  const matches = matchingPaths(files);
  const used = new Set<string>();
  return {
    add(paths: Iterable<string>, ignore?: (url: string) => boolean) {
      for (const url of matches(paths)) if (!ignore?.(url)) used.add(url);
    },
    has: (url: string) => used.has(url),
  };
}

/** A range or a page cannot prove the absence of references. */
export function completeRepresentation(response: Response): boolean {
  return (
    response.status === 200 &&
    !response.headers.has("content-range") &&
    !/\brel\s*=\s*(?:"[^"]*\bnext\b|next\b)/iu.test(response.headers.get("link") ?? "")
  );
}
