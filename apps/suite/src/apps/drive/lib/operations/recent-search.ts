// AUTHORED-BY Claude Opus 5.5
/**
 * Recent from the storage's search service (04-drive §5.4, `caps.serverSearch`): one
 * `recent({ within })` query through `@jeswr/suite-sdk/search` instead of the breadth-first
 * scan. Folders and anything under a hidden segment (`.trash/`, `.versions/`, …) are left out,
 * as the scan leaves them out.
 */

import type { SearchClient, SearchResult } from "@jeswr/suite-sdk/search";
import type { DriveItem } from "../client/client";
import { nameOf } from "../files/paths";

export type RecentFile = DriveItem & { folder: string };

/** Asked of the service: more than shown, so filtered rows don't shorten the list. */
const REQUEST_LIMIT = 100;

function visible(result: SearchResult, roots: readonly string[]): boolean {
  if (result.url.endsWith("/") || result.url.includes("#")) return false;
  const root = roots.find((candidate) => result.url.startsWith(candidate));
  if (!root) return false;
  return !result.url
    .slice(root.length)
    .split("/")
    .some((segment) => segment.startsWith("."));
}

function fileOf(result: SearchResult): RecentFile {
  return {
    url: result.url,
    name: result.title || nameOf(result.url),
    kind: "file",
    folder: result.parent,
    ...(result.contentType ? { contentType: result.contentType } : {}),
    modified: result.modified as Date,
  };
}

/** The most recently modified files under `roots`, newest first, from the search service. */
export async function recentFromSearch(
  search: Pick<SearchClient, "recent">,
  roots: readonly string[],
  options: { limit?: number; signal?: AbortSignal } = {},
): Promise<RecentFile[]> {
  const page = await search.recent(
    { within: [...roots], limit: REQUEST_LIMIT },
    options.signal ? { signal: options.signal } : undefined,
  );
  return page.results
    .filter((result) => result.modified !== undefined && visible(result, roots))
    .map(fileOf)
    .sort((a, b) => (b.modified as Date).getTime() - (a.modified as Date).getTime())
    .slice(0, options.limit ?? 50);
}
