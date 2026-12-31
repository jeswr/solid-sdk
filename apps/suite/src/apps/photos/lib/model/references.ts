// AUTHORED-BY Codex GPT-6
import { fetchRdf } from "@jeswr/fetch-rdf";
import { createPodScopedFetch } from "@jeswr/guarded-fetch";
import { readContainerMembers } from "@jeswr/ldp-container";
import { completeRepresentation, mediaReferences } from "@/lib/media-references";
import { mapConcurrent } from "@/lib/parallel";

/** Cleanup cannot rely on the library view. It omits unreadable records, additional
 * values and albums. Only the item or Trash record being removed may be left out. */
export async function photoReferences(
  fetch: typeof globalThis.fetch,
  storage: string,
  targets: readonly string[],
  except?: string | ReadonlyMap<string, string>,
) {
  const signal = AbortSignal.timeout(60_000);
  const scoped = createPodScopedFetch(storage, { fetch, maxRedirects: 0 });
  const fresh: typeof fetch = async (input, init) => {
    signal.throwIfAborted();
    const response = await scoped(input, { ...init, signal, cache: "no-store" });
    if (response.ok && !completeRepresentation(response)) {
      void response.body?.cancel();
      throw new Error("Photos couldn't check the whole library.");
    }
    return response;
  };
  const used = mediaReferences(targets);
  const documents = new Set<string>();
  for (const path of [
    "photos/items/",
    "photos/albums/",
    "photos/.trash/",
    "integrations/google-photos/media/",
  ]) {
    const folder = new URL(path, storage).href;
    const members = await readContainerMembers(fresh, folder, { scope: folder, signal });
    for (const { url, container } of members ?? []) {
      if (container || documents.size >= 50_000)
        throw new Error("Photos couldn't check every file in the library.");
      if (url !== except) documents.add(url);
    }
  }
  await mapConcurrent([...documents], async (url) => {
    const { dataset } = await fetchRdf(url, { fetch: fresh, signal });
    // For a selection, ignore only a file's own record. A different
    // selected record can still need the same file.
    used.add(dataset, (file) => typeof except === "object" && except.get(file) === url);
  });
  return used;
}
