// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
import { expect, it } from "vitest";
import type { CalendarEvent } from "../src/apps/calendar/lib/model";
import { searchEvents, searchRange } from "../src/apps/calendar/state/search";
import type { Occurrence } from "../src/apps/calendar/state/view";

const NOW = new Date(2026, 11, 23, 18);
it("uses six months either side unless the person chooses their own inclusive dates", () => {
  const d = "2026-11-01";
  expect(searchRange(d, null, null)).toEqual({ from: "2026-05-01", to: "2027-05-01", error: "" });
  expect(searchRange(d, "2024-01-01", "2024-12-31")).toEqual({
    from: "2024-01-01",
    to: "2025-01-01",
    error: "",
  });
  expect(searchRange(d, "2026-03-29", "2026-03-29")).toEqual({
    from: "2026-03-29",
    to: "2026-03-30",
    error: "",
  });
  expect(searchRange("0001-01-01", null, null).from).toBe("0002-01-01");
  expect(searchRange("9999-01-01", null, null).to).toBe("9999-01-01");
  expect(searchRange("0002-02-01", null, null).from).toBe("0002-01-01");
  expect(searchRange("9998-12-31", null, null).to).toBe("9999-01-01");
});
it("keeps invalid or very long search addresses out of the range reader", () => {
  for (const [first, last] of [
    ["2026-02-29", "2026-03-01"],
    ["0001-01-01", "0002-01-01"],
    ["2026-11-02", "9999-01-01"],
    ["2026-11-02", "2026-10-25"],
    ["2024-01-01", "2025-01-01"],
    ["2026-11-02", null],
    [null, "2026-11-02"],
    ["yesterday", "today"],
  ] as const) {
    expect(searchRange("2026-11-01", first, last)).toEqual({
      from: "2026-05-01",
      to: "2027-05-01",
      error: expect.any(String),
    });
    expect(searchRange("2026-11-01", first, last).error).toBeTruthy();
  }
});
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
