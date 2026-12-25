// AUTHORED-BY Claude Opus 5.6
import { CATEGORIES, type PlaceData, periodBounds } from "@jeswr/solid-places";
import { cleanName } from "./lists";

export const VIEWS = ["timeline", "map", "places", "stats", "import"] as const;
export type View = (typeof VIEWS)[number];
/** What the list and the map leave out. It is in the address, so Back and a reload keep it. */
export interface PlacesFilter {
  category: PlaceData["category"] | "all";
  /** Only places with a star. */
  saved: boolean;
  /** Only the places in this list of the person's own. */
  list?: string | undefined;
  visited: "all" | "been" | "never";
  sort: "name" | "visits" | "recent" | "added";
}
export const NO_FILTER: PlacesFilter = {
  category: "all",
  saved: false,
  list: undefined,
  visited: "all",
  sort: "name",
};
/** A filter as a part of the address, which says nothing about what is not filtered. */
export const routeFilter = ({ category, saved, list, visited, sort }: PlacesFilter) => ({
  category: category === "all" ? undefined : category,
  saved: saved || undefined,
  list,
  visited: visited === "all" ? undefined : visited,
  sort: sort === "name" ? undefined : sort,
});
export const filterOf = ({ category, saved, list, visited, sort }: PlacesRoute): PlacesFilter => ({
  category: category ?? "all",
  saved: !!saved,
  list,
  visited: visited ?? "all",
  sort: sort ?? "name",
});
export interface PlacesRoute extends Partial<ReturnType<typeof routeFilter>> {
  view: View;
  /** The selected place's file name. */
  place?: string | undefined;
  /** The timeline's day, YYYY-MM-DD. The most recent day with history when absent. */
  day?: string | undefined;
  /** The statistics' month (YYYY-MM) or year (YYYY). */
  period?: string | undefined;
  /** The words searched for, in the list and on the map. */
  query?: string | undefined;
}
interface Query {
  get(name: string): string | null;
}
export const isDay = (value: string) =>
  /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(new Date(`${value}T12:00:00Z`).getTime());
function isPeriod(value: string) {
  try {
    periodBounds(value);
    return true;
  } catch {
    return false;
  }
}
/** Read the address, ignoring anything it can't mean. */
export function readRoute(query: Query): PlacesRoute {
  const view = VIEWS.find((name) => name === query.get("view")) ?? "timeline";
  const place = query.get("place") || undefined;
  const day = query.get("day") ?? "";
  const period = query.get("period") ?? "";
  const sort = query.get("sort");
  const visited = query.get("visited");
  return {
    view,
    place,
    day: isDay(day) ? day : undefined,
    period: isPeriod(period) ? period : undefined,
    query: query.get("q")?.trim() || undefined,
    category: CATEGORIES.find((name) => name === query.get("category")),
    saved: query.get("saved") === "1" || undefined,
    list: cleanName(query.get("list") ?? "") || undefined,
    visited: visited === "been" || visited === "never" ? visited : undefined,
    sort: sort === "visits" || sort === "recent" || sort === "added" ? sort : undefined,
  };
}
/** The address of a view. Only what the view uses is kept. */
export function routeHref(
  pathname: string,
  { view, place, day, period, query, category, saved, list, visited, sort }: PlacesRoute,
): string {
  const params = new URLSearchParams();
  if (view !== "timeline") params.set("view", view);
  if (view === "timeline" && day) params.set("day", day);
  if (view === "stats" && period) params.set("period", period);
  if (view === "places" || view === "map") {
    if (query) params.set("q", query);
    if (list) params.set("list", list);
    if (saved) params.set("saved", "1");
    if (category) params.set("category", category);
    if (visited) params.set("visited", visited);
    if (sort) params.set("sort", sort);
  }
  if (place) params.set("place", place);
  return params.size ? `${pathname}?${params}` : pathname;
}
/** A place's part of the address: its file name, which says nothing about the place. */
export const placeKey = (url: string) => url.slice(url.lastIndexOf("/") + 1).replace(/\.ttl$/, "");
