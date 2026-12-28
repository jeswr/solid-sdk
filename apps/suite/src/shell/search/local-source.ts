// AUTHORED-BY Codex GPT-6.1-Sol
import { SearchIndex } from "../../lib/search";
import { rankResults } from "../lib/search-rank";
import type { SearchResult, SearchSource } from "../lib/search-results";

export type LocalSearchItem = SearchResult & { body?: string };
/** Items indexed before looking at the clock; a shorter list is indexed in one go. */
const SLICE = 100;
/** How long the page may wait for one part of the index. */
const SLICE_MS = 8;

/** One source/index per account. Populate from opened or synced items; discard on account switch. */
export function createLocalSearchSource(items: readonly LocalSearchItem[]): SearchSource {
  const index = new SearchIndex();
  const metadata = new Map<string, SearchResult>();
  let built: Promise<void> | undefined;
  /** Made for the first search, in parts: thousands of items would stop the page for a second. */
  const build = async () => {
    let started = performance.now();
    for (const [position, { body = "", ...result }] of items.entries()) {
      index.add({ id: result.id, title: result.title, body });
      metadata.set(result.id, result);
      if ((position + 1) % SLICE || performance.now() - started < SLICE_MS) continue;
      await new Promise((resolve) => setTimeout(resolve));
      started = performance.now();
    }
  };
  return {
    async search(query, { scope, signal }) {
      signal.throwIfAborted();
      built ??= build();
      await built;
      signal.throwIfAborted();
      const results = index
        .search(query)
        .map((hit) => ({ ...(metadata.get(hit.document.id) as SearchResult) }))
        .filter((result) => !scope || result.app === scope);
      return { results: rankResults(query, results), source: "local", serverSearch: false };
    },
  };
}
