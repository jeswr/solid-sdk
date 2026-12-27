// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { describe, expect, it } from "vitest";
import {
  currentDate,
  dayDate,
  dayKey,
  type EventData,
  eventDates,
  hasClockGap,
  lastDate,
  MAX_REPEATS,
  nextDate,
  onDate,
  type Repeat,
  repeatOf,
  repeatRule,
  repliesOn,
  validateEvent,
  validateRepeat,
} from "../src/index.js";
import { eventData } from "./harness.js";

const LONDON = "Europe/London";
const at = (iso: string) => new Date(iso);
/** Seven in the evening in London, on Thursday 7 January 2027, for two hours. */
const event = (patch: Partial<EventData> = {}): EventData => ({
  ...eventData(),
  startDate: at("2027-01-07T19:00:00Z"),
  endDate: at("2027-01-07T21:00:00Z"),
  repeats: "FREQ=WEEKLY",
  timeZone: LONDON,
  ...patch,
});
const single = (patch: Partial<EventData> = {}): EventData => {
  const { repeats: _repeats, timeZone: _zone, ...rest } = event();
  return { ...rest, ...patch };
};
/** One without an end, which starts then. */
const from = (start: string, repeats: string, patch: Partial<EventData> = {}): EventData => {
  const { endDate: _end, ...rest } = event({ startDate: at(start), repeats, ...patch });
  return rest;
};
const days = (of: EventData, options?: Parameters<typeof eventDates>[1]) =>
  eventDates(of, options).map(({ day }) => day);
const starts = (of: EventData, options?: Parameters<typeof eventDates>[1]) =>
  eventDates(of, options).map(({ start }) => start.toISOString().replace(":00.000Z", "Z"));
/** The most a page can wait for. Far more than it takes, for a slow machine. */
const quickly = <Result>(work: () => Result): Result => {
  const began = performance.now();
  const result = work();
  expect(performance.now() - began).toBeLessThan(500);
  return result;
};

it("finds the last actual date without expanding every occurrence", () => {
  const many = event({ repeats: "FREQ=DAILY;COUNT=730", skippedDates: [dayDate("2029-01-05")] });
  expect(quickly(() => lastDate(many))?.day).toBe("2029-01-04");
  expect(lastDate(many, { skipped: true })).toMatchObject({ day: "2029-01-05", skipped: true });
  expect(lastDate(single())).toEqual(eventDates(single())[0]);
});

it("finds just the named days in a single pass, including called-off dates when requested", () => {
  const only = new Set(["2027-01-14", "2027-01-16", "2027-07-01"]);
  const weekly = event({ skippedDates: [dayDate("2027-07-01")] });
  expect(days(weekly, { only })).toEqual(["2027-01-14"]);
  expect(starts(weekly, { only, skipped: true })).toEqual([
    "2027-01-14T19:00Z",
    "2027-07-01T18:00Z",
  ]);
  expect(days(single(), { only })).toEqual([]);
  only.add("2027-01-07");
  expect(days(single(), { only })).toEqual(["2027-01-07"]);
});

describe("rules", () => {
  it.each<[string, Repeat, string, string[]]>([
    [
      "every day",
      { every: "day", interval: 1 },
      "FREQ=DAILY",
      ["2027-01-07", "2027-01-08", "2027-01-09"],
    ],
    [
      "every third day",
      { every: "day", interval: 3, count: 2 },
      "FREQ=DAILY;INTERVAL=3;COUNT=2",
      ["2027-01-07", "2027-01-10"],
    ],
    [
      "every week",
      { every: "week", interval: 1, until: at("2027-01-14T19:00:00Z") },
      "FREQ=WEEKLY;UNTIL=20270114T190000Z",
      ["2027-01-07", "2027-01-14"],
    ],
    [
      "every other week",
      { every: "week", interval: 2 },
      "FREQ=WEEKLY;INTERVAL=2",
      ["2027-01-07", "2027-01-21", "2027-02-04"],
    ],
    [
      "every month on the date",
      { every: "month", interval: 1, by: "date" },
      "FREQ=MONTHLY",
      ["2027-01-07", "2027-02-07", "2027-03-07"],
    ],
    [
      "every other month on the first Thursday",
      { every: "month", interval: 2, by: "weekday" },
      "FREQ=MONTHLY;INTERVAL=2;BYDAY=1TH",
      ["2027-01-07", "2027-03-04", "2027-05-06"],
    ],
  ])("%s", (_name, repeat, rule, dates) => {
    const { startDate } = event();
    expect(repeatRule(repeat, startDate, LONDON)).toBe(rule);
    expect(repeatOf(event({ repeats: rule }))).toEqual(repeat);
    expect(days(event({ repeats: rule }), { most: 3 })).toEqual(dates);
    expect(() => validateEvent(event({ repeats: rule }))).not.toThrow();
  });
  it("keeps the right day and clock time for monthly events begun before 1970", () => {
    for (const [by, next] of [
      ["", "1969-02-07"],
      [";BYDAY=1TU", "1969-02-04"],
    ]) {
      const dates = from("1969-01-07T19:00:00Z", `FREQ=MONTHLY${by};COUNT=2`, { timeZone: "UTC" });
      expect(starts(dates)).toEqual(["1969-01-07T19:00Z", `${next}T19:00Z`]);
    }
  });
  it("leaves out months without a 31st", () => {
    expect(days(from("2027-01-31T19:00:00Z", "FREQ=MONTHLY;COUNT=4"))).toEqual([
      "2027-01-31",
      "2027-03-31",
      "2027-05-31",
      "2027-07-31",
    ]);
  });
  it("finds the last weekday of months with four and five of them", () => {
    const start = at("2027-01-29T19:00:00Z");
    const rule = repeatRule({ every: "month", interval: 1, by: "weekday" }, start, LONDON);
    expect(rule).toBe("FREQ=MONTHLY;BYDAY=-1FR");
    expect(days(from(start.toISOString(), rule), { most: 5 })).toEqual([
      "2027-01-29",
      "2027-02-26",
      "2027-03-26",
      "2027-04-30",
      "2027-05-28",
    ]);
  });
  it("goes by the day in the event's zone, not in UTC", () => {
    // Friday the 1st in Tokyo.
    const start = "2026-12-31T22:00:00Z";
    const rule = repeatRule(
      { every: "month", interval: 1, by: "weekday" },
      at(start),
      "Asia/Tokyo",
    );
    expect(rule).toBe("FREQ=MONTHLY;BYDAY=1FR");
    expect(days(from(start, rule, { timeZone: "Asia/Tokyo" }), { most: 2 })).toEqual([
      "2027-01-01",
      "2027-02-05",
    ]);
  });
  it("counts a date that is skipped", () => {
    const skipping = event({
      repeats: "FREQ=WEEKLY;COUNT=3",
      skippedDates: [dayDate("2027-01-14")],
    });
    expect(days(skipping)).toEqual(["2027-01-07", "2027-01-21"]);
    expect(eventDates(skipping, { skipped: true }).map(({ skipped }) => skipped)).toEqual([
      false,
      true,
      false,
    ]);
  });
  it("refuses a last day or time which would roll into the next one", () => {
    for (const until of ["20270229T200000Z", "20270331T240000Z", "20270431T000000Z"]) {
      const invalid = event({ repeats: `FREQ=DAILY;UNTIL=${until}` });
      expect(repeatOf(invalid)).toBeUndefined();
      expect(() => validateEvent(invalid)).toThrow("Choose how the event repeats");
    }
    expect(repeatOf(event({ repeats: "FREQ=DAILY;UNTIL=20280229T200000Z" }))?.until).toEqual(
      new Date("2028-02-29T20:00Z"),
    );
  });
  it("includes a date that starts at the last moment, and none after it", () => {
    expect(days(event({ repeats: "FREQ=WEEKLY;UNTIL=20270121T190000Z" }))).toHaveLength(3);
    expect(days(event({ repeats: "FREQ=WEEKLY;UNTIL=20270121T185959Z" }))).toHaveLength(2);
    expect(days(event({ repeats: "FREQ=WEEKLY;UNTIL=20270107T190000Z" }))).toHaveLength(1);
  });
  it("can end on its first date when that has a part of a second, which rules leave out", () => {
    const startDate = at("2027-01-07T19:00:00.500Z");
    const repeats = repeatRule({ every: "week", interval: 1, until: startDate }, startDate, LONDON);
    expect(eventDates(event({ startDate, repeats })).map(({ start }) => start)).toEqual([
      startDate,
    ]);
  });
});

describe("clock changes", () => {
  it("checks for shifted meetings beyond the first page, ignoring a jump after the last date", () => {
    expect(hasClockGap(single())).toBe(false);
    for (let count = 90; count <= 125; count++) {
      // November 28 to the London gap on March 28 is 120 days.
      const series = from("2026-11-28T01:30Z", `FREQ=DAILY;COUNT=${count}`);
      expect(hasClockGap(series)).toBe(count > 120);
    }
    expect(
      hasClockGap(from("2027-03-27T01:30:00Z", "FREQ=DAILY;COUNT=3", { timeZone: "UTC" })),
    ).toBe(false);
  });
  it("keeps the exact first reply deadline in the second occurrence of an autumn hour", () => {
    const due = from("2027-11-07T07:30:00Z", "FREQ=DAILY;COUNT=2", {
      timeZone: "America/New_York",
      rsvpDeadline: at("2027-11-07T06:15:00.125Z"),
    });
    expect(eventDates(due)[0]?.deadline).toEqual(due.rsvpDeadline);
  });
  it("keeps the original lead time when the spring jump would put a cutoff after the start", () => {
    const due = from("2027-03-13T08:15:00Z", "FREQ=DAILY;COUNT=3", {
      timeZone: "America/New_York",
      rsvpDeadline: at("2027-03-13T07:45:00Z"),
    });
    expect(eventDates(due).map(({ deadline }) => deadline)).toEqual([
      at("2027-03-13T07:45:00Z"),
      at("2027-03-14T06:45:00Z"),
      at("2027-03-15T06:45:00Z"),
    ]);
  });
  it("keeps the time on the clock in spring and in autumn", () => {
    expect(starts(from("2027-03-21T19:00:00Z", "FREQ=WEEKLY;COUNT=2"))).toEqual([
      "2027-03-21T19:00Z",
      "2027-03-28T18:00Z",
    ]);
    expect(starts(from("2027-10-24T18:00:00Z", "FREQ=WEEKLY;COUNT=2"))).toEqual([
      "2027-10-24T18:00Z",
      "2027-10-31T19:00Z",
    ]);
  });
  it("moves a time that the clocks skip, on that date only", () => {
    // 01:30 doesn't exist in London on 28 March 2027.
    expect(starts(from("2027-03-27T01:30:00Z", "FREQ=DAILY;COUNT=3"))).toEqual([
      "2027-03-27T01:30Z",
      "2027-03-28T01:30Z",
      "2027-03-29T00:30Z",
    ]);
    // Nor does 02:30 in New York on 14 March.
    expect(
      starts(from("2027-03-13T07:30:00Z", "FREQ=DAILY;COUNT=3", { timeZone: "America/New_York" })),
    ).toEqual(["2027-03-13T07:30Z", "2027-03-14T07:30Z", "2027-03-15T06:30Z"]);
  });
  it("takes the first of a time that comes twice", () => {
    // 01:30 comes at 00:30Z and again at 01:30Z on 31 October 2027.
    expect(starts(from("2027-10-30T00:30:00Z", "FREQ=DAILY;COUNT=3"))).toEqual([
      "2027-10-30T00:30Z",
      "2027-10-31T00:30Z",
      "2027-11-01T01:30Z",
    ]);
  });
  it("compares the last moment as a moment, when the clock shows it twice", () => {
    // The clock shows 01:10 then, for the second time: after the date's 01:30.
    const twice = from("2027-10-30T00:30:00Z", "FREQ=DAILY;UNTIL=20271031T011000Z");
    expect(days(twice)).toEqual(["2027-10-30", "2027-10-31"]);
  });
  it("keeps to the clock on the other side of the date line and for half hours", () => {
    for (const timeZone of ["Pacific/Kiritimati", "Pacific/Pago_Pago", "Asia/Kathmandu"])
      expect(starts(event({ timeZone, repeats: "FREQ=DAILY;COUNT=2" }))).toEqual([
        "2027-01-07T19:00Z",
        "2027-01-08T19:00Z",
      ]);
  });
  it("moves the deadline with each date, by the same clock", () => {
    // Noon the day before; the clocks change between that and the start.
    const due = from("2027-03-21T19:00:00Z", "FREQ=WEEKLY;COUNT=2", {
      rsvpDeadline: at("2027-03-20T12:00:00Z"),
    });
    expect(eventDates(due).map(({ deadline }) => deadline)).toEqual([
      at("2027-03-20T12:00:00Z"),
      at("2027-03-27T12:00:00Z"),
    ]);
  });
});

describe("which dates", () => {
  it("starts with one that is still going", () => {
    const during = at("2027-01-14T20:00:00Z");
    expect(days(event(), { from: during, most: 2 })).toEqual(["2027-01-14", "2027-01-21"]);
    expect(nextDate(event(), during)?.day).toBe("2027-01-14");
    expect(nextDate(event(), at("2027-01-14T21:00:00Z"))?.day).toBe("2027-01-14");
    expect(nextDate(event(), at("2027-01-14T21:00:01Z"))?.day).toBe("2027-01-21");
    // Without an end, it is over once it has started.
    const open = from("2027-01-07T19:00:00Z", "FREQ=WEEKLY");
    expect(nextDate(open, at("2027-01-07T19:00:01Z"))?.day).toBe("2027-01-14");
  });
  it("finds an event of several days on its last one", () => {
    const camp = event({ repeats: "FREQ=MONTHLY", endDate: at("2027-01-12T21:00:00Z") });
    expect(nextDate(camp, at("2027-02-12T20:00:00Z"))?.day).toBe("2027-02-07");
  });
  it("passes over a skipped date, and gives as many as were asked for", () => {
    const skipping = event({ skippedDates: [dayDate("2027-01-14")] });
    expect(nextDate(skipping, at("2027-01-08T00:00:00Z"))?.day).toBe("2027-01-21");
    expect(days(skipping, { most: 0 })).toEqual([]);
    expect(days(skipping)).toHaveLength(100);
  });
  it("has one for an event that doesn't repeat, until it is over", () => {
    const { startDate, endDate } = single();
    const rsvpDeadline = at("2027-01-06T12:00:00Z");
    expect(eventDates(single({ rsvpDeadline }))).toEqual([
      { day: "2027-01-07", start: startDate, end: endDate, deadline: rsvpDeadline, skipped: false },
    ]);
    expect(days(single(), { from: endDate })).toHaveLength(1);
    expect(days(single(), { from: at("2027-01-07T21:00:01Z") })).toEqual([]);
    const { endDate: _end, ...open } = single();
    expect(eventDates(open)).toEqual([{ day: "2027-01-07", start: startDate, skipped: false }]);
    expect(days(open, { from: at("2027-01-07T19:00:01Z") })).toEqual([]);
  });
  it("gives the event as it is on a date", () => {
    const weekly = event({ rsvpDeadline: at("2027-01-06T19:00:00Z") });
    const [, second] = eventDates(weekly);
    expect(onDate(weekly, second as never)).toEqual({
      ...weekly,
      startDate: at("2027-01-14T19:00:00Z"),
      endDate: at("2027-01-14T21:00:00Z"),
      rsvpDeadline: at("2027-01-13T19:00:00Z"),
    });
    const open = from("2027-01-07T19:00:00Z", "FREQ=WEEKLY");
    expect(onDate(open, eventDates(open)[0] as never)).toEqual(open);
  });
  it("shows the current date, and the last one that took place when all are over", () => {
    const four = event({
      repeats: "FREQ=WEEKLY;COUNT=4",
      skippedDates: [dayDate("2027-01-28")],
    });
    expect(currentDate(four, at("2027-01-10T00:00:00Z")).startDate).toEqual(
      at("2027-01-14T19:00:00Z"),
    );
    expect(currentDate(four, at("2028-01-01T00:00:00Z"))).toMatchObject({
      startDate: at("2027-01-21T19:00:00Z"),
      endDate: at("2027-01-21T21:00:00Z"),
    });
    const once = single();
    expect(currentDate(once)).toBe(once);
    const none = event({ repeats: "FREQ=DAILY;COUNT=1", skippedDates: [dayDate("2027-01-07")] });
    expect(currentDate(none)).toBe(none);
  });
});

describe("rules from someone else's pod", () => {
  it.each([
    "",
    ";",
    "=",
    "FREQ",
    "FREQ=",
    "FREQ=YEARLY",
    "FREQ=SECONDLY",
    "FREQ=WEEKLY;",
    "FREQ=WEEKLY;FREQ=WEEKLY",
    "FREQ=WEEKLY=DAILY",
    "INTERVAL=2",
    "FREQ=WEEKLY;INTERVAL=0",
    "FREQ=WEEKLY;INTERVAL=-1",
    "FREQ=WEEKLY;INTERVAL=100",
    "FREQ=WEEKLY;INTERVAL=1e2",
    "FREQ=WEEKLY;COUNT=0",
    `FREQ=WEEKLY;COUNT=${MAX_REPEATS + 1}`,
    "FREQ=WEEKLY;COUNT=99999999999999999999",
    "FREQ=WEEKLY;COUNT=2;UNTIL=20280101T000000Z",
    "FREQ=WEEKLY;UNTIL=20280101",
    "FREQ=WEEKLY;UNTIL=20271399T999999Z",
    "FREQ=WEEKLY;UNTIL=20270107T185959Z",
    "FREQ=WEEKLY;BYDAY=TH",
    "FREQ=WEEKLY;BYDAY=1TH",
    "FREQ=MONTHLY;BYDAY",
    "FREQ=MONTHLY;BYDAY=2TH",
    "FREQ=MONTHLY;BYDAY=1TH,2TH",
    "FREQ=DAILY;BYHOUR=1",
    "FREQ=DAILY;__proto__=1",
    "FREQ=constructor",
    `FREQ=DAILY${";X=1".repeat(100_000)}`,
    "9".repeat(1_000_000),
  ])("shows only the first date for %.60j", (repeats) => {
    const odd = event({ repeats });
    expect(quickly(() => repeatOf(odd))).toBeUndefined();
    expect(quickly(() => days(odd))).toEqual(["2027-01-07"]);
    expect(quickly(() => currentDate(odd))).toBe(odd);
    expect(() => validateRepeat(odd)).toThrow("Choose how the event repeats");
  });
  it.each([
    "Mars/Olympus",
    "",
    "../etc",
    "x".repeat(100_000),
  ])("shows only the first date in the zone %.20j, which this device doesn't know", (timeZone) => {
    const odd = event({ timeZone });
    expect(repeatOf(odd)).toBeUndefined();
    expect(days(odd)).toEqual(["2027-01-07"]);
    expect(() => validateRepeat(odd)).toThrow("Choose how the event repeats");
  });
  it.each<Partial<EventData>>([
    { startDate: new Date(8.64e15), endDate: undefined },
    { startDate: new Date(-8.64e15) },
    { endDate: new Date(8.64e15) },
    { endDate: new Date(Number.NaN) },
    { rsvpDeadline: new Date(-8.64e15) },
  ])("never throws for dates out of reach: %j", (patch) => {
    const odd = event(patch);
    expect(repeatOf(odd)).toBeUndefined();
    expect(eventDates(odd)).toHaveLength(1);
  });
  it("stops before years that a day can't be written for", () => {
    const late = from("9990-01-07T19:00:00Z", "FREQ=MONTHLY;INTERVAL=99");
    expect(days(late)).toEqual(["9990-01-07", "9998-04-07"]);
    expect(currentDate(late, at("9999-06-01T00:00:00Z")).startDate).toEqual(
      at("9998-04-07T18:00:00Z"),
    );
  });
  it("copes with an end before the start, and with dates that overlap for years", () => {
    expect(days(event({ endDate: at("2020-01-01T00:00:00Z") }), { most: 2 })).toHaveLength(2);
    const long = event({ repeats: "FREQ=DAILY", endDate: at("2060-01-01T00:00:00Z") });
    expect(quickly(() => nextDate(long, at("2050-01-01T00:00:00Z")))?.day).toBe("2027-01-07");
  });
  it("is quick for one that started long ago, or that is looked at from far ahead", () => {
    const old = from("1990-01-07T19:00:00Z", "FREQ=DAILY");
    expect(quickly(() => nextDate(old, at("2027-06-01T12:00:00Z")))?.day).toBe("2027-06-01");
    for (const repeats of ["FREQ=DAILY", "FREQ=MONTHLY", "FREQ=MONTHLY;BYDAY=1TH"]) {
      const endless = event({ repeats });
      expect(quickly(() => days(endless, { from: at("9998-12-31T00:00:00Z") }))).toEqual([]);
      expect(quickly(() => currentDate(endless, at("9998-12-31T00:00:00Z")))).not.toBe(endless);
    }
  });
  it("is quick when thousands of dates are skipped", () => {
    const skippedDates = Array.from(
      { length: 15_000 },
      (_, index) => new Date(+dayDate("2027-01-07") + index * 86_400_000),
    );
    const gaps = event({ repeats: "FREQ=DAILY", skippedDates });
    expect(quickly(() => nextDate(gaps, at("2027-01-01T00:00:00Z")))?.day).toBe("2068-02-01");
  });
});

describe("replies to a date", () => {
  it("counts those about every date and those about this one", () => {
    const replies = [
      { name: "every" },
      { name: "this", onDate: dayDate("2027-01-14") },
      { name: "other", onDate: dayDate("2027-01-21") },
    ];
    expect(repliesOn(replies, "2027-01-14").map(({ name }) => name)).toEqual(["every", "this"]);
    expect(dayKey(dayDate("2027-01-14"))).toBe("2027-01-14");
  });
});

describe("what can be saved", () => {
  it("checks the actual time between consecutive starts, even after the first two dates", () => {
    const startDate = at("2027-03-13T15:00:00Z");
    const meeting = event({
      startDate,
      endDate: at("2027-03-14T14:30:00Z"),
      timeZone: "America/New_York",
      repeats: "FREQ=DAILY;COUNT=2",
    });
    expect(() => validateRepeat(meeting)).toThrow("Each date has to end");
    expect(() => validateRepeat({ ...meeting, endDate: at("2027-03-14T14:00:00Z") })).not.toThrow();
    const longer = {
      ...meeting,
      startDate: at("2027-03-12T15:00:00Z"),
      endDate: at("2027-03-13T14:30:00Z"),
    };
    expect(() => validateRepeat(longer)).not.toThrow();
    for (const repeats of ["FREQ=DAILY;COUNT=3", "FREQ=DAILY;UNTIL=20270314T140000Z", "FREQ=DAILY"])
      expect(() => validateRepeat({ ...longer, repeats })).toThrow("Each date has to end");
    // A formerly accepted invitation must still be readable and cancellable.
    expect(() => validateEvent(meeting, meeting)).not.toThrow();
    expect(() => validateEvent({ ...meeting, name: "Renamed" }, meeting)).not.toThrow();
    expect(() => validateEvent({ ...meeting, endDate: at("2027-03-14T14:10Z") }, meeting)).toThrow(
      "Each date has to end",
    );
  });
  it("allows a meeting to end at the next start on a 25-hour day", () => {
    const later = event({
      startDate: at("2027-11-06T14:00Z"),
      endDate: at("2027-11-07T15:00Z"),
      timeZone: "America/New_York",
      repeats: "FREQ=DAILY;COUNT=2",
    });
    expect(() => validateRepeat(later)).not.toThrow();
    expect(() => validateRepeat({ ...later, endDate: at("2027-11-07T15:00:00.001Z") })).toThrow(
      "Each date has to end",
    );
  });
  it("validates a formerly opaque weekday rule when the new start matches it", () => {
    const stored = event({ repeats: "FREQ=MONTHLY;BYDAY=1FR" });
    expect(repeatOf(stored)).toBeUndefined();
    const changed = {
      ...stored,
      startDate: at("2027-01-01T19:00Z"),
      endDate: at("2027-02-05T19:00Z"),
    };
    expect(repeatOf(changed)).toBeDefined();
    expect(() => validateEvent(changed, stored)).toThrow("Each date has to end");
  });
  it("is an event that doesn't repeat, without a zone or skipped dates", () => {
    expect(() => validateRepeat(single())).not.toThrow();
    expect(() => validateRepeat(single({ skippedDates: [] }))).not.toThrow();
    for (const patch of [{ timeZone: LONDON }, { skippedDates: [dayDate("2027-01-07")] }])
      expect(() => validateRepeat(single(patch))).toThrow("Only an event that repeats");
  });
  it("needs a zone to repeat in", () => {
    expect(() => validateRepeat(single({ repeats: "FREQ=DAILY" }))).toThrow("Choose how");
  });
  it.each([
    ["FREQ=DAILY", 1],
    ["FREQ=DAILY;INTERVAL=2", 2],
    ["FREQ=WEEKLY", 7],
    ["FREQ=MONTHLY", 28],
  ])("lets a date of %s last until the next one and no longer", (repeats, length) => {
    const end = +event().startDate + length * 86_400_000;
    const exact = event({ repeats, endDate: new Date(end) });
    // A fixed offset keeps the old 24-hour boundary. In London a spring day is shorter.
    expect(() => validateRepeat({ ...exact, timeZone: "UTC" })).not.toThrow();
    expect(() => validateRepeat({ ...exact, timeZone: "UTC", endDate: new Date(end + 1) })).toThrow(
      "Each date has to end before the next one starts",
    );
    const shortest = repeats === "FREQ=MONTHLY" ? end : end - 3_600_000;
    expect(() => validateRepeat({ ...exact, endDate: new Date(shortest) })).not.toThrow();
    expect(() => validateRepeat({ ...exact, endDate: new Date(shortest + 1) })).toThrow(
      "Each date has to end before the next one starts",
    );
    if (shortest !== end) expect(() => validateRepeat(exact)).toThrow("Each date has to end");
    expect(() => validateRepeat(event({ repeats, endDate: new Date(end + 1) }))).toThrow(
      "Each date has to end before the next one starts",
    );
    expect(() => validateRepeat(from("2027-01-07T19:00:00Z", repeats))).not.toThrow();
  });
});
