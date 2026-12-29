// AUTHORED-BY Claude Opus 5.6
"use client";
import { Button, EmptyState, ErrorState, LoadingSkeleton } from "@jeswr/suite-ui";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { emptySearchMessage, searchCoverageNote, searchPageHref } from "@/shell/lib/search-results";
import { SearchResultRow } from "@/shell/search/result-row";
import { useSearch } from "@/shell/search/use-search";

/** The tasks that match the header's search, without leaving Tasks. */
export function SearchView() {
  const query = useSearchParams().get("q")?.trim() ?? "";
  const { state, retry } = useSearch(query, "tasks");
  const note = state.results.length ? searchCoverageNote(state) : undefined;
  const everywhere = (
    <Button asChild variant="outline">
      <Link href={searchPageHref(query)}>Search all of Solid Suite</Link>
    </Button>
  );
  return (
    <div className="tsk-content">
      <header className="tsk-view-header">
        <h1>{query ? `Results for “${query}”` : "Search tasks"}</h1>
      </header>
      {!query ? (
        <p>Type in the search box at the top to find a task or a project.</p>
      ) : state.error ? (
        <ErrorState error="unreachable" actions={{ retry }} />
      ) : state.results.length ? (
        <>
          <ul className="tsk-search-results" aria-label="Matching tasks">
            {state.results.map((result) => (
              <li key={result.id}>
                <Link href={result.href}>
                  <SearchResultRow result={result} />
                </Link>
              </li>
            ))}
          </ul>
          {note && <p role="status">{note}</p>}
          {everywhere}
        </>
      ) : state.loading ? (
        <LoadingSkeleton preset="list" label="Searching" />
      ) : (
        <EmptyState
          variant="no-results"
          title={emptySearchMessage(query, state)}
          body="Only your tasks and projects were searched."
          primaryAction={everywhere}
        />
      )}
    </div>
  );
}
