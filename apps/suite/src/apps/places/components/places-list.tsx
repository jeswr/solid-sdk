// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  entities,
  type PlaceData,
  type PlacesSnapshot,
  placeVisitIndex,
  type RecordValue,
} from "@jeswr/solid-places";
import {
  Button,
  EmptyState,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@jeswr/suite-ui";
import { Star, X } from "lucide-react";
import { useMemo } from "react";
import { plural, shortDate } from "../lib/format";
import { CategoryIcon, CategorySelect, placeMarker } from "./common";
import { PlaceMap } from "./place-map";

export interface PlacesFilter {
  category: PlaceData["category"] | "all";
  saved: boolean;
  sort: "name" | "visits" | "recent";
}
export const NO_FILTER: PlacesFilter = { category: "all", saved: false, sort: "name" };

interface Row {
  place: RecordValue<PlaceData>;
  visits: number;
  last: Date | undefined;
}
function useRows(
  snapshot: PlacesSnapshot,
  query: string,
  { category, saved, sort }: PlacesFilter,
): Row[] {
  const index = useMemo(() => placeVisitIndex(snapshot), [snapshot]);
  return useMemo(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    const byName = (a: Row, b: Row) => a.place.data.name.localeCompare(b.place.data.name);
    return snapshot.places
      .filter(({ data }) => {
        const text = `${data.name} ${data.address ?? ""} ${data.notes ?? ""}`.toLowerCase();
        return (
          (category === "all" || data.category === category) &&
          (!saved || data.saved) &&
          words.every((word) => text.includes(word))
        );
      })
      .map((place) => {
        const found = index.get(entities.Place.subject(place.url));
        return { place, visits: found?.count ?? 0, last: found?.last };
      })
      .sort((a, b) =>
        sort === "visits"
          ? b.visits - a.visits || byName(a, b)
          : sort === "recent"
            ? +(b.last ?? 0) - +(a.last ?? 0) || byName(a, b)
            : byName(a, b),
      );
  }, [snapshot.places, index, query, category, saved, sort]);
}
function FilterRow({
  query,
  search,
  filter,
  change,
  sortable = false,
}: Pick<ViewProps, "query" | "search" | "filter"> & {
  sortable?: boolean;
  change: (next: Partial<PlacesFilter>) => void;
}) {
  return (
    // biome-ignore lint/a11y/useSemanticElements: these filter at once; there is no form to submit
    <div role="group" aria-label="Filters" className="pl-filters">
      {query && (
        <Button
          variant="secondary"
          aria-label={`Clear the search for ${query}`}
          onClick={() => search("")}
        >
          <span className="pl-filter-query">“{query}”</span>
          <X size={16} aria-hidden="true" />
        </Button>
      )}
      <CategorySelect<PlacesFilter["category"]>
        value={filter.category}
        change={(category) => change({ category })}
        label="Filter by category"
        any="All categories"
      />
      {sortable && (
        <Select
          value={filter.sort}
          onValueChange={(sort) => change({ sort: sort as PlacesFilter["sort"] })}
        >
          <SelectTrigger aria-label="Sort places">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="name">By name</SelectItem>
            <SelectItem value="visits">Most visited</SelectItem>
            <SelectItem value="recent">Recently visited</SelectItem>
          </SelectContent>
        </Select>
      )}
      <Button
        variant={filter.saved ? "secondary" : "outline"}
        aria-pressed={filter.saved}
        onClick={() => change({ saved: !filter.saved })}
      >
        <Star size={16} aria-hidden="true" fill={filter.saved ? "currentColor" : "none"} />
        Saved
      </Button>
    </div>
  );
}
function Rows({
  rows,
  selected,
  select,
}: {
  rows: readonly Row[];
  selected: string | undefined;
  select: (url: string) => void;
}) {
  return (
    <ul className="pl-rows" aria-label="Places">
      {rows.map(({ place: { url, data }, visits, last }) => (
        <li key={url} data-selected={url === selected || undefined}>
          <span className="pl-row-icon">
            <CategoryIcon category={data.category} />
          </span>
          <div className="pl-row-text">
            <h2>
              <button
                data-slot="plain"
                type="button"
                aria-pressed={url === selected}
                onClick={() => select(url)}
              >
                {data.name}
              </button>
              {data.saved && (
                <Star
                  size={14}
                  role="img"
                  aria-label="Saved"
                  className="pl-star"
                  fill="currentColor"
                />
              )}
            </h2>
            <p>{data.address ?? "No address"}</p>
          </div>
          <p className="pl-row-visits">
            {visits ? plural(visits, "visit") : "Not visited"}
            {last && <span>{shortDate(last)}</span>}
          </p>
        </li>
      ))}
    </ul>
  );
}
interface ViewProps {
  snapshot: PlacesSnapshot;
  /** From the search box in the header. */
  query: string;
  search: (query: string) => void;
  filter: PlacesFilter;
  setFilter: (next: PlacesFilter) => void;
  selected: string | undefined;
  select: (url: string) => void;
  newPlace: () => void;
  offline: boolean;
}
function Empty({
  snapshot,
  search,
  setFilter,
  newPlace,
  offline,
}: Pick<ViewProps, "snapshot" | "search" | "setFilter" | "newPlace" | "offline">) {
  return snapshot.places.length ? (
    <EmptyState
      variant="filtered-empty"
      headingLevel={2}
      title="No places match"
      body="Try another search, or clear the filters."
      onClearFilters={() => {
        setFilter(NO_FILTER);
        search("");
      }}
    />
  ) : (
    <EmptyState
      headingLevel={2}
      title="No places yet"
      body="Save the places you like, or import your history from Google Maps."
      primaryAction={
        <Button disabled={offline} onClick={newPlace}>
          New place
        </Button>
      }
    />
  );
}
export function PlacesList(props: ViewProps) {
  const { snapshot, query, filter, setFilter, selected, select } = props;
  const rows = useRows(snapshot, query, filter);
  return (
    <section aria-label="Your places">
      <FilterRow {...props} sortable change={(next) => setFilter({ ...filter, ...next })} />
      <p role="status" className="pl-count">
        {plural(rows.length, "place")}
      </p>
      {rows.length ? (
        <Rows rows={rows} selected={selected} select={select} />
      ) : (
        <Empty {...props} />
      )}
    </section>
  );
}
export function MapView(props: ViewProps & { webId: string }) {
  const { webId, snapshot, query, filter, setFilter, selected, select } = props;
  const rows = useRows(snapshot, query, filter);
  const markers = useMemo(() => rows.map(({ place }) => placeMarker(place)), [rows]);
  return (
    <section aria-label="Map of your places">
      <FilterRow {...props} change={(next) => setFilter({ ...filter, ...next })} />
      {snapshot.places.length === 0 ? (
        <Empty {...props} />
      ) : (
        <div className="pl-map-view">
          <PlaceMap
            webId={webId}
            label={`Map of ${plural(rows.length, "place")}`}
            markers={markers}
            selected={selected}
            onSelect={select}
          />
          <div className="pl-map-list">
            <p role="status" className="pl-count">
              {plural(rows.length, "place")}
            </p>
            {rows.length ? (
              <Rows rows={rows} selected={selected} select={select} />
            ) : (
              <Empty {...props} />
            )}
          </div>
        </div>
      )}
    </section>
  );
}
