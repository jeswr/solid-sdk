// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
"use client";
import type { AppSlug } from "@jeswr/suite-ui";
import { useCallback, useEffect, useRef, useState } from "react";
import type { SearchCoverage, SearchResult } from "../lib/search-results";
import { runSearch } from "../lib/search-run";
import { useShellSearchSource } from "./search-context";

type SearchState = {
  results: readonly SearchResult[];
  loading: boolean;
  error?: "unknown";
} & SearchCoverage;

/** The results of a results page, from the same source as the header's search. */
export function useSearch(query: string, scope?: AppSlug) {
  const source = useShellSearchSource();
  const [state, setState] = useState<SearchState>({ results: [], loading: false });
  const [attempt, setAttempt] = useState(0);
  const shownSource = useRef(source);
  // biome-ignore lint/correctness/useExhaustiveDependencies: attempt re-runs the search on Retry
  useEffect(() => {
    if (!query) {
      setState({ results: [], loading: false });
      return;
    }
    const controller = new AbortController();
    // Keep results while refining a query, but never show one account's results under another.
    const same = shownSource.current === source;
    shownSource.current = source;
    setState((current) => ({ results: same ? current.results : [], loading: true }));
    void runSearch(
      source,
      query,
      { ...(scope ? { scope } : {}), signal: controller.signal },
      ({ kind, ...outcome }) =>
        setState(
          "results" in outcome
            ? { ...outcome, loading: false }
            : { results: [], loading: false, error: "unknown" },
        ),
    );
    return () => controller.abort();
  }, [query, scope, source, attempt]);
  const retry = useCallback(() => setAttempt((value) => value + 1), []);
  return { state, retry };
}
