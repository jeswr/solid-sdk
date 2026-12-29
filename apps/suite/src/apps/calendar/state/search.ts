// AUTHORED-BY Claude Opus 5.6
import { dateKey, type Occurrence } from "./view";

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
