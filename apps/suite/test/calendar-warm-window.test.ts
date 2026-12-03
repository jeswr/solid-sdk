// AUTHORED-BY Claude Opus 5.5
import { expect, it } from "vitest";
import { loadWindow, occursIn, rangeKey, warmWindow } from "../src/apps/calendar/state/view";

it("loads whole months, two either side of the visible range", () => {
  expect(warmWindow("2026-11-02", "2026-11-09")).toEqual({ from: "2026-09-01", to: "2027-02-01" });
  // A range ending at a month boundary does not pull in the following month.
  expect(warmWindow("2026-10-26", "2026-12-01")).toEqual({ from: "2026-08-01", to: "2027-02-01" });
  expect(warmWindow("2026-01-31", "2026-02-01")).toEqual({ from: "2025-11-01", to: "2026-04-01" });
});

it("keeps only events that overlap the visible range", () => {
  const timed = (start: string, end: string) => ({
    name: "Event",
    start: new Date(start),
    end: new Date(end),
  });
  expect(occursIn(timed("2026-11-03T09:00", "2026-11-03T10:00"), "2026-11-02", "2026-11-09")).toBe(
    true,
  );
  expect(occursIn(timed("2026-11-09T09:00", "2026-11-09T10:00"), "2026-11-02", "2026-11-09")).toBe(
    false,
  );
  expect(occursIn(timed("2026-11-01T22:00", "2026-11-02T01:00"), "2026-11-02", "2026-11-09")).toBe(
    true,
  );
  expect(occursIn(timed("2026-11-01T09:00", "2026-11-01T10:00"), "2026-11-02", "2026-11-09")).toBe(
    false,
  );
  expect(
    occursIn({ name: "Trip", start: "2026-10-30", end: "2026-11-04" }, "2026-11-02", "2026-11-09"),
  ).toBe(true);
  expect(occursIn({ name: "Day", start: "2026-11-08" }, "2026-11-02", "2026-11-09")).toBe(true);
});

it("reuses a loaded window for the same account and calendars", () => {
  const keys = [
    rangeKey("alice", ["work"], "2026-08-01", "2027-01-01"),
    rangeKey("alice", ["home", "work"], "2026-09-01", "2027-02-01"),
  ];
  expect(loadWindow(keys, "alice", ["work", "home"], "2026-11-09", "2026-11-16")).toEqual({
    from: "2026-09-01",
    to: "2027-02-01",
  });
  expect(loadWindow(keys, "alice", ["work"], "2026-12-28", "2027-01-04")).toEqual({
    from: "2026-10-01",
    to: "2027-04-01",
  });
  expect(loadWindow(keys, "bob", ["work"], "2026-11-09", "2026-11-16")).toEqual(
    warmWindow("2026-11-09", "2026-11-16"),
  );
});
