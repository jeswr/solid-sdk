// AUTHORED-BY Claude Opus 5.6
import { expect, it } from "vitest";
import { formatDay, formatDays } from "../src/lib/dates";

it("formats calendar days in the reader's format, whatever the time zone", () => {
  expect(formatDay("2027-01-10", "en-GB")).toBe("10 Jan 2027");
  expect(formatDay("2027-01-10", "en-US")).toBe("Jan 10, 2027");
  expect(formatDays("2027-01-10", "2027-01-13", "en-GB")).toMatch(/^10\s?–\s?13 Jan 2027$/);
  expect(formatDays("2027-01-10", "2027-01-10", "en-GB")).toBe("10 Jan 2027");
});

it("shows what was written when it is not a day, and never fails on a reversed range", () => {
  expect(formatDay("someday", "en-GB")).toBe("someday");
  expect(formatDays("2027-01-13", "2027-01-10", "en-GB")).toBe("13 Jan 2027 – 10 Jan 2027");
});
