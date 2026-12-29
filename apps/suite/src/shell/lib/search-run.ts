// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
import type { AppSlug } from "@jeswr/suite-ui";
import type { SearchCoverage, SearchResult, SearchSource } from "./search-results";

export type SearchOutcome =
  | ({ kind: "results"; results: readonly SearchResult[] } & SearchCoverage)
  | { kind: "error" };

/** How soon to ask again while the index is still being built. */
export const INDEXING_POLL_MS = 500;

/**
 * Runs one search and reports its outcome only while `signal` is live. A slow request
 * that was superseded (and so aborted) must never overwrite a newer one's results,
 * whether it resolves or rejects after the abort. While the index is still being built, it
 * searches again and reports the fuller answer.
 */
export async function runSearch(
  source: SearchSource,
  query: string,
  options: { scope?: AppSlug; signal: AbortSignal },
  report: (outcome: SearchOutcome) => void,
): Promise<void> {
  let indexing: boolean | undefined;
  do {
    let outcome: SearchOutcome;
    try {
      const page = await source.search(query, options);
      indexing = page.indexing;
      outcome = {
        kind: "results",
        results: page.results,
        ...(indexing ? { indexing } : {}),
        ...(page.partial ? { partial: true } : {}),
      };
    } catch {
      indexing = false;
      outcome = { kind: "error" };
    }
    if (options.signal.aborted) return;
    report(outcome);
    if (indexing) await new Promise((resolve) => setTimeout(resolve, INDEXING_POLL_MS));
  } while (indexing && !options.signal.aborted);
}
