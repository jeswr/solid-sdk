// AUTHORED-BY Claude Opus 5.6
import type { MediaEntry, MediaRecord } from "@jeswr/solid-media-log";
import { expect, it } from "vitest";
import { goalPace, monthName, yearReview, yearsToShow } from "../../src/apps/media/lib/year";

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
