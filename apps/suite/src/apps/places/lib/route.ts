// AUTHORED-BY Claude Opus 5.6
import { periodBounds } from "@jeswr/solid-places";

export const VIEWS = ["timeline", "map", "places", "stats", "import"] as const;
export type View = (typeof VIEWS)[number];
export interface PlacesRoute {
  view: View;
  /** The selected place's file name. */
  place?: string | undefined;
  /** The timeline's day, YYYY-MM-DD. The most recent day with history when absent. */
  day?: string | undefined;
  /** The statistics' month (YYYY-MM) or year (YYYY). */
  period?: string | undefined;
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
  return {
    view,
    place,
    day: isDay(day) ? day : undefined,
    period: isPeriod(period) ? period : undefined,
  };
}
/** The address of a view. Only what the view uses is kept. */
export function routeHref(pathname: string, { view, place, day, period }: PlacesRoute): string {
  const query = new URLSearchParams();
  if (view !== "timeline") query.set("view", view);
  if (view === "timeline" && day) query.set("day", day);
  if (view === "stats" && period) query.set("period", period);
  if (place) query.set("place", place);
  return query.size ? `${pathname}?${query}` : pathname;
}
/** A place's part of the address: its file name, which says nothing about the place. */
export const placeKey = (url: string) => url.slice(url.lastIndexOf("/") + 1).replace(/\.ttl$/, "");
