// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
import type { PlacesSnapshot } from "./model.js";
export type Period = { start: Date; end: Date };
export function periodBounds(value: string): Period {
  if (!/^\d{4}(?:-(?:0[1-9]|1[0-2]))?$/.test(value) || Number(value.slice(0, 4)) < 100)
    throw new TypeError("Choose a valid month or year");
  const start = new Date(`${value.length === 4 ? `${value}-01` : value}-01T00:00:00`);
  const end = new Date(start);
  if (value.length === 4) end.setFullYear(end.getFullYear() + 1);
  else end.setMonth(end.getMonth() + 1);
  // A skipped midnight can normalize the start to 01:00. Do not carry that hour forward.
  end.setHours(0, 0, 0, 0);
  return { start, end };
}
export function dayBounds(day: string): Period {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new TypeError("Choose a valid date");
  const start = new Date(`${day}T00:00:00`);
  if (!Number.isFinite(start.getTime()) || localDay(start) !== day)
    throw new TypeError("Choose a valid date");
  const end = new Date(start);
  end.setDate(end.getDate() + 1);
  // A skipped midnight can normalize the start to 01:00. Do not carry that hour forward.
  end.setHours(0, 0, 0, 0);
  return { start, end };
}
function overlaps(start: Date, end: Date, period: Period) {
  return (
    start < period.end &&
    end >= start &&
    (end > period.start || (+start === +end && start >= period.start))
  );
}
export function timelineForDay(snapshot: PlacesSnapshot, day: string) {
  const period = dayBounds(day);
  return [
    ...snapshot.visits.map((record) => ({ kind: "visit" as const, ...record })),
    ...snapshot.journeys.map((record) => ({ kind: "journey" as const, ...record })),
  ]
    .filter((record) => overlaps(record.data.startTime, record.data.endTime, period))
    .sort(
      (a, b) =>
        a.data.startTime.getTime() - b.data.startTime.getTime() || a.url.localeCompare(b.url),
    );
}
/** ISO calendar day in the browser's local zone; storage remains UTC. */
export function localDay(at: Date): string {
  const pad = (value: number, length: number) => String(value).padStart(length, "0");
  return `${pad(at.getFullYear(), 4)}-${pad(at.getMonth() + 1, 2)}-${pad(at.getDate(), 2)}`;
}
/** Longest span, in days, whose every day counts as having history. */
const MAX_MARKED_DAYS = 31;
/** Local days with a visit or journey, sorted. A very long record marks its first and last day. */
export function historyDays(snapshot: PlacesSnapshot): string[] {
  const days = new Set<string>();
  for (const { data } of [...snapshot.visits, ...snapshot.journeys]) {
    // A record that ends at midnight does not reach into the next day.
    const end = new Date(Math.max(+data.startTime, +data.endTime - 1));
    const last = localDay(end);
    const at = new Date(data.startTime);
    at.setHours(12, 0, 0, 0);
    for (let count = 0; count < MAX_MARKED_DAYS && localDay(at) <= last; count++) {
      days.add(localDay(at));
      at.setDate(at.getDate() + 1);
    }
    days.add(last);
  }
  return [...days].sort();
}
/** Local day keys, sorted, without expanding untrusted multi-year spans into days. */
export function groupByDay(snapshot: PlacesSnapshot) {
  const groups = new Map<string, ReturnType<typeof timelineForDay>>();
  const rows = [
    ...snapshot.visits.map((record) => ({ kind: "visit" as const, ...record })),
    ...snapshot.journeys.map((record) => ({ kind: "journey" as const, ...record })),
  ].sort((a, b) => a.data.startTime.getTime() - b.data.startTime.getTime());
  for (const row of rows) {
    const day = localDay(row.data.startTime);
    let group = groups.get(day);
    if (!group) {
      group = [];
      groups.set(day, group);
    }
    group.push(row);
  }
  return groups;
}
export function placeVisitIndex(snapshot: PlacesSnapshot) {
  const result = new Map<string, { count: number; last: Date }>();
  for (const { data } of snapshot.visits) {
    const before = result.get(data.place);
    result.set(data.place, {
      count: (before?.count ?? 0) + 1,
      last: before && before.last > data.startTime ? before.last : data.startTime,
    });
  }
  return result;
}
export function periodStats(snapshot: PlacesSnapshot, period: Period) {
  if (!(period.start < period.end)) throw new TypeError("Invalid period");
  const seen = new Set<string>();
  let visitCount = 0;
  for (const { data } of snapshot.visits)
    if (overlaps(data.startTime, data.endTime, period)) {
      seen.add(data.place);
      visitCount++;
    }
  const distanceByMode: Record<string, number> = {};
  for (const { data } of snapshot.journeys) {
    if (!overlaps(data.startTime, data.endTime, period)) continue;
    const length = data.endTime.getTime() - data.startTime.getTime();
    const part = Math.max(
      0,
      Math.min(+data.endTime, +period.end) - Math.max(+data.startTime, +period.start),
    );
    const fraction = length === 0 ? 1 : part / length;
    distanceByMode[data.activityType] =
      (distanceByMode[data.activityType] ?? 0) + data.distance * fraction;
  }
  return { placesVisited: seen.size, visits: visitCount, distanceByMode };
}
/** Visits and time at each place in a period, longest first. Time is cut at its boundaries. */
export function periodPlaces(snapshot: PlacesSnapshot, period: Period) {
  const totals = new Map<string, { place: string; visits: number; milliseconds: number }>();
  for (const { data } of snapshot.visits) {
    if (!overlaps(data.startTime, data.endTime, period)) continue;
    const total = totals.get(data.place) ?? { place: data.place, visits: 0, milliseconds: 0 };
    total.visits++;
    total.milliseconds +=
      Math.min(+data.endTime, +period.end) - Math.max(+data.startTime, +period.start);
    totals.set(data.place, total);
  }
  return [...totals.values()].sort(
    (a, b) =>
      b.milliseconds - a.milliseconds || b.visits - a.visits || a.place.localeCompare(b.place),
  );
}
function requirePosition(latitude: number, longitude: number) {
  if (
    !Number.isFinite(latitude) ||
    !Number.isFinite(longitude) ||
    Math.abs(latitude) > 90 ||
    Math.abs(longitude) > 180
  )
    throw new TypeError("Invalid map coordinates");
}
export function mapLinks(latitude: number, longitude: number) {
  requirePosition(latitude, longitude);
  const params = new URLSearchParams({
    bbox: [
      Math.max(-180, longitude - 0.01),
      Math.max(-90, latitude - 0.01),
      Math.min(180, longitude + 0.01),
      Math.min(90, latitude + 0.01),
    ].join(","),
    layer: "mapnik",
    marker: `${latitude},${longitude}`,
  });
  return {
    open: `https://www.openstreetmap.org/?mlat=${latitude}&mlon=${longitude}#map=16/${latitude}/${longitude}`,
    /** For Photos; Places draws its own map. Ask before loading it: it sends the coordinates. */
    embed: `https://www.openstreetmap.org/export/embed.html?${params}`,
  };
}
/** Pages that plan a route to a position. Each address holds the position and nothing else. */
export function directionLinks(latitude: number, longitude: number) {
  requirePosition(latitude, longitude);
  // Six decimal places are a tenth of a metre, and never "1e-7".
  const to = encodeURIComponent([latitude, longitude].map((at) => Number(at.toFixed(6))).join());
  return {
    openStreetMap: `https://www.openstreetmap.org/directions?to=${to}`,
    google: `https://www.google.com/maps/dir/?api=1&destination=${to}`,
    apple: `https://maps.apple.com/?daddr=${to}`,
  };
}
