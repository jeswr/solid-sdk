// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  type AppSlug,
  Button,
  EmptyState,
  ErrorState,
  Label,
  LoadingSkeleton,
} from "@jeswr/suite-ui";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { appRegistry } from "../lib/registry";
import {
  defaultSearchFilters,
  filterSearchResults,
  type SearchFilters,
} from "../lib/search-filters";
import {
  emptySearchMessage,
  type SearchCoverage,
  type SearchResult,
  searchCoverageNote,
  searchGroups,
} from "../lib/search-results";
import { ShellLink } from "../shell-link";
import { PLACES_LABEL, PlaceRow, useMatchingPlaces } from "./places";
import { SearchResultRow } from "./result-row";
import styles from "./search.module.css";

/** The height of a row, which the windowed list is laid out by; `.row` sets the same. */
const ROW_HEIGHT = 64;

export interface SearchResultsViewProps extends SearchCoverage {
  query: string;
  results: readonly SearchResult[];
  loading?: boolean;
  error?: "unreachable" | "forbidden" | "unknown";
  onRetry?: () => void;
  accountId?: string;
  /** The app the page's address limits results to, and how to change that address. */
  app?: AppSlug;
  onAppChange?: (app: AppSlug | undefined) => void;
  onOpen?: (result: SearchResult) => void;
}
/** Page body only: the route owns its h1, query/source lifecycle and account boundary. */
export function SearchResultsView({
  query,
  results,
  loading,
  error,
  onRetry,
  accountId,
  app,
  onAppChange,
  indexing,
  partial,
  onOpen,
}: SearchResultsViewProps) {
  const [filters, setFilters] = useState<SearchFilters>(defaultSearchFilters);
  const [filtersOpen, setFiltersOpen] = useState(false);
  useEffect(() => setFilters((current) => ({ ...current, app: app ?? "any" })), [app]);
  const [scrollTop, setScrollTop] = useState(0);
  const viewport = useRef<HTMLElement>(null);
  const id = useId();
  const places = useMatchingPlaces(query);
  const filtered = filterSearchResults(results, filters, accountId ? { accountId } : {});
  const start = Math.max(0, Math.min(Math.floor(scrollTop / ROW_HEIGHT) - 3, filtered.length - 1));
  const visible = filtered.slice(start, start + 22);
  const listed = !error && !loading && filtered.length > 0;
  // A new query, or a list shown afresh, starts at the top; a stale offset would window past it.
  // biome-ignore lint/correctness/useExhaustiveDependencies: these changes are the trigger
  useEffect(() => {
    setScrollTop(0);
    viewport.current?.scrollTo?.(0, 0);
  }, [query, listed]);
  // Fuller answers keep arriving while the index is built. The row at the top of the view stays
  // there when others arrive above it.
  const order = useRef<readonly SearchResult[]>([]);
  useLayoutEffect(() => {
    const before = order.current;
    order.current = filtered;
    const view = viewport.current;
    if (!view?.scrollTop) return;
    const from = Math.floor(view.scrollTop / ROW_HEIGHT);
    const to = filtered.findIndex(({ id }) => id === before[from]?.id);
    if (to < 0 || to === from) return;
    view.scrollTop += (to - from) * ROW_HEIGHT;
    setScrollTop(view.scrollTop);
  });
  const update = <K extends keyof SearchFilters>(key: K, value: SearchFilters[K]) => {
    setFilters((current) => ({ ...current, [key]: value }));
    if (key === "app") onAppChange?.(value === "any" ? undefined : (value as AppSlug));
    setScrollTop(0);
    viewport.current?.scrollTo(0, 0);
  };
  const clear = () => {
    setFilters(defaultSearchFilters);
    onAppChange?.(undefined);
    setScrollTop(0);
    viewport.current?.scrollTo(0, 0);
  };
  const coverage = { ...(indexing ? { indexing } : {}), ...(partial ? { partial } : {}) };
  const note = searchCoverageNote(coverage);
  const active = Object.entries(filters).filter(
    ([key, value]) => value !== defaultSearchFilters[key as keyof SearchFilters],
  ).length;
  return (
    <div className={styles.results}>
      <Button
        variant="outline"
        className={styles.filterToggle}
        aria-expanded={filtersOpen}
        aria-controls={`${id}-filters`}
        onClick={() => setFiltersOpen((value) => !value)}
      >
        {active ? `Filters (${active})` : "Filters"}
      </Button>
      <aside
        id={`${id}-filters`}
        aria-label="Search filters"
        className={styles.filters}
        data-open={filtersOpen}
      >
        <h2 className="font-semibold">Filter results</h2>
        <Label htmlFor={`${id}-type`}>Type</Label>
        <select
          className="min-h-10 rounded border bg-background p-2"
          id={`${id}-type`}
          value={filters.type}
          onChange={(event) => update("type", event.target.value as SearchFilters["type"])}
        >
          <option value="any">Any type</option>
          {searchGroups.map(([type, label]) => (
            <option key={type} value={type}>
              {label}
            </option>
          ))}
        </select>
        <Label htmlFor={`${id}-app`}>App</Label>
        <select
          className="min-h-10 rounded border bg-background p-2"
          id={`${id}-app`}
          value={filters.app}
          onChange={(event) => update("app", event.target.value as SearchFilters["app"])}
        >
          <option value="any">Any app</option>
          {appRegistry.map((app) => (
            <option key={app.slug} value={app.slug}>
              {app.name}
            </option>
          ))}
        </select>
        <Label htmlFor={`${id}-modified`}>Modified</Label>
        <select
          className="min-h-10 rounded border bg-background p-2"
          id={`${id}-modified`}
          value={filters.modified}
          onChange={(event) => update("modified", event.target.value as SearchFilters["modified"])}
        >
          <option value="any">Any time</option>
          <option value="7">7 days</option>
          <option value="30">30 days</option>
          <option value="year">Year</option>
        </select>
        <Label htmlFor={`${id}-owner`}>Owner</Label>
        <select
          className="min-h-10 rounded border bg-background p-2"
          id={`${id}-owner`}
          value={filters.owner}
          onChange={(event) => update("owner", event.target.value as SearchFilters["owner"])}
        >
          <option value="anyone">Anyone</option>
          <option value="me">You</option>
        </select>
        <Button variant="outline" onClick={clear}>
          Clear filters
        </Button>
      </aside>
      <section aria-label="Search results">
        {places.length > 0 && (
          <section aria-labelledby={`${id}-places`} className="pb-4">
            <h2 id={`${id}-places`} className="font-semibold">
              {PLACES_LABEL}
            </h2>
            <ul>
              {places.map((place) => (
                <li key={place.id} className={styles.row}>
                  <ShellLink className={styles.rowLink} href={place.href}>
                    <PlaceRow place={place} />
                  </ShellLink>
                </li>
              ))}
            </ul>
          </section>
        )}
        <h2 className="font-semibold">Results for “{query}”</h2>
        {error ? (
          <ErrorState error={error} actions={onRetry ? { retry: onRetry } : {}} />
        ) : loading ? (
          <LoadingSkeleton preset="list" />
        ) : !results.length ? (
          <p role="status" className="py-4">
            {emptySearchMessage(query, coverage, places.length > 0)}
          </p>
        ) : !filtered.length ? (
          <EmptyState variant="filtered-empty" query={query} onClearFilters={clear} />
        ) : (
          <>
            <p role="status" className="py-2 text-sm">
              {filtered.length === 1 ? "1 result" : `${filtered.length} results`}
            </p>
            {note && <p className="pb-2 text-sm text-muted-foreground">{note}</p>}
            <section
              ref={viewport}
              aria-label="Scrollable search results"
              // biome-ignore lint/a11y/noNoninteractiveTabindex: Keyboard users need to scroll the virtualized region.
              tabIndex={0}
              className="max-h-[65dvh] overflow-auto [overflow-anchor:none]"
              onScroll={(event) => setScrollTop(event.currentTarget.scrollTop)}
            >
              <ul
                aria-label="Matching items"
                style={{
                  paddingTop: start * ROW_HEIGHT,
                  paddingBottom: Math.max(0, filtered.length - start - visible.length) * ROW_HEIGHT,
                }}
              >
                {visible.map((result, index) => (
                  <li
                    key={result.id}
                    aria-setsize={filtered.length}
                    aria-posinset={start + index + 1}
                    className={styles.row}
                  >
                    <a
                      className={styles.rowLink}
                      href={result.href}
                      onClick={(event) => {
                        if (
                          onOpen &&
                          !event.metaKey &&
                          !event.ctrlKey &&
                          !event.shiftKey &&
                          !event.altKey
                        ) {
                          event.preventDefault();
                          onOpen(result);
                        }
                      }}
                    >
                      <SearchResultRow result={result} />
                    </a>
                  </li>
                ))}
              </ul>
            </section>
          </>
        )}
      </section>
    </div>
  );
}
