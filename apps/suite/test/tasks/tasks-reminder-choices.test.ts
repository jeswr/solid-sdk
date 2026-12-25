// AUTHORED-BY Claude Opus 5.6
import "./en-gb-reader";
import { describe, expect, it } from "vitest";
import { applyControls } from "../../src/apps/tasks/lib/compose/draft";
import { parseQuickAdd } from "../../src/apps/tasks/lib/compose/quick-add";
import {
  fitReminders,
  reminderChoices,
  reminderLabel,
} from "../../src/apps/tasks/lib/reminders/choices";
import { reminderFireTimes } from "../../src/apps/tasks/lib/reminders/scheduler";

const allDay = "2026-11-03";
const now = new Date("2026-11-02T09:00:00Z");
const ctx = { now, tz: "Europe/London", locale: "en-GB" as const, projects: [], labels: [] };

describe("reminder choices", () => {
  // "1 hour before" an all-day task used to fire at 23:00 the night before.
  it("offers an all-day task the morning, and fires then", () => {
    const choices = reminderChoices({ allDay }, "en-GB");
    expect(choices.map((choice) => choice.label)).toEqual([
      "On the day at 09:00",
      "The day before at 09:00",
    ]);
    const task = { url: "https://pod.test/a", title: "A", allDay, reminders: [], state: "open" };
    expect(
      choices.map(({ offset }) => reminderFireTimes(task as never, { offset })[0]?.at),
    ).toEqual([new Date(2026, 10, 3, 9), new Date(2026, 10, 2, 9)]);
  });
  it("offers a timed task times before it", () => {
    expect(reminderChoices({ due: now }).map((choice) => choice.label)).toEqual([
      "At due time",
      "30 minutes before",
      "1 hour before",
      "1 day before",
    ]);
  });
  it.each([
    ["-P2D", undefined, "2 days before"],
    ["-PT2H", undefined, "2 hours before"],
    ["-PT1M", undefined, "1 minute before"],
    ["PT15M", undefined, "15 minutes after"],
    ["-PT1H", allDay, "The day before at 23:00"],
    ["-P2D", allDay, "2 days before at 00:00"],
    ["P2D", allDay, "2 days after at 00:00"],
  ])("names %s (all-day %s) as %s", (offset, day, label) => {
    expect(reminderLabel({ offset }, { allDay: day }, "en-GB")).toBe(label);
  });
  it("names an exact time as a date", () => {
    expect(reminderLabel({ time: now }, {}, "en-GB")).toBe("2 Nov 2026, 09:00");
  });
  it("carries reminders over when a task gains or loses its time", () => {
    const exact = { time: now };
    expect(
      fitReminders([{ offset: "PT0S" }, { offset: "-PT1H" }, exact, { offset: "-P1D" }], true),
    ).toEqual([{ offset: "PT9H" }, exact, { offset: "-PT15H" }]);
    expect(fitReminders([{ offset: "PT9H" }, { offset: "-PT15H" }], false)).toEqual([
      { offset: "PT0S" },
      { offset: "-P1D" },
    ]);
    expect(fitReminders([{ offset: "-P3D" }], true)).toEqual([{ offset: "-P3D" }]);
  });
});

describe("composing a reminder", () => {
  const chips = (text: string, controls = {}) => {
    const result = applyControls(parseQuickAdd(text, ctx), controls, ctx, text);
    return {
      reminders: result.reminders,
      labels: result.chips.filter((chip) => chip.kind === "reminder").map((chip) => chip.label),
    };
  };
  it("sets a typed reminder on an all-day task for the morning and says so", () => {
    expect(chips("Pay rent tomorrow !1 hour before !9am")).toEqual({
      reminders: [{ offset: "PT9H" }, { time: expect.any(Date) }],
      labels: ["Remind on the day at 09:00", expect.stringContaining("Remind")],
    });
  });
  it("keeps a typed reminder on a timed task as typed", () => {
    expect(chips("Pay rent tomorrow 5pm !15 hours before")).toEqual({
      reminders: [{ offset: "-PT15H" }],
      labels: ["Remind 15 hours before"],
    });
  });
  it("follows the date when a time is added after choosing", () => {
    const controls = { reminders: [{ offset: "-PT15H" }] };
    expect(chips("Pay rent tomorrow", controls)).toEqual({
      reminders: [{ offset: "-PT15H" }],
      labels: ["Remind the day before at 09:00"],
    });
    expect(chips("Pay rent tomorrow 5pm", controls)).toEqual({
      reminders: [{ offset: "-P1D" }],
      labels: ["Remind 1 day before"],
    });
  });
});
