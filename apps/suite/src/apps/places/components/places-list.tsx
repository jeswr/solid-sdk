// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  entities,
  type PlaceData,
  type PlacesSnapshot,
  placeVisitIndex,
  type RecordValue,
} from "@jeswr/solid-places";
import { isNativeApp } from "@jeswr/suite-native";
import {
  Button,
  EmptyState,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@jeswr/suite-ui";
import { Search, Star, X } from "lucide-react";
import { useMemo } from "react";
import { NO_FILTER, type PlacesFilter } from "../lib/address";
import { plural, shortDate } from "../lib/format";
import { inList, type PlaceList } from "../lib/lists";
import { CategoryIcon, CategorySelect, placeMarker } from "./common";
import { ListOptions, ListSelect } from "./place-lists";
import { PlaceMap } from "./place-map";

export { NO_FILTER };

interface Row {
  place: RecordValue<PlaceData>;
  visits: number;
  last: Date | undefined;
}
function useRows(
  snapshot: PlacesSnapshot,
  query: string,
  { category, saved, list, sort }: PlacesFilter,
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
          (!list || inList(data, list)) &&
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
  }, [snapshot.places, index, query, category, saved, list, sort]);
}
function FilterRow({
  query,
  search,
  filter,
  lists,
  change,
}: Pick<ViewProps, "query" | "search" | "filter" | "lists"> & {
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
      <ListSelect filter={filter} lists={lists} change={change} />
      <CategorySelect<PlacesFilter["category"]>
        value={filter.category}
        change={(category) => change({ category })}
        label="Filter by category"
        any="All categories"
      />
    </div>
  );
}
/** How many places there are, of what, with what can be done to all of them. */
function Count({
  count,
  filter,
  setFilter,
  lists,
  offline,
  renameList,
  deleteList,
  sortable = false,
}: Pick<ViewProps, "filter" | "setFilter" | "lists" | "offline" | "renameList" | "deleteList"> & {
  count: number;
  sortable?: boolean;
}) {
  const { list, sort } = filter;
  return (
    <div className="pl-count">
      <p role="status">
        {plural(count, "place")}
        {list && (
          <>
            {" in "}
            <strong>{list}</strong>
          </>
        )}
      </p>
      {list && (
        <ListOptions
          name={list}
          lists={lists}
          disabled={offline || !lists.some(({ name }) => name.toLowerCase() === list.toLowerCase())}
          rename={(to) => renameList(list, to)}
          remove={() => deleteList(list)}
        />
      )}
      {sortable && (
        <Select
          value={sort}
          onValueChange={(next) => setFilter({ ...filter, sort: next as PlacesFilter["sort"] })}
        >
          <SelectTrigger aria-label="Sort places">
            <SelectValue />
          </SelectTrigger>
          <SelectContent align="end">
            <SelectItem value="name">By name</SelectItem>
            <SelectItem value="visits">Most visited</SelectItem>
            <SelectItem value="recent">Recently visited</SelectItem>
          </SelectContent>
        </Select>
      )}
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
  /** Take away every filter and the search. */
  clear: () => void;
  lists: readonly PlaceList[];
  renameList: (from: string, to: string) => void;
  deleteList: (name: string) => void;
  selected: string | undefined;
  select: (url: string) => void;
  /** With words to search OpenStreetMap for, when the person has typed them already. */
  newPlace: (query?: string) => void;
  offline: boolean;
}
function Empty({
  snapshot,
  query,
  clear,
  newPlace,
  offline,
}: Pick<ViewProps, "snapshot" | "query" | "clear" | "newPlace" | "offline">) {
  if (snapshot.places.length) {
    const words = query.length > 40 ? `${query.slice(0, 40)}…` : query;
    const elsewhere = !!query && !offline && !isNativeApp();
    return (
      <EmptyState
        variant="filtered-empty"
        headingLevel={2}
        title={query ? `No places match “${words}”` : "No places match"}
        body={
          elsewhere
            ? "It may be somewhere new. You see what is sent before anything is."
            : "Try another search, or clear the filters."
        }
        onClearFilters={clear}
        {...(elsewhere && {
          primaryAction: (
            <Button onClick={() => newPlace(query)}>
              <Search size={16} aria-hidden="true" />
              <span className="pl-one-line">Look for “{words}” on OpenStreetMap</span>
            </Button>
          ),
          secondaryAction: (
            <Button variant="outline" onClick={clear}>
              Clear filters
            </Button>
          ),
        })}
      />
    );
  }
  return (
    <EmptyState
      headingLevel={2}
      title="No places yet"
      body="Save the places you like, or import your history from Google Maps."
      primaryAction={
        <Button disabled={offline} onClick={() => newPlace()}>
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
      <FilterRow {...props} change={(next) => setFilter({ ...filter, ...next })} />
      <Count {...props} count={rows.length} sortable />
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
            <Count {...props} count={rows.length} />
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
