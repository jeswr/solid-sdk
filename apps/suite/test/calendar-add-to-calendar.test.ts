// AUTHORED-BY Claude Opus 5.6
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { calendarIO, importICal } from "../src/apps/calendar/lib/model";
import {
  addEntries,
  addedHref,
  type CalendarEntry,
  entriesICal,
  entryDocumentName,
  entryEvent,
  isEntryDocument,
  removeAdded,
  removeEntry,
  resultMessage,
} from "../src/apps/calendar/state/add-to-calendar";
import { applySeriesPlan } from "../src/apps/calendar/state/editing";
import { discoverCalendars } from "../src/apps/calendar/state/repository";
import type { CalendarInfo } from "../src/apps/calendar/state/view";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { buildDemoSeed, DEMO_ROOT, DEMO_WEBID } from "../src/lib/demo-pod/seed";
import type { PodSession } from "../src/lib/session/pod-session";
import { act, click, h, mount } from "./drive-ui-dom";

vi.mock("next/link", () => ({
  default: ({ children, ...props }: Record<string, unknown>) => h("a", props, children as string),
}));

// After the DOM harness: the popover picks its effects when it loads.
import { AddToCalendar } from "../src/apps/calendar/components/add-to-calendar";

const NOW = Date.UTC(2026, 10, 1, 12);
const flight: CalendarEntry = {
  source: "https://alice.demo.pod/trips/lisbon.ttl#flight",
  name: "Flight to Lisbon",
  start: new Date("2027-01-08T09:30:00.250Z"),
  end: new Date("2027-01-08T12:15:00Z"),
  location: "Terminal 2",
};
const stay: CalendarEntry = {
  source: "https://alice.demo.pod/trips/lisbon.ttl#stay",
  name: "Flat in Lisbon",
  start: "2027-01-08",
  end: "2027-01-11",
};
let session: PodSession;
let calendars: CalendarInfo[];
let personal: CalendarInfo;
let work: CalendarInfo;
beforeEach(async () => {
  localStorage.clear();
  const pod = createDemoPod({ root: DEMO_ROOT, seed: await buildDemoSeed(NOW), now: () => NOW });
  session = {
    mode: "demo",
    webId: DEMO_WEBID,
    displayName: "Alice",
    storageUrl: DEMO_ROOT,
    fetch: pod.fetch,
    subscribe: () => () => {},
    reset: vi.fn(),
  };
  ({ calendars } = await discoverCalendars(session));
  personal = calendars.find((c) => c.title === "Personal") as CalendarInfo;
  work = calendars.find((c) => c.title === "Work") as CalendarInfo;
});
const io = () => calendarIO(session.fetch, session.storageUrl);
const documentsOf = async (calendar: CalendarInfo) =>
  (await io().listResources(calendar.container)).filter(isEntryDocument);

it("turns an entry into an event with an exclusive end and whole seconds", () => {
  expect(entryEvent(stay)).toMatchObject({ start: "2027-01-08", end: "2027-01-12" });
  expect(entryEvent({ ...stay, end: undefined })).toMatchObject({ end: "2027-01-09" });
  expect(entryEvent({ ...stay, end: "2027-01-01" })).toMatchObject({ end: "2027-01-09" });
  expect(entryEvent({ ...stay, end: new Date("2027-01-10T12:00:00Z") })).toMatchObject({
    end: "2027-01-11",
  });
  expect(entryEvent(flight)).toMatchObject({
    start: new Date("2027-01-08T09:30:00Z"),
    end: new Date("2027-01-08T12:15:00Z"),
    uid: flight.source,
  });
  // Without a usable end a timed entry lasts an hour; a day as its end means all of that day.
  for (const end of [undefined, new Date("2027-01-08T09:00:00Z")])
    expect(entryEvent({ ...flight, end })).toMatchObject({ end: new Date("2027-01-08T10:30:00Z") });
  expect(entryEvent({ ...flight, end: "2027-01-08" })).toMatchObject({
    end: new Date("2027-01-09T00:00:00Z"),
  });
  expect(entryEvent({ ...stay, name: "  ", location: " " })).toMatchObject({
    name: "Untitled event",
    location: undefined,
  });
});

it("adds once, then updates the same event and keeps the person's reminders", async () => {
  const first = await addEntries(session, calendars, personal, [flight, stay]);
  expect(first.entries.map((entry) => entry.outcome)).toEqual(["added", "added"]);
  expect(resultMessage(first)).toBe("2 events added to Personal");
  const url = first.entries[0]?.url as string;
  expect(url).toBe(new URL(entryDocumentName(flight.source), personal.container).href);
  const again = await addEntries(session, calendars, work, [flight]);
  expect(again.entries).toMatchObject([{ url, outcome: "unchanged", calendar: personal }]);
  expect(resultMessage(again)).toBe("Already in Personal");
  expect(resultMessage(await addEntries(session, calendars, work, [flight, stay]))).toBe(
    "2 events already in Personal",
  );

  const stored = await io().loadEvent(url);
  await io().saveEvent(
    url,
    {
      ...(stored?.data as never as ReturnType<typeof entryEvent>),
      reminders: [{ triggerOffset: "-PT1H" }],
    },
    { etag: stored?.etag as string },
  );
  const later = { ...flight, start: new Date("2027-01-08T10:30:00Z"), location: "" };
  const updated = await addEntries(session, calendars, work, [later]);
  expect(resultMessage(updated)).toBe("Updated in Personal");
  expect((await io().loadEvent(url))?.data).toMatchObject({
    start: later.start,
    location: undefined,
    inCalendar: `${personal.url}#it`,
    reminders: [{ triggerOffset: "-PT1H" }],
  });
  expect(
    resultMessage(
      await addEntries(session, calendars, work, [
        flight,
        { ...stay, name: "Flat in Lisbon, top floor" },
      ]),
    ),
  ).toBe("2 events updated in Personal");
  expect(await documentsOf(personal)).toHaveLength(2);
  expect(await documentsOf(work)).toHaveLength(0);
});

it("finds an entry again after it was moved to another calendar", async () => {
  const added = await addEntries(session, calendars, personal, [flight]);
  const source = await io().loadEvent(added.entries[0]?.url as string);
  if (!source) throw new Error("missing");
  const create = vi.fn((url: string, data: ReturnType<typeof entryEvent>) =>
    io().saveEvent(url, data, { create: true }),
  );
  await applySeriesPlan({
    plan: { original: { ...source.data, inCalendar: `${work.url}#it` } },
    source,
    mode: "all",
    target: work,
    mutations: {
      resolve: async (url, etag) => etag ?? ((await io().loadEvent(url))?.etag as string),
      create: async (url, data) => void (await create(url, data)),
      update: async () => {},
      delete: (url, etag) => io().removeEvent(url, etag),
    },
    replacement: { current: undefined },
  });
  expect(await documentsOf(personal)).toHaveLength(0);
  expect(await addEntries(session, calendars, personal, [flight])).toMatchObject({
    entries: [{ outcome: "unchanged", calendar: work }],
  });
});

it("reports what failed, and undo removes only what was added", async () => {
  const refused: PodSession = {
    ...session,
    fetch: async (input, init) =>
      init?.method === "PUT" && String(input).includes(entryDocumentName(stay.source))
        ? new Response(null, { status: 507 })
        : session.fetch(input, init),
  };
  const result = await addEntries(refused, calendars, personal, [stay, flight]);
  expect(result).toMatchObject({ failed: [stay.name], entries: [{ outcome: "added" }] });
  const again = await addEntries(session, calendars, personal, [flight]);
  await removeAdded(session, again.entries);
  expect(await documentsOf(personal)).toHaveLength(1);
  await removeAdded(session, result.entries);
  expect(await documentsOf(personal)).toHaveLength(0);
  // Undoing twice is harmless; a refusal is not hidden.
  await removeAdded(session, result.entries);
  await expect(
    removeAdded(
      { ...session, fetch: async () => new Response(null, { status: 403 }) },
      result.entries,
    ),
  ).rejects.toThrow();
});

it("treats a missing events folder as empty, and any other refusal as a failure", async () => {
  const empty = { ...work, container: `${DEMO_ROOT}calendar/none-yet/` };
  expect(await addEntries(session, [empty, personal], personal, [flight])).toMatchObject({
    failed: [],
  });
  await expect(
    addEntries(
      { ...session, fetch: async () => new Response(null, { status: 500 }) },
      calendars,
      personal,
      [flight],
    ),
  ).rejects.toThrow();
});

it("refuses to write over an earlier document that is no longer an event", async () => {
  const added = await addEntries(session, calendars, personal, [flight]);
  await session.fetch(added.entries[0]?.url as string, {
    method: "PUT",
    headers: { "Content-Type": "text/turtle" },
    body: "",
  });
  expect(await addEntries(session, calendars, personal, [flight])).toMatchObject({
    failed: [flight.name],
  });
  await removeAdded(session, added.entries);
  expect(await documentsOf(personal)).toHaveLength(1);
});

it("links to the earliest entry and writes a calendar file others can read", async () => {
  const { entries } = await addEntries(session, calendars, personal, [
    { ...flight, start: new Date("2027-01-11T09:00:00Z"), end: undefined },
    stay,
  ]);
  expect(addedHref(entries)).toMatch(/^\/calendar\/week\?d=2027-01-08&event=/);
  expect(addedHref([...entries].reverse())).toBe(addedHref(entries));
  expect(addedHref([])).toBe("/calendar");
  const read = importICal(entriesICal([flight, stay], new Date(NOW)));
  expect(read.events.map((event) => event.name)).toEqual([flight.name, stay.name]);
  expect(read.events[0]?.uid).toBe(flight.source);
  expect(entriesICal([stay])).toContain("DTSTAMP:");
});

const settle = () => act(async () => void (await new Promise((r) => setTimeout(r, 80))));
const button = (name: string) =>
  [...document.querySelectorAll<HTMLElement>("button")].find(
    (b) => b.textContent === name,
  ) as HTMLElement;
const panel = () => document.querySelector<HTMLElement>(".cal-add") as HTMLElement;
afterEach(() => vi.restoreAllMocks());

it("asks which calendar, adds, links to the event and can undo", async () => {
  localStorage.setItem(`suite:calendar:last:${DEMO_WEBID}`, work.url);
  const mounted = await mount(h(AddToCalendar, { session, entries: [flight] }));
  await click(button("Add to calendar"));
  await settle();
  expect(
    [...panel().querySelectorAll("label")].find((l) => l.querySelector("input")?.checked)
      ?.textContent,
  ).toBe("Work");
  await click(button("Add event"));
  await settle();
  expect(panel().textContent).toContain("Added to Work");
  expect(panel().querySelector("a")?.getAttribute("href")).toMatch(/d=2027-01-08&event=/);
  expect(await documentsOf(work)).toHaveLength(1);
  await click(button("Undo"));
  await settle();
  expect(panel().textContent).toContain("Removed from your calendar");
  expect(await documentsOf(work)).toHaveLength(0);
  await mounted.unmount?.();
});

it("creates a private calendar for someone who has none, and offers a retry when offline", async () => {
  const pod = createDemoPod({
    root: DEMO_ROOT,
    seed: (await buildDemoSeed(NOW)).filter((file) => !file.path.startsWith("calendar/")),
    now: () => NOW,
  });
  let offline = true;
  const bare = {
    ...session,
    fetch: ((input, init) =>
      offline ? Promise.reject(new TypeError("offline")) : pod.fetch(input, init)) as typeof fetch,
  };
  await mount(h(AddToCalendar, { session: bare, entries: [flight, stay], label: "Add trip" }));
  await click(button("Add trip"));
  await settle();
  expect(panel().textContent).toContain("Couldn't reach your calendar");
  offline = false;
  await click(button("Try again"));
  await settle();
  await click(button("Create one and add 2 events"));
  await settle();
  await settle();
  expect(panel().textContent).toContain("2 events added to Personal");
});

// AUTHORED-BY GPT-6.3 Astra
it("never replaces a changed entry of unknown origin, even on Add or a stale Undo", async () => {
  const from = { ...flight, was: null };
  const added = await addEntries(session, calendars, personal, [from]);
  const url = added.entries[0]?.url as string;
  const item = await io().loadEvent(url);
  if (!item) throw new Error("No event");
  await io().saveEvent(url, { ...item.data, name: "My own name" }, { etag: item.etag as string });
  const again = await addEntries(session, calendars, work, [from]);
  expect(again.entries[0]?.outcome).toBe("unchanged");
  await expect(removeAdded(session, added.entries)).rejects.toThrow();
  expect((await io().loadEvent(url))?.data.name).toBe("My own name");
});

it("will not trust a matching file name if the entry now belongs to something else", async () => {
  const added = await addEntries(session, calendars, personal, [flight]);
  const url = added.entries[0]?.url as string;
  const item = await io().loadEvent(url);
  if (!item) throw new Error("No event");
  await io().saveEvent(url, { ...item.data, uid: "mine" }, { etag: item.etag as string });
  expect(
    (await addEntries(session, calendars, work, [{ ...flight, was: flight, name: "Other" }]))
      .failed,
  ).toEqual(["Other"]);
  expect((await io().loadEvent(url))?.data.uid).toBe("mine");
});

it("requires a version for removal and checks it again after the person agrees", async () => {
  const added = await addEntries(session, calendars, personal, [flight]);
  const url = added.entries[0]?.url as string;
  const noVersion = {
    ...session,
    fetch: async (...args: Parameters<typeof fetch>) => {
      const response = await session.fetch(...args);
      if (String(args[0]) === url) response.headers.delete("etag");
      return response;
    },
  };
  await expect(removeEntry(noVersion, calendars, flight, flight)).rejects.toThrow(/version/);
  const decision = await removeEntry(session, calendars, flight, undefined);
  if (decision === "none" || !("changed" in decision)) throw new Error("Expected a decision");
  await expect(
    removeEntry(session, calendars, flight, flight, { ...decision.changed, url: work.url }),
  ).rejects.toMatchObject({ status: 412 });
  expect((await io().loadEvent(url))?.data.name).toBe(flight.name);
});

it("even a matching version never lets a single entry's removal take out a series", async () => {
  const { entries } = await addEntries(session, calendars, personal, [flight]);
  const url = entries[0]?.url as string;
  const item = await io().loadEvent(url);
  if (!item) throw new Error("Missing flight");
  const recurrence = { frequency: "WEEKLY" as const, count: 5 };
  const etag = await io().saveEvent(
    url,
    { ...item.data, recurrence },
    { etag: item.etag as string },
  );
  const result = await removeEntry(session, calendars, flight, flight, { url, etag });
  expect(result).toMatchObject({ series: { url, name: flight.name } });
  expect((await io().loadEvent(url))?.data.recurrence).toMatchObject(recurrence);
});

it("checks the created version immediately on pods that only return it on a read", async () => {
  let refuse = false;
  const noVersion = {
    ...session,
    fetch: async (...args: Parameters<typeof fetch>) => {
      const response = await session.fetch(...args);
      if (isEntryDocument(String(args[0]))) {
        if (args[1]?.method === "PUT") response.headers.delete("etag");
        else if (refuse) return new Response(null, { status: 403 });
      }
      return response;
    },
  };
  const added = await addEntries(noVersion, calendars, personal, [flight]);
  expect(added.entries[0]?.etag).toBeTruthy();
  await removeAdded(session, added.entries);
  expect(await documentsOf(personal)).toHaveLength(0);
  refuse = true;
  const other = await addEntries(noVersion, calendars, personal, [flight]);
  expect(other.entries[0]?.etag).toBeNull();
  await expect(removeAdded(session, other.entries)).rejects.toMatchObject({ status: 412 });
  expect(await documentsOf(personal)).toHaveLength(1);
});
