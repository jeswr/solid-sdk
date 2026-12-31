// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
import type { GroupDirectory } from "@jeswr/suite-groups";
import type { PhotoStorage } from "../model";
import { photoFiles } from "./photo-access";

/**
 * What a viewer needs to see these photos: each photo's item document, original and thumbnail,
 * when they live in this library. Album membership is only a reference, so sharing an album
 * alone shares none of these.
 */
export async function photoResources(
  io: Pick<PhotoStorage, "root" | "loadPhoto">,
  refs: readonly string[],
): Promise<string[]> {
  const urls = new Set<string>();
  for (const ref of new Set(refs)) {
    const item = new URL(ref);
    item.hash = "";
    // Photos imported by reference (e.g. Google Photos) are not in this pod's library, and a
    // name upload never writes (encoded, nested, with a query) is skipped, never refused, so
    // one bad reference can't stop the rest of the album from being shared.
    if (!photoFiles(io.root, item.href, { contentUrl: "" }).length) continue;
    const { photo } = await io.loadPhoto(item.href);
    if (photo) for (const file of photoFiles(io.root, item.href, photo)) urls.add(file);
  }
  return [...urls];
}

/** Photos added to an album become visible to the groups that album is shared with. */
export async function shareAddedPhotos(
  directory: Pick<GroupDirectory, "extend">,
  io: Pick<PhotoStorage, "root" | "loadPhoto">,
  album: string,
  refs: readonly string[],
  onlyGroups?: readonly string[],
): Promise<string[]> {
  const resources = await photoResources(io, refs);
  // Album and contents both stay inside the Photos library.
  return resources.length
    ? directory.extend(album, resources, { within: io.root, ...(onlyGroups && { onlyGroups }) })
    : [];
}
