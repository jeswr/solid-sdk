// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
import type { AppSlug } from "@jeswr/suite-ui";

export interface SearchResult {
  id: string;
  title: string;
  type: "file" | "document" | "task" | "person" | "data";
  href: string;
  /** Where a file is kept, such as "My Drive / Work". */
  parent?: string;
  /** A line of the item's own text, around the match when the text has one. */
  detail?: string;
  modified?: Date;
  /** When a task is due. */
  due?: Date;
  app: AppSlug;
  /** Optional ownership metadata; unknown ownership is excluded by the Me filter. */
  owner?: string;
}
export interface SearchResponse {
  results: SearchResult[];
  source: "server" | "local";
  serverSearch: boolean;
  /** The index is still being built, so more results may follow. */
  indexing?: boolean;
  /** Some of the storage was too large to index in full, or could not be read. */
  partial?: boolean;
}
export type SearchCoverage = Pick<SearchResponse, "indexing" | "partial">;

/**
 * What to say when nothing matched, without claiming more than was searched. `places` are apps and
 * settings listed beside it, which are results too.
 */
export function emptySearchMessage(
  query: string,
  { indexing, partial }: SearchCoverage,
  places = false,
): string {
  if (indexing) return `No results for “${query}” yet. Your storage is still being indexed.`;
  if (partial) return `No results for “${query}” in the part of your storage that was searched.`;
  if (places) return `Nothing in your storage matches “${query}”`;
  return `No results for “${query}”`;
}
/** A note beside results that may not be all of them. */
export function searchCoverageNote({ indexing, partial }: SearchCoverage): string | undefined {
  if (indexing) return "Your storage is still being indexed. More results may appear.";
  if (partial) return "Only part of your storage could be searched, so some items may be missing.";
  return undefined;
}
export interface SearchSource {
  search(query: string, options: { scope?: AppSlug; signal: AbortSignal }): Promise<SearchResponse>;
}
/** The page with all results: the app's own where it has one, else the suite's. */
export const searchPageHref = (query: string, scope?: AppSlug) =>
  scope === "tasks"
    ? `/tasks/search?${new URLSearchParams({ q: query })}`
    : `/search?${new URLSearchParams({ q: query, ...(scope ? { scope } : {}) })}`;
export const searchGroups = [
  ["file", "Files"],
  ["document", "Documents"],
  ["task", "Tasks"],
  ["person", "People"],
  ["data", "Data"],
] as const;
export const recentSearchesKey = "suite.recentSearches.v1";
/** Per-account recent searches; the bare key is kept only where no account is signed in. */
export const recentSearchesKeyFor = (accountId: string | undefined) =>
  accountId ? `${recentSearchesKey}.${accountId}` : recentSearchesKey;

/** Keeps the source's order within each group, and puts the group of the best match first. */
export function groupSearchResults(results: readonly SearchResult[], cap = 5) {
  return searchGroups
    .map(([type, label]) => ({
      type,
      label,
      results: results.filter((result) => result.type === type).slice(0, Math.max(0, cap)),
    }))
    .filter((group) => group.results.length > 0)
    .sort(
      (a, b) =>
        results.indexOf(a.results[0] as SearchResult) -
        results.indexOf(b.results[0] as SearchResult),
    );
}
/**
 * Forget recent searches on sign-out: one account's list, or every account's (and the retired
 * device-wide list) on "Sign out of all accounts".
 */
export function clearRecentSearches(
  storage: Pick<Storage, "length" | "key" | "removeItem">,
  accountId?: string,
): void {
  if (accountId !== undefined) {
    storage.removeItem(recentSearchesKeyFor(accountId));
    return;
  }
  for (let index = storage.length - 1; index >= 0; index--) {
    const key = storage.key(index);
    if (key === recentSearchesKey || key?.startsWith(`${recentSearchesKey}.`))
      storage.removeItem(key);
  }
}
export function updateRecentSearches(recent: readonly string[], query: string): string[] {
  const trimmed = query.trim();
  const all = trimmed ? [trimmed, ...recent] : recent;
  const seen = new Set<string>();
  return all
    .filter((item) => {
      const key = item.trim().toLowerCase();
      if (!key || seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, 8)
    .map((item) => item.trim());
}
export function readRecentSearches(json: string | null): string[] {
  try {
    const value: unknown = JSON.parse(json ?? "null");
    return Array.isArray(value)
      ? updateRecentSearches(
          value.filter((item): item is string => typeof item === "string"),
          "",
        )
      : [];
  } catch {
    return [];
  }
}

/** The storage address behind a result, when its id is one (demo and local ids are not). */
export function technicalAddress(result: Pick<SearchResult, "id">): string | undefined {
  try {
    const url = new URL(result.id);
    return url.protocol === "https:" || url.protocol === "http:" ? url.href : undefined;
  } catch {
    return undefined;
  }
}
