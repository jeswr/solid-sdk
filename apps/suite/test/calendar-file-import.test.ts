// AUTHORED-BY GPT-6.3 Astra
import { describe, expect, it } from "vitest";
import { type CalendarEvent, expandEvent, exportICal } from "../src/apps/calendar/lib/model";
import { importCalendar } from "../src/apps/calendar/state/transfer";
import { writingReminderFile } from "../src/apps/journal/lib/writing-reminder";

const event = (...lines: string[]) => ["BEGIN:VEVENT", ...lines, "END:VEVENT"].join("\r\n");
const file = (...events: string[]) =>
  ["BEGIN:VCALENDAR", "VERSION:2.0", ...events, "END:VCALENDAR", ""].join("\r\n");
const read = (...parts: string[]) => importCalendar(file(...parts), "Europe/London");
const dates = (events: CalendarEvent[]) =>
  events
    .flatMap((e) =>
      expandEvent(e, new Date("2026-01-01Z"), new Date("2027-01-01Z"), "Europe/London"),
    )
    .map(({ name, start, end }) => [name, start, end])
    .sort((a, b) => +new Date(a[1] as Date) - +new Date(b[1] as Date));

describe("the calendar file brought in from another app", () => {
  const master = event(
    "UID:book\\,club",
    "SUMMARY:Book club",
    "LOCATION:Library",
    "DESCRIPTION:Please bring a book",
    "DTSTART;TZID=America/New_York:20260301T090000",
    "DURATION:PT1H30M",
    "RRULE:FREQ=WEEKLY;WKST=SU;BYDAY=SU;COUNT=5",
    "EXDATE;TZID=America/New_York:20260308T090000,20260322T090000",
    "RDATE;TZID=America/New_York:20260325T090000,20260322T090000,20260301T090000",
    "RDATE:20260325T130000Z",
    "BEGIN:VALARM",
    "ACTION:DISPLAY",
    "TRIGGER:-PT5M",
    "END:VALARM",
  );
  const moved = event(
    "UID:book\\,club",
    "RECURRENCE-ID:20260315T130000Z",
    'DTSTART;TZID="America/New_York":20260316T173000',
    "SUMMARY:Book club at the pub",
    "LOCATION:The Lion",
  );
  const cancelled = event(
    "UID:book\\,club",
    "RECURRENCE-ID;TZID=America/New_York:20260329T090000",
    "STATUS:CANCELLED",
  );
  it.each([
    true,
    false,
  ])("replaces only the original dates, even across a clock change (changes first %s)", (first) => {
    const parsed = first ? read(moved, cancelled, master) : read(master, cancelled, moved);
    expect(parsed.warnings).toEqual([]);
    expect(parsed.skipped).toBe(0);
    expect(parsed.events).toHaveLength(3);
    expect(parsed.timeZones).toEqual(Array(3).fill("America/New_York"));
    expect(parsed.events[0]).toMatchObject({ uid: "book,club", recurrence: { count: 5 } });
    expect(parsed.events.find((e) => e.name.endsWith("pub"))).toMatchObject({
      location: "The Lion",
      description: "Please bring a book",
      reminders: [{ triggerOffset: "-PT5M" }],
    });
    const identities = (events: CalendarEvent[]) => events.map((e) => e.uid).sort();
    expect(new Set(identities(parsed.events))).toHaveLength(3);
    expect(identities(read(master, moved, cancelled).events)).toEqual(identities(parsed.events));
    expect(dates(parsed.events)).toEqual([
      ["Book club", new Date("2026-03-01T14:00Z"), new Date("2026-03-01T15:30Z")],
      ["Book club at the pub", new Date("2026-03-16T21:30Z"), new Date("2026-03-16T23:00Z")],
      ["Book club", new Date("2026-03-25T13:00Z"), new Date("2026-03-25T14:30Z")],
    ]);
    const again = importCalendar(exportICal({ events: parsed.events }), "Asia/Tokyo");
    expect(dates(again.events)).toEqual(dates(parsed.events));
  });
  it("applies exclusions to the whole set of dates even without a rule", () => {
    const parsed = read(
      event(
        "UID:camp",
        "SUMMARY:Camp",
        "DTSTART;VALUE=DATE:20260701",
        "DURATION:P2D",
        "RDATE;VALUE=DATE:20260707,20260710,20260707,20260731",
        "EXDATE;VALUE=DATE:20260701,20260710",
      ),
      event(
        "UID:camp",
        "RECURRENCE-ID;VALUE=DATE:20260731",
        "DTSTART;VALUE=DATE:20260801",
        "DURATION:P1W",
      ),
    );
    expect(parsed.warnings).toEqual([]);
    expect(dates(parsed.events)).toEqual([
      ["Camp", "2026-07-07", "2026-07-09"],
      ["Camp", "2026-08-01", "2026-08-08"],
    ]);
  });
  it("preserves the Journal reminder's actual identity, time, weekdays and alarm", () => {
    const text = writingReminderFile({
      address: "https://suite.example/journal",
      days: new Set(["TU", "TH"]),
      time: "20:00",
      now: new Date("2026-03-01T08:00Z"),
      timeZone: "Europe/London",
    });
    const parsed = importCalendar(text, "Europe/London");
    expect(parsed.warnings).toEqual([]);
    expect(parsed.events).toMatchObject([
      {
        uid: "https://suite.example/journal#writing-reminder",
        recurrence: { frequency: "WEEKLY", byDay: ["TU", "TH"] },
        reminders: [{ triggerOffset: "PT0S" }],
      },
    ]);
    expect(dates(parsed.events)).toContainEqual([
      "Write in your journal",
      new Date("2026-04-02T19:00Z"),
      new Date("2026-04-02T19:15Z"),
    ]);
  });
});

const start = "DTSTART:20260301T090000Z";
const series = (...fields: string[]) => event("UID:pool", "SUMMARY:Swimming", start, ...fields);
const daily = "RRULE:FREQ=DAILY;COUNT=3";

it("reads an Outlook zone and a nominal day then elapsed time across the spring change", () => {
  const data = read(
    event('DTSTART;TZID="GMT Standard Time":20260328T090000', "DURATION:+P1DT1H"),
    event("DTSTART;TZID=Eastern Standard Time:20260301T090000", "DURATION:P1W"),
    event("DTSTART:20260329T090000Z", "DURATION:P1D"),
  );
  expect(data.warnings).toEqual([]);
  expect(data.events).toMatchObject([
    {
      name: "(no title)",
      timeZone: "Europe/London",
      start: new Date("2026-03-28T09:00Z"),
      end: new Date("2026-03-29T09:00Z"),
    },
    { timeZone: "America/New_York", end: new Date("2026-03-08T13:00Z") },
    { end: new Date("2026-03-30T09:00Z") },
  ]);
});

it("combines changes across files and names an unreadable or empty file separately", () => {
  const parsed = importCalendar(
    [
      { name: "master.ics", text: file(series(daily, "DURATION:PT1H")) },
      { name: "broken.ics", text: "BEGIN:VCALENDAR\nBEGIN:VEVENT" },
      {
        name: "update.ics",
        text: file(event("UID:pool", "RECURRENCE-ID:20260302T090000Z", "SUMMARY:Race")),
      },
      { name: "notes.ics", text: file("BEGIN:VTODO", "END:VTODO") },
    ],
    "UTC",
  );
  expect(parsed.warnings).toEqual([
    expect.stringContaining("broken.ics"),
    expect.stringContaining("notes.ics"),
  ]);
  expect(dates(parsed.events).map(([title]) => title)).toEqual(["Swimming", "Race", "Swimming"]);
});
it("reads a title-only change to an extra period without losing its length or place", () => {
  const parsed = read(
    series(daily, "LOCATION:Home", "DURATION:PT1H", "RDATE;VALUE=PERIOD:20260304T090000Z/PT45M"),
    event("UID:pool", "RECURRENCE-ID:20260304T090000Z", "SUMMARY:Review"),
  );
  expect(parsed.warnings).toEqual([]);
  expect(parsed.events).toHaveLength(2);
  expect(parsed.events[1]).toMatchObject({
    name: "Review",
    location: "Home",
    start: new Date("2026-03-04T09:00Z"),
    end: new Date("2026-03-04T09:45Z"),
  });
});
it("applies a nominal length anew to extra dates and changed repeats over a clock change", () => {
  const parsed = read(
    event(
      "UID:camp",
      "DTSTART;TZID=Europe/London:20260328T090000",
      "DURATION:P1D",
      "RDATE;TZID=Europe/London:20260404T090000",
      "RRULE:FREQ=DAILY;COUNT=2",
    ),
    event(
      "UID:camp",
      "RECURRENCE-ID;TZID=Europe/London:20260329T090000",
      "DTSTART;TZID=Europe/London:20260329T100000",
    ),
  );
  expect(parsed.events.map((item) => item.end)).toEqual([
    new Date("2026-03-29T08:00Z"),
    new Date("2026-04-05T08:00Z"),
    new Date("2026-03-30T09:00Z"),
  ]);
});
it("accepts civil dates without a type and says when a day-before reminder uses elapsed hours", () => {
  const parsed = read(
    event(
      "UID:day",
      "DTSTART:20260326",
      "DTEND:20260327",
      "RDATE:20260328,20260329",
      "EXDATE:20260328",
      "BEGIN:VALARM",
      "ACTION:DISPLAY",
      "TRIGGER:-P1D",
      "END:VALARM",
    ),
    event("UID:day", "RECURRENCE-ID:20260329", "SUMMARY:Updated"),
    event(
      "DTSTART:20260301T090000Z",
      "BEGIN:VALARM",
      "ACTION:DISPLAY",
      "TRIGGER:+P1W",
      "END:VALARM",
    ),
  );
  expect(parsed.warnings).toEqual([expect.stringContaining("24 hours")]);
  expect(parsed.events).toMatchObject([
    { start: "2026-03-26", reminders: [{ triggerOffset: "-PT86400S" }] },
    {
      name: "Updated",
      start: "2026-03-29",
      end: "2026-03-30",
      reminders: [{ triggerOffset: "-PT86400S" }],
    },
    { reminders: [{ triggerOffset: "PT604800S" }] },
  ]);
});
it("keeps the periods on extra dates, without showing the original time twice", () => {
  const data = read(
    series(
      daily,
      "DURATION:PT30M",
      "RDATE;VALUE=PERIOD:20260302T090000Z/PT2H,20260304T110000Z/20260304T124500Z",
      "EXDATE:20260303T090000Z",
    ),
  );
  expect(data.warnings).toEqual([]);
  expect(dates(data.events)).toEqual([
    ["Swimming", new Date("2026-03-01T09:00Z"), new Date("2026-03-01T09:30Z")],
    ["Swimming", new Date("2026-03-02T09:00Z"), new Date("2026-03-02T11:00Z")],
    ["Swimming", new Date("2026-03-04T11:00Z"), new Date("2026-03-04T12:45Z")],
  ]);
});

it("chooses the latest revision per date, even when it comes first", () => {
  const replacement = (stamp: string, time: string) =>
    event(
      "UID:pool",
      "RECURRENCE-ID:20260302T090000Z",
      `DTSTAMP:${stamp}`,
      `DTSTART:20260302T${time}0000Z`,
    );
  const data = read(
    series(daily, "SEQUENCE:2"),
    series("SEQUENCE:1"),
    replacement("20260201T120000Z", "11"),
    replacement("20260201T130000Z", "12"),
    replacement("20260201T120000Z", "10"),
  );
  expect(data.warnings).toEqual([expect.stringContaining("latest version")]);
  expect(data.events).toHaveLength(2);
  expect(data.events[0]?.recurrence?.count).toBe(3);
  expect(data.events[1]).toMatchObject({ name: "Swimming", start: new Date("2026-03-02T12:00Z") });
  expect(read(series("SEQUENCE:1"), series("SEQUENCE:2", daily)).events[0]?.recurrence?.count).toBe(
    3,
  );
  expect(read(series(), series()).events).toHaveLength(1);
});

it("reads a changed date on its own and explains the missing series", () => {
  const data = read(series("RECURRENCE-ID:20260302T090000Z"));
  expect(data.warnings).toEqual([expect.stringContaining("series is missing")]);
  expect(data.events).toMatchObject([{ name: "Swimming", start: new Date("2026-03-01T09:00Z") }]);
});

it("says what couldn't be kept without dropping the event or another reminder", () => {
  const data = read(
    event(
      "SUMMARY:Walking",
      "DTSTART;TZID=Europe/London:20260328T090000",
      "RRULE:FREQ=DAILY;UNTIL=20260331T100000Z",
      "DURATION:P1D",
      "BEGIN:VALARM",
      "ACTION:AUDIO",
      "TRIGGER:-PT10M",
      "END:VALARM",
      "BEGIN:VALARM",
      "ACTION:DISPLAY",
      "TRIGGER:PT0S",
      "END:VALARM",
    ),
  );
  expect(data.skipped).toBe(0);
  expect(data.warnings).toEqual([
    expect.stringContaining("clocks change"),
    expect.stringContaining("reminder"),
  ]);
  expect(data.events[0]?.reminders).toEqual([{ triggerOffset: "PT0S" }]);
});

it.each([
  ["DURATION:-PT30M"],
  ["DURATION:PT0S"],
  ["DURATION:PT1H", "DTEND:20260301T100000Z"],
  [daily, daily],
  ["RRULE:FREQ=DAILY;UNTIL=20260331"],
  ["RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,SU;WKST=SU"],
  ["RDATE;VALUE=PERIOD:20260301T090000Z"],
  ["RDATE;VALUE=DATE:20260301"],
  ["EXDATE:20260301T090000Z/PT1H"],
  ["RECURRENCE-ID;RANGE=THISANDFUTURE:20260302T090000Z"],
])("names a refused event and keeps the next one (%s)", (...fields) => {
  const data = read(series(...fields), event("SUMMARY:Safe", start));
  expect(data.warnings).toEqual([expect.stringContaining("Swimming")]);
  expect(data.skipped).toBe(1);
  expect(data.events).toMatchObject([{ name: "Safe" }]);
});
it("reports incompatible dates and lengths, even without a title", () => {
  const data = read(
    series(daily),
    event("UID:pool", "RECURRENCE-ID;VALUE=DATE:20260302", start),
    event("DTSTART;VALUE=DATE:20260328", "DURATION:PT1H"),
  );
  expect(data.events).toEqual([]);
  expect(data.skipped).toBe(3);
  expect(data.warnings).toEqual([
    expect.stringContaining("changed repeat"),
    expect.stringContaining("length"),
  ]);
});
it("unfolds the calendar name and accepts an explicit Monday week start", () => {
  const parsed = read(
    "X-WR-CALNAME:Swim\r\n  club",
    series("RRULE:FREQ=WEEKLY;WKST=MO;BYDAY=MO,SU;INTERVAL=2"),
  );
  expect(parsed.title).toBe("Swim club");
  expect(parsed.events[0]?.recurrence).toMatchObject({
    frequency: "WEEKLY",
    byDay: ["MO", "SU"],
    interval: 2,
  });
});

it("keeps fortnightly weekdays that stay in the same week with a Sunday start", () => {
  const result = read(
    event(
      "SUMMARY:School run",
      "DTSTART;TZID=Pacific/Auckland:20260302T080000",
      "RRULE:FREQ=WEEKLY;INTERVAL=2;COUNT=4;BYDAY=MO,WE;WKST=SU",
    ),
  );
  expect(result.warnings).toEqual([]);
  expect(dates(result.events).map(([, start]) => start)).toEqual(
    ["01", "03", "15", "17"].map((day) => new Date(`2026-03-${day}T19:00Z`)),
  );
});

it("keeps the local day for a title change identified in UTC and the extra period's own clock", () => {
  const result = read(
    event(
      "UID:trip",
      "SUMMARY:Visit",
      "DTSTART;TZID=Europe/London:20260328T090000",
      "DURATION:P1D",
      "RRULE:FREQ=DAILY;COUNT=2",
      "RDATE;VALUE=PERIOD:20261024T090000Z/P1D",
    ),
    event("UID:trip", "SUMMARY:Museum", "RECURRENCE-ID:20260328T090000Z"),
  );
  expect(result.events.find((item) => item.name === "Museum")).toMatchObject({
    timeZone: "Europe/London",
    start: new Date("2026-03-28T09:00:00Z"),
    end: new Date("2026-03-29T08:00:00Z"),
  });
  expect(dates(result.events).at(-1)).toEqual([
    "Visit",
    new Date("2026-10-24T09:00:00Z"),
    new Date("2026-10-25T09:00:00Z"),
  ]);
});

it("lets a changed appointment set a different reminder and supports a point in time", () => {
  const data = read(
    series(
      daily,
      "DTEND:20260301T090000Z",
      "BEGIN:VALARM",
      "ACTION:DISPLAY",
      "TRIGGER:-PT1H",
      "END:VALARM",
    ),
    event(
      "UID:pool",
      "RECURRENCE-ID:20260302T090000Z",
      "DTSTART:20260302T140000Z",
      "DTEND:20260302T143000Z",
      "BEGIN:VALARM",
      "ACTION:DISPLAY",
      "TRIGGER:-PT10M",
      "END:VALARM",
    ),
  );
  expect(data.events[0]?.end).toBeUndefined();
  expect(data.events[0]?.reminders).toEqual([{ triggerOffset: "-PT1H" }]);
  expect(data.events[1]?.reminders).toEqual([{ triggerOffset: "-PT10M" }]);
});

it("applies a civil exclusion on the event's clock and keeps a floating date's identity on another device", () => {
  const text = file(
    event(
      "UID:test",
      "DTSTART:20260328T090000",
      "RDATE:20260401T090000",
      daily,
      "EXDATE;VALUE=DATE:20260329",
    ),
  );
  const london = importCalendar(text, "Europe/London");
  expect(london.events[0]?.recurrence?.exceptDate).toEqual([new Date("2026-03-29T08:00Z")]);
  expect(importCalendar(text, "Asia/Tokyo").events[1]?.uid).toBe(london.events[1]?.uid);
});

it("doesn't bury the good event among technical errors", () => {
  const data = read(
    "BEGIN:VTIMEZONE",
    "END:VTIMEZONE",
    event("SUMMARY:Out", "STATUS:CANCELLED"),
    event("SUMMARY:Bad time", "DTSTART;TZID=Unknown/Zone:20260301T090000"),
    event("SUMMARY:Bad length", start, "DURATION:P1Y"),
    event("SUMMARY:Time missing"),
    event("SUMMARY:Repeats", start, "RRULE:FREQ=DAILY;BYSETPOS=2"),
    event("SUMMARY:Mixed", start, "RRULE:FREQ=MONTHLY;BYDAY=MO,1TU"),
    event("SUMMARY:Train", "DTSTART;VALUE=DATE:20260301", "DTEND;VALUE=DATE:20260302"),
  );
  expect(data.skipped).toBe(6);
  expect(data.events).toMatchObject([{ name: "Train" }]);
  expect(data.warnings).toEqual([
    expect.stringContaining("time zone rules"),
    expect.stringMatching(/Out.*cancelled/),
    expect.stringMatching(/Bad time.*time zone/),
    expect.stringMatching(/Bad length.*length/),
    expect.stringMatching(/Time missing.*time/),
    expect.stringMatching(/Repeats.*repeat pattern/),
    expect.stringMatching(/Mixed.*numbered weekdays/),
  ]);
  expect(importCalendar("BEGIN:VCALENDAR", "UTC").warnings).toEqual([
    expect.stringContaining("incomplete"),
  ]);
  expect(read().warnings).toEqual([expect.stringContaining("No events")]);
});

it("bounds the number of extra events in a single record", () => {
  const values = Array.from({ length: 10_001 }, (_, i) =>
    new Date(Date.UTC(2026, 0, i + 1)).toISOString().slice(0, 10).replaceAll("-", ""),
  );
  const result = read(event("DTSTART;VALUE=DATE:20260101", `RDATE;VALUE=DATE:${values.join(",")}`));
  expect(result.events).toEqual([]);
  expect(result.warnings).toEqual([expect.stringContaining("10,000")]);
});
