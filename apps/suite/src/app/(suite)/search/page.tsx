// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
"use client";
/**
 * Global search results (02-suite-shell §5). The query and scope come from the
 * URL; results come from the same source the TopBar search uses.
 */
import { type AppSlug, EmptyState, suiteApps } from "@jeswr/suite-ui";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useRef, useState } from "react";
import type { SearchCoverage, SearchResult } from "@/shell/lib/search-results";
import { runSearch } from "@/shell/lib/search-run";
import { SearchResultsView } from "@/shell/search/results-view";
import { useShellSearchSource } from "@/shell/search/search-context";
import { useAccounts } from "@/shell/session/accounts-provider";
import { SuiteShell } from "@/shell/suite-shell";

function scopeOf(value: string | null): AppSlug | undefined {
  return suiteApps.find((app) => app.slug === value)?.slug;
}

function SearchPage() {
  const params = useSearchParams();
  const router = useRouter();
  const query = params.get("q")?.trim() ?? "";
  const scope = scopeOf(params.get("scope"));
  const { active } = useAccounts();
  const source = useShellSearchSource();
  const [state, setState] = useState<
    {
      results: readonly SearchResult[];
      loading: boolean;
      error?: "unknown";
    } & SearchCoverage
  >({ results: [], loading: false });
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
    void runSearch(source, query, { signal: controller.signal }, ({ kind, ...outcome }) =>
      setState(
        "results" in outcome
          ? { ...outcome, loading: false }
          : { results: [], loading: false, error: "unknown" },
      ),
    );
    return () => controller.abort();
  }, [query, source, attempt]);
  return (
    <SuiteShell app="home" sidebar={null} pageTitle="Search" searchQuery={query}>
      {!query ? (
        <EmptyState
          title="Search your suite"
          body="Type in the search box at the top to find files, documents, tasks and people."
        />
      ) : (
        <SearchResultsView
          query={query}
          results={state.results}
          loading={state.loading}
          {...(state.indexing ? { indexing: true } : {})}
          {...(state.partial ? { partial: true } : {})}
          {...(scope ? { app: scope } : {})}
          onAppChange={(app) =>
            router.replace(
              `/search?${new URLSearchParams({ q: query, ...(app ? { scope: app } : {}) })}`,
            )
          }
          {...(state.error ? { error: state.error } : {})}
          onRetry={() => setAttempt((value) => value + 1)}
          {...(active ? { accountId: active.webId } : {})}
          onOpen={(result) => router.push(result.href)}
        />
      )}
    </SuiteShell>
  );
}

export default function Page() {
  return (
    <Suspense>
      <SearchPage />
    </Suspense>
  );
}
