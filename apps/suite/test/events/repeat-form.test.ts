// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
import { dayDate, eventDates, type Invitation, repeatOf } from "@jeswr/solid-events";
import { expect, it } from "vitest";
import {
  DateFieldError,
  duplicateOf,
  filterInvitations,
  filterOf,
  invitationForm,
  type RepeatFields,
  readRepeat,
  repeatFields,
  unfinishedRepeat,
} from "../../src/apps/events/lib/forms";
import { describeRepeat } from "../../src/apps/events/lib/repeat-text";

const ZONE = "Europe/London";
const owner = "https://host.example/me";
/** Thursday 7 January 2027, 19:00 in London. */
const start = new Date("2027-01-07T19:00:00Z");
const event = (patch: Partial<Invitation> = {}): Invitation => ({
  name: "Supper",
  organizer: owner,
  startDate: start,
  endDate: new Date("2027-01-07T22:00:00Z"),
  eventStatus: "https://schema.org/EventScheduled",
  visibility: "link",
  guestListVisible: false,
  publication: "published",
  created: start,
  modified: start,
  url: "https://host.example/events/a/index.ttl",
  etag: '"a"',
  timeZone: ZONE,
  ...patch,
});
const fields = (patch: Partial<RepeatFields> = {}): RepeatFields => ({
  ...repeatFields({ startDate: start }, true),
  choice: "custom",
  ...patch,
});
const read = (patch: Partial<RepeatFields>, end?: Date, zone = ZONE, from = start) => {
  try {
    return readRepeat(fields(patch), { start: from, end }, zone);
  } catch (error) {
    return error instanceof DateFieldError ? [error.field, error.message] : error;
  }
};

it("describes a monthly choice by the local clock before a zone has been chosen", () => {
  expect(
    describeRepeat({ every: "month", interval: 1, by: "weekday" }, start, undefined, true, "en-GB"),
  ).toBe("Every month on the first Thursday");
});

it("shows each rule as the choice that says it, and reads the same rule back", () => {
  for (const [repeats, choice] of [
    ["FREQ=DAILY", "day"],
    ["FREQ=WEEKLY", "week"],
    ["FREQ=WEEKLY;INTERVAL=2", "fortnight"],
    ["FREQ=MONTHLY", "monthDate"],
    ["FREQ=MONTHLY;BYDAY=1TH", "monthWeekday"],
    ["FREQ=MONTHLY;INTERVAL=3;BYDAY=1TH", "custom"],
    ["FREQ=DAILY;INTERVAL=10;COUNT=4", "custom"],
    ["FREQ=WEEKLY;UNTIL=20270311T235959Z", "week"],
  ] as const) {
    const shown = repeatFields({ startDate: start, repeats, timeZone: ZONE }, true);
    expect(shown.choice, repeats).toBe(choice);
    expect(readRepeat(shown, { start }, ZONE)).toBe(repeats);
  }
  expect(repeatFields({ startDate: start }, true)).toMatchObject({ choice: "never" });
  expect(readRepeat(fields({ choice: "never" }), { start }, ZONE)).toBeUndefined();
});
it("knows a stored rule that it can't show, and drops one from a form that is being written", () => {
  const odd = { startDate: start, repeats: "FREQ=YEARLY", timeZone: ZONE };
  expect(repeatFields(odd, true).choice).toBe("elsewhere");
  expect(repeatFields(odd, false).choice).toBe("never");
  expect(readRepeat(fields({ choice: "elsewhere" }), { start }, ZONE)).toBeUndefined();
});
it("ends with the last second of the day chosen, by the event's own clock", () => {
  const until = (day: string, zone: string) => read({ ends: "until", until: day }, undefined, zone);
  expect(until("2027-07-01", ZONE)).toBe("FREQ=WEEKLY;UNTIL=20270701T225959Z");
  expect(until("2027-07-01", "Pacific/Auckland")).toBe("FREQ=WEEKLY;UNTIL=20270701T115959Z");
  expect(until("2027-07-01", "America/New_York")).toBe("FREQ=WEEKLY;UNTIL=20270702T035959Z");
  // The days its clocks change on.
  expect(until("2027-03-28", ZONE)).toBe("FREQ=WEEKLY;UNTIL=20270328T225959Z");
  expect(until("2027-10-31", ZONE)).toBe("FREQ=WEEKLY;UNTIL=20271031T235959Z");
  const repeats = until("2027-01-21", ZONE) as string;
  expect(eventDates(event({ repeats })).map(({ day }) => day)).toEqual([
    "2027-01-07",
    "2027-01-14",
    "2027-01-21",
  ]);
  expect(repeatFields(event({ repeats }), true)).toMatchObject({
    ends: "until",
    until: "2027-01-21",
  });
  // On the first day alone, too.
  expect(until("2027-01-07", ZONE)).toBe("FREQ=WEEKLY;UNTIL=20270107T235959Z");
});
it("says which part is wrong in words for a person", () => {
  for (const interval of ["", "0", "100", "1.5", "-2"])
    expect(read({ interval })).toEqual(["interval", "Choose a whole number from 1 to 99."]);
  expect(read({ ends: "until" })).toEqual(["until", "Choose the last day it can be on."]);
  expect(read({ ends: "until", until: "2027-01-06" })).toEqual([
    "until",
    "The last day can't be before the event starts.",
  ]);
  for (const count of ["", "0", "731"])
    expect(read({ ends: "count", count })).toEqual([
      "count",
      "Choose a number of dates from 1 to 730.",
    ]);
  expect(read({ ends: "count", count: "730" })).toBe("FREQ=WEEKLY;COUNT=730");
  const twoDays = new Date("2027-01-09T19:00:01Z");
  expect(read({ every: "day" }, twoDays)).toEqual([
    "end",
    expect.stringContaining("Each date must end before the next one starts."),
  ]);
  expect(read({ every: "day", interval: "3" }, twoDays)).toBe("FREQ=DAILY;INTERVAL=3");
  const early = new Date("0002-01-07T19:00:00");
  expect(read({}, undefined, ZONE, early)).toEqual(["start", expect.stringContaining("year")]);
});
it("keeps as much of a rule as is right while it is being written", () => {
  const kept = (patch: Partial<RepeatFields>, from = start) =>
    unfinishedRepeat(fields(patch), from, ZONE);
  expect(kept({ interval: "", ends: "count", count: "3" })).toBe("FREQ=WEEKLY;COUNT=3");
  expect(kept({ interval: "3", ends: "until" })).toBe("FREQ=WEEKLY;INTERVAL=3");
  expect(kept({ choice: "never" })).toBeUndefined();
  expect(kept({}, new Date("0002-01-07T19:00:00"))).toBeUndefined();
});

function form(patch: Record<string, string> = {}) {
  const value = new FormData();
  for (const [name, text] of Object.entries({
    name: "Supper",
    startDate: start.toISOString(),
    timeZone: ZONE,
    ...patch,
  }))
    value.set(name, text);
  return value;
}
it("saves how it repeats, and leaves out no more days than are still its dates", () => {
  const made = invitationForm(form({ repeats: "FREQ=WEEKLY" }), owner);
  expect(made).toMatchObject({ repeats: "FREQ=WEEKLY", timeZone: ZONE });
  expect(made).not.toHaveProperty("skippedDates");
  const skippedDates = ["2027-01-14", "2027-01-21", "2029-01-04"].map(dayDate);
  const existing = event({ repeats: "FREQ=WEEKLY", skippedDates });
  const edit = (patch: Record<string, string>) => invitationForm(form(patch), owner, existing);
  expect(edit({ repeats: "FREQ=WEEKLY" }).skippedDates).toEqual(skippedDates);
  expect(edit({ repeats: "FREQ=WEEKLY;INTERVAL=2;COUNT=5" }).skippedDates).toEqual([
    skippedDates[1],
  ]);
  expect(edit({ repeats: "FREQ=MONTHLY" })).not.toHaveProperty("skippedDates");
  const once = edit({});
  for (const key of ["repeats", "timeZone", "skippedDates"]) expect(once).not.toHaveProperty(key);
});
it("leaves a rule that it doesn't understand exactly as it is", () => {
  const skippedDates = [dayDate("2028-01-07")];
  const odd = event({ repeats: "FREQ=YEARLY", skippedDates });
  const { timeZone: _zone, skippedDates: _skipped, ...zoneless } = odd;
  expect(invitationForm(form({ repeats: "FREQ=YEARLY", name: "Ball" }), owner, odd)).toMatchObject({
    name: "Ball",
    repeats: "FREQ=YEARLY",
    timeZone: ZONE,
    skippedDates,
  });
  const kept = invitationForm(form({ repeats: "FREQ=YEARLY" }), owner, zoneless);
  expect(kept.repeats).toBe("FREQ=YEARLY");
  expect(kept).not.toHaveProperty("timeZone");
  expect(invitationForm(form(), owner, odd)).not.toHaveProperty("repeats");
});
it("keeps the exact stored text of an unknown rule through a form edit only", () => {
  const repeats = " FREQ=YEARLY ";
  const edit = form({ repeats, name: "New name" });
  expect(invitationForm(edit, owner, event({ repeats }))).toMatchObject({
    name: "New name",
    repeats,
  });
  expect(() => invitationForm(edit, owner)).toThrow("Choose how");
});
it("duplicates a repeating event with a rule that fits its new start, and every date in it", () => {
  const now = new Date("2027-01-20T12:00:00Z");
  const copy = (repeats: string) =>
    duplicateOf(event({ repeats, skippedDates: [dayDate("2027-01-14")] }), now);
  const monthly = copy("FREQ=MONTHLY;BYDAY=1TH;COUNT=6");
  // The next Thursday that is at least a day away: the third.
  expect(monthly.startDate).toEqual(new Date("2027-01-21T19:00:00Z"));
  expect(monthly).toMatchObject({ repeats: "FREQ=MONTHLY;BYDAY=3TH;COUNT=6", timeZone: ZONE });
  expect(monthly).not.toHaveProperty("skippedDates");
  expect(repeatOf(monthly as Invitation)).toBeDefined();
  expect(copy("FREQ=WEEKLY;UNTIL=20270114T235959Z").repeats).toBe("FREQ=WEEKLY");
  expect(copy("FREQ=WEEKLY;UNTIL=20270401T225959Z").repeats).toBe(
    "FREQ=WEEKLY;UNTIL=20270401T225959Z",
  );
  const odd = copy("FREQ=YEARLY");
  expect(odd).not.toHaveProperty("repeats");
  expect(odd).not.toHaveProperty("timeZone");
});
it("lists a repeating event as upcoming until its last date is over, by the date it is at", () => {
  const { timeZone: _zone, ...plain } = event();
  const weekly = event({ url: "weekly", repeats: "FREQ=WEEKLY;COUNT=3" });
  const at = (day: string) => ({
    ...plain,
    url: day,
    startDate: new Date(`${day}T19:00:00Z`),
    endDate: new Date(`${day}T22:00:00Z`),
  });
  const events = [at("2027-01-20"), at("2027-01-15"), weekly, at("2027-01-22")];
  const urls = (filter: "upcoming" | "past", now: string) =>
    filterInvitations(events, filter, new Date(now)).map(({ url }) => url);
  expect(urls("upcoming", "2027-01-15T12:00:00Z")).toEqual([
    "2027-01-15",
    "2027-01-20",
    "weekly",
    "2027-01-22",
  ]);
  // On its last date, and once that is over.
  expect(filterOf(weekly, new Date("2027-01-21T21:59:00Z"))).toBe("upcoming");
  expect(filterOf(weekly, new Date("2027-01-21T22:01:00Z"))).toBe("past");
  expect(urls("past", "2027-02-01T12:00:00Z")).toEqual([
    "2027-01-22",
    "weekly",
    "2027-01-20",
    "2027-01-15",
  ]);
  // What comes back is the whole event, not one date of it.
  expect(filterInvitations(events, "upcoming", start)).toContain(weekly);
});
