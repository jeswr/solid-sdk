// AUTHORED-BY Claude Opus 5.6
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  dateLocale,
  formatAge,
  formatDateTime,
  formatDay,
  formatDays,
  formatTime,
  setDateLocale,
  subscribeDateLocale,
} from "../src/lib/dates";

afterEach(() => setDateLocale(undefined));

it("formats calendar days in the reader's format, whatever the time zone", () => {
  expect(formatDay("2027-01-10", "en-GB")).toBe("10 Jan 2027");
  expect(formatDay("2027-01-10", "en-US")).toBe("Jan 10, 2027");
  expect(formatDay(new Date(2027, 0, 10, 23, 30), "en-GB")).toBe("10 Jan 2027");
  expect(formatDays("2027-01-10", "2027-01-13", "en-GB")).toMatch(/^10\s?–\s?13 Jan 2027$/);
  expect(formatDays("2027-01-10", "2027-01-10", "en-GB")).toBe("10 Jan 2027");
});

it("shows what was written when it is not a day, and never fails on a reversed range", () => {
  expect(formatDay("someday", "en-GB")).toBe("someday");
  expect(formatDays("2027-01-13", "2027-01-10", "en-GB")).toBe("13 Jan 2027 – 10 Jan 2027");
  expect(formatDateTime("someday")).toBe("someday");
  expect(formatTime(Number.NaN)).toBe("");
  expect(formatAge("someday")).toBe("someday");
});

it("formats a moment's time, in its own time zone when it has one", () => {
  const options = { locale: "en-GB", timeZone: "Asia/Tokyo" };
  expect(formatTime("2026-12-24T14:05:00Z", options)).toBe("23:05");
  expect(formatDateTime("2026-12-24T16:05:00Z", options)).toBe("25 Dec 2026, 01:05");
});

it("follows the suite's settings and tells whoever is listening", () => {
  const changed = vi.fn();
  const stop = subscribeDateLocale(changed);
  setDateLocale("fr-u-hc-h12");
  setDateLocale("fr-u-hc-h12");
  expect(changed).toHaveBeenCalledTimes(1);
  expect(dateLocale()).toBe("fr-u-hc-h12");
  expect(formatDay("2027-01-10")).toBe("10 janv. 2027");
  expect(formatDays("2027-01-10", "2027-01-13")).toMatch(/janv\. 2027$/u);
  expect(formatTime(new Date(2026, 11, 24, 14, 5))).toMatch(/^2:05\sPM$/u);
  stop();
  setDateLocale("en-GB");
  expect(changed).toHaveBeenCalledTimes(1);
});

describe("ages", () => {
  const now = new Date(2026, 11, 23, 12, 0);
  const age = (...at: [number, number, number, number, number]) =>
    formatAge(new Date(...at), now, "en-GB");
  it("are relative up to 7 days, then a date", () => {
    expect(formatAge(now.getTime() - 20_000, now, "en-GB")).toBe("now");
    expect(formatAge(now.getTime() + 20_000, now, "en-GB")).toBe("now");
    expect(age(2026, 11, 23, 11, 55)).toBe("5 minutes ago");
    expect(age(2026, 11, 22, 18, 0)).toBe("18 hours ago");
    expect(age(2026, 11, 22, 11, 0)).toBe("yesterday");
    // Counted in calendar days: 36.5 hours, but two nights.
    expect(age(2026, 11, 21, 23, 30)).toBe("2 days ago");
    expect(age(2026, 11, 16, 1, 0)).toBe("7 days ago");
    expect(age(2026, 11, 15, 23, 0)).toBe("15 Dec 2026");
    expect(age(2026, 11, 26, 9, 0)).toBe("in 3 days");
  });
  it("use the current time and language by default", () => {
    setDateLocale("fr");
    expect(formatAge(Date.now() - 2 * 3_600_000)).toBe("il y a 2 heures");
  });
});
