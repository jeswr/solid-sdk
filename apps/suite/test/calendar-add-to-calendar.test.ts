// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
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
  updateSchedule,
  usualCalendar,
} from "../src/apps/calendar/state/add-to-calendar";
import { applySeriesPlan } from "../src/apps/calendar/state/editing";
import { discoverCalendars } from "../src/apps/calendar/state/repository";
import { loadSelection } from "../src/apps/calendar/state/selection";
import type { CalendarInfo } from "../src/apps/calendar/state/view";
import { ticketEntry } from "../src/apps/wallet/lib/calendar-entry";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { buildDemoSeed, DEMO_ROOT, DEMO_WEBID } from "../src/lib/demo-pod/seed";
import { purgeDeviceKeys } from "../src/lib/session/device-storage";
import { closeOpenCopies } from "../src/lib/session/open-copies";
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

const choir = {
  source: "https://host.example/events/choir/index.ttl#it",
  name: "Choir",
  start: new Date("2027-01-08T09:00Z"),
  timeZone: "UTC",
  repeats: "FREQ=WEEKLY;COUNT=4",
};
const longer = { ...choir, start: new Date("2027-01-08T11:00Z"), repeats: "FREQ=WEEKLY;COUNT=8" };
const selected = (href: string) => {
  const query = new URL(href, "https://suite.example").searchParams;
  return loadSelection(session, calendars, query.get("event") as string, query.get("at"), "UTC");
};

it("keeps flagging a changed series after sign-out and links to the saved meeting", async () => {
  const original = await addEntries(session, calendars, personal, [choir]);
  purgeDeviceKeys({ ...session, id: "alice", kind: "demo" });
  expect(Object.keys(localStorage)).toEqual([]);
  for (const offer of [longer, longer, { ...choir, repeats: longer.repeats }]) {
    const result = await addEntries(session, calendars, work, [offer]);
    expect(resultMessage(result)).toContain("different schedule");
    expect(Object.keys(localStorage)).toEqual([]);
    const href = addedHref(result.entries, new Date("2027-01-15T11:00Z"));
    expect((await selected(href))?.data.start).toEqual(new Date("2027-01-15T09:00Z"));
    const beyond = addedHref(result.entries, new Date("2027-02-26T11:00Z"));
    expect((await selected(beyond))?.data.start).toEqual(choir.start);
  }
  expect((await io().loadEvent(original.entries[0]?.url as string))?.data.recurrence?.count).toBe(
    4,
  );
  expect(await documentsOf(work)).toEqual([]);
});

it("treats damaged schedule history as unknown and offers the change again", async () => {
  await addEntries(session, calendars, personal, [choir]);
  const key = Object.keys(localStorage)[0] as string;
  for (const damaged of [
    "broken",
    JSON.stringify([[entryDocumentName(choir.source), { start: "?", end: "?" }]]),
  ]) {
    localStorage.setItem(key, damaged);
    const result = await addEntries(session, calendars, personal, [longer]);
    expect(resultMessage(result)).toContain("different schedule");
    expect(localStorage.getItem(key)).toBe(damaged);
  }
});

it("refuses schedule updates without a strong version, after deletion and on a failed save", async () => {
  const added = (await addEntries(session, calendars, personal, [choir])).entries[0];
  if (!added) throw new Error("Missing choir");
  await expect(updateSchedule(session, added)).rejects.toThrow("changed in Calendar");
  localStorage.clear();
  const pending = (await addEntries(session, calendars, work, [longer])).entries[0];
  if (!pending?.different?.review) throw new Error("Expected different dates");
  for (const version of [null, 'W/"1"', "*"]) {
    const item = {
      ...pending,
      different: { ...pending.different, review: { ...pending.different.review, version } },
    };
    await expect(updateSchedule(session, item)).rejects.toThrow("can't verify");
  }
  const unavailable = { ...session, fetch: async () => new Response(null, { status: 503 }) };
  await expect(updateSchedule(unavailable, pending)).rejects.toMatchObject({ status: 503 });
  expect((await io().loadEvent(added.url))?.data.start).toEqual(choir.start);
  expect(await removeEntry(session, calendars, choir, choir)).toHaveProperty("removed");
  await expect(updateSchedule(session, pending)).rejects.toThrow("changed in Calendar");
  expect(await documentsOf(personal)).toEqual([]);
  expect(Object.keys(localStorage)).toEqual([]);
});

it("opens the saved single event when the new offer starts repeating", async () => {
  await addEntries(session, calendars, personal, [{ ...choir, repeats: undefined }]);
  localStorage.clear();
  const result = await addEntries(session, calendars, work, [longer]);
  const href = addedHref(result.entries, new Date("2027-01-15T11:00Z"));
  expect(href).not.toContain("&at=");
  expect((await selected(href))?.data.start).toEqual(choir.start);
});
it("opens the saved event if finding the day would exceed Calendar's expansion limit", async () => {
  const saved = { ...choir, repeats: "FREQ=DAILY;COUNT=26000" };
  await addEntries(session, calendars, personal, [saved]);
  localStorage.clear();
  const result = await addEntries(session, calendars, work, [longer]);
  const href = addedHref(result.entries, new Date("2100-01-15T11:00Z"));
  expect(href).not.toContain("&at=");
  expect((await selected(href))?.data.start).toEqual(choir.start);
});

it("opens the person's chosen time when their own schedule has been kept", async () => {
  const original = await addEntries(session, calendars, personal, [choir]);
  const url = original.entries[0]?.url as string;
  const stored = await io().loadEvent(url);
  if (!stored) throw new Error("Missing choir");
  await io().saveEvent(
    url,
    {
      ...stored.data,
      start: new Date("2027-01-08T10:00Z"),
      end: new Date("2027-01-08T11:00Z"),
    },
    { etag: stored.etag as string },
  );
  const kept = await addEntries(session, calendars, work, [{ ...longer, was: choir }]);
  expect(kept.entries[0]?.outcome).toBe("unchanged");
  const href = addedHref(kept.entries, new Date("2027-01-15T11:00Z"));
  expect((await selected(href))?.data.start).toEqual(new Date("2027-01-15T10:00Z"));
});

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

it("keeps personal changes through repeated manual adds, even across calendars and sessions", async () => {
  const original = { ...flight, description: "Booking notes" };
  const first = await addEntries(session, calendars, personal, [original]);
  const url = first.entries[0]?.url as string;
  const stored = await io().loadEvent(url);
  if (!stored) throw new Error("Missing event");
  const mine = {
    ...stored.data,
    name: "Leave home for the airport",
    start: new Date("2027-01-08T06:30:00Z"),
    location: undefined,
    reminders: [{ triggerOffset: "-PT1H" }],
  };
  await io().saveEvent(url, mine, { etag: stored.etag as string });
  const later = {
    ...flight,
    name: "New flight",
    location: "Terminal 3",
    description: "Check in at gate 9",
    end: new Date("2027-01-08T13:15:00Z"),
  };
  const updated = await addEntries({ ...session }, calendars, work, [later]);
  expect(updated.entries).toMatchObject([
    { outcome: "updated", start: mine.start, calendar: personal },
  ]);
  expect((await io().loadEvent(url))?.data).toMatchObject({
    ...mine,
    description: later.description,
  });
  expect((await addEntries(session, calendars, work, [later])).entries).toMatchObject([
    { outcome: "unchanged", start: mine.start },
  ]);
  expect(await documentsOf(work)).toHaveLength(0);
  // No travel details or source addresses in the device record.
  for (const text of [flight.name, later.description, flight.source, mine.name])
    expect(JSON.stringify(localStorage)).not.toContain(text);
});

it("treats every difference as personal without a reliable record, but honours an explicit previous entry", async () => {
  const first = await addEntries(session, calendars, personal, [stay]);
  const url = first.entries[0]?.url as string;
  const later = { ...stay, name: "Revised", start: "2027-01-10" };
  const other = { ...session, webId: "https://another.example/#me" };
  expect((await addEntries(other, calendars, personal, [later])).entries[0]?.outcome).toBe(
    "unchanged",
  );
  localStorage.clear();
  expect((await addEntries(session, calendars, personal, [later])).entries[0]?.outcome).toBe(
    "unchanged",
  );
  expect((await io().loadEvent(url))?.data.name).toBe(stay.name);
  const [key] = Object.keys(localStorage);
  localStorage.setItem(key as string, "broken");
  expect((await addEntries(session, calendars, personal, [later])).entries[0]?.outcome).toBe(
    "unchanged",
  );
  const set = vi.spyOn(Object.getPrototypeOf(localStorage), "setItem").mockImplementation(() => {
    throw new Error("No space");
  });
  const synced = await addEntries(session, calendars, undefined, [{ ...later, was: stay }]);
  expect(synced.entries[0]?.outcome).toBe("updated");
  expect((await io().loadEvent(url))?.data.name).toBe(later.name);
  set.mockRestore();
});

it("protects a rescheduled Wallet ticket from stale removal and leaves a removed event out on refresh", async () => {
  const ticket = ticketEntry({
    url: new URL("wallet/show.ttl", DEMO_ROOT).href,
    etag: null,
    kind: "ticket",
    name: "Evening show",
    expires: new Date("2027-02-03"),
    created: new Date(NOW),
    modified: new Date(NOW),
  });
  if (!ticket) throw new Error("Missing ticket entry");
  const target = usualCalendar(session.webId, [personal, work]);
  expect(target).toBe(personal);
  const first = await addEntries(session, calendars, target, [ticket]);
  expect(first.entries).toMatchObject([{ outcome: "added", calendar: personal }]);
  const later = { ...ticket, start: "2027-02-04" };
  const updated = await addEntries(session, calendars, undefined, [later]);
  expect(updated.entries).toMatchObject([{ outcome: "updated", start: later.start }]);
  expect(await removeEntry(session, calendars, ticket, ticket)).toHaveProperty("changed");
  expect(await removeEntry(session, calendars, ticket, later)).toHaveProperty("removed");
  expect(await addEntries(session, calendars, undefined, [later])).toEqual({
    entries: [],
    failed: [],
  });
  expect(await removeEntry(session, calendars, ticket, undefined)).toBe("none");
});

it("neither replaces a different event at the old address nor undoes someone's later edits", async () => {
  const added = await addEntries(session, calendars, personal, [flight]);
  const url = added.entries[0]?.url as string;
  const stored = await io().loadEvent(url);
  if (!stored) throw new Error("Missing event");
  await io().saveEvent(
    url,
    { ...stored.data, description: "Bring lunch" },
    { etag: stored.etag as string },
  );
  await expect(removeAdded(session, added.entries)).rejects.toThrow(/changed/);
  const changed = await io().loadEvent(url);
  if (!changed) throw new Error("Missing edited event");
  await io().saveEvent(
    url,
    { ...changed.data, uid: "someone-else" },
    { etag: changed.etag as string },
  );
  expect(
    (await addEntries(session, calendars, personal, [{ ...flight, name: "Updated" }])).failed,
  ).toEqual(["Updated"]);
  expect((await io().loadEvent(url))?.data.description).toBe("Bring lunch");
});

it("checks the version straight away for Undo when the pod omits a validator", async () => {
  const noTag: PodSession = {
    ...session,
    fetch: async (input, init) => {
      const response = await session.fetch(input, init);
      if (init?.method === "PUT") response.headers.delete("etag");
      return response;
    },
  };
  const added = await addEntries(noTag, calendars, personal, [flight]);
  expect(added.entries[0]?.outcome).toBe("added");
  await removeAdded(noTag, added.entries);
  expect(await documentsOf(personal)).toEqual([]);
});

it("doesn't lose a source change after a failed write, or write a record after sign-out", async () => {
  const { entries } = await addEntries(session, calendars, personal, [flight]);
  const url = entries[0]?.url as string;
  const later = { ...flight, name: "Delays" };
  const failing: PodSession = {
    ...session,
    fetch: (input, init) =>
      init?.method === "PUT"
        ? Promise.resolve(new Response(null, { status: 412 }))
        : session.fetch(input, init),
  };
  expect((await addEntries(failing, calendars, work, [later])).failed).toEqual(["Delays"]);
  expect((await addEntries(session, calendars, work, [later])).entries[0]?.outcome).toBe("updated");
  expect((await io().loadEvent(url))?.data.name).toBe("Delays");
  const ending: PodSession = {
    ...session,
    fetch: async (input, init) => {
      if (init?.method === "PUT") {
        await closeOpenCopies(session.webId);
        purgeDeviceKeys({ ...session, id: "alice", kind: "demo" });
      }
      return session.fetch(input, init);
    },
  };
  expect((await addEntries(ending, calendars, work, [stay])).entries[0]?.outcome).toBe("added");
  expect(Object.keys(localStorage)).toEqual([]);
});

it("keeps an add when its version can't be checked, or changes just as Undo is sent", async () => {
  const noVersion: PodSession = {
    ...session,
    fetch: async (input, init) => {
      const response = await session.fetch(input, init);
      response.headers.delete("etag");
      return response;
    },
  };
  const added = await addEntries(noVersion, calendars, personal, [flight]);
  expect(added.failed).toEqual([]);
  await expect(removeAdded(session, added.entries)).rejects.toThrow(/changed/);
  const other = await addEntries(session, calendars, personal, [stay]);
  const raced: PodSession = {
    ...session,
    fetch: (input, init) =>
      init?.method === "DELETE"
        ? Promise.resolve(new Response(null, { status: 412 }))
        : session.fetch(input, init),
  };
  await expect(removeAdded(raced, other.entries)).rejects.toThrow(/changed/);
  expect(await documentsOf(personal)).toHaveLength(2);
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

it("compares the New York clock and names each skipped day when viewed in London", async () => {
  const saved = {
    ...choir,
    start: new Date("2027-01-08T14:00Z"),
    timeZone: "America/New_York",
    exceptDate: [new Date("2027-01-15T14:00Z")],
  };
  await addEntries(session, calendars, personal, [saved]);
  localStorage.clear();
  const next = { ...saved, exceptDate: [new Date("2027-01-22T14:00Z")] };
  await mount(h(AddToCalendar, { session, entries: [next] }));
  await click(button("Add to calendar"));
  await vi.waitFor(() => expect(button("Add event")).toBeTruthy());
  await click(button("Add event"));
  await vi.waitFor(() => expect(panel().textContent).toContain("different schedule"));
  const [before, after] = [...panel().querySelectorAll(".cal-add-review p")].map(
    (p) => p.textContent,
  );
  expect.soft(before).toMatch(/0?9:00.*America\/New_York/);
  expect.soft(after).toMatch(/0?9:00.*America\/New_York/);
  expect.soft(before).toMatch(/15 Jan|Jan 15/);
  expect.soft(after).toMatch(/22 Jan|Jan 22/);
});

it.each([
  false,
  true,
])("offers a versioned schedule update without changing personal details (edited in between: %s)", async (changed) => {
  const { entries } = await addEntries(session, calendars, personal, [choir]);
  const url = entries[0]?.url as string;
  const stored = await io().loadEvent(url);
  if (!stored) throw new Error("Missing choir");
  const mine = {
    ...stored.data,
    name: "My practice",
    description: "Bring my score",
    location: "Stage door",
    reminders: [{ triggerOffset: "-PT30M" }],
  };
  await io().saveEvent(url, mine, { etag: stored.etag as string });
  localStorage.clear();
  const mounted = await mount(
    h(AddToCalendar, {
      session,
      entries: [longer],
      openAt: new Date("2027-01-15T11:00Z"),
    }),
  );
  await click(button("Add to calendar"));
  await settle();
  await click(button("Add event"));
  await settle();
  expect(panel().textContent).toContain("different schedule");
  expect(panel().textContent).not.toContain("Already in");
  expect(panel().textContent).toContain("4 occurrences");
  expect(panel().textContent).toContain("8 occurrences");
  const open = () => selected(panel().querySelector("a")?.getAttribute("href") as string);
  expect((await open())?.data.start).toEqual(new Date("2027-01-15T09:00Z"));
  const before = await io().loadEvent(url);
  expect(before?.data).toMatchObject(mine);
  if (changed)
    await io().saveEvent(
      url,
      { ...mine, description: "Edited elsewhere" },
      {
        etag: before?.etag as string,
      },
    );
  await click(button("Update schedule"));
  await settle();
  const saved = (await io().loadEvent(url))?.data;
  if (changed) {
    expect(panel().textContent).toContain("changed in Calendar");
    expect(saved).toMatchObject({ ...mine, description: "Edited elsewhere" });
    expect(resultMessage(await addEntries(session, calendars, work, [longer]))).toContain(
      "different schedule",
    );
  } else {
    expect(panel().textContent).toContain("Updated in Personal");
    expect((await open())?.data.start).toEqual(new Date("2027-01-15T11:00Z"));
    expect(saved).toMatchObject({
      ...mine,
      start: longer.start,
      end: new Date("2027-01-08T12:00Z"),
      recurrence: { count: 8 },
    });
    const next = await addEntries(session, calendars, work, [
      { ...longer, repeats: "FREQ=WEEKLY;COUNT=9" },
    ]);
    expect(next.entries[0]?.outcome).toBe("updated");
    expect((await io().loadEvent(url))?.data.recurrence?.count).toBe(9);
  }
  expect(await documentsOf(personal)).toEqual([url]);
  expect(await documentsOf(work)).toEqual([]);
  await mounted.unmount();
});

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
  expect(added.entries[0]?.createdVersion).toBeTruthy();
  await removeAdded(session, added.entries);
  expect(await documentsOf(personal)).toHaveLength(0);
  refuse = true;
  const other = await addEntries(noVersion, calendars, personal, [flight]);
  expect(other.entries[0]?.createdVersion).toBeUndefined();
  await expect(removeAdded(session, other.entries)).rejects.toThrow("changed in Calendar");
  expect(await documentsOf(personal)).toHaveLength(1);
});
