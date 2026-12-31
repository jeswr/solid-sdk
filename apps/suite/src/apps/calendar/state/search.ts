// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
import { addDays, addMonths, dateKey, localDate, type Occurrence } from "./view";

// The view warms two extra months on either side. Leave room at the ends of the date picker.
export const FIRST_SEARCH_DAY = "0002-01-01";
export const LAST_SEARCH_DAY = "9998-12-31";
const valid = (day: string) =>
  /^\d{4}-\d{2}-\d{2}$/.test(day) &&
  day >= FIRST_SEARCH_DAY &&
  day <= LAST_SEARCH_DAY &&
  dateKey(localDate(day)) === day;

/** Keep recurrence expansion bounded to the same year at a time as the initial search.
 * Both the date picker and the address include the last day. The range reader excludes it. */
export function searchRange(date: string, first: string | null, last: string | null) {
  const centre =
    date < FIRST_SEARCH_DAY ? "0002-07-01" : date > LAST_SEARCH_DAY ? "9998-07-01" : date;
  const from = addMonths(centre, -6);
  const to = addMonths(centre, 6);
  const fallback = {
    from: from < FIRST_SEARCH_DAY ? FIRST_SEARCH_DAY : from,
    to: to > "9999-01-01" ? "9999-01-01" : to,
    error: "",
  };
  if (first === null && last === null) return fallback;
  if (!first || !last || !valid(first) || !valid(last))
    return { ...fallback, error: "Enter a start and end date." };
  if (first > last) return { ...fallback, error: "The end date can't be before the start." };
  if (last >= addDays(first, 366)) return { ...fallback, error: "Search up to a year at a time." };
  return { from: first, to: addDays(last, 1), error: "" };
}

export interface SearchDay {
  day: string;
  events: Occurrence[];
}
/**
 * Events with every word of the query in their name, place or description, by day: those still to
 * come, soonest first, then earlier ones, latest first. A series is listed once, at its next
 * repeat, or at its last one when it is over.
 */
export function searchEvents(
  events: readonly Occurrence[],
  query: string,
  now: Date,
): { count: number; upcoming: SearchDay[]; earlier: SearchDay[] } {
  const words = query.toLocaleLowerCase().split(/\s+/).filter(Boolean);
  const today = dateKey(now);
  const time = (event: Occurrence) => +new Date(event.data.start);
  const isUpcoming = (event: Occurrence) => dateKey(event.data.start) >= today;
  const found = new Map<string, Occurrence>();
  for (const event of [...events].sort((a, b) => time(a) - time(b) || a.id.localeCompare(b.id))) {
    const { name, location, description, recurrence } = event.data;
    const text = [name, location, description].join("\n").toLocaleLowerCase();
    if (!words.length || !words.every((word) => text.includes(word))) continue;
    const key = recurrence ? event.url : event.id;
    const listed = found.get(key);
    if (!listed || !isUpcoming(listed)) found.set(key, event);
  }
  const byDay = (matches: Occurrence[]) => {
    const days: SearchDay[] = [];
    for (const event of matches) {
      const day = dateKey(event.data.start);
      const last = days.at(-1);
      if (last?.day === day) last.events.push(event);
      else days.push({ day, events: [event] });
    }
    return days;
  };
  const matches = [...found.values()].sort((a, b) => time(a) - time(b));
  return {
    count: matches.length,
    upcoming: byDay(matches.filter(isUpcoming)),
    earlier: byDay(matches.filter((event) => !isUpcoming(event)).reverse()),
  };
}
