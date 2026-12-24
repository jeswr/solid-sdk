// AUTHORED-BY Claude Opus 5.6
import { expect, it } from "vitest";
import type { CalendarEvent } from "../src/apps/calendar/lib/model";
import { searchEvents } from "../src/apps/calendar/state/search";
import type { Occurrence } from "../src/apps/calendar/state/view";

const NOW = new Date(2026, 11, 23, 18);
function found(id: string, data: Partial<CalendarEvent> & Pick<CalendarEvent, "start">) {
  return {
    id: `${id}:${String(data.start)}`,
    url: `https://pod.example/${id}`,
    etag: null,
    data: { name: id, ...data },
    calendar: { url: "c", title: "Work", colour: "", container: "c/", etag: null },
  } as Occurrence;
}
const names = (days: { day: string; events: Occurrence[] }[]) =>
  days.map(({ day, events }) => [day, ...events.map((event) => event.data.name)]);

it("lists coming events soonest first, then earlier ones latest first, by day", () => {
  const result = searchEvents(
    [
      found("Lunch later", { start: "2027-01-08" }),
      // Earlier today still belongs to today.
      found("Lunch today", { start: new Date(2026, 11, 23, 12) }),
      found("Lunch in June", { start: "2026-06-01" }),
      found("Lunch in July", { start: "2026-07-01" }),
      found("Lunch, too", { start: new Date(2026, 11, 23, 13) }),
      found("Dinner", { start: "2027-01-08" }),
    ],
    "lunch",
    NOW,
  );
  expect(result.count).toBe(5);
  expect(names(result.upcoming)).toEqual([
    ["2026-12-23", "Lunch today", "Lunch, too"],
    ["2027-01-08", "Lunch later"],
  ]);
  expect(names(result.earlier)).toEqual([
    ["2026-07-01", "Lunch in July"],
    ["2026-06-01", "Lunch in June"],
  ]);
});

it("lists a series once: at its next repeat, or its last when it is over", () => {
  const recurrence = { frequency: "WEEKLY" } as const;
  const repeat = (id: string, day: string) => found(id, { start: day, recurrence });
  const result = searchEvents(
    [
      repeat("Class", "2026-12-16"),
      repeat("Class", "2026-12-23"),
      repeat("Class", "2026-12-30"),
      repeat("Old class", "2026-11-04"),
      repeat("Old class", "2026-11-11"),
    ],
    "class",
    NOW,
  );
  expect(names(result.upcoming)).toEqual([["2026-12-23", "Class"]]);
  expect(names(result.earlier)).toEqual([["2026-11-11", "Old class"]]);
});

it("needs every word, in any of name, place and description; no words find nothing", () => {
  const events = [
    found("Lunch", { start: "2027-01-08", location: "Harbour café", description: "With Tom" }),
    found("Lunch alone", { start: "2027-01-08" }),
  ];
  expect(names(searchEvents(events, " LUNCH  tom harbour ", NOW).upcoming)).toEqual([
    ["2027-01-08", "Lunch"],
  ]);
  expect(searchEvents(events, "  ", NOW).count).toBe(0);
});
