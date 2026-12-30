// AUTHORED-BY GPT-6.3 Astra (OpenAI Codex)
import { isIndexDegraded, isIndexUnusable, type TypeIndex } from "@jeswr/pod-type-index";
import { isAuxiliaryResource, type StorageClient, StorageError } from "@jeswr/storage-client";
import type { BookmarkListing } from "./pod.js";
import { SOLID_OS_BOOKMARK } from "./solid-os.js";
import { BOOKMARK_CLASS } from "./vocab.js";

export interface BookmarkSources {
  files: Set<string>;
  registered: Set<string>;
  unavailable: boolean;
}

/** Registered documents or folders, plus solid-ui's fallback beside the profile.
 * Discovery never changes where a new private link is saved. */
export async function extraBookmarkFiles(
  storage: StorageClient,
  index: TypeIndex,
  profile: string,
  container: string,
  skipped: BookmarkListing["skipped"],
) {
  const signal = AbortSignal.timeout(10_000);
  const files = new Set<string>();
  const registered = new Set<string>();
  const result: BookmarkSources = { files, registered, unavailable: false };
  const fallback = new URL("bookmarks.ttl", profile).href;
  const failure = (url: string, error: unknown) => {
    if (error instanceof StorageError && error.code === "unauthenticated") throw error;
    skipped.push({ url, reason: error instanceof StorageError ? error.code : "unknown" });
  };
  const usable = (url: string) =>
    url !== storage.root &&
    storage.isWithinStorage(url) &&
    !url.includes("?") &&
    !url.startsWith(`${container}.trash/`) &&
    !isAuxiliaryResource(url);
  try {
    // The same read answers both discovery and whether the private entries exist.
    const classes = [BOOKMARK_CLASS, SOLID_OS_BOOKMARK];
    const registrations = await index.findAllRegistrations(classes, { signal }).catch((error) => {
      if (!isIndexDegraded(error)) throw error;
      result.unavailable = true;
      failure(profile, error);
      return index.findAllRegistrations(classes, { sources: ["private"], signal });
    });
    for (const [iri, entries] of registrations)
      if (entries.some(({ source, location }) => source === "private" && location === container))
        registered.add(iri);
    const locations = registrations.get(SOLID_OS_BOOKMARK)?.map(({ location }) => location) ?? [];
    const sources = new Set(locations.map((url) => url.split("#", 1)[0] as string));
    sources.delete(container);
    if (sources.size > 32) skipped.push({ url: profile, reason: "payload-too-large" });
    for (const url of [...sources].slice(0, 32)) {
      if (!usable(url)) continue;
      if (!url.endsWith("/")) files.add(url);
      else {
        try {
          for await (const entry of storage.listAll(url, { maxBytes: 4_000_000, signal })) {
            if (entry.kind !== "container" && usable(entry.url)) files.add(entry.url);
            if (files.size >= 256) {
              skipped.push({ url, reason: "payload-too-large" });
              return result;
            }
          }
        } catch (error) {
          failure(url, error);
        }
      }
    }
  } catch (error) {
    if (!isIndexUnusable(error) || isIndexDegraded(error)) {
      result.unavailable = true;
      failure(profile, error);
    }
  }
  if (usable(fallback)) files.add(fallback);
  return result;
}
