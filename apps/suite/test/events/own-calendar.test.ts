// AUTHORED-BY Claude Opus 5.6
import { createEventsRepository, EVENT_STATUS, type EventData } from "@jeswr/solid-events";
import { toast } from "@jeswr/suite-ui";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { calendarIO } from "../../src/apps/calendar/lib/model";
import {
  addEntries,
  isEntryDocument,
  lastCalendarKey,
} from "../../src/apps/calendar/state/add-to-calendar";
import { discoverCalendars } from "../../src/apps/calendar/state/repository";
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
  for (const spy of [success, warning, error]) spy.mockClear();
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
const press = (spy: typeof success | typeof warning) =>
  (spy.mock.lastCall as unknown as [string, { action: { onClick(): void } }])[1].action.onClick();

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
