// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
import { expect, it, vi } from "vitest";
import {
  formatDate,
  formatDay,
  formatRelativeTime,
  formatStamp,
  formatTime,
  formatWhen,
} from "../src/apps/agent/lib/format";
import { setDateLocale } from "../src/lib/dates";

it.each([
  [86_400_000, "in 1 day"],
  [86_400_000 - 5000, "in 1 day"],
  [3_600_000 - 1000, "in 1 hour"],
  [-60_000 + 100, "1 minute ago"],
  [3 * 3_600_000, "in 3 hours"],
  [5 * 60_000, "in 5 minutes"],
  [-2 * 60_000, "2 minutes ago"],
  [30_000, "in 30 seconds"],
  [-30_000, "30 seconds ago"],
  [14 * 86_400_000, "in 2 weeks"],
  [30 * 86_400_000, "in 1 month"],
  [365 * 86_400_000, "in 1 year"],
  [0, "just now"],
  [500, "just now"],
  [-500, "just now"],
  [NaN, "at an unknown time"],
])("humanises %s milliseconds as %s", (delta, expected) => {
  expect(formatRelativeTime(delta, 0)).toBe(expected);
});
it("formats expiry and timestamps through the same helper with an injectable clock", () => {
  const now = Date.parse("2026-11-01T12:00:00Z");
  expect(formatRelativeTime("2026-11-02T12:00:00Z", now, true)).toBe("Expires in 1 day");
  expect(formatRelativeTime(now - 120_000, now, true)).toBe("Expired 2 minutes ago");
  expect(formatRelativeTime("bad date", now)).toBe("at an unknown time");
  vi.spyOn(Date, "now").mockReturnValue(now);
  expect(formatRelativeTime(now + 180_000)).toBe("in 3 minutes");
  vi.restoreAllMocks();
});
it("writes dates one way, in the reader's time zone, with the year only when it differs", () => {
  // The suite's tests run in Europe/London, so July is an hour ahead of UTC.
  const now = Date.parse("2027-01-08T12:00:00Z");
  expect(formatWhen("2027-01-08T09:40:00Z", now)).toBe("Fri 8 Jan, 09:40");
  expect(formatWhen("2027-07-01T09:40:00Z", now)).toBe("Thu 1 Jul, 10:40");
  expect(formatWhen("2026-12-31T23:59:00Z", now)).toBe("Thu 31 Dec 2026, 23:59");
  expect(formatDay("2027-01-08T00:00:00Z", now)).toBe("Today");
  expect(formatDay("2027-01-07T23:59:59Z", now)).toBe("Yesterday");
  expect(formatDay("2027-01-06T23:59:59Z", now)).toBe("Wed 6 Jan");
  // 23:30 UTC in July is already the next day for the reader.
  expect(formatDay("2027-07-01T23:30:00Z", Date.parse("2027-07-02T09:00:00Z"))).toBe("Today");
  expect(formatStamp("2027-01-08T09:40:00Z", now)).toBe("09:40");
  expect(formatStamp("2027-01-07T09:40:00Z", now)).toBe("Thu 7 Jan");
  for (const [format, unknown] of [
    [formatWhen, "an unknown time"],
    [formatTime, "an unknown time"],
    [formatDate, "an unknown date"],
    [formatDay, "an unknown date"],
    [formatStamp, "an unknown date"],
  ] as const)
    expect(format("bad date")).toBe(unknown);
});
it("uses one set of date and clock formatters across the history, until the locale changes", () => {
  const original = Intl.DateTimeFormat;
  let created = 0;
  Intl.DateTimeFormat = new Proxy(original, {
    construct(target, args) {
      created++;
      return Reflect.construct(target, args);
    },
  });
  const start = Date.parse("2026-11-03T09:05:00Z");
  const now = start + 14 * 86400000;
  try {
    setDateLocale("en-GB-u-hc-h23");
    for (let i = 0; i < 100; i++) {
      const at = start + i * 60_000;
      expect(formatDay(at, now)).toBe("Tue 3 Nov");
      expect(formatTime(at)).toMatch(/^\d\d:\d\d$/);
    }
    expect(created).toBeLessThanOrEqual(3);
    setDateLocale("en-US");
    expect(formatDay(start, now)).toBe("Tue Nov 3");
    expect(formatTime(start).replace(/\s/gu, " ")).toBe("9:05 AM");
  } finally {
    setDateLocale(undefined);
    Intl.DateTimeFormat = original;
  }
});

it("follows the language and clock chosen in Settings", () => {
  const now = Date.parse("2027-01-08T12:00:00Z");
  setDateLocale("en-US");
  try {
    expect(formatWhen("2027-01-08T09:05:00Z", now).replace(/\s/gu, " ")).toBe("Fri Jan 8, 9:05 AM");
  } finally {
    setDateLocale(undefined);
  }
});
