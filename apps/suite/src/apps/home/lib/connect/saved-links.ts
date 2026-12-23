// AUTHORED-BY Claude Opus 5.6
/**
 * Pocket links go into Bookmarks itself: one bookmark each, in the same folder and through the
 * same package as a bookmark saved there, so they can be searched, tagged and edited.
 */
import { type ImportFile, IntegrationSyncError, MAX_ROWS } from "@jeswr/pod-connectors";
import { type PocketLink, pocketLinks } from "@jeswr/pod-connectors/adapters/pocket";
import { httpIriOrUndefined } from "@jeswr/solid-bookmark";
import type { BookmarkRepository } from "@jeswr/solid-bookmark/pod";

export interface SavedLinksResult {
  readonly added: number;
  /** Links Bookmarks already had. */
  readonly already: number;
  readonly skipped: number;
}

export async function importSavedLinks(
  repository: Pick<BookmarkRepository, "list" | "create">,
  file: ImportFile,
  signal: AbortSignal,
  onProgress: (done: number, total: number) => void,
): Promise<SavedLinksResult> {
  let rows = 0;
  let skipped = 0;
  const links = new Map<string, Omit<PocketLink, "tags"> & { tags: Set<string> }>();
  for await (const link of pocketLinks(file, {
    admitRow: () => {
      signal.throwIfAborted();
      return rows++ < MAX_ROWS;
    },
    skip: () => skipped++,
  })) {
    const url = httpIriOrUndefined(link.url);
    if (!url) {
      skipped++;
      continue;
    }
    const known = links.get(url);
    if (known) for (const tag of link.tags) known.tags.add(tag);
    else links.set(url, { ...link, url, tags: new Set(link.tags) });
  }
  if (rows > MAX_ROWS)
    throw new IntegrationSyncError("pocket", "This export has too many links to add in one go.");
  if (!links.size)
    throw new IntegrationSyncError("pocket", "There are no saved links in this file.");
  signal.throwIfAborted();
  const existing = new Set((await repository.list()).items.map(({ data }) => data.url));
  const fresh = [...links.values()].filter(({ url }) => !existing.has(url));
  let added = 0;
  for (const { url, title, created, archived, tags } of fresh) {
    signal.throwIfAborted();
    onProgress(added, fresh.length);
    await repository.create({
      url,
      tags: [...tags],
      ...(title && { title }),
      ...(created && { created }),
      ...(archived !== undefined && { archived }),
    });
    added++;
  }
  return { added, already: links.size - fresh.length, skipped };
}
