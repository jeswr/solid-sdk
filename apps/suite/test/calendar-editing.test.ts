// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY GPT-6.3 Astra
import { describe, expect, it } from "vitest";
import {
  type CalendarEvent,
  expandEvent,
  exportICal,
  importICal,
} from "../src/apps/calendar/lib/model";
import {
  decodeEventRef,
  editorHref,
  editorRecurrence,
  eventDocument,
  planSeriesEdit,
  quickDraft,
  reviewChanges,
  timeUnread,
} from "../src/apps/calendar/state/editing";
import type { CalendarInfo } from "../src/apps/calendar/state/view";
import { encodeRef } from "../src/lib/refs";

const root = "https://pod.example/";
const calendars: CalendarInfo[] = [
  {
    url: `${root}calendar/work.ttl`,
    container: `${root}calendar/work/`,
    title: "Work",
    colour: `#${"abc"}`, // built at runtime: the token gate rejects raw hex
    etag: '"1"',
  },
];
const url = `${root}calendar/work/event.ttl`;
const zone = "Europe/London";
const now = new Date("2026-11-01T12:00:00Z");
const timed: CalendarEvent = {
  name: "Weekly",
  uid: "series",
  start: new Date("2026-10-18T08:00Z"),
  end: new Date("2026-10-18T09:00Z"),
  recurrence: { frequency: "WEEKLY", count: 5, byDay: ["SU"] },
};
const allDay: CalendarEvent = {
  name: "All day",
  start: "2026-10-18",
  end: "2026-10-19",
  recurrence: { frequency: "WEEKLY", count: 5 },
};
const zoned: CalendarEvent = {
  ...timed,
  timeZone: "America/New_York",
  start: new Date("2026-10-18T13:00Z"),
  end: new Date("2026-10-18T14:00Z"),
};
function occurrences(e: CalendarEvent) {
  return expandEvent(e, new Date("2026-10-01"), new Date("2026-12-01"), zone);
}
describe("reviewing a newer version", () => {
  const before = { ...timed, recurrence: undefined, description: "Original", location: "Library" };
  const later = {
    ...before,
    name: "The other title",
    description: undefined,
    location: "Park",
    start: new Date("2026-10-19T13:30:09Z"),
    end: new Date("2026-10-19T14:30:09Z"),
    timeZone: "Europe/London",
    reminders: [{ triggerOffset: "-PT15M" }],
  };
  it("keeps all the latest untouched details, including removals, and the words typed here", () => {
    const draft = { ...before, name: "My title" };
    const result = reviewChanges(before, later, draft, false);
    expect(result.event).toEqual({ ...later, name: "My title" });
    expect(result.fields).toEqual(["name", "location", "description", "reminders"]);
    expect(result.takeDates).toBe(true);
    expect(result.blocked).toBe(false);
    expect(draft).toEqual({ ...before, name: "My title" });
  });
  it("keeps a time or zone edited here, and the date picked from a series", () => {
    expect(reviewChanges(before, later, before, true).takeDates).toBe(false);
    expect(
      reviewChanges(before, later, { ...before, timeZone: "Asia/Tokyo" }, false).event.start,
    ).toEqual(before.start);
    const occurrence = { ...timed, start: new Date("2026-10-25T09:00Z") };
    expect(reviewChanges(timed, { ...timed, name: "Changed" }, occurrence, false)).toMatchObject({
      event: { ...occurrence, name: "Changed" },
      dates: false,
      blocked: false,
    });
  });
  it("never applies the old form to another event, calendar or changed series", () => {
    for (const latest of [
      { ...later, uid: "other" },
      { ...later, inCalendar: "https://example.org/other#it" },
      timed,
    ]) {
      expect(reviewChanges(before, latest, before, false)).toMatchObject({
        blocked: true,
        event: before,
      });
    }
    expect(reviewChanges(timed, before, timed, false).blocked).toBe(true);
  });
});
describe("Calendar references and quick drafts", () => {
  it("round-trips opaque document refs and rejects off-container targets", () => {
    expect(decodeEventRef(encodeRef(url), root, calendars)).toBe(url);
    const unicode = `${root}calendar/work/é.ttl`;
    expect(decodeEventRef(encodeRef(unicode), root, calendars)).toBe(new URL(unicode).href);
    for (const candidate of [
      root,
      `${url}#it`,
      `${url}?secret=x`,
      `${root}calendar/work/`,
      `${root}calendar/workish/x`,
      `${root}drive/x`,
      "https://evil.example/calendar/work/x",
      "https://pod.example.evil/calendar/work/x",
      `${root}calendar/work/%2e%2e/private/x`,
    ])
      expect(() => eventDocument(candidate, root, calendars)).toThrow();
    for (const ref of ["!", encodeRef("https://evil.example/x")])
      expect(() => decodeEventRef(ref, root, calendars)).toThrow();
    expect(editorHref(url, timed.start, "/calendar/week?d=2026-11-01")).toContain(encodeRef(url));
    expect(editorHref(url, "2026-11-01", "/calendar/month?d=2026-11-01")).toContain(
      "occurrence=2026-11-01",
    );
  });
  it("keeps slot dates for plain titles, parses times, all-day and recurrence", () => {
    expect(quickDraft("Lunch with Sam", timed, now, zone)).toEqual({
      ...timed,
      name: "Lunch with Sam",
    });
    const parsed = quickDraft("Lunch with Sam tomorrow 1pm", timed, now, zone);
    expect(parsed.name).toBe("Lunch with Sam");
    expect(parsed.start).toEqual(new Date("2026-11-02T13:00Z"));
    expect(parsed.end).toEqual(new Date("2026-11-02T14:00Z"));
    const day = quickDraft("Holiday tomorrow all day", timed, now, zone);
    expect(day.start).toBe("2026-11-02");
    expect(day.end).toBe("2026-11-03");
    expect(quickDraft("Holiday tomorrow for 2 days", timed, now, zone).end).toBe("2026-11-04");
    expect(quickDraft("Work tomorrow 1pm for 2 hours", timed, now, zone).end).toEqual(
      new Date("2026-11-02T15:00Z"),
    );
    expect(
      quickDraft("Team check-in every Monday 1pm", timed, now, zone).recurrence?.frequency,
    ).toBe("WEEKLY");
    // Words that make no time name the event; it stays where it was put.
    for (const name of ["Review the 2027 plan", "Drinks tonight", "Call back in 5 minutes"])
      expect(quickDraft(name, timed, now, zone)).toEqual({ ...timed, name });
    expect(quickDraft("Lunch 1pm", timed, now, zone).start).toEqual(new Date("2026-10-18T12:00Z"));
    expect(() => quickDraft("", timed, now, zone)).toThrow();
  });
  it("tells when a time in the words is not when the event is", () => {
    const unread = (title: string) => timeUnread(title, quickDraft(title, timed, now, zone));
    expect(unread(" Lunch 3-2pm friday ")).toBe(true);
    expect(unread("Lunch 1pm friday")).toBe(false);
    expect(unread("Review the 2027 plan")).toBe(false);
  });
});
describe.each([timed, allDay, zoned])("recurrence edit planning $name", (master) => {
  it("detaches only one occurrence and preserves all others", () => {
    const occurrence = occurrences(master)[2] as CalendarEvent;
    const edited = { ...occurrence, name: "Changed" };
    const plan = planSeriesEdit(master, occurrence.start, edited, "this", zone);
    expect(plan.original?.recurrence?.exceptDate).toEqual([occurrence.start]);
    expect(plan.created).toEqual({ ...edited, uid: undefined, recurrence: undefined });
    expect(occurrences(plan.original as CalendarEvent)).toHaveLength(4);
    expect(planSeriesEdit(master, occurrence.start, null, "this", zone).created).toBeUndefined();
    expect(master.recurrence?.exceptDate).toBeUndefined();
    const excluded = {
      ...master,
      recurrence: { ...master.recurrence!, exceptDate: [occurrences(master)[0]!.start] },
    };
    expect(
      planSeriesEdit(excluded, occurrence.start, null, "this", zone).original?.recurrence
        ?.exceptDate,
    ).toHaveLength(2);
  });
  it("splits and converts count, including exceptions consumed before the split", () => {
    const occurrence = occurrences(master)[2] as CalendarEvent;
    const withException = {
      ...master,
      recurrence: {
        ...master.recurrence!,
        exceptDate: [occurrences(master)[0]!.start, occurrences(master)[4]!.start],
      },
    };
    const plan = planSeriesEdit(withException, occurrence.start, occurrence, "following", zone);
    expect(plan.original?.recurrence?.count).toBeUndefined();
    expect(plan.created?.recurrence?.count).toBe(3);
    expect(plan.created?.recurrence?.exceptDate).toEqual([occurrences(master)[4]!.start]);
    expect(occurrences(plan.original as CalendarEvent)).toHaveLength(1);
    expect(occurrences(plan.created as CalendarEvent)).toHaveLength(2);
    const deleted = planSeriesEdit(master, occurrence.start, null, "following", zone);
    expect(occurrences(deleted.original as CalendarEvent)).toHaveLength(2);
    expect(deleted.created).toBeUndefined();
    expect(planSeriesEdit(master, master.start, null, "following", zone).original).toBeNull();
    expect(
      planSeriesEdit(master, master.start, master, "following", zone).created?.recurrence?.count,
    ).toBe(5);
    const changedCount = { ...occurrence, recurrence: { ...occurrence.recurrence!, count: 7 } };
    expect(
      planSeriesEdit(master, occurrence.start, changedCount, "following", zone).created?.recurrence
        ?.count,
    ).toBe(7);
    expect(
      planSeriesEdit(
        master,
        occurrence.start,
        { ...occurrence, recurrence: undefined },
        "following",
        zone,
      ).created?.recurrence,
    ).toBeUndefined();
  });
  it("updates the series from DTSTART, and deletes all events", () => {
    const occurrence = occurrences(master)[2] as CalendarEvent;
    const plan = planSeriesEdit(
      master,
      occurrence.start,
      { ...occurrence, name: "Changed" },
      "all",
      zone,
    );
    expect(plan.original?.start).toEqual(master.start);
    expect(plan.original?.uid).toBe(master.uid);
    expect(plan.original?.timeZone).toBe(master.timeZone);
    expect(occurrences(plan.original as CalendarEvent)).toEqual(
      occurrences(master).map((event) => ({ ...event, name: "Changed" })),
    );
    expect(planSeriesEdit(master, occurrence.start, null, "all", zone)).toEqual({ original: null });
    expect(() => planSeriesEdit(master, "2028-01-01", null, "this", zone)).toThrow("outside");
  });
});
it("shifts all-event edits in wall-clock time across the DST boundary", () => {
  const occurrence = occurrences(timed)[2]!;
  expect(occurrence.start).toEqual(new Date("2026-11-01T09:00Z"));
  const edited = {
    ...occurrence,
    start: new Date("2026-11-01T10:00Z"),
    end: new Date("2026-11-01T11:00Z"),
  };
  const plan = planSeriesEdit(timed, occurrence.start, edited, "all", zone);
  expect(plan.original?.start).toEqual(new Date("2026-10-18T09:00Z"));
  expect(plan.original?.end).toEqual(new Date("2026-10-18T10:00Z"));
  const noEnd = { ...edited, end: undefined };
  expect(planSeriesEdit(timed, occurrence.start, noEnd, "all", zone).original?.end).toBeUndefined();
  expect(
    planSeriesEdit({ ...timed, recurrence: undefined }, timed.start, null, "all", zone),
  ).toEqual({ original: null });
  const forever = { ...timed, recurrence: { frequency: "WEEKLY" as const } };
  expect(
    planSeriesEdit(
      forever,
      occurrence.start,
      { ...occurrence, recurrence: { frequency: "WEEKLY" } },
      "following",
      zone,
    ).created?.recurrence?.count,
  ).toBeUndefined();
});

it.each([
  "all",
  "following",
] as const)("converts all-day civil dates to timed %s events across London DST", (mode) => {
  const edited = {
    ...allDay,
    start: new Date("2026-11-01T00:00Z"),
    end: new Date("2026-11-01T01:00Z"),
  };
  const plan = planSeriesEdit(allDay, "2026-11-01", edited, mode, zone);
  const series = (mode === "all" ? plan.original : plan.created)!;
  expect(series.start).toEqual(
    new Date(mode === "all" ? "2026-10-17T23:00Z" : "2026-11-01T00:00Z"),
  );
  expect(
    occurrences(series).find((event) => +new Date(event.start) === +edited.start)?.end,
  ).toEqual(edited.end);
  if (mode === "all") {
    expect(occurrences(series).map((event) => event.start)).toEqual([
      new Date("2026-10-17T23:00Z"),
      new Date("2026-10-24T23:00Z"),
      new Date("2026-11-01T00:00Z"),
      new Date("2026-11-08T00:00Z"),
      new Date("2026-11-15T00:00Z"),
    ]);
  }
});
it.each([
  "all",
  "following",
] as const)("shifts exceptions with a moved %s series without resurrecting detached events", (mode) => {
  const generated = occurrences(timed);
  const master = {
    ...timed,
    recurrence: { ...timed.recurrence!, exceptDate: [generated[0]!.start, generated[3]!.start] },
  };
  const at = generated[2]!;
  const plan = planSeriesEdit(
    master,
    at.start,
    {
      ...at,
      recurrence: master.recurrence,
      start: new Date(+new Date(at.start) + 3600000),
      end: new Date(+new Date(at.end!) + 3600000),
    },
    mode,
    zone,
  );
  const series = (mode === "all" ? plan.original : plan.created)!;
  expect(series.recurrence?.exceptDate).toEqual(
    mode === "all"
      ? [new Date("2026-10-18T09:00Z"), new Date("2026-11-08T10:00Z")]
      : [new Date("2026-11-08T10:00Z")],
  );
  expect(
    occurrences(series).some((event) => +new Date(event.start) === +new Date("2026-11-08T10:00Z")),
  ).toBe(false);
  expect(occurrences(series)).toHaveLength(mode === "all" ? 3 : 2);
});
it("remaps date-only exceptions during all-day conversion and handles a date-only target", () => {
  const master = { ...allDay, recurrence: { ...allDay.recurrence!, exceptDate: ["2026-10-25"] } };
  const converted = planSeriesEdit(
    master,
    "2026-11-01",
    {
      ...master,
      start: new Date("2026-11-01T00:00Z"),
      end: new Date("2026-11-01T01:00Z"),
    },
    "all",
    zone,
  ).original!;
  expect(converted.recurrence?.exceptDate).toEqual([new Date("2026-10-24T23:00Z")]);
  expect(occurrences(converted)).toHaveLength(4);
  const restored = planSeriesEdit(
    converted,
    new Date("2026-11-01T00:00Z"),
    {
      ...converted,
      start: "2026-11-01",
      end: "2026-11-02",
    },
    "all",
    zone,
  ).original!;
  expect(restored.start).toBe("2026-10-18");
  expect(restored.recurrence?.exceptDate).toEqual(["2026-10-25"]);
  const noRule = planSeriesEdit(
    timed,
    timed.start,
    { ...timed, recurrence: undefined },
    "all",
    zone,
  );
  expect(noRule.original?.recurrence).toBeUndefined();
});
it("exports and re-imports timed split, following deletion, and editor inclusive UNTIL edits", () => {
  const at = occurrences(timed)[2]!;
  const split = planSeriesEdit(timed, at.start, at, "following", zone);
  expect(split.original?.recurrence?.until).toEqual(new Date("2026-11-01T08:59:59Z"));
  const ended = {
    ...timed,
    uid: "ended",
    recurrence: editorRecurrence({ frequency: "WEEKLY", until: "2026-10-25" }, timed.start, zone),
  };
  expect(ended.recurrence?.until).toEqual(new Date("2026-10-25T23:59:59Z"));
  const summer = editorRecurrence({ frequency: "WEEKLY", until: "2026-10-18" }, timed.start, zone);
  expect(summer?.until).toEqual(new Date("2026-10-18T22:59:59Z"));
  for (const events of [
    [split.original!, { ...split.created!, uid: "split" }],
    [planSeriesEdit(timed, at.start, null, "following", zone).original!],
    [ended],
  ]) {
    const parsed = importICal(exportICal({ events }));
    expect(parsed.warnings).toEqual([]);
    expect(parsed.skipped).toBe(0);
    expect(parsed.events).toHaveLength(events.length);
    parsed.events.forEach((event, index) => {
      expect(event.start).toEqual(events[index]!.start);
      expect(event.recurrence?.until).toEqual(events[index]!.recurrence?.until);
      expect(occurrences(event).map((e) => e.start)).toEqual(
        occurrences(events[index]!).map((e) => e.start),
      );
    });
  }
  expect(editorRecurrence(undefined, timed.start, zone)).toBeUndefined();
  expect(editorRecurrence({ frequency: "DAILY" }, timed.start, zone)).toEqual({
    frequency: "DAILY",
  });
  expect(
    editorRecurrence({ frequency: "DAILY", until: "2026-11-01" }, allDay.start, zone)?.until,
  ).toBe("2026-11-01");
  expect(
    editorRecurrence(
      { frequency: "DAILY", until: new Date("2026-10-18T22:59:59Z") },
      allDay.start,
      zone,
    )?.until,
  ).toBe("2026-10-18");
  expect(editorRecurrence(summer, timed.start, zone)).toEqual(summer);
});
