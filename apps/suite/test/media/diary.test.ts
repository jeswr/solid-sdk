// AUTHORED-BY Claude Opus 5.6
import { expect, it } from "vitest";
import { mediaDiary, readKind, yearHref } from "../../src/apps/media/lib/diary";
import { record } from "./kit";

const done = (title: string, finished: string | undefined, more = {}) =>
  record({ title, status: "finished", finished, ...more }, title);
const records = [
  done("A", "2026-12-20"),
  done("B", "2026-12-02", { kind: "episode" }),
  done("A", "2026-03-01"),
  done("C", "2025-05-05", { kind: "book" }),
  done("D", "2026-02-02", { repeatCount: 1 }),
  done("E", undefined),
  record({ title: "F", status: "want" }, "F"),
];
it("lists a year latest first by month, and marks what was finished before", () => {
  const diary = mediaDiary(records, "all", null);
  expect(diary).toMatchObject({ year: 2026, years: [2026, 2025], total: 4, undated: 1 });
  expect(diary.months.map(({ month, records: items }) => [month, items.length])).toEqual([
    ["2026-12", 2],
    ["2026-03", 1],
    ["2026-02", 1],
  ]);
  expect(diary.months.flatMap(({ records: items }) => items.map(diary.again))).toEqual([
    true,
    false,
    false,
    true,
  ]);
});
it("shows one kind, the year asked for, and this year when there is nothing", () => {
  expect(mediaDiary(records, "tv", null)).toMatchObject({ total: 1, undated: 0 });
  expect(mediaDiary(records, "all", "2025")).toMatchObject({ year: 2025, total: 1 });
  expect(mediaDiary(records, "book", "soon").year).toBe(2025);
  expect(mediaDiary([], "all", null, "2027-01-01")).toMatchObject({ year: 2027, total: 0 });
});
it("puts the year, kind and month in the address", () => {
  expect(yearHref("diary", {})).toBe("/media/diary");
  expect(yearHref("year", { year: 2026, kind: "book", month: "2026-02" })).toBe(
    "/media/year?year=2026&kind=book&month=2026-02",
  );
  expect(readKind("tv")).toBe("tv");
  expect(readKind("song")).toBe("all");
});
