// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
/** A repeating event in a pod may be written by anyone, and expanding it must not hold up a page. */
import { describe, expect, it } from "vitest";
import {
  buildEvent,
  type CalendarEvent,
  expandEvent,
  parseEvent,
  type RecurrenceRule,
  validateRule,
  WEEKDAYS,
  type Weekday,
} from "../src/events/index.js";

const event = (start: string, recurrence: RecurrenceRule, timeZone?: string): CalendarEvent => ({
  name: "Series",
  start: start.length > 10 ? new Date(start) : start,
  ...(timeZone ? { timeZone } : {}),
  recurrence,
});
const starts = (input: CalendarEvent, from: string, to: string) =>
  expandEvent(input, new Date(from), new Date(to)).map(({ start }) =>
    typeof start === "string" ? start : start.toISOString(),
  );
const EVERY_DAY = Object.keys(WEEKDAYS) as Weekday[];

it("keeps numbered monthly weekdays in the model and across months of different lengths", () => {
  const url = "https://pod.example/calendar/choir.ttl";
  const last = event("2027-01-29", { frequency: "MONTHLY", byDay: ["-1FR"] });
  const stored = parseEvent(url, buildEvent(url, last)) as CalendarEvent;
  expect(stored.recurrence?.byDay).toEqual(["-1FR"]);
  expect(starts(stored, "2027-01-01", "2027-05-01")).toEqual([
    "2027-01-29",
    "2027-02-26",
    "2027-03-26",
    "2027-04-30",
  ]);
  expect(
    starts(
      event("2027-01-01", { frequency: "MONTHLY", byDay: ["2TU"], count: 3 }),
      "2027-01-01",
      "2027-05-01",
    ),
  ).toEqual(["2027-01-12", "2027-02-09", "2027-03-09"]);
  for (const day of [-32, -2, -1.5, 0, 32]) {
    expect(() => validateRule({ frequency: "MONTHLY", byMonthDay: [day] })).toThrow("month day");
  }
  for (const day of ["0FR", "1XX", "01FR", "2FR\n", "-1", "FR1"])
    expect(() => validateRule({ frequency: "MONTHLY", byDay: [day as Weekday] })).toThrow(
      "weekday",
    );
  for (const frequency of ["DAILY", "WEEKLY", "YEARLY"] as const)
    expect(() => validateRule({ frequency, byDay: ["1FR"] })).toThrow("weekday");
});

it("refuses mixed monthly weekdays instead of losing the Mondays and first Tuesday", () => {
  const march = (byDay: RecurrenceRule["byDay"]) =>
    starts(event("2027-03-01", { frequency: "MONTHLY", byDay }), "2027-03-01", "2027-04-01");
  expect(march(["MO"])).toHaveLength(5);
  expect(march(["1TU", "-1FR"])).toEqual(["2027-03-02", "2027-03-26"]);
  expect(() => march(["MO", "1TU"])).toThrow(/numbered weekdays/);
  expect(() => march(["-1FR", "MO"])).toThrow(/numbered weekdays/);
});

describe("a series made to be slow", () => {
  // Each of these used to take from half a second to twelve seconds.
  const London = "Europe/London";
  const day = ["2199-06-01", "2199-06-02"] as const;
  it.each<[string, CalendarEvent, readonly [string, string], string[]]>([
    [
      "daily from 1900 with a COUNT it never reaches",
      event("1900-01-01T09:00Z", { frequency: "DAILY", count: 200_000 }, London),
      day,
      ["2199-06-01T08:00:00.000Z"],
    ],
    [
      "the same all day",
      event("1900-01-01", { frequency: "DAILY", count: 200_000 }),
      day,
      ["2199-06-01"],
    ],
    ["daily from long ago", event("0101-01-01", { frequency: "DAILY" }), day, ["2199-06-01"]],
    [
      "every weekday named, from long ago",
      event("0101-01-01", { frequency: "YEARLY", byDay: EVERY_DAY }),
      day,
      ["2199-06-01"],
    ],
    [
      "every 7 days on a weekday it never lands on",
      event("2026-12-21T09:00Z", { frequency: "DAILY", interval: 7, byDay: ["WE"] }),
      ["2026-12-21", "2027-12-21"],
      [],
    ],
    [
      "daily on 30 February",
      event("2026-04-21", { frequency: "DAILY", byMonth: [2], byMonthDay: [30] }),
      ["2026-04-21", "2027-04-21"],
      [],
    ],
    [
      "weekly on 30 February",
      event("2026-04-21", { frequency: "WEEKLY", byMonth: [2], byMonthDay: [30] }),
      ["2026-04-21", "2027-04-21"],
      [],
    ],
    [
      "yearly in a month it never reaches",
      event("2026-04-21", { frequency: "MONTHLY", interval: 12, byMonth: [3] }),
      ["2026-04-21", "2030-04-21"],
      [],
    ],
    [
      "every year on the 31st of April",
      event("2026-04-21", { frequency: "MONTHLY", interval: 12, byMonthDay: [31] }),
      ["2026-04-21", "2030-04-21"],
      [],
    ],
    [
      "twenty thousand exceptions",
      event("2026-01-01T09:00Z", {
        frequency: "DAILY",
        exceptDate: [
          new Date("2026-01-02T09:00Z"),
          ...Array.from({ length: 20_000 }, (_, at) => new Date(Date.UTC(2030, 0, 1) + at)),
        ],
      }),
      ["2026-01-01", "2026-01-04"],
      ["2026-01-01T09:00:00.000Z", "2026-01-03T09:00:00.000Z"],
    ],
  ])("answers %s at once", (_name, input, [from, to], expected) => {
    const began = performance.now();
    expect(starts(input, from, to)).toEqual(expected);
    expect(performance.now() - began).toBeLessThan(400);
  });

  it("refuses, rather than counting on and on, when the caller sets a limit", () => {
    const input = event("1990-01-01T09:00Z", { frequency: "DAILY", count: 15_000 }, London);
    const later = ["2060-06-01", "2060-06-02"] as const;
    const [from, to] = later.map((value) => new Date(value)) as [Date, Date];
    const began = performance.now();
    expect(() => expandEvent(input, from, to, "UTC", { maxDates: 4_000 })).toThrow(RangeError);
    expect(performance.now() - began).toBeLessThan(2000);
    // Without a limit the answer is still exact: the count ran out in 2031.
    expect(starts(input, ...later)).toEqual([]);
    expect(starts(input, "2031-01-24", "2031-06-01")).toEqual([
      "2031-01-24T09:00:00.000Z",
      "2031-01-25T09:00:00.000Z",
    ]);
    // A lifetime of days is still worked out exactly.
    const long = event("1970-01-01T09:00Z", { frequency: "DAILY", count: 20_000 }, London);
    expect(starts(long, "2024-10-03", "2025-01-01")).toEqual(["2024-10-03T09:00:00.000Z"]);
  });
});

describe("shortcuts give the same dates as working through the whole series", () => {
  // A small repeatable generator, so that a failure can be looked at again.
  let seed = 7;
  const random = (below: number) => {
    seed = (seed * 48_271) % 2_147_483_647;
    return seed % below;
  };
  const some = <T>(values: readonly T[], most: number): T[] | undefined =>
    random(2) ? values.filter(() => random(values.length) < most) : undefined;
  const isoDay = (at: number) => new Date(at).toISOString().slice(0, 10);

  /** Every day looked at in turn, on what RFC 5545 says of it, without rrule or any skipping. */
  function byDefinition(rule: RecurrenceRule, began: number, to: number): string[] {
    const first = new Date(began);
    const { frequency, interval = 1, count = Infinity } = rule;
    const fixed = !rule.byDay?.length && !rule.byMonthDay?.length;
    const monday = (at: number) => Math.floor((at / 864e5 + 3) / 7);
    const dates: string[] = [];
    for (let at = began; at < to && dates.length < count; at += 864e5) {
      const date = new Date(at);
      const [year, month, day] = [
        date.getUTCFullYear() - first.getUTCFullYear(),
        date.getUTCMonth(),
        date.getUTCDate(),
      ];
      if (rule.until !== undefined && isoDay(at) > rule.until) break;
      const passed = {
        DAILY: (at - began) / 864e5,
        WEEKLY: monday(at) - monday(began),
        MONTHLY: year * 12 + month - first.getUTCMonth(),
        YEARLY: year,
      }[frequency];
      const last = new Date(at + 864e5).getUTCDate() === 1;
      if (
        passed % interval ||
        (rule.byMonth?.length && !rule.byMonth.includes(month + 1)) ||
        (rule.byMonthDay?.length &&
          !rule.byMonthDay.includes(day) &&
          !(last && rule.byMonthDay.includes(-1))) ||
        (rule.byDay?.length &&
          !rule.byDay.includes(EVERY_DAY[(date.getUTCDay() + 6) % 7] as Weekday)) ||
        (fixed && frequency === "WEEKLY" && date.getUTCDay() !== first.getUTCDay()) ||
        (fixed &&
          (frequency === "MONTHLY" || frequency === "YEARLY") &&
          day !== first.getUTCDate()) ||
        (fixed && frequency === "YEARLY" && !rule.byMonth?.length && month !== first.getUTCMonth())
      )
        continue;
      dates.push(isoDay(at));
    }
    return dates;
  }

  it("for a thousand mixed rules", () => {
    let found = 0;
    for (let round = 0; round < 1000; round++) {
      const began = Date.UTC(1990 + random(30), random(12), 1 + random(31));
      const rule: RecurrenceRule = {
        frequency: (["DAILY", "WEEKLY", "MONTHLY", "YEARLY"] as const)[random(4)],
        interval: random(3) ? 1 + random(4) : [7, 14, 12, 6][random(4)],
        byDay: some(EVERY_DAY, 2),
        byMonthDay: some([-1, 1, 13, 29, 30, 31], 2),
        byMonth: some([1, 2, 3, 6, 9, 11, 12], 3),
        ...(random(3) ? {} : { count: 1 + random(400) }),
      } as RecurrenceRule;
      if (rule.count === undefined && !random(3)) rule.until = isoDay(began + random(9000) * 864e5);
      const from = began + random(12_000) * 864e5;
      const to = from + (1 + random(500)) * 864e5;
      const input = event(isoDay(began), rule);
      const expected = byDefinition(rule, began, to).filter((date) => date >= isoDay(from));
      expect(starts(input, isoDay(from), isoDay(to)), JSON.stringify([input, from, to])).toEqual(
        expected,
      );
      found += expected.length;
    }
    expect(found).toBeGreaterThan(5000);
  }, 60_000);

  it("across every clock change, including missing and repeated times", () => {
    for (const timeZone of ["Europe/London", "Africa/Casablanca", "Australia/Lord_Howe"])
      for (const time of ["00:30", "01:30", "02:15"]) {
        // From just before the range, and from long before it.
        const near = event(`2024-01-01T${time}:00Z`, { frequency: "DAILY" }, timeZone);
        const far = event(`1994-01-01T${time}:00Z`, { frequency: "DAILY" }, timeZone);
        const a = starts(near, "2024-02-01", "2026-01-01");
        const b = starts(far, "2024-02-01", "2026-01-01");
        if (timeZone === "Europe/London") expect(a).toEqual(b);
        for (const list of [a, b]) expect(new Set(list).size).toBe(list.length);
        expect(b.length).toBeGreaterThan(690);
      }
  });
});
