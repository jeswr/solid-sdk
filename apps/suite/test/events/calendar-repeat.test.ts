// AUTHORED-BY Codex GPT-6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import {
  dayDate,
  EVENT_STATUS,
  eventDates,
  type Invitation,
  RSVP_RESPONSE,
} from "@jeswr/solid-events";
import { beforeEach, expect, it, vi } from "vitest";
import { expandEvent, importICal } from "../../src/apps/calendar/lib/model";
import { entriesICal, entryEvent } from "../../src/apps/calendar/state/add-to-calendar";
import { calendarDate, calendarEntry } from "../../src/apps/events/lib/calendar";
import {
  planOf,
  readReceipt,
  receiptKey,
  writeOffered,
  writeReceipt,
} from "../../src/apps/events/lib/invitations";
import "../drive-ui-dom";

const me = "https://guest.example/id";
const now = new Date("2027-01-01");
const event: Invitation = {
  url: "https://host.example/events/band/index.ttl",
  etag: '"one"',
  name: "Rehearsal",
  location: "Town hall",
  address: "West Wing",
  description: "Bring a stand",
  startDate: new Date("2027-03-25T19:00:00Z"),
  endDate: new Date("2027-03-25T21:00:00Z"),
  repeats: "FREQ=WEEKLY;COUNT=5",
  timeZone: "Europe/London",
  skippedDates: [dayDate("2027-04-15"), dayDate("2027-04-01"), dayDate("2027-04-03")],
  organizer: "https://host.example/me",
  eventStatus: EVENT_STATUS.scheduled,
  visibility: "link",
  guestListVisible: false,
  publication: "published",
  created: now,
  modified: now,
};
const { repeats: _rule, timeZone: _zone, skippedDates: _skipped, ...once } = event;
const yes = {
  event: `${event.url}#it`,
  response: RSVP_RESPONSE.yes,
  additionalGuests: 0,
  repliedAt: now,
};
const read = () => readReceipt(me, event.url);
const key = receiptKey(me, event.url);
beforeEach(() => localStorage.clear());

it("blocks export when even a later meeting would change or add a date during a clock jump", () => {
  const gap = {
    ...once,
    startDate: new Date("2027-03-13T07:30Z"),
    endDate: new Date("2027-03-13T08:30Z"),
    timeZone: "America/New_York",
    repeats: "FREQ=DAILY;COUNT=3",
  };
  expect(eventDates(gap).map(({ day }) => day)).toEqual(["2027-03-13", "2027-03-14", "2027-03-15"]);
  for (const series of [
    gap,
    { ...gap, skippedDates: [dayDate("2027-03-14")] },
    { ...gap, repeats: "FREQ=DAILY;UNTIL=20270315T073000Z" },
    {
      ...gap,
      startDate: new Date("2026-11-01T07:30Z"),
      endDate: new Date("2026-11-01T08:30Z"),
      repeats: "FREQ=DAILY",
    },
  ])
    expect(() => entriesICal([calendarEntry(series)])).toThrow(/clock/i);
  expect(() =>
    entriesICal([calendarEntry({ ...gap, repeats: "FREQ=DAILY;COUNT=1" })]),
  ).not.toThrow();
});

it("opens the series when Calendar has no occurrence at a time the clocks skip", () => {
  const early = {
    ...once,
    startDate: new Date("2027-03-27T01:30Z"),
    endDate: new Date("2027-03-27T02:30Z"),
    timeZone: "Europe/London",
    repeats: "FREQ=DAILY;COUNT=3",
  };
  const dates = eventDates(early);
  const entries = expandEvent(entryEvent(calendarEntry(early)), now, new Date("2027-04-01"));
  expect(entries.map(({ start }) => start)).not.toContainEqual(dates[1]?.start);
  expect(calendarDate(early, dates[1])).toBeUndefined();
  expect(calendarDate(early, dates[2])).toEqual(dates[2]?.start);
  expect(calendarDate(once, eventDates(once)[0])).toEqual(once.startDate);
});

it("links to an active occurrence and never names an exception as the one to open", () => {
  const dates = eventDates(event, { skipped: true });
  expect(calendarDate(event)).toBeUndefined();
  expect(calendarDate(event, dates[2])).toEqual(dates[2]?.start);
  vi.useFakeTimers();
  try {
    vi.setSystemTime(now);
    expect(calendarDate(event, dates[1])).toEqual(dates[0]?.start);
    vi.setSystemTime(new Date("2028-01-01"));
    expect(calendarDate(event, dates[1])).toEqual(dates[4]?.start);
    expect(
      calendarDate({ ...event, skippedDates: dates.map(({ day }) => dayDate(day)) }, dates[1]),
    ).toBeUndefined();
  } finally {
    vi.useRealTimers();
  }
});
it("adds one series to Calendar and exports one calendar file in the event's zone", () => {
  const entry = calendarEntry(event);
  expect(entryEvent(entry)).toMatchObject({
    timeZone: "Europe/London",
    recurrence: {
      frequency: "WEEKLY",
      count: 5,
      exceptDate: [new Date("2027-04-01T18:00Z"), new Date("2027-04-15T18:00Z")],
    },
  });
  const ical = entriesICal([entry], now);
  expect(ical.match(/BEGIN:VEVENT/g)).toHaveLength(1);
  expect(ical).toContain('DTSTART;TZID="Europe/London":20270325T190000');
  expect(ical).toContain("RRULE:FREQ=WEEKLY;COUNT=5");
  expect(ical).toContain('EXDATE;TZID="Europe/London":20270401T190000');
  // The order in which the pod returned the exceptions is irrelevant.
  expect(
    calendarEntry({ ...event, skippedDates: [...(event.skippedDates ?? [])].reverse() }),
  ).toEqual(entry);
});
it.each([
  ["FREQ=DAILY;INTERVAL=3;COUNT=6", "2027-01-10T19:00:00Z", "Europe/London"],
  ["FREQ=MONTHLY;BYDAY=2TU;COUNT=4", "2027-01-12T19:00:00Z", "Europe/London"],
  ["FREQ=MONTHLY;BYDAY=-1FR;COUNT=4", "2027-01-29T19:00:00Z", "Europe/London"],
  ["FREQ=MONTHLY;UNTIL=20271031T210000Z", "2027-01-31T19:00:00Z", "America/New_York"],
  ["FREQ=WEEKLY;INTERVAL=2;UNTIL=20270430T210000Z", "2027-03-25T19:00:00Z", "Pacific/Auckland"],
])("keeps the same dates after a calendar file round trip for %s", (repeats, start, timeZone) => {
  const startDate = new Date(start);
  const full = { ...event, startDate, endDate: new Date(+startDate + 3600000), timeZone, repeats };
  const series = {
    ...full,
    skippedDates: [dayDate(eventDates({ ...full, skippedDates: [] })[1]?.day as string)],
  };
  const ical = entriesICal([calendarEntry(series)], now);
  const read = importICal(ical);
  expect(read.warnings).toEqual([]);
  expect(read.events).toHaveLength(1);
  const result = expandEvent(
    read.events[0] as ReturnType<typeof entryEvent>,
    now,
    new Date("2028-02-01"),
  );
  expect(result.map(({ start }) => start)).toEqual(eventDates(series).map(({ start }) => start));
});
it("never passes an unsupported rule into a calendar file", () => {
  const foreign = { ...event, repeats: "FREQ=YEARLY\r\nSUMMARY:Other" };
  expect(entriesICal([calendarEntry(foreign)], now)).toEqual(
    entriesICal([calendarEntry(once)], now),
  );
});

it("keeps the last calendar offer distinct from the plan the guest answered", () => {
  const offered = calendarEntry(event);
  writeReceipt(me, event.url, yes, event);
  expect(read()).toMatchObject({ due: true, plan: planOf(event) });
  writeOffered(me, event.url, offered);
  expect(JSON.stringify(read()?.offered)).toBe(JSON.stringify(offered));
  expect(read()?.offered).toEqual(offered);
  expect(read()?.due).toBeUndefined();
  const moved = { ...event, location: "School", skippedDates: [] };
  writeReceipt(me, event.url, yes, moved);
  expect(read()).toMatchObject({ offered, due: true, plan: planOf(moved) });
  writeOffered(me, event.url, undefined, true);
  expect(read()?.offered).toBeUndefined();
  expect(read()?.due).toBe(true);
  expect(read()?.plan).toEqual(planOf(moved));
  writeReceipt(me, event.url, { ...yes, response: RSVP_RESPONSE.no }, event);
  writeOffered(me, event.url, undefined, true);
  expect(read()?.due).toBeUndefined();
});
it("reads one-off and repeating offers after a reload, even without an end or exceptions", () => {
  const {
    endDate: _end,
    location: _place,
    address: _street,
    description: _description,
    ...short
  } = once;
  for (const invitation of [short, { ...short, repeats: "FREQ=DAILY", timeZone: "UTC" }, event]) {
    const offered = calendarEntry(invitation);
    localStorage.setItem(key, JSON.stringify({ offered }));
    expect(read()?.offered).toEqual(offered);
    expect(JSON.stringify(read()?.offered)).toBe(JSON.stringify(offered));
  }
});
it("does not make a reply from a calendar update, or lose it to a broken offer", () => {
  writeOffered(me, event.url, calendarEntry(event));
  expect(read()).toBeUndefined();
  for (const offered of [
    null,
    {},
    { start: "never" },
    { start: now },
    { start: now, source: "x" },
    { ...calendarEntry(event), repeats: "BAD" },
  ]) {
    localStorage.setItem(key, JSON.stringify({ ...yes, offered }));
    expect(read()?.offered).toBeUndefined();
    expect(read()?.response).toBe(RSVP_RESPONSE.yes);
  }
  localStorage.setItem(
    key,
    JSON.stringify({
      ...yes,
      offered: { ...calendarEntry(event), exceptDate: [null, "never", now] },
    }),
  );
  expect(read()?.offered?.exceptDate).toEqual([now]);
  const storage = Object.getPrototypeOf(localStorage);
  const refuse = vi.spyOn(storage, "setItem").mockImplementation(() => {
    throw new Error("full");
  });
  try {
    expect(() => writeOffered(me, event.url, undefined)).not.toThrow();
  } finally {
    refuse.mockRestore();
  }
});
