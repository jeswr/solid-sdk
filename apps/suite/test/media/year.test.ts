// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
import type { MediaEntry, MediaRecord } from "@jeswr/solid-media-log";
import { expect, it } from "vitest";
import {
  compareYears,
  goalPace,
  monthName,
  yearReview,
  yearsToShow,
} from "../../src/apps/media/lib/year";

const done = (title: string, finished: string | undefined, more: Partial<MediaEntry> = {}) =>
  ({
    id: title,
    url: null,
    etag: null,
    data: { title, kind: "film", status: "finished", finished, ...more },
  }) satisfies MediaRecord;
const records = [
  done("A", "2026-01-05", { rating: 5 }),
  done("B", "2026-01-02", { rating: 3, kind: "book" }),
  done("C", "2026-12-20", { rating: 5, kind: "episode" }),
  done("D", "2024-06-01"),
  done("E", undefined, { rating: 4 }),
  done("F", "2025-06-01", { status: "abandoned" }),
];
it("offers this year, and others in which something was finished", () => {
  expect(yearsToShow(records, "2026-12-23")).toEqual([2026, 2024]);
  // On 1 January nothing is finished yet, and a goal is wanted all the same.
  expect(yearsToShow(records, "2027-01-01")).toEqual([2027, 2026, 2024]);
  expect(yearsToShow([])).toEqual([new Date().getFullYear()]);
  expect(yearsToShow(records, "2026-12-23", { "2024-book": 1, "2025-tv": 12, "2021": 9 })).toEqual([
    2026, 2025, 2024, 2021,
  ]);
});
it("compares like dates in either direction, including the last day, and shows a full prior year on request", () => {
  const dated = [
    ...records,
    done("G", "2024-07-01", { rating: 1 }),
    done("H", "2024-06-02", { rating: 5 }),
  ];
  const { left, right, ongoing, change } = compareYears(dated, 2026, 2024, "2026-06-01", true);
  expect(ongoing).toBe(true);
  expect(left).toMatchObject({ total: 2, average: 4, through: "2026-06-01" });
  expect(right).toMatchObject({ total: 1, average: null, through: "2024-06-01" });
  expect(change).toBe(1);
  const past = compareYears(dated, 2024, 2026, "2026-06-01", false);
  expect(past.left).toMatchObject({ total: 3, average: 3, through: undefined });
  expect(past.right.total).toBe(2);
  expect(compareYears(dated, 2026, 2024, "2027-01-01", true)).toMatchObject({
    ongoing: false,
    change: 0,
  });
});
it("compares through leap day without counting March as February", () => {
  const result = compareYears(
    [done("A", "2024-02-29"), done("B", "2023-02-28"), done("C", "2023-03-01")],
    2023,
    2024,
    "2024-02-29",
    true,
  );
  expect(result.left).toMatchObject({ total: 1, through: "2023-02-28" });
  expect(result.right).toMatchObject({ total: 1, through: "2024-02-29" });
});
it("sums up a year: months in order, kinds, ratings and the latest of the best", () => {
  const review = yearReview(records, 2026);
  expect(monthName(0)).toBe(
    new Date(Date.UTC(2026, 0, 1)).toLocaleDateString(undefined, {
      month: "short",
      timeZone: "UTC",
    }),
  );
  expect(review.total).toBe(3);
  expect(review.months[0]?.map(({ id }) => id)).toEqual(["B", "A"]);
  expect(review.months[11]).toHaveLength(1);
  expect(review.kinds).toEqual([
    { kind: "film", count: 1 },
    { kind: "tv", count: 1 },
    { kind: "book", count: 1 },
  ]);
  expect(review.ratings).toHaveLength(10);
  expect(review.ratings.filter(({ count }) => count)).toEqual([
    { rating: 3, count: 1 },
    { rating: 5, count: 2 },
  ]);
  expect(review.average).toBeCloseTo(13 / 3, 1);
  expect(review.favourite?.id).toBe("C");
  expect(yearReview(records, 2024)).toMatchObject({ average: null, favourite: undefined });
});
it("compares a goal with the day of the year, and only while the year lasts", () => {
  const pace = (finished: number, goal: number, today = "2026-07-02") =>
    goalPace(finished, goal, 2026, today).message;
  expect(pace(5, 10)).toBe("5 to go, on track");
  expect(pace(7, 10)).toBe("3 to go, 2 ahead of schedule");
  expect(pace(2, 10)).toBe("8 to go, 3 behind schedule");
  expect(pace(10, 10)).toBe("Goal reached");
  expect(pace(12, 10)).toBe("Goal beaten by 2");
  expect(pace(8, 10, "2027-01-04")).toBe("2 short of the goal");
  expect(goalPace(20, 10, 2026, "2026-07-02").share).toBe(1);
});
