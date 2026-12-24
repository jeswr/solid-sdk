// AUTHORED-BY Claude Opus 5.6
import {
  entities,
  type Period,
  type PlacesSnapshot,
  periodBounds,
  periodPlaces,
  periodStats,
} from "@jeswr/solid-places";

export interface Comparison {
  key: string;
  now: number;
  before: number;
}
export interface PlaceTotal extends Comparison {
  /** Absent when the place itself has been deleted elsewhere. */
  place: PlacesSnapshot["places"][number] | undefined;
  milliseconds: number;
}
export interface Summary {
  period: Period;
  previous: Period;
  /** The period is still going, so `previous` stops at the same point. */
  partial: boolean;
  /** Whether there is any history in the earlier period to compare with. */
  comparable: boolean;
  placesVisited: Comparison;
  visits: Comparison;
  distance: Comparison;
  mostVisited: PlaceTotal[];
  timeByCategory: Comparison[];
  distanceByMode: Comparison[];
}
/** The month or year `count` away. */
export function shiftPeriod(value: string, count: number): string {
  const year = Number(value.slice(0, 4));
  if (value.length === 4) return String(year + count).padStart(4, "0");
  const month = year * 12 + Number(value.slice(5)) - 1 + count;
  return `${String(Math.floor(month / 12)).padStart(4, "0")}-${String((((month % 12) + 12) % 12) + 1).padStart(2, "0")}`;
}
const total = (values: Record<string, number>) => Object.values(values).reduce((a, b) => a + b, 0);
function compare(now: Record<string, number>, before: Record<string, number>): Comparison[] {
  return [...new Set([...Object.keys(now), ...Object.keys(before)])]
    .map((key) => ({ key, now: now[key] ?? 0, before: before[key] ?? 0 }))
    .sort((a, b) => b.now - a.now || b.before - a.before || a.key.localeCompare(b.key));
}
/** A month or year beside the one before. An unfinished period is compared up to today only. */
export function summarise(snapshot: PlacesSnapshot, value: string, at = new Date()): Summary {
  const period = periodBounds(value);
  const previous = periodBounds(shiftPeriod(value, -1));
  const partial = at > period.start && at < period.end;
  if (partial) {
    const reached = new Date(+previous.start + (+at - +period.start));
    if (reached < previous.end) previous.end = reached;
  }
  const places = new Map(
    snapshot.places.map((place) => [entities.Place.subject(place.url), place]),
  );
  const [now, before] = [period, previous].map((range) => {
    const byPlace = periodPlaces(snapshot, range);
    const byCategory: Record<string, number> = {};
    for (const { place, milliseconds } of byPlace) {
      const category = places.get(place)?.data.category;
      if (category) byCategory[category] = (byCategory[category] ?? 0) + milliseconds;
    }
    return { ...periodStats(snapshot, range), byPlace, byCategory };
  }) as [PeriodTotals, PeriodTotals];
  const earlier = new Map(before.byPlace.map(({ place, visits }) => [place, visits]));
  return {
    period,
    previous,
    partial,
    comparable: before.visits > 0 || total(before.distanceByMode) > 0,
    placesVisited: { key: "places", now: now.placesVisited, before: before.placesVisited },
    visits: { key: "visits", now: now.visits, before: before.visits },
    distance: {
      key: "distance",
      now: total(now.distanceByMode),
      before: total(before.distanceByMode),
    },
    mostVisited: now.byPlace
      .map(({ place, visits, milliseconds }) => ({
        key: place,
        place: places.get(place),
        now: visits,
        before: earlier.get(place) ?? 0,
        milliseconds,
      }))
      .sort((a, b) => b.now - a.now || b.milliseconds - a.milliseconds),
    timeByCategory: compare(now.byCategory, before.byCategory),
    distanceByMode: compare(now.distanceByMode, before.distanceByMode),
  };
}
type PeriodTotals = ReturnType<typeof periodStats> & {
  byPlace: ReturnType<typeof periodPlaces>;
  byCategory: Record<string, number>;
};
