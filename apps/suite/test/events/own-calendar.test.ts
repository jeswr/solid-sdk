// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { createEventsRepository, dayDate, EVENT_STATUS, type EventData } from "@jeswr/solid-events";
import { toast } from "@jeswr/suite-ui";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { calendarIO } from "../../src/apps/calendar/lib/model";
import {
  addEntries,
  addedHref,
  findAdded,
  isEntryDocument,
  lastCalendarKey,
} from "../../src/apps/calendar/state/add-to-calendar";
import { discoverCalendars } from "../../src/apps/calendar/state/repository";
import { loadSelection } from "../../src/apps/calendar/state/selection";
import type { CalendarInfo } from "../../src/apps/calendar/state/view";
import { calendarEntry } from "../../src/apps/events/lib/calendar";
import { EventsController } from "../../src/apps/events/state/controller";
import { ownCalendar } from "../../src/apps/events/state/own-calendar";
import { createDemoPod } from "../../src/lib/demo-pod/pod";
import { buildDemoSeed, DEMO_ROOT, DEMO_WEBID } from "../../src/lib/demo-pod/seed";
import type { PodSession } from "../../src/lib/session/pod-session";
import "../drive-ui-dom";

const NOW = Date.UTC(2026, 10, 1, 12);
const nobody = { added: [], removed: [] };
let session: PodSession;
let calendars: CalendarInfo[];
let controller: EventsController;
let asked: string[];
/** What to answer instead of the pod. */
let refuse: (method: string, url: string) => number | undefined;
let settled: Promise<void>;
const success = vi.spyOn(toast, "success");
const warning = vi.spyOn(toast, "warning");
const error = vi.spyOn(toast, "error");
const info = vi.spyOn(toast, "info");
const data = (patch: Partial<EventData> = {}): EventData => ({
  name: "Launch drinks",
  startDate: new Date("2027-01-01T19:00:00Z"),
  organizer: DEMO_WEBID,
  eventStatus: EVENT_STATUS.scheduled,
  visibility: "link",
  guestListVisible: false,
  publication: "published",
  created: new Date(NOW),
  modified: new Date(NOW),
  ...patch,
});
beforeEach(async () => {
  localStorage.clear();
  asked = [];
  refuse = () => undefined;
  const pod = createDemoPod({ root: DEMO_ROOT, seed: await buildDemoSeed(NOW), now: () => NOW });
  session = {
    mode: "demo",
    webId: DEMO_WEBID,
    displayName: "Alice",
    storageUrl: DEMO_ROOT,
    fetch: async (input, init) => {
      const url = String(input);
      asked.push(url);
      const status = refuse(init?.method ?? "GET", url);
      return status ? new Response(null, { status }) : pod.fetch(input, init);
    },
    subscribe: () => () => {},
    reset: vi.fn(),
  };
  ({ calendars } = await discoverCalendars(session));
  const follow = ownCalendar(session);
  settled = Promise.resolve();
  controller = new EventsController(
    createEventsRepository({
      fetch: session.fetch,
      storageRoot: DEMO_ROOT,
      owner: DEMO_WEBID,
      demo: true,
    }),
    () => {},
    () => {},
    (now, before) => {
      settled = follow(now, before);
    },
  );
});
afterEach(() => {
  for (const spy of [success, warning, error, info]) spy.mockClear();
});
/** The hosted events in each calendar, by its title. */
async function entries() {
  const io = calendarIO(session.fetch, session.storageUrl);
  const found: [string, string][] = [];
  for (const calendar of calendars)
    for (const url of (await io.listResources(calendar.container)).filter(isEntryDocument))
      found.push([calendar.title, (await io.loadEvent(url))?.data.name as string]);
  return found;
}
const save = async (...args: Parameters<EventsController["submit"]>) => {
  const saved = await controller.submit(...args);
  await settled;
  return saved;
};
const press = (spy: typeof success | typeof warning | typeof info) =>
  (spy.mock.lastCall as unknown as [string, { action: { onClick(): void } }])[1].action.onClick();

it("declines both automatic and manual adds if a clock jump would change a later date", async () => {
  const live = await save(
    data({
      startDate: new Date("2027-03-13T07:30Z"),
      timeZone: "America/New_York",
      repeats: "FREQ=DAILY;COUNT=3",
    }),
    nobody,
  );
  expect(await entries()).toEqual([]);
  expect(warning.mock.lastCall?.[0]).toMatch(/clock/i);
  expect(await addEntries(session, calendars, calendars[0], [calendarEntry(live)])).toEqual({
    entries: [],
    failed: [live.name],
  });
  expect(await entries()).toEqual([]);
  expect(success).not.toHaveBeenCalled();
});

it("puts an event in the host's calendar on publish, then follows edits and cancelling", async () => {
  const usual = calendars[1] as CalendarInfo;
  localStorage.setItem(lastCalendarKey(DEMO_WEBID), usual.url);
  const draft = await save(data({ publication: "draft" }), nobody);
  expect(await entries()).toEqual([]);
  const live = await save({ ...draft, publication: "published" }, nobody, draft);
  expect(await entries()).toEqual([[usual.title, "Launch drinks"]]);
  expect(success.mock.lastCall?.[0]).toBe(`'Launch drinks' is in your ${usual.title} calendar`);
  // The entry is the one that "Add to calendar" makes.
  const again = await addEntries(session, calendars, calendars[0] as CalendarInfo, [
    calendarEntry(live),
  ]);
  expect(again.entries[0]?.outcome).toBe("unchanged");
  const renamed = await save({ ...live, name: "Harbour drinks" }, nobody, live);
  expect(await entries()).toEqual([[usual.title, "Harbour drinks"]]);
  // Nothing the entry shows has changed, so it isn't written over.
  const before = asked.length;
  const limited = await save({ ...renamed, capacity: 20 }, nobody, renamed);
  expect(asked.slice(before).some((url) => url.includes("/calendar"))).toBe(false);
  await save({ ...limited, eventStatus: EVENT_STATUS.cancelled }, nobody, limited);
  expect(await entries()).toEqual([]);
  expect(success.mock.lastCall?.[0]).toBe("'Harbour drinks' is no longer in your calendar");
  expect(asked.every((url) => url.startsWith(DEMO_ROOT))).toBe(true);
});
it("takes it out when the event is no longer shared, and leaves out what the person took out", async () => {
  const live = await save(data(), nobody);
  expect(await entries()).toHaveLength(1);
  press(success);
  await vi.waitFor(async () => expect(await entries()).toEqual([]));
  const edited = await save({ ...live, name: "Dinner" }, nobody, live);
  expect(await entries()).toEqual([]);
  await controller.unshare(edited);
  await settled;
  expect(success).toHaveBeenCalledTimes(1);
  // Published again, it is offered its place again.
  const draft = controller.saved(live.url) as typeof live;
  await save({ ...draft, publication: "published" }, nobody, draft);
  expect(await entries()).toHaveLength(1);
  await controller.unshare(controller.saved(live.url) as typeof live);
  await settled;
  expect(await entries()).toEqual([]);
});
it("says when the calendar couldn't be changed, and tries again with the latest version", async () => {
  const inCalendar = (url: string) => url.includes("/calendar");
  refuse = (method, url) => (method === "PUT" && inCalendar(url) ? 503 : undefined);
  const live = await save(data(), nobody);
  expect(warning.mock.lastCall?.[0]).toBe("Couldn't put 'Launch drinks' in your calendar.");
  refuse = () => undefined;
  press(warning);
  await vi.waitFor(async () => expect(await entries()).toHaveLength(1));
  refuse = (method, url) => (method === "PUT" && inCalendar(url) ? 503 : undefined);
  const edited = await save({ ...live, name: "Dinner" }, nobody, live);
  expect(warning.mock.lastCall?.[0]).toBe("Couldn't update 'Dinner' in your calendar.");
  refuse = (method, url) => (method === "DELETE" && inCalendar(url) ? 503 : undefined);
  await vi.waitFor(() => expect(success).toHaveBeenCalled());
  press(success);
  await vi.waitFor(() =>
    expect(error).toHaveBeenCalledWith("Couldn't take 'Launch drinks' out of your calendar."),
  );
  await save({ ...edited, eventStatus: EVENT_STATUS.cancelled }, nobody, edited);
  expect(warning.mock.lastCall?.[0]).toBe("Couldn't take 'Dinner' out of your calendar.");
});
it("gives nobody a calendar they don't have, and says when one couldn't be read", async () => {
  const documents = calendars.map(({ url }) => url);
  refuse = (_method, url) => (documents.includes(url) ? 404 : undefined);
  await save(data(), nobody);
  expect(success).not.toHaveBeenCalled();
  expect(warning).not.toHaveBeenCalled();
  refuse = (_method, url) => (documents.includes(url) ? 503 : undefined);
  await save(data({ name: "Second" }), nobody);
  expect(warning.mock.lastCall?.[0]).toBe("Couldn't put 'Second' in your calendar.");
  refuse = () => undefined;
  expect(await entries()).toEqual([]);
});
/** The one entry, and a way to change it as the person would in Calendar. */
async function entry() {
  const io = calendarIO(session.fetch, session.storageUrl);
  for (const { container } of calendars)
    for (const url of (await io.listResources(container)).filter(isEntryDocument)) {
      const item = await io.loadEvent(url);
      if (!item) continue;
      return {
        said: item.data,
        change: (patch: Partial<typeof item.data>) =>
          io.saveEvent(url, { ...item.data, ...patch }, { etag: item.etag as string }),
      };
    }
  throw new Error("There is no entry");
}
it("updates a single calendar document for changes to just the rule, its zone or a skipped date", async () => {
  const live = await save(
    data({ repeats: "FREQ=WEEKLY;COUNT=4", timeZone: "Europe/London" }),
    nobody,
  );
  expect((await entry()).said).toMatchObject({
    timeZone: "Europe/London",
    recurrence: { frequency: "WEEKLY", count: 4 },
  });
  const found = await findAdded(session, calendars, calendarEntry(live).source);
  expect(found).toBeDefined();
  const off = await save({ ...live, skippedDates: [dayDate("2027-01-08")] }, nobody, live);
  expect((await entry()).said.recurrence?.exceptDate).toEqual([new Date("2027-01-08T19:00Z")]);
  expect(
    (await addEntries(session, calendars, undefined, [calendarEntry(off)])).entries[0]?.outcome,
  ).toBe("unchanged");
  const restored = await save({ ...off, skippedDates: [] }, nobody, off);
  expect((await entry()).said.recurrence?.exceptDate).toEqual([]);
  const fewer = await save({ ...restored, repeats: "FREQ=WEEKLY;COUNT=2" }, nobody, restored);
  expect((await entry()).said.recurrence?.count).toBe(2);
  const moved = await save({ ...fewer, timeZone: "Australia/Sydney" }, nobody, fewer);
  expect((await entry()).said.timeZone).toBe("Australia/Sydney");
  const { repeats: _rule, timeZone: _zone, skippedDates: _off, ...once } = moved;
  await save(once, nobody, moved);
  expect(await entries()).toHaveLength(1);
  expect(await findAdded(session, calendars, calendarEntry(once).source)).toEqual(found);
  expect((await entry()).said.recurrence).toBeUndefined();
  expect((await entry()).said.timeZone).toBeUndefined();
});
it("recognises a series read back from the pod and keeps fields removed in Calendar on a manual re-add", async () => {
  const live = await save(
    data({
      location: "Pier",
      repeats: "FREQ=WEEKLY;COUNT=5",
      timeZone: "Europe/London",
      skippedDates: [dayDate("2027-01-08"), dayDate("2027-01-22")],
    }),
    nobody,
  );
  const original = calendarEntry(live);
  const add = async (offer: typeof original) =>
    (await addEntries(session, calendars, calendars[0], [offer])).entries[0]?.outcome;
  const reordered = { ...original, exceptDate: original.exceptDate?.slice().reverse() };
  expect(await add(reordered)).toBe("unchanged");
  const extended = { ...original, repeats: "FREQ=WEEKLY;COUNT=7" };
  expect(await add(extended)).toBe("updated");
  expect((await entry()).said.recurrence?.count).toBe(7);
  await (await entry()).change({ location: undefined, recurrence: undefined, timeZone: undefined });
  const revised = { ...extended, name: "New name", location: "Harbour", repeats: "FREQ=DAILY" };
  expect(await add(revised)).toBe("updated");
  expect(await add(revised)).toBe("unchanged");
  const { said } = await entry();
  expect(said.name).toBe("New name");
  expect(said.location).toBeUndefined();
  expect(said.recurrence).toBeUndefined();
  expect(said.timeZone).toBeUndefined();
  expect(await entries()).toHaveLength(1);
});
it("opens the picked meeting from Add to calendar while storing the whole series", async () => {
  const live = await save(
    data({
      repeats: "FREQ=MONTHLY;BYDAY=1FR;COUNT=6",
      timeZone: "Europe/London",
      skippedDates: [dayDate("2027-02-05")],
    }),
    nobody,
  );
  const { entries } = await addEntries(session, calendars, undefined, [calendarEntry(live)]);
  expect(entries).toMatchObject([{ outcome: "unchanged", start: live.startDate }]);
  const pick = new Date("2027-05-07T18:00:00.600Z");
  const url = new URL(addedHref(entries, pick), "https://suite.example");
  expect(url.searchParams.get("d")).toBe("2027-05-07");
  const result = await loadSelection(
    session,
    calendars,
    url.searchParams.get("event") as string,
    url.searchParams.get("at"),
    "Europe/London",
  );
  expect(result?.data.start).toEqual(new Date("2027-05-07T18:00:00Z"));
  expect((await entry()).said.start).toEqual(live.startDate);
});
it("preserves a calendar-only recurrence edit on update and asks before removal", async () => {
  const live = await save(
    data({ repeats: "FREQ=MONTHLY;BYDAY=1FR", timeZone: "Europe/London" }),
    nobody,
  );
  const mine = {
    frequency: "DAILY",
    interval: 2,
    exceptDate: [new Date("2027-01-03T19:00Z")],
  } as const;
  await (await entry()).change({ recurrence: { ...mine, exceptDate: [...mine.exceptDate] } });
  const edited = await save({ ...live, name: "New name", repeats: "FREQ=WEEKLY" }, nobody, live);
  expect((await entry()).said).toMatchObject({ name: "New name", recurrence: mine });
  await save({ ...edited, eventStatus: EVENT_STATUS.cancelled }, nobody, edited);
  expect(await entries()).toHaveLength(1);
  expect(info.mock.lastCall?.[0]).toContain("because you changed it there");
});
it("keeps what the person changed on the entry, and asks before taking such an entry out", async () => {
  const live = await save(data({ description: "Bring a coat" }), nobody);
  const moved = new Date("2027-01-01T18:30:00Z");
  await (await entry()).change({ location: "Meet at the pier", start: moved });
  const edited = await save(
    { ...live, name: "Harbour drinks", description: "Bring a hat", location: "The harbour" },
    nobody,
    live,
  );
  const { said } = await entry();
  expect(said).toMatchObject({
    name: "Harbour drinks",
    description: "Bring a hat",
    location: "Meet at the pier",
    start: moved,
  });
  await save({ ...edited, eventStatus: EVENT_STATUS.cancelled }, nobody, edited);
  expect(await entries()).toHaveLength(1);
  expect(info.mock.lastCall?.[0]).toBe(
    "'Harbour drinks' is still in your calendar, because you changed it there.",
  );
  press(info);
  await vi.waitFor(async () => expect(await entries()).toEqual([]));
});
it("follows edits that come while an earlier one is still being saved", async () => {
  const follow = ownCalendar(session);
  const first = await controller.submit(data({ publication: "draft" }), nobody);
  const live = { ...first, publication: "published" as const };
  const renamed = { ...live, name: "Dinner" };
  const later = { ...renamed, description: "At eight" };
  await Promise.all([follow(live, first), follow(renamed, live), follow(later, renamed)]);
  expect((await entry()).said).toMatchObject({ name: "Dinner", description: "At eight" });
  // One more arrives in the middle of a write.
  const fetch = session.fetch;
  let during: Promise<void> | undefined;
  (session as { fetch: typeof fetch }).fetch = async (input, init) => {
    if (init?.method === "PUT") during ??= follow({ ...later, name: "Supper" }, moved);
    return fetch(input, init);
  };
  const moved = { ...later, location: "The harbour" };
  await follow(moved, later);
  await during;
  (session as { fetch: typeof fetch }).fetch = fetch;
  expect((await entry()).said.name).toBe("Supper");
  expect((await entry()).said.location).toBeUndefined();
});
it("updates the entry on a second try as if the first had worked", async () => {
  const live = await save(data(), nobody);
  refuse = (method, url) => (method === "PUT" && url.includes("/calendar") ? 503 : undefined);
  const second = await save({ ...live, name: "Dinner" }, nobody, live);
  refuse = () => undefined;
  await save({ ...second, description: "At eight" }, nobody, second);
  expect((await entry()).said).toMatchObject({ name: "Dinner", description: "At eight" });
});
it("asks before it adds to a calendar that others may see", async () => {
  const usual = calendars[1] as CalendarInfo;
  localStorage.setItem(lastCalendarKey(DEMO_WEBID), usual.url);
  // Only the person's own browser can reach the demo pod, so sharing counts in a real one.
  (session as { mode: string }).mode = "solid";
  const acl = (url: string) =>
    `[] a <http://www.w3.org/ns/auth/acl#Authorization>; <http://www.w3.org/ns/auth/acl#accessTo> <${url}>; <http://www.w3.org/ns/auth/acl#default> <${url}>; `;
  const shared = await session.fetch(`${usual.container}.acl`, {
    method: "PUT",
    headers: { "content-type": "text/turtle" },
    body: `${acl(usual.container)}<http://www.w3.org/ns/auth/acl#agent> <${DEMO_WEBID}>; <http://www.w3.org/ns/auth/acl#mode> <http://www.w3.org/ns/auth/acl#Read>, <http://www.w3.org/ns/auth/acl#Write>, <http://www.w3.org/ns/auth/acl#Control>.
${acl(usual.container)}<http://www.w3.org/ns/auth/acl#agent> <https://bob.example/profile#me>; <http://www.w3.org/ns/auth/acl#mode> <http://www.w3.org/ns/auth/acl#Read>.`,
  });
  expect(shared.ok).toBe(true);
  await save(data({ name: "Surprise party for Bob" }), nobody);
  expect(await entries()).toEqual([]);
  expect(success).not.toHaveBeenCalled();
  expect(info.mock.lastCall?.[0]).toBe(
    `'Surprise party for Bob' isn't in your calendar. Other people may be able to see your ${usual.title} calendar.`,
  );
  press(info);
  await vi.waitFor(async () =>
    expect(await entries()).toEqual([[usual.title, "Surprise party for Bob"]]),
  );
});
