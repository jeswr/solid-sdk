// AUTHORED-BY Claude Opus 5.6
import type { PodItem } from "@jeswr/pod-ask";
import { describe, expect, it } from "vitest";
import { passageOf } from "../../src/apps/ask/lib/passages";
import { shortWhen, sourceLine } from "../../src/apps/ask/lib/source-line";
import { setDateLocale } from "../../src/lib/dates";

const clock = { now: new Date("2026-12-23T12:00:00Z"), timeZone: "Europe/London" };
const item = (kind: PodItem["kind"], rest: Partial<PodItem> = {}): PodItem => ({
  url: "https://pod.example/x#it",
  kind,
  app: "drive",
  title: "X",
  ...rest,
});

describe("shortWhen", () => {
  it("writes days and times in British style until Settings says otherwise, in the reader's zone", () => {
    expect(shortWhen("2027-01-08T09:30:00Z", clock)).toBe("Fri 8 Jan, 09:30");
    expect(shortWhen("2027-01-08T23:30:00Z", { ...clock, timeZone: "Asia/Tokyo" })).toBe(
      "Sat 9 Jan, 08:30",
    );
    expect(shortWhen("2027-01-08T09:30:00Z", clock, false)).toBe("Fri 8 Jan");
    expect(shortWhen("2026-09-08", { ...clock, timeZone: "Pacific/Niue" })).toBe("Tue 8 Sep");
    expect(shortWhen("2028-08-14Z", clock)).toBe("Mon 14 Aug 2028");
    expect(shortWhen("2027-01-08T09:30:00Z", { now: clock.now })).toMatch(
      /^\w{3} \d+ Jan, \d\d:\d\d$/,
    );
    expect(shortWhen("soon", clock)).toBe("");
    expect(shortWhen(undefined, clock)).toBe("");
  });
  it("follows the language and clock chosen in Settings", () => {
    setDateLocale("en-US");
    try {
      expect(shortWhen("2027-01-08T09:05:00Z", clock).replace(/\s/gu, " ")).toBe(
        "Fri Jan 8, 9:05 AM",
      );
    } finally {
      setDateLocale(undefined);
    }
  });
});

describe("sourceLine", () => {
  it.each<[string, PodItem]>([
    [
      "Thu 24 Dec, 14:00 · Studio",
      item("event", { start: "2026-12-24T14:00:00Z", location: "Studio" }),
    ],
    ["Fri 8 Jan to Mon 11 Jan", item("trip", { start: "2027-01-08", end: "2027-01-11" })],
    ["Fri 8 Jan", item("event", { start: "2027-01-08", end: "2027-01-08" })],
    [
      "Fri 8 Jan, 09:30 · Lisbon",
      item("booking", { start: "2027-01-08T09:30:00Z", facts: [{ label: "to", value: "Lisbon" }] }),
    ],
    [
      "Tue 29 Dec, 17:30",
      item("event", {
        start: "2026-12-22T17:30:00Z",
        occurrences: [{ start: "2026-12-22T17:30:00Z" }, { start: "2026-12-29T17:30:00Z" }],
      }),
    ],
    [
      "Tue 22 Dec, 17:30",
      item("event", {
        start: "2026-12-22T17:30:00Z",
        occurrences: [{ start: "2026-12-22T17:30:00Z" }],
      }),
    ],
    ["", item("event")],
    ["Due Thu 24 Dec · Inbox", item("task", { due: "2026-12-24", group: "Inbox" })],
    ["Done", item("task", { done: true, due: "2026-12-24" })],
    ["No date", item("task")],
    [
      "a@example.org · Studio",
      item("contact", {
        facts: [
          { label: "email", value: "a@example.org" },
          { label: "organisation", value: "Studio" },
        ],
      }),
    ],
    ["+12025550103", item("contact", { facts: [{ label: "phone", value: "+12025550103" }] })],
    [
      "£47.35 · Fri 18 Dec · Groceries",
      item("transaction", {
        amount: { value: -47.35, currency: "GBP" },
        date: "2026-12-18T10:00:00Z",
        group: "Groceries",
      }),
    ],
    ["3 tokens", item("transaction", { amount: { value: -3, currency: "tokens" } })],
    ["", item("transaction")],
    [
      "Bob Meadow · Wed 23 Dec, 11:00",
      item("chat", { from: "Bob Meadow", date: "2026-12-23T11:00:00Z" }),
    ],
    ["1 Example Row", item("place", { location: "1 Example Row", text: "Home" })],
    ["Home", item("place", { text: "\n--\nHome" })],
    ["Sat 28 Nov · Rain", item("journal", { date: "2026-11-28T20:00:00Z", text: "Rain" })],
    ["Sat 28 Nov · Ghent", item("media", { date: "2026-11-28", location: "Ghent" })],
    [
      "Expires Mon 14 Aug 2028",
      item("other", { facts: [{ label: "expires", value: "2028-08-14" }] }),
    ],
    [
      "£5.00",
      item("other", { facts: [{ label: "balance", value: "£5.00" }], text: "The balance" }),
    ],
    ["Onion, carrot", item("note", { text: "Onion, carrot\ncelery" })],
    ["", item("note")],
    [`${"word ".repeat(21)}word…`, item("note", { text: "word ".repeat(60) })],
  ])("%s", (line, source) => {
    expect(sourceLine(source, clock)).toBe(line);
  });
});

it("writes an item out for a model, one line for each thing it holds", () => {
  expect(
    passageOf(
      item("booking", {
        start: "2027-01-08T09:30:00Z",
        end: "2027-01-08T12:15:00Z",
        date: "2026-12-17T10:00:00Z",
        due: "2027-01-01",
        done: true,
        from: "Example Air",
        people: ["Maya Quill", "Bob Meadow"],
        location: "Heathrow",
        amount: { value: -408, currency: "GBP" },
        group: "Lisbon",
        facts: [{ label: "booking reference", value: "EX4Q8R" }],
        text: "Two bags",
        modified: "2026-12-17T10:00:00Z",
      }),
      clock,
    ),
  ).toEqual({
    url: "https://pod.example/x#it",
    title: "X",
    app: "drive",
    modified: "2026-12-17T10:00:00Z",
    text: [
      "When: Fri 8 Jan, 09:30 to Fri 8 Jan, 12:15",
      "Due: Fri 1 Jan",
      "Done: yes",
      "Date: Thu 17 Dec, 10:00",
      "From: Example Air",
      "People: Maya Quill, Bob Meadow",
      "Place: Heathrow",
      "Amount: -408 GBP",
      "In: Lisbon",
      "booking reference: EX4Q8R",
      "Two bags",
    ].join("\n"),
  });
  expect(passageOf(item("task", { start: "2027-01-08", done: false }), clock).text).toBe(
    "When: Fri 8 Jan\nDone: no",
  );
});

it("shows the time that the answer is about, when an item happens more than once", () => {
  const meant = { start: "2026-12-22T17:30:00Z", end: "2026-12-22T18:15:00Z" };
  const lesson = item("event", { start: "2026-12-29T17:30:00Z", occurrences: [meant] });
  expect(sourceLine(lesson, clock, meant)).toBe("Tue 22 Dec, 17:30");
  expect(sourceLine(item("place", { location: "Merewick" }), clock, meant)).toBe(
    "Tue 22 Dec, 17:30 · Merewick",
  );
});
it("does not pick a row of a sheet that the answer may not be about", () => {
  expect(sourceLine(item("sheet", { text: "Costs\nTram, Amount: 12" }), clock)).toBe("Spreadsheet");
});

describe("what Health has", () => {
  const last = { at: "2026-12-23T07:08:00Z", value: 73.4 };
  const weight = item("health", { readings: { unit: "kg", daily: false, values: [last] } });
  it.each<[string, PodItem]>([
    ["73.4 kg · Wed 23 Dec, 07:08", weight],
    ["", item("health", { readings: { unit: "kg", daily: false, values: [] } })],
    [
      "Sun 20 Dec, 09:00 · 5.7 km · 34 minutes",
      item("health", {
        date: "2026-12-20T09:00:00Z",
        effort: { metres: 5700, seconds: 2040 },
      }),
    ],
    ["Sun 20 Dec", item("health", { date: "2026-12-20", effort: {} })],
    [
      "1 tablet · every day",
      item("health", {
        facts: [
          { label: "dose", value: "1 tablet" },
          { label: "repeats", value: "every day" },
        ],
      }),
    ],
    ["Sat 14 May 2016 · In May.", item("health", { date: "2016-05-14", text: "In May.\nMore" })],
  ])("writes %s", (line, found) => {
    expect(sourceLine(found, clock)).toBe(line);
  });
  it("gives a model the latest reading and when it was", () => {
    expect(passageOf(weight, clock).text).toContain("Latest: 73.4 kg, Wed 23 Dec, 07:08");
  });
});

it("does not repeat the title of a note that begins with it", () => {
  const note = {
    url: "https://pod.example/boiler",
    kind: "document" as const,
    app: "drive",
    title: "Boiler",
    text: "# Boiler\n\nIf it stops, look at the dial first.",
  };
  const clock = { now: new Date("2026-12-23T12:00:00Z") };
  expect(sourceLine(note, clock)).toBe("If it stops, look at the dial first.");
  expect(sourceLine({ ...note, text: "# Boiler" }, clock)).toBe("");
});
