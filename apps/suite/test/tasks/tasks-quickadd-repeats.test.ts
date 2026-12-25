// AUTHORED-BY Claude Opus 5.6
import { describe, expect, it } from "vitest";
import { parseQuickAdd as compose } from "../../src/apps/tasks/lib/compose/quick-add";
import { parseQuickAdd } from "../../src/apps/tasks/lib/quickadd";
import { reminderPhrase } from "../../src/apps/tasks/lib/quickadd/parse";

// Wednesday, 18:20.
const ctx = { now: new Date("2026-12-23T18:20:00Z"), tz: "Europe/London" };
const weekly = (byDay: string[], interval = 1) => ({ freq: "WEEKLY", interval, byDay });

describe("repeats people type", () => {
  it.each([
    ["every other friday", weekly(["Friday"], 2), "2026-12-25"],
    ["every other day", { freq: "DAILY", interval: 2 }, "2026-12-23"],
    ["every other week", { freq: "WEEKLY", interval: 2 }, "2026-12-23"],
    ["every mon, wed", weekly(["Monday", "Wednesday"]), "2026-12-23"],
    ["every mon, wed and fri", weekly(["Monday", "Wednesday", "Friday"]), "2026-12-23"],
    ["every Tuesday and Thursday", weekly(["Tuesday", "Thursday"]), "2026-12-24"],
    ["every tues/thurs", weekly(["Tuesday", "Thursday"]), "2026-12-24"],
    ["every 2 weeks on friday", weekly(["Friday"], 2), "2026-12-25"],
    ["every week on sat & sun", weekly(["Saturday", "Sunday"]), "2026-12-26"],
    ["every other week on monday", weekly(["Monday"], 2), "2026-12-28"],
    ["every weekend", weekly(["Saturday", "Sunday"]), "2026-12-26"],
  ])("%s", (phrase, recurrence, date) => {
    expect(parseQuickAdd(`Gym ${phrase}`, ctx)).toMatchObject({
      title: "Gym",
      recurrence,
      due: { kind: "date", date },
    });
  });
  it("ignores an impossible interval", () => {
    expect(parseQuickAdd("Gym every 0 weeks on friday", ctx).recurrence).toBeUndefined();
  });
  it("starts at the next occurrence when today's time has passed", () => {
    const due = (text: string) => parseQuickAdd(text, ctx).due;
    expect(due("Water every day at 8am")).toMatchObject({ dateTime: "2026-12-24T08:00:00.000Z" });
    expect(due("Water every day at 8pm")).toMatchObject({ dateTime: "2026-12-23T20:00:00.000Z" });
    expect(due("Stand-up every wed 9am")).toMatchObject({ dateTime: "2026-12-30T09:00:00.000Z" });
    // A date somebody typed is kept, even in the past.
    expect(due("Water every day today 8am")).toMatchObject({
      dateTime: "2026-12-23T08:00:00.000Z",
    });
  });
});

describe("! for priority", () => {
  it.each([
    ["Pay rent !1", 1, "Pay rent"],
    ["Pay !3 rent", 3, "Pay rent"],
    ["Pay rent !4", 4, "Pay rent"],
    ["Pay rent p2 !1", 2, "Pay rent !1"],
  ])("%s", (text, priority, title) => {
    expect(parseQuickAdd(text, ctx)).toMatchObject({ priority, title });
    expect(compose(text, { ...ctx, projects: [], labels: [] })).toMatchObject({ priority, title });
  });
  it("leaves reminders alone", () => {
    const parsed = compose("Pay rent tomorrow 9am !1 hour before", {
      ...ctx,
      projects: [],
      labels: [],
    });
    expect(parsed).toMatchObject({ title: "Pay rent", priority: 4 });
    expect(parsed.reminders).toEqual([{ offset: "-PT1H" }]);
    expect(parseQuickAdd("Pay rent tomorrow 9am !1 hour before", ctx).priority).toBe(4);
  });
});

describe("a month before its day, in British English", () => {
  const read = (text: string) => {
    const { due, title } = compose(text, {
      now: new Date("2026-12-24T12:00:00Z"),
      tz: "Europe/London",
      locale: "en-GB",
      projects: [],
      labels: [],
    });
    return [title, due?.allDay ?? due?.date.toISOString()];
  };
  // "Dec 27" was taken for December 2027, so the time after it was set for today.
  it.each([
    ["Call Sam Dec 27 5pm", "Call Sam", "2026-12-27T17:00:00.000Z"],
    ["Call Sam December 27", "Call Sam", "2026-12-27"],
    ["Call Sam Jan 31", "Call Sam", "2027-01-31"],
    ["Call Sam Dec 27 2027", "Call Sam", "2027-12-27"],
    ["Call Sam Feb 30", "Call Sam Feb 30", undefined],
    ["Call Sam Dec 27-29", "Call Sam Dec 27-29", undefined],
  ])("reads %s", (text, title, due) => {
    expect(read(text)).toEqual([title, due]);
  });
  it("takes repeated exclamation marks as emphasis, not a reminder", () => {
    expect(reminderPhrase("!!", ctx)).toBeUndefined();
    for (const locale of ["en-GB", "en-US"] as const)
      expect(reminderPhrase("30 minutes before", { ...ctx, locale })).toBe("30 minutes before");
  });
});
