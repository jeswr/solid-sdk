// AUTHORED-BY Claude Opus 5.6
import {
  ADAPTERS,
  ALL_ADAPTERS,
  type FileImportAdapter,
  fileAdapterById,
  type IntegrationAdapter,
} from "@jeswr/pod-connectors";
import {
  demoImport,
  fileImport,
  type MemoryPod,
  memoryFile,
  TEST_POD_ROOT,
  TEST_WEBID,
} from "@jeswr/pod-connectors/testing";
import { beforeAll, describe, expect, it } from "vitest";
import {
  discoverImports,
  importedEvent,
  importedTitle,
  isImportFolder,
} from "../src/apps/calendar/state/imported";
import {
  type CalendarAccount,
  discoverCalendars,
  loadRange,
} from "../src/apps/calendar/state/repository";
import { loadSelection } from "../src/apps/calendar/state/selection";
import type { CalendarInfo } from "../src/apps/calendar/state/view";
import { encodeRef } from "../src/lib/refs";

const google = `${TEST_POD_ROOT}integrations/google-calendar/calendar/`;
const takeout = `${TEST_POD_ROOT}integrations/google-takeout/calendar/`;
const JUNE = [new Date("2026-06-01T00:00Z"), new Date("2026-06-30T00:00Z"), "UTC"] as const;
let pod: MemoryPod;
let account: CalendarAccount;
beforeAll(async () => {
  const adapter = [...ADAPTERS, ...ALL_ADAPTERS].find(
    ({ metadata }) => metadata.id === "google-calendar",
  ) as IntegrationAdapter;
  // What the connectors write, not a copy of it: a change to their layout fails here.
  ({ pod } = await demoImport(adapter));
  await fileImport(
    fileAdapterById("google-takeout") as FileImportAdapter,
    memoryFile(
      "MyActivity.json",
      JSON.stringify([
        { header: "Google Calendar", title: "Viewed your week", time: "2026-06-12T09:00:00Z" },
      ]),
      "application/json",
    ),
    { pod },
  );
  account = { webId: TEST_WEBID, storageUrl: TEST_POD_ROOT, fetch: pod.fetch };
});
const failing = (status: number, match = ""): CalendarAccount => ({
  ...account,
  fetch: async (input, init) =>
    String(input).includes(match) ? new Response(null, { status }) : pod.fetch(input, init),
});
const imports = async () =>
  discoverImports(account, (await discoverCalendars(account)).importFolders);

describe("calendars imported from Google", () => {
  it("lists them apart from the person's own, without the activity log", async () => {
    const { calendars, importFolders } = await discoverCalendars(account);
    expect(calendars).toEqual([]);
    expect([...importFolders].sort()).toEqual([google, takeout]);
    expect(await imports()).toEqual({
      imported: [
        expect.objectContaining({
          url: `${google}events.ttl`,
          title: "Google Calendar",
          imported: true,
        }),
      ],
      warnings: [],
    });
  });
  it("shows every event of the document, a series without the days taken out of it", async () => {
    const { imported } = await imports();
    const { events, warnings } = await loadRange(account, imported, ...JUNE);
    expect(warnings).toEqual([]);
    expect(events.slice(0, 5).map(({ data }) => [data.name, data.start])).toEqual([
      ["Team standup", new Date("2026-06-11T08:00Z")],
      ["Dentist", new Date("2026-06-12T13:30Z")],
      ["Public holiday", "2026-06-15"],
      ["Team standup", new Date("2026-06-15T08:00Z")],
      ["Team standup", new Date("2026-06-16T08:00Z")],
    ]);
    expect(new Set(events.map(({ id }) => id)).size).toBe(events.length);
    expect(events.every(({ calendar }) => calendar === imported[0])).toBe(true);
  });
  it("opens one event, or one repeat of it, from its address", async () => {
    const { imported } = await imports();
    const { events } = await loadRange(account, imported, ...JUNE);
    const [first, dentist] = events;
    const open = (url: string, at: string | null = null, from = account) =>
      loadSelection(from, imported, encodeRef(url), at, "UTC");
    expect(await open(dentist?.url as string)).toEqual(dentist);
    expect(await open(first?.url as string, "2026-06-11T08:00:00.000Z")).toEqual(first);
    expect(await open(first?.url as string, "2026-06-12T08:00:00.000Z")).toBeUndefined();
    expect(await open(`${google}events.ttl#event-gone`)).toBeUndefined();
    expect(await open(first?.url as string, null, failing(404))).toBeUndefined();
    expect(await open(first?.url as string, null, failing(410))).toBeUndefined();
    await expect(open(first?.url as string, null, failing(500))).rejects.toThrow();
    await expect(open(`${takeout}other.ttl#event-1`)).rejects.toThrow("outside your calendars");
  });
  it("says once that some events can't be read, and shows the others", async () => {
    const event = (id: string, start: string) =>
      `<#${id}> a <https://schema.org/Event>; <https://schema.org/name> "${id}"; <https://schema.org/startDate> "${start}"^^<http://www.w3.org/2001/XMLSchema#dateTime>; <https://schema.org/endDate> "2026-06-10T10:00:00Z"^^<http://www.w3.org/2001/XMLSchema#dateTime>.`;
    const calendar = { ...(await imports()).imported[0] } as CalendarInfo;
    const body = `${event("good", "2026-06-10T09:00:00Z")} ${event("bad", "2026-06-11T09:00:00Z")} ${event("worse", "2026-06-12T09:00:00Z")} <#undated> a <https://schema.org/Event>. <#other> a <https://schema.org/Person>.`;
    const mixed: CalendarAccount = {
      ...account,
      fetch: async () => new Response(body, { headers: { "Content-Type": "text/turtle" } }),
    };
    const { events, warnings } = await loadRange(mixed, [calendar], ...JUNE);
    expect(events.map(({ data }) => data.name)).toEqual(["good"]);
    expect(events[0]?.etag).toBeNull();
    expect(new Set(warnings.map(({ title }) => title))).toEqual(
      new Set(["Some events in Google Calendar could not be read"]),
    );
    expect(await importedEvent(mixed, calendar, `${calendar.url}#undated`)).toBeUndefined();
  });
  it("takes a folder that is gone as no import, and names any other failure", async () => {
    expect(await discoverImports(failing(404), [google])).toEqual({ imported: [], warnings: [] });
    expect(await discoverImports(failing(500), [google])).toEqual({
      imported: [],
      warnings: [
        expect.objectContaining({
          calendarUrl: google,
          title: "Events imported from Google could not be loaded",
        }),
      ],
    });
  });
  it("orders a Takeout's calendars by name", async () => {
    const listing: CalendarAccount = {
      ...account,
      fetch: async (input) =>
        new Response(
          `<> a <http://www.w3.org/ns/ldp#Container>; <http://www.w3.org/ns/ldp#contains> <Work.ics.ttl>, <Family_1a2b~40group.calendar.google.com.ics.ttl>, <notes.txt>.`,
          { headers: { "Content-Type": "text/turtle" }, status: input ? 200 : 500 },
        ),
    };
    const folders = [`${takeout}takeout/b/`, `${takeout}takeout/a/`];
    const { imported } = await discoverImports(listing, folders);
    expect(imported.map(({ title, url }) => [title, url.includes("/a/")])).toEqual([
      ["Family", true],
      ["Family", false],
      ["Work", true],
      ["Work", false],
    ]);
  });
  it.each([
    [`${google}events.ttl`, "Google Calendar"],
    [`${takeout}takeout/Calendar/me~40example.org.ics.ttl`, "me@example.org"],
    [`${takeout}takeout/Calendar/Bin~20days.ics.ttl`, "Bin days"],
    [`${takeout}takeout/Calendar/Trips_c9f~40group.calendar.google.com.ics.ttl`, "Trips"],
    [`${takeout}takeout/Calendar/100~.ics.ttl`, "100~"],
    [`${takeout}takeout/Calendar/.ics.ttl`, "Google Calendar"],
  ])("names %s", (url, title) => {
    expect(importedTitle(url)).toBe(title);
  });
  it("takes only folders inside the imports folder of the person's own storage", () => {
    expect(isImportFolder(TEST_POD_ROOT, google)).toBe(true);
    for (const folder of [
      `${TEST_POD_ROOT}calendar/work/`,
      `${TEST_POD_ROOT}integrations/`,
      `${TEST_POD_ROOT}integrations/../calendar/`,
      "https://evil.example/integrations/google-calendar/calendar/",
    ])
      expect(isImportFolder(TEST_POD_ROOT, folder)).toBe(false);
  });
});
