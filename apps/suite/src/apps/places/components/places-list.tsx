// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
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
  IconButton,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@jeswr/suite-ui";
import { LocateFixed, MapPinPlus, Search, Star, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import type { PlacesFilter } from "../lib/address";
import { distance, plural, shortDate } from "../lib/format";
import { inList, type PlaceList } from "../lib/lists";
import { currentPosition } from "../lib/locate";
import type { Position } from "../lib/map";
import { onDevice } from "../lib/offline";
import { formatPosition } from "../lib/position";
import { CategoryIcon, CategorySelect, placeMarker } from "./common";
import { ListOptions, ListSelect } from "./place-lists";
import { PlaceMap } from "./place-map";

interface Row {
  place: RecordValue<PlaceData>;
  visits: number;
  last: Date | undefined;
}
function useRows(
  snapshot: PlacesSnapshot,
  query: string,
  { category, saved, visited, list, sort }: PlacesFilter,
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
      .filter(({ visits }) => visited === "all" || (visited === "been") === visits > 0)
      .sort((a, b) =>
        sort === "visits"
          ? b.visits - a.visits || byName(a, b)
          : sort === "recent"
            ? +(b.last ?? 0) - +(a.last ?? 0) || byName(a, b)
            : sort === "added"
              ? +(b.place.data.created ?? 0) - +(a.place.data.created ?? 0) || byName(a, b)
              : byName(a, b),
      );
  }, [snapshot.places, index, query, category, saved, visited, list, sort]);
}
function FilterRow({
  query,
  search,
  filter,
  lists,
  change,
  historyMissing,
}: Pick<ViewProps, "query" | "search" | "filter" | "lists" | "historyMissing"> & {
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
      {!historyMissing && (
        <Select
          value={filter.visited}
          onValueChange={(visited) => change({ visited: visited as PlacesFilter["visited"] })}
        >
          <SelectTrigger aria-label="Filter by visits">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Visited or not</SelectItem>
            <SelectItem value="never">Not visited yet</SelectItem>
            <SelectItem value="been">Visited</SelectItem>
          </SelectContent>
        </Select>
      )}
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
  listPending,
  renameList,
  deleteList,
  sortable = false,
  historyMissing,
}: Pick<
  ViewProps,
  | "filter"
  | "setFilter"
  | "lists"
  | "offline"
  | "listPending"
  | "renameList"
  | "deleteList"
  | "historyMissing"
> & {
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
          disabled={
            offline ||
            listPending ||
            !lists.some(({ name }) => name.toLowerCase() === list.toLowerCase())
          }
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
            {!historyMissing && <SelectItem value="visits">Most visited</SelectItem>}
            {!historyMissing && <SelectItem value="recent">Recently visited</SelectItem>}
            <SelectItem value="added">Recently added</SelectItem>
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
  historyMissing,
}: {
  rows: readonly Row[];
  historyMissing: boolean | undefined;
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
            {onDevice(url)
              ? "On this device"
              : !historyMissing && (visits ? plural(visits, "visit") : "Not visited")}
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
  /** With words to search OpenStreetMap for, or where it is. */
  newPlace: (start?: { query?: string; position?: Position }) => void;
  showImport: () => void;
  offline: boolean;
  listPending?: boolean;
  canWait?: boolean;
  historyMissing?: boolean;
}
function Empty({
  snapshot,
  query,
  clear,
  newPlace,
  showImport,
  offline,
  canWait,
}: Pick<
  ViewProps,
  "snapshot" | "query" | "clear" | "newPlace" | "showImport" | "offline" | "canWait"
>) {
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
            <Button onClick={() => newPlace({ query })}>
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
        <Button disabled={offline && !canWait} onClick={() => newPlace()}>
          New place
        </Button>
      }
      secondaryAction={
        <Button variant="outline" onClick={showImport}>
          Import places
        </Button>
      }
    />
  );
}
export function PlacesList(props: ViewProps) {
  const { snapshot, query, filter, setFilter, selected, select } = props;
  const rows = useRows(snapshot, query, filter);
  if (!snapshot.places.length)
    return (
      <section aria-label="Your places">
        <Empty {...props} />
      </section>
    );
  return (
    <section aria-label="Your places">
      <FilterRow {...props} change={(next) => setFilter({ ...filter, ...next })} />
      <Count {...props} count={rows.length} sortable />
      {rows.length ? (
        <Rows
          rows={rows}
          selected={selected}
          select={select}
          historyMissing={props.historyMissing}
        />
      ) : (
        <Empty {...props} />
      )}
    </section>
  );
}
export function MapView(props: ViewProps & { webId: string }) {
  const { webId, snapshot, query, filter, setFilter, selected, select, newPlace, offline } = props;
  const rows = useRows(snapshot, query, filter);
  /** Where the person clicked, or is. It is kept in this view and goes nowhere. */
  const [pin, setPin] = useState<(Position & { accuracy?: number }) | null>(null);
  const [locating, setLocating] = useState(false);
  const [problem, setProblem] = useState("");
  // biome-ignore lint/correctness/useExhaustiveDependencies: opening a place is what ends the pin
  useEffect(() => {
    setPin(null);
    setProblem("");
  }, [selected]);
  const locate = async () => {
    setLocating(true);
    setProblem("");
    try {
      setPin(await currentPosition());
    } catch (error) {
      setProblem((error as Error).message);
    } finally {
      setLocating(false);
    }
  };
  const markers = useMemo(() => rows.map(({ place }) => placeMarker(place)), [rows]);
  return (
    <section aria-label="Map of your places">
      {snapshot.places.length === 0 ? (
        <Empty {...props} />
      ) : (
        <>
          <FilterRow {...props} change={(next) => setFilter({ ...filter, ...next })} />
          <div className="pl-map-view">
            <div className="pl-map-stage">
              {problem && (
                <p role="alert" className="pl-problem">
                  {problem}
                </p>
              )}
              <PlaceMap
                webId={webId}
                label={`Map of ${plural(rows.length, "place")}`}
                markers={markers}
                selected={selected}
                onSelect={select}
                pin={pin}
                approach={pin?.accuracy !== undefined}
                onPin={setPin}
                tools={
                  !isNativeApp() && (
                    <IconButton
                      label={locating ? "Finding you…" : "Show where I am"}
                      variant="outline"
                      disabled={locating}
                      onClick={() => void locate()}
                    >
                      <LocateFixed size={16} aria-hidden="true" />
                    </IconButton>
                  )
                }
              />
              {pin && (
                <div role="status" className="pl-map-pinned">
                  <p>
                    {pin.accuracy === undefined
                      ? formatPosition(pin)
                      : `You are here, within ${distance(Math.max(1, pin.accuracy))}`}
                  </p>
                  <Button
                    size="sm"
                    disabled={offline && !props.canWait}
                    onClick={() => newPlace({ position: pin })}
                  >
                    <MapPinPlus size={16} aria-hidden="true" />
                    New place here
                  </Button>
                  <IconButton
                    label="Remove the pin"
                    variant="ghost"
                    size="icon-sm"
                    onClick={() => setPin(null)}
                  >
                    <X size={16} aria-hidden="true" />
                  </IconButton>
                </div>
              )}
            </div>
            <div className="pl-map-list">
              <Count {...props} count={rows.length} />
              {rows.length ? (
                <Rows
                  rows={rows}
                  selected={selected}
                  select={select}
                  historyMissing={props.historyMissing}
                />
              ) : (
                <Empty {...props} />
              )}
            </div>
          </div>
        </>
      )}
    </section>
  );
}
