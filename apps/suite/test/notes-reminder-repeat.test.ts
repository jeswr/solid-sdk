// AUTHORED-BY Claude Opus 5.6
import { DataFactory } from "n3";
import { describe, expect, it, vi } from "vitest";
import { importICal } from "../src/apps/calendar/lib/ics";
import { documentSubject } from "../src/apps/docs/lib/model/document";
import { buildNote, type Note, NoteDoc, parseNote, SCHED } from "../src/apps/notes/lib/model/note";
import { notesPreferencesSchema } from "../src/apps/notes/lib/model/prefs";
import { selectNotes } from "../src/apps/notes/lib/model/query";
import { reminderCalendarFile } from "../src/apps/notes/lib/reminders/calendar-file";
import { createMemoryFiredStore } from "../src/apps/notes/lib/reminders/fired-store";
import { reminderRound, reminderShown } from "../src/apps/notes/lib/reminders/repeat";
import { createReminderScheduler } from "../src/apps/notes/lib/reminders/scheduler";

const URL = "https://pod.example/notes/reminder.ttl";
const DAY = 86_400_000;
const at = (...parts: [number, number, number, number?, number?]) => new Date(...parts).getTime();
const iso = (...parts: [number, number, number, number?, number?]) =>
  new Date(...parts).toISOString();
const note = (input: Partial<Note> = {}): Note => ({
  url: URL,
  title: "Bins",
  body: "",
  labels: [],
  format: "text/html",
  revisions: [],
  location: "active",
  reminderId: "id",
  ...input,
});

describe("a repeating reminder", () => {
  it("comes round at the same clock time, also after the clocks change", () => {
    const daily = { reminder: iso(2026, 2, 1, 8, 0), repeat: "daily" } as const;
    expect(reminderRound(daily, at(2026, 5, 10, 9))).toEqual({
      last: at(2026, 5, 10, 8),
      next: at(2026, 5, 11, 8),
    });
    expect(reminderRound(daily, at(2026, 2, 1, 7))).toEqual({ next: at(2026, 2, 1, 8) });
    const weekly = { reminder: iso(2026, 0, 5, 18), repeat: "weekly" } as const;
    expect(reminderRound(weekly, at(2027, 0, 4, 18))).toEqual({
      last: at(2027, 0, 4, 18),
      next: at(2027, 0, 11, 18),
    });
  });

  it("falls on the last day of a shorter month, and goes back to its own day after it", () => {
    const monthly = { reminder: iso(2026, 0, 31, 9), repeat: "monthly" } as const;
    expect(reminderRound(monthly, at(2026, 1, 10))).toEqual({
      last: at(2026, 0, 31, 9),
      next: at(2026, 1, 28, 9),
    });
    expect(reminderRound(monthly, at(2026, 2, 1)).next).toBe(at(2026, 2, 31, 9));
    const leap = { reminder: iso(2024, 1, 29, 9), repeat: "yearly" } as const;
    expect(reminderRound(leap, at(2026, 5, 1))).toEqual({
      last: at(2026, 1, 28, 9),
      next: at(2027, 1, 28, 9),
    });
  });

  it("shows the next time, or when a single one was", () => {
    const now = at(2026, 5, 10, 9);
    expect(reminderShown({ reminder: iso(2026, 5, 9, 8), repeat: "daily" }, now)).toBe(
      iso(2026, 5, 11, 8),
    );
    expect(reminderShown({ reminder: iso(2026, 5, 9, 8) }, now)).toBe(iso(2026, 5, 9, 8));
    expect(reminderShown({}, now)).toBeUndefined();
  });

  it("is kept with its reminder in the pod, and goes with it", () => {
    const reminder = "2026-11-11T20:00:00.000Z";
    const data = buildNote(URL, { title: "Bins", reminder, repeat: "weekly" });
    expect(parseNote(URL, data, "active")).toMatchObject({ reminder, repeat: "weekly" });
    const rule = DataFactory.namedNode(`${URL}#reminder-repeat`);
    expect([...data.match(rule)].map((quad) => quad.object.value)).toEqual([
      `${SCHED}RecurrenceRule`,
      "WEEKLY",
    ]);
    const doc = new NoteDoc(documentSubject(URL), data, DataFactory);
    // A rule that says more, such as every second week, is not shown as every week.
    data.addQuad(rule, DataFactory.namedNode(`${SCHED}interval`), DataFactory.literal("2"));
    expect(doc.repeat).toBeUndefined();
    data.removeQuads([...data.match(rule, DataFactory.namedNode(`${SCHED}interval`))]);
    expect(doc.repeat).toBe("weekly");
    doc.reminder = undefined;
    expect([...data.match(rule)]).toEqual([]);
    expect(doc.repeat).toBeUndefined();
    doc.repeat = "daily";
    expect(doc.repeat).toBeUndefined();
    expect(parseNote(URL, buildNote(URL, { title: "A", reminder }), "active")?.repeat).toBe(
      undefined,
    );
  });

  it("ignores a rule it can't read", () => {
    const data = buildNote(URL, { title: "A", reminder: "2026-11-11T20:00:00Z", repeat: "daily" });
    const reminder = DataFactory.namedNode(`${URL}#reminder`);
    const recurrence = DataFactory.namedNode(`${SCHED}recurrence`);
    data.removeQuads([...data.match(reminder, recurrence)]);
    data.addQuad(reminder, recurrence, DataFactory.literal("daily"));
    expect(parseNote(URL, data, "active")?.repeat).toBeUndefined();
    data.removeQuads([...data.match(reminder, recurrence)]);
    data.addQuad(reminder, recurrence, DataFactory.namedNode(`${URL}#other`));
    expect(parseNote(URL, data, "active")?.repeat).toBeUndefined();
  });

  it("stays among the upcoming ones, sorted by its next time", () => {
    const now = at(2026, 5, 10, 9);
    const daily = note({ url: "daily", reminder: iso(2026, 0, 1, 8), repeat: "daily" });
    const soon = note({ url: "soon", reminder: iso(2026, 5, 10, 12) });
    const later = note({ url: "later", reminder: iso(2026, 5, 20, 12) });
    const over = note({ url: "over", reminder: iso(2026, 5, 9, 12) });
    const older = note({ url: "older", reminder: iso(2026, 5, 8, 12) });
    const { sections } = selectNotes(
      [older, later, daily, over, soon],
      notesPreferencesSchema.parse({}),
      { location: "reminders", now },
    );
    expect(sections?.map((section) => section.notes.map((item) => item.url))).toEqual([
      ["soon", "daily", "later"],
      ["over", "older"],
    ]);
  });
});

describe("delivering reminders", () => {
  it("tells each round of a repeating one once, and wakes up for the next", async () => {
    const notify = vi.fn(() => undefined);
    const bins = note({ reminder: iso(2026, 5, 1, 8), repeat: "daily" });
    let now = at(2026, 5, 10, 9);
    const scheduler = createReminderScheduler({
      fired: createMemoryFiredStore(),
      notify,
      now: () => now,
    });
    await scheduler.tick([bins], now);
    await scheduler.tick([bins], now);
    expect(notify).toHaveBeenCalledTimes(1);
    expect(scheduler.nextDelay([bins], now)).toBe(at(2026, 5, 11, 8) - now);
    now = at(2026, 5, 11, 8);
    await scheduler.tick([bins], now);
    expect(notify).toHaveBeenCalledTimes(2);
  });

  it("tells those that came due while nothing was open together, once", async () => {
    const notify = vi.fn(() => undefined);
    const notifyMissed = vi.fn();
    const now = at(2026, 5, 10, 9);
    const scheduler = createReminderScheduler({
      fired: createMemoryFiredStore(),
      notify,
      notifyMissed,
      now: () => now,
    });
    const past = (days: number, extra: Partial<Note> = {}) =>
      note({
        reminderId: `${days}${extra.location ?? ""}`,
        reminder: new Date(now - days * DAY - 1).toISOString(),
        ...extra,
      });
    const notes = [past(2), past(5), past(20), past(3, { location: "trashed" })];
    await scheduler.tick(notes, now, false);
    expect(notifyMissed).not.toHaveBeenCalled();
    await scheduler.tick(notes, now);
    await scheduler.tick(notes, now);
    expect(notifyMissed).toHaveBeenCalledExactlyOnceWith([notes[0], notes[1]]);
    expect(notify).not.toHaveBeenCalled();
  });
});

describe("a reminder for the calendar", () => {
  it("has an alarm at its time, and repeats by the clock", () => {
    const reminder = iso(2026, 5, 10, 8);
    const [once] = importICal(reminderCalendarFile(note({ title: "" }), { reminder })).events;
    expect(once).toMatchObject({
      uid: "id",
      name: "Untitled note",
      start: reminder.replace(".000", ""),
      reminders: [{ action: "DISPLAY" }],
    });
    const [weekly] = importICal(
      reminderCalendarFile(note({ reminderId: undefined }), { reminder, repeat: "weekly" }),
    ).events;
    expect(weekly).toMatchObject({
      uid: URL,
      name: "Bins",
      start: "2026-06-10T08:00:00",
      recurrence: { frequency: "WEEKLY" },
    });
  });
});

it("leaves a missed reminder untold when this browser can't record it", async () => {
  const notifyMissed = vi.fn();
  const now = at(2026, 5, 10, 9);
  const fired = createMemoryFiredStore();
  vi.spyOn(fired, "claim").mockRejectedValue(new Error("no storage"));
  const scheduler = createReminderScheduler({
    fired,
    notify: vi.fn(),
    notifyMissed,
    now: () => now,
  });
  await scheduler.tick([note({ reminder: new Date(now - 2 * DAY).toISOString() })], now);
  expect(notifyMissed).not.toHaveBeenCalled();
});

it("doesn't tell a round again when the note got its identity while it went to Trash", async () => {
  const notify = vi.fn();
  const now = at(2026, 5, 10, 9);
  const fired = createMemoryFiredStore();
  const seen = note({ reminder: iso(2026, 5, 10, 8), repeat: "daily" });
  delete (seen as { reminderId?: string }).reminderId;
  vi.spyOn(fired, "wasDelivered").mockResolvedValue(true);
  const kept = vi.spyOn(fired, "markDelivered");
  const scheduler = createReminderScheduler({
    fired,
    notify,
    identify: async () => ({ ...seen, reminderId: "new", location: "trashed" }),
    now: () => now,
  });
  await scheduler.tick([seen], now);
  expect(notify).not.toHaveBeenCalled();
  expect(kept).toHaveBeenCalledOnce();
});
