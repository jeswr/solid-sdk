// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { parseEvent } from "@jeswr/solid-scheduling/events";
import { NS } from "@jeswr/suite-vocab";
import { Parser, Store } from "n3";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { repeatText } from "../src/everyday/calendar.js";
import { configurePodSearchLimits, type PodPort } from "../src/pod-port.js";
import { connect, type EverydayPod, everydayPod, register, seed, url } from "./everyday-pod.js";

const LONDON = { timeZone: "Europe/London" };
let pod: EverydayPod;
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-23T18:00:00Z") });
  pod = await everydayPod();
  await seed.calendar(pod, "personal", "Personal");
  return () => vi.useRealTimers();
});
const titles = (result: { events: { title: string }[] }) => result.events.map((e) => e.title);
const at = (value: string) => new Date(value);
const stored = async (id: string) =>
  parseEvent(url(id), new Store(new Parser({ baseIRI: url(id) }).parse(await pod.text(id))));

describe("calendar_list", () => {
  it.each([
    ["-1FR", "2027-01-29", "the last Fri"],
    ["1MO", "2027-01-04", "the 1st Mon"],
    ["2TU", "2027-01-12", "the 2nd Tue"],
    ["3WE", "2027-01-20", "the 3rd Wed"],
    ["4TH", "2027-01-28", "the 4th Thu"],
  ] as const)("names the monthly weekday %s on a listed event", async (weekday, start, words) => {
    await seed.event(pod, "personal", "review", {
      name: "Review",
      start,
      recurrence: { frequency: "MONTHLY", byDay: [weekday], count: 2 },
    });
    const { call } = await connect(pod.port);
    const { events } = await call("calendar_list", { from: start, ...LONDON });
    expect(events).toMatchObject([
      { title: "Review", start, repeats: `every month on ${words}, 2 times` },
    ]);
  });

  it("keeps numbered and plain weekdays in order and removes only exact duplicates", () => {
    expect(
      repeatText(
        { frequency: "MONTHLY", interval: 2, byDay: ["2TU", "MO", "-1FR", "2TU", "1TU"] },
        "2027-01-12",
        "Europe/London",
      ),
    ).toBe("every 2 months on the 2nd Tue, Mon, the last Fri, the 1st Tue");
  });

  it("names the last Friday on every occurrence through the closing time", async () => {
    await seed.event(pod, "personal", "review", {
      name: "Review",
      start: at("2027-01-29T09:00:00Z"),
      timeZone: "Europe/London",
      recurrence: { frequency: "MONTHLY", byDay: ["-1FR"], until: at("2027-02-26T09:00:00Z") },
    });
    const { call } = await connect(pod.port);
    const { events } = await call("calendar_list", {
      from: "2027-01-01",
      to: "2027-03-31",
      ...LONDON,
    });
    const repeats = "every month on the last Fri until Fri 26 Feb 2027";
    expect(events).toMatchObject([
      { start: "2027-01-29T09:00:00+00:00", repeats },
      { start: "2027-02-26T09:00:00+00:00", repeats },
    ]);
  });

  it("answers what is on tomorrow, in order, with all-day events first", async () => {
    await seed.event(pod, "personal", "late", {
      name: "Dinner",
      start: at("2026-12-24T19:00:00Z"),
      end: at("2026-12-24T21:00:00Z"),
      location: "The Swan",
      description: "Bring the present",
    });
    await seed.event(pod, "personal", "early", {
      name: "Dentist",
      start: at("2026-12-24T09:30:00Z"),
      end: at("2026-12-24T10:00:00Z"),
    });
    await seed.event(pod, "personal", "day", {
      name: "Christmas Eve",
      start: "2026-12-24",
      end: "2026-12-25",
    });
    await seed.event(pod, "personal", "other", { name: "Another day", start: "2026-12-25" });
    const { call } = await connect(pod.port);
    const result = await call("calendar_list", { from: "tomorrow", ...LONDON });
    expect(titles(result)).toEqual(["Christmas Eve", "Dentist", "Dinner"]);
    expect(result).toMatchObject({ from: "2026-12-24", to: "2026-12-24", truncated: false });
    expect(result.hint).toBeUndefined();
    expect(result.events[0]).toMatchObject({
      when: "Thu 24 Dec 2026, all day",
      start: "2026-12-24",
      end: "2026-12-24",
      allDay: true,
    });
    expect(result.events[2]).toEqual({
      id: "calendar/personal/late.ttl",
      title: "Dinner",
      when: "Thu 24 Dec 2026, 19:00 to 21:00",
      start: "2026-12-24T19:00:00+00:00",
      end: "2026-12-24T21:00:00+00:00",
      allDay: false,
      calendar: "Personal",
      location: "The Swan",
      notes: "Bring the present",
    });
  });

  it("keeps a weekly 09:00 at 09:00 when the clocks change", async () => {
    await seed.event(pod, "personal", "standup", {
      name: "Stand-up",
      start: at("2026-03-23T09:00:00Z"),
      end: at("2026-03-23T09:15:00Z"),
      timeZone: "Europe/London",
      recurrence: { frequency: "WEEKLY", byDay: ["MO"], exceptDate: [at("2026-04-06T08:00:00Z")] },
    });
    const { call } = await connect(pod.port);
    const { events } = await call("calendar_list", {
      from: "2026-03-23",
      to: "2026-04-13",
      ...LONDON,
    });
    expect(events.map((event: { start: string }) => event.start)).toEqual([
      "2026-03-23T09:00:00+00:00",
      "2026-03-30T09:00:00+01:00",
      "2026-04-13T09:00:00+01:00",
    ]);
    expect(events[0].repeats).toBe("every week on Mon");
  });

  it("uses the day in the person's zone, not the server's", async () => {
    await seed.event(pod, "personal", "call", {
      name: "Late call",
      start: at("2026-12-25T03:00:00Z"),
      end: at("2026-12-25T04:00:00Z"),
    });
    const { call } = await connect(pod.port);
    expect(
      titles(await call("calendar_list", { from: "2026-12-24", timeZone: "America/New_York" })),
    ).toEqual(["Late call"]);
    expect(titles(await call("calendar_list", { from: "2026-12-24", ...LONDON }))).toEqual([]);
  });

  it("shows an event that spans midnight on both days, and a trip on its last day only once", async () => {
    await seed.event(pod, "personal", "party", {
      name: "Party",
      start: at("2026-12-31T21:00:00Z"),
      end: at("2027-01-01T01:30:00Z"),
    });
    await seed.event(pod, "personal", "trip", {
      name: "Trip",
      start: "2026-12-30",
      end: "2027-01-02",
    });
    const { call } = await connect(pod.port);
    const first = await call("calendar_list", { from: "2026-12-31", ...LONDON });
    const second = await call("calendar_list", { from: "2027-01-01", ...LONDON });
    expect(titles(first)).toEqual(["Trip", "Party"]);
    expect(titles(second)).toEqual(["Trip", "Party"]);
    expect(second.events[1].when).toBe("Thu 31 Dec 2026, 21:00 to Fri 1 Jan 2027, 01:30");
    expect(second.events[0].when).toBe("Wed 30 Dec 2026 to Fri 1 Jan 2027, all day");
    expect(titles(await call("calendar_list", { from: "2027-01-02", ...LONDON }))).toEqual([]);
  });

  it("does not move an all-day event to the day before for a person west of Greenwich", async () => {
    await seed.event(pod, "personal", "day", { name: "Birthday", start: "2026-12-24" });
    const { call } = await connect(pod.port);
    const zone = { timeZone: "Pacific/Honolulu" };
    expect(titles(await call("calendar_list", { from: "2026-12-23", ...zone }))).toEqual([]);
    expect(titles(await call("calendar_list", { from: "2026-12-24", ...zone }))).toEqual([
      "Birthday",
    ]);
  });

  it("covers the whole of a day whose clocks change at midnight", async () => {
    // Beirut went from 00:00 straight to 01:00 on 29 March 2026.
    await seed.event(pod, "personal", "first", {
      name: "First thing",
      start: at("2026-03-28T22:00:00Z"),
    });
    await seed.event(pod, "personal", "last", {
      name: "Night before",
      start: at("2026-03-28T21:59:00Z"),
    });
    const { call } = await connect(pod.port);
    expect(
      titles(await call("calendar_list", { from: "2026-03-29", timeZone: "Asia/Beirut" })),
    ).toEqual(["First thing"]);
  });

  it("finds calendars registered elsewhere, and one registration under an old class name", async () => {
    const other = "work/diary.ttl";
    const { buildCalendar, buildEvent } = await import("@jeswr/solid-scheduling/events");
    await pod.put(other, buildCalendar(url(other), { title: "Work" }));
    await pod.put(
      "work/diary/a.ttl",
      buildEvent(url("work/diary/a.ttl"), { name: "Review", start: "2026-12-23" }),
    );
    await register(pod, [
      {
        forClass: "https://w3id.org/jeswr/sectors/scheduling#Calendar",
        instance: `${url(other)}#it`,
      },
    ]);
    const { call } = await connect(pod.port);
    const result = await call("calendar_list", LONDON);
    expect(result.calendars).toEqual(["Personal", "Work"]);
    expect(result.events).toMatchObject([{ title: "Review", calendar: "Work" }]);
    expect(titles(await call("calendar_list", { calendar: "personal", ...LONDON }))).toEqual([]);
  });

  it("ignores registrations that point outside the pod or at protected folders", async () => {
    const read = vi.fn(pod.port.read);
    await register(pod, [
      { forClass: `${NS.SCHEDULING}Calendar`, instance: "https://evil.example/c.ttl" },
      { forClass: `${NS.SCHEDULING}Calendar`, container: "https://evil.example/c/" },
      { forClass: `${NS.SCHEDULING}Calendar`, container: url("private/pkg/") },
      { forClass: `${NS.SCHEDULING}Calendar`, container: url("agent/memory/health/") },
      { forClass: `${NS.SCHEDULING}Calendar`, instance: url("agent/context/context.md") },
    ]);
    const { call } = await connect({ ...pod.port, read });
    expect((await call("calendar_list", LONDON)).calendars).toEqual(["Personal"]);
    const asked = read.mock.calls.map(([target]) => target);
    expect(asked.filter((target) => /evil|private\/pkg|agent\//.test(target))).toEqual([]);
  });

  it("withholds a document the owner registered as shared context", async () => {
    await seed.event(pod, "personal", "ctx", { name: "Secret context", start: "2026-12-23" });
    await register(pod, [
      {
        forClass: "https://jeswr.org/ns/agent#SharedContext",
        instance: url("calendar/personal/ctx.ttl"),
      },
    ]);
    const { call } = await connect(pod.port);
    expect(titles(await call("calendar_list", LONDON))).toEqual([]);
  });

  it("reports what could not be read, and a limit, instead of hiding them", async () => {
    for (let n = 0; n < 4; n++)
      await seed.event(pod, "personal", `e${n}`, { name: `Event ${n}`, start: "2026-12-23" });
    await pod.put("calendar/personal/broken.ttl", "this is not turtle");
    const { call } = await connect(pod.port);
    const result = await call("calendar_list", { limit: 3, ...LONDON });
    expect(result.events).toHaveLength(3);
    expect(result.truncated).toBe(true);
    expect(result.hint).toContain("1 more events are not shown");
    expect(result.hint).toContain("1 item could not be read");
  });

  it("says that days are in UTC when nobody named a zone", async () => {
    const { call } = await connect(pod.port);
    expect((await call("calendar_list")).hint).toContain("UTC");
    const own = await connect(pod.port, { timeZone: "Asia/Tokyo" });
    const result = await own.call("calendar_list");
    expect(result).toMatchObject({ from: "2026-12-24", timeZone: "Asia/Tokyo" });
    expect(result.hint).toBeUndefined();
  });

  it("does not spend long on a rule that never happens or began before calendars did", async () => {
    await seed.event(pod, "personal", "never", {
      name: "Never",
      start: "2020-01-01",
      recurrence: { frequency: "DAILY", byMonth: [2], byMonthDay: [30] },
    });
    await seed.event(pod, "personal", "ancient", {
      name: "Ancient",
      start: "0001-01-01",
      recurrence: { frequency: "DAILY" },
    });
    const { call } = await connect(pod.port);
    const started = performance.now();
    const result = await call("calendar_list", LONDON);
    expect(performance.now() - started).toBeLessThan(1500);
    expect(result.events).toEqual([]);
    expect(result.hint).toContain("1 item could not be read");
  });

  it.each([
    [{ from: "2026-02-30" }, /not a date/],
    [{ from: "2026-12-24", to: "2026-12-23" }, /before from/],
    [{ from: "2026-01-01", to: "2027-01-02" }, /366 days/],
    [{ from: "9999-01-01" }, /1900 and 2199/],
    [{ timeZone: "Mars/Olympus" }, /IANA/],
    [{ timeZone: "+01:00" }, /IANA/],
    [{ calendar: "Work" }, /The calendars are: "Personal"/],
  ])("explains what is wrong with %j", async (input, message) => {
    const { refuse } = await connect(pod.port);
    expect(await refuse("calendar_list", input)).toMatch(message);
  });
});

describe("calendar_add", () => {
  it("saves an event with the person's zone, in the folder the Calendar app lists", async () => {
    const { call } = await connect(pod.port);
    const { added, hint } = await call("calendar_add", {
      title: "Dentist",
      date: "tomorrow",
      startTime: "15:30",
      location: "High Street",
      ...LONDON,
    });
    expect(added).toMatchObject({ when: "Thu 24 Dec 2026, 15:30 to 16:30", calendar: "Personal" });
    expect(hint).toBeUndefined();
    expect(added.id).toMatch(/^calendar\/personal\/[\da-f-]{36}\.ttl$/);
    expect(await stored(added.id)).toMatchObject({
      name: "Dentist",
      start: at("2026-12-24T15:30:00Z"),
      timeZone: "Europe/London",
      inCalendar: `${url("calendar/personal.ttl")}#it`,
      uid: expect.stringMatching(/^[\da-f-]{36}$/),
    });
    expect(titles(await call("calendar_list", { from: "tomorrow", ...LONDON }))).toEqual([
      "Dentist",
    ]);
  });

  it("stores the last day the calendar way and reads it back inclusively", async () => {
    const { call } = await connect(pod.port);
    const { added } = await call("calendar_add", {
      title: "Holiday",
      date: "2027-07-03",
      endDate: "2027-07-10",
    });
    expect(added).toMatchObject({ start: "2027-07-03", end: "2027-07-10", allDay: true });
    expect(await stored(added.id)).toMatchObject({ start: "2027-07-03", end: "2027-07-11" });
  });

  it("repeats across a clock change and stops on the day given", async () => {
    const { call } = await connect(pod.port);
    await call("calendar_add", {
      title: "Run",
      date: "2027-03-27",
      startTime: "07:00",
      endTime: "07:45",
      repeat: "daily",
      repeatUntil: "2027-03-29",
      ...LONDON,
    });
    const { events } = await call("calendar_list", {
      from: "2027-03-01",
      to: "2027-04-30",
      ...LONDON,
    });
    expect(events.map((event: { start: string }) => event.start)).toEqual([
      "2027-03-27T07:00:00+00:00",
      "2027-03-28T07:00:00+01:00",
      "2027-03-29T07:00:00+01:00",
    ]);
    expect(events[0].repeats).toBe("every day until Mon 29 Mar 2027");
  });

  it("makes a Personal calendar when the pod has none", async () => {
    pod = await everydayPod();
    const { call } = await connect(pod.port);
    const result = await call("calendar_add", { title: "Party", date: "2027-01-05" });
    expect(result.hint).toContain('called "Personal" was created');
    expect(pod.paths()).toContain("calendar/personal.ttl");
    await call("calendar_add", { title: "Again", date: "2027-01-06" });
    expect((await call("calendar_list", LONDON)).calendars).toEqual(["Personal"]);
  });

  it("asks before adding to a calendar other people can see", async () => {
    await seed.calendar(pod, "family", "Family");
    await pod.share("calendar/family/", "https://bob.example/card#me");
    const { call, refuse } = await connect(pod.port);
    const event = { title: "Surprise", date: "2027-01-05", calendar: "family" };
    const before = pod.paths();
    expect(await refuse("calendar_add", event)).toMatch(
      /Other people can see the calendar "Family".*allowShared/,
    );
    expect(pod.paths()).toEqual(before);
    expect((await call("calendar_add", { ...event, allowShared: true })).added.calendar).toBe(
      "Family",
    );
  });

  it.each([
    [{ date: "2026-03-29", startTime: "01:30", ...LONDON }, /clocks go forward/],
    [{ date: "2027-01-05", startTime: "10:00" }, /Pass timeZone/],
    [{ date: "tomorrow" }, /Pass timeZone/],
    [{ date: "2027-01-05", startTime: "10:00", endTime: "09:00", ...LONDON }, /pass endDate/],
    [{ date: "2027-01-05", startTime: "10:00", endDate: "2027-01-06", ...LONDON }, /endTime/],
    [{ date: "2027-01-05", endTime: "09:00" }, /startTime/],
    [{ date: "2027-01-05", endDate: "2027-01-04" }, /before it starts/],
    [{ date: "2027-01-05", repeatUntil: "2027-01-06" }, /needs repeat/],
    [{ date: "2027-01-05", repeat: "daily", repeatUntil: "2027-01-04" }, /before the first day/],
    [{ date: "2027-01-05", calendar: "Work" }, /no calendar called "Work"/],
  ])("refuses %j without writing", async (input, message) => {
    const { refuse } = await connect(pod.port);
    const before = pod.paths();
    expect(await refuse("calendar_add", { title: "X", ...input })).toMatch(message);
    expect(pod.paths()).toEqual(before);
  });

  it("is switched off with the other writes on a read-only server", async () => {
    const { refuse } = await connect(pod.port, { readOnly: true });
    expect(await refuse("calendar_add", { title: "X", date: "2027-01-05" })).toMatch(/read-only/);
  });
});

describe("a pod too slow to read every event", () => {
  it("answers with the events it did read, and says that some are missing", async () => {
    // Every event used to be worked out only after the last one was read, so one slow file at
    // the time limit lost them all.
    vi.useRealTimers();
    for (const [id, name] of [
      ["a", "Dentist"],
      ["b", "Lunch"],
      ["slow", "Never read"],
    ] as const)
      await seed.event(pod, "personal", id, { name, start: "2026-12-24" });
    const port: PodPort = {
      ...pod.port,
      read: (target, options) =>
        target.endsWith("/slow.ttl") ? new Promise(() => {}) : pod.port.read(target, options),
    };
    configurePodSearchLimits(port, { maxTimeMs: 1000 });
    const { call } = await connect(port);
    const result = await call("calendar_list", { from: "2026-12-24", ...LONDON });
    expect(titles(result).sort()).toEqual(["Dentist", "Lunch"]);
    expect(result.truncated).toBe(true);
    expect(result.hint).toContain("Reading stopped at the time limit");
    expect(titles(await call("day_overview", { date: "2026-12-24", ...LONDON })).sort()).toEqual([
      "Dentist",
      "Lunch",
    ]);
  });
});
