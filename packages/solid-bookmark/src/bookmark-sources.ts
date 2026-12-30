// AUTHORED-BY GPT-6.3 Astra (OpenAI Codex)
import { findTolerant, type TypeIndex } from "@jeswr/pod-type-index";
import { isAuxiliaryResource, type StorageClient, StorageError } from "@jeswr/storage-client";
import type { BookmarkListing } from "./pod.js";
import { SOLID_OS_BOOKMARK } from "./solid-os.js";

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
    const { locations } = await findTolerant(index, SOLID_OS_BOOKMARK, { signal });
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
              return files;
            }
          }
        } catch (error) {
          failure(url, error);
        }
      }
    }
  } catch (error) {
    failure(profile, error);
  }
  if (usable(fallback)) files.add(fallback);
  return files;
}
