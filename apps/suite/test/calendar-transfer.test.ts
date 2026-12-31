// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex GPT-6.1-Sol
import { expect, it, vi } from "vitest";
import { type CalendarEvent, calendarIO, importICal } from "../src/apps/calendar/lib/model";
import { discoverCalendars } from "../src/apps/calendar/state/repository";
import {
  existingUids,
  exportCalendar,
  importCalendar,
  importDocument,
  importEvents,
} from "../src/apps/calendar/state/transfer";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { buildDemoSeed, DEMO_ROOT, DEMO_WEBID } from "../src/lib/demo-pod/seed";

it("exports master events with RRULE without expanding them and surfaces read failure", async () => {
  const pod = createDemoPod({
    root: DEMO_ROOT,
    seed: await buildDemoSeed(Date.parse("2026-11-01T12:00Z")),
  });
  const account = { webId: DEMO_WEBID, storageUrl: DEMO_ROOT, fetch: pod.fetch };
  const calendar = (await discoverCalendars(account)).calendars.find((c) => c.title === "Work");
  if (!calendar) throw Error("Missing Work calendar");
  const text = await exportCalendar(account, calendar);
  expect(text).toContain("RRULE:FREQ=WEEKLY");
  const result = importICal(text);
  expect(result.events.length).toBeGreaterThan(0);
  expect(result.skipped).toBe(0);
  await expect(
    exportCalendar(
      { ...account, fetch: async () => new Response(null, { status: 403 }) },
      calendar,
    ),
  ).rejects.toThrow();
  // Non-event documents in a calendar container are ignored.
  await pod.fetch(new URL("other.ttl", calendar.container), {
    method: "PUT",
    body: "",
    headers: { "Content-Type": "text/turtle" },
  });
  expect(importICal(await exportCalendar(account, calendar)).events).toHaveLength(
    result.events.length,
  );
});
it("reads the same event files once across simultaneous views, never across permissions or refreshes", async () => {
  const pod = createDemoPod({
    root: DEMO_ROOT,
    seed: await buildDemoSeed(Date.parse("2026-11-01T12:00Z")),
  });
  const folder = `${DEMO_ROOT}calendar/work/`;
  const url = `${folder}stand-up.ttl`;
  const reads: string[] = [];
  const fetch: typeof globalThis.fetch = (input, init) => {
    reads.push(String(input));
    return pod.fetch(input, init);
  };
  const view = (day: string, limited = false, transport = fetch) =>
    calendarIO(transport, DEMO_ROOT).eventsInRange(
      folder,
      new Date(day),
      new Date(+new Date(day) + 86_400_000),
      "UTC",
      undefined,
      limited ? { maxEvents: 0 } : {},
    );
  const denied = vi.fn(async () => new Response(null, { status: 403 }));
  const [monday, tuesday, friday, limited] = await Promise.all([
    view("2026-11-02"),
    view("2026-11-03"),
    view("2026-11-06"),
    view("2026-11-06", true),
    expect(view("2026-11-02", false, denied)).rejects.toMatchObject({ status: 403 }),
  ]);
  expect(monday.find((e) => e.url === url)?.data.start).toEqual(new Date("2026-11-02T09:30Z"));
  expect(tuesday.some((e) => e.url === url)).toBe(false);
  expect(friday.find((e) => e.url === url)?.data.start).toEqual(new Date("2026-11-06T09:30Z"));
  expect(limited).toEqual([]);
  expect(denied).toHaveBeenCalledTimes(1);
  expect(reads.filter((asked) => asked === folder)).toHaveLength(2);
  expect(reads.filter((asked) => asked === url)).toHaveLength(1);
  await view("2026-11-02");
  expect(reads.filter((asked) => asked === url)).toHaveLength(2);
});
it("bounds concurrency, reports partial failures and progress, including an empty import", async () => {
  const events = Array.from({ length: 8 }, (_, i) => ({ name: `Event ${i}`, start: "2026-11-01" }));
  let active = 0,
    max = 0;
  const progress = vi.fn();
  const result = await importEvents(
    events,
    async (event) => {
      active++;
      max = Math.max(max, active);
      await Promise.resolve();
      active--;
      if (event.name === "Event 3") throw Error();
    },
    progress,
  );
  expect(max).toBe(3);
  expect(result).toEqual({ imported: 7, failed: ["Event 3"] });
  expect(progress).toHaveBeenLastCalledWith(8);
  expect(await importEvents([], async () => {}, progress)).toEqual({ imported: 0, failed: [] });
});

it("imports TZID series and single events, including New York during London's rollback", () => {
  const text = `BEGIN:VCALENDAR\nBEGIN:VEVENT\nUID:ny\nSUMMARY:New York weekly\nDTSTART;TZID=America/New_York:20261018T090000\nRRULE:FREQ=WEEKLY;COUNT=4\nEND:VEVENT\nBEGIN:VEVENT\nUID:single\nSUMMARY:New York one-off\nDTSTART;TZID=America/New_York:20261025T090000\nEND:VEVENT\nEND:VCALENDAR`;
  const parsed = importCalendar(text, "Europe/London");
  expect(parsed.events).toHaveLength(2);
  expect(parsed.events.map((event) => event.timeZone)).toEqual([
    "America/New_York",
    "America/New_York",
  ]);
  expect(parsed.events[1]?.name).toBe("New York one-off");
  expect(parsed.events[1]?.start).toEqual(new Date("2026-10-25T13:00:00Z"));
  expect(parsed.timeZones).toEqual(["America/New_York", "America/New_York"]);
  expect(parsed.skipped).toBe(0);
  expect(parsed.warnings).toEqual([]);
  expect(importCalendar("BEGIN:VCALENDAR\nEND:VCALENDAR", "Europe/London").events).toEqual([]);
  const utc = importCalendar(
    text
      .replaceAll(";TZID=America/New_York", "")
      .replaceAll("20261018T090000", "20261018T130000Z")
      .replaceAll("20261025T090000", "20261025T130000Z"),
    "Europe/London",
  );
  expect(utc.skipped).toBe(0);
  expect(utc.timeZones).toEqual([undefined, undefined]);
  expect(utc.events.every((event) => event.timeZone === undefined)).toBe(true);
});
it.each([
  "Unknown/Zone",
  "",
  "+01:00",
  "Europe/London\u0000",
])("skips an unsupported recurring TZID %j with a visible warning", (timeZone) => {
  const source = `BEGIN:VCALENDAR\nBEGIN:VEVENT\nUID:invalid\nSUMMARY:Unsupported zone\nDTSTART;TZID="${timeZone}":20260301T090000\nRRULE:FREQ=WEEKLY;COUNT=3\nEND:VEVENT\nEND:VCALENDAR`;
  const parsed = importCalendar(source, "Europe/London");
  expect(parsed.events).toEqual([]);
  expect(parsed.timeZones).toEqual([]);
  expect(parsed.skipped).toBe(1);
  expect(parsed.warnings).toEqual(["Invalid IANA time zone"]);
});

it("checks the chosen calendar beyond the open window, including pending saves, by UID", async () => {
  const pod = createDemoPod({
    root: DEMO_ROOT,
    seed: await buildDemoSeed(Date.parse("2026-11-01T12:00Z")),
  });
  const account = { webId: DEMO_WEBID, storageUrl: DEMO_ROOT, fetch: pod.fetch };
  const { calendars } = await discoverCalendars(account);
  const work = calendars.find((c) => c.title === "Work");
  const personal = calendars.find((c) => c.title === "Personal");
  if (!work || !personal) throw Error("Missing sample calendars");
  const io = calendarIO(pod.fetch, DEMO_ROOT);
  const data = { name: "My new title", start: "1990-01-01" };
  const existing = new URL("original.ttl", work.container).href;
  await io.saveEvent(existing, { ...data, uid: "one" }, { create: true });
  const old = new URL("old.ttl", work.container).href;
  await io.saveEvent(old, data, { create: true });
  const uid = "https://sam.example/events/party/index.ttl#it";
  const url = importDocument(work, uid);
  expect(url).toMatch(/^https:\/\/alice.demo.pod\/calendar\/work\/import-[a-f0-9]{64}\.ttl$/);
  expect(importDocument(personal, uid)).not.toBe(url);
  const pending = new URL("waiting.ttl", work.container).href;
  const known = await existingUids(account, work, [
    { kind: "create", url, data: { ...data, uid } },
    { kind: "update", url: pending, etag: '"v2"', data },
    { kind: "delete", url: old, etag: '"v1"' },
    { kind: "create", url: importDocument(personal, "other"), data: { ...data, uid: "other" } },
  ]);
  for (const key of ["one", old, uid, pending]) expect(known.has(key)).toBe(true);
  expect(known.has("other")).toBe(false);
  expect((await existingUids(account, personal, [])).has("one")).toBe(false);
  const save = vi.fn(async (item: CalendarEvent) => {
    if (item.uid === "refused") throw Object.assign(new Error(), { status: 403 });
  });
  const done = vi.fn();
  expect(
    await importEvents(
      ["one", uid, "two", "two", "refused"].map((uid) => ({ ...data, uid })),
      save,
      done,
      known,
    ),
  ).toEqual({ imported: 1, duplicates: 3, failed: ["My new title"], refused: true });
  expect(save).toHaveBeenCalledTimes(2);
  expect(done).toHaveBeenLastCalledWith(5);
  expect((await io.loadEvent(existing))?.data.name).toBe("My new title");
});

it("keeps UTC rules on UTC while floating, named and whole-day rules keep their own clocks", async () => {
  const data = importCalendar(
    [
      "BEGIN:VCALENDAR",
      ...[
        "DTSTART:20260301T090000Z",
        "DTSTART:20260301T090000",
        "DTSTART;TZID=Asia/Tokyo:20260301T090000",
        "DTSTART;VALUE=DATE:20260301",
      ].map(
        (start, i) => `BEGIN:VEVENT\nUID:${i}\nSUMMARY:Six\n${start}\nRRULE:FREQ=DAILY\nEND:VEVENT`,
      ),
      "END:VCALENDAR",
    ].join("\n"),
    "Europe/London",
  );
  const zones: (string | undefined)[] = [];
  const result = await importEvents(
    data.events,
    async (event) => {
      zones.push(event.timeZone);
    },
    () => {},
  );
  expect(result.imported).toEqual(4);
  expect(zones).toEqual(["UTC", "Europe/London", "Asia/Tokyo", undefined]);
});
