// AUTHORED-BY Claude Opus 5.6
import {
  createEventsRepository,
  EVENT_STATUS,
  type EventData,
  type Invitation,
  RSVP_RESPONSE,
  type RsvpData,
} from "@jeswr/solid-events";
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
import { readReceipt, receiptKey, writeReceipt } from "../../src/apps/events/lib/invitations";
import { EventsController } from "../../src/apps/events/state/controller";
import { invitedCalendar, ownCalendar } from "../../src/apps/events/state/own-calendar";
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

/** Somebody else's event, as the person who was invited opens it. */
const invitation = (patch: Partial<Invitation> = {}): Invitation => ({
  ...data({ organizer: "https://sam.example/profile/card#me" }),
  url: "https://sam.example/events/supper/index.ttl",
  etag: '"1"',
  ...patch,
});
const answer = async (event: Invitation, response: RsvpData["response"]) => {
  writeReceipt(
    DEMO_WEBID,
    event.url,
    {
      event: event.url,
      displayName: "Alice",
      guestKey: "k",
      response,
      additionalGuests: 0,
      repliedAt: new Date(),
    },
    event,
  );
  await invitedCalendar(session).answered(event, response);
};
const offered = () => readReceipt(DEMO_WEBID, invitation().url)?.offered;

it("puts someone else's event in the calendar on yes or maybe, and takes it out on no", async () => {
  await answer(invitation(), RSVP_RESPONSE.maybe);
  expect(await entries()).toEqual([[calendars[0]?.title, "Launch drinks"]]);
  expect(success.mock.lastCall?.[0]).toBe(
    `'Launch drinks' is in your ${calendars[0]?.title} calendar`,
  );
  expect(offered()).toEqual(calendarEntry(invitation()));
  // Nothing new to say there, so the calendar isn't even read.
  const before = asked.length;
  await answer(invitation(), RSVP_RESPONSE.yes);
  await invitedCalendar(session).opened(invitation());
  expect(asked).toHaveLength(before);
  await answer(invitation(), RSVP_RESPONSE.no);
  expect(await entries()).toEqual([]);
  expect(offered()).toBeUndefined();
  await answer(invitation(), RSVP_RESPONSE.yes);
  expect(await entries()).toHaveLength(1);
  // The host's pod is never asked for anything.
  expect(asked.every((url) => url.startsWith(DEMO_ROOT))).toBe(true);
});
it("brings the entry up to date when the invitation is opened again, and takes out a cancelled one", async () => {
  await answer(invitation({ description: "Bring a coat" }), RSVP_RESPONSE.yes);
  await (await entry()).change({ location: "Meet at the pier" });
  const moved = invitation({ name: "Late supper", startDate: new Date("2027-01-01T20:00:00Z") });
  await invitedCalendar(session).opened(moved);
  expect((await entry()).said).toMatchObject({
    name: "Late supper",
    start: moved.startDate,
    location: "Meet at the pier",
  });
  expect(offered()).toEqual(calendarEntry(moved));
  await (await entry()).change({ location: undefined });
  await invitedCalendar(session).opened({ ...moved, eventStatus: EVENT_STATUS.cancelled });
  expect(await entries()).toEqual([]);
  expect(success.mock.lastCall?.[0]).toBe("'Late supper' is no longer in your calendar");
});
it("leaves out an event the person took out, and one they answered before this kept track", async () => {
  await answer(invitation(), RSVP_RESPONSE.yes);
  press(success);
  await vi.waitFor(async () => expect(await entries()).toEqual([]));
  await invitedCalendar(session).opened(invitation({ name: "Late supper" }));
  await answer(invitation({ name: "Later supper" }), RSVP_RESPONSE.maybe);
  expect(await entries()).toEqual([]);
  const { offered: _offered, ...old } = JSON.parse(
    localStorage.getItem(receiptKey(DEMO_WEBID, invitation().url)) as string,
  );
  localStorage.setItem(receiptKey(DEMO_WEBID, invitation().url), JSON.stringify(old));
  const before = asked.length;
  await invitedCalendar(session).opened(invitation());
  expect(asked).toHaveLength(before);
});
it("keeps what the calendar last got when a change of it fails, so the next opening repairs it", async () => {
  await answer(invitation(), RSVP_RESPONSE.yes);
  const moved = invitation({ name: "Late supper" });
  refuse = (method, url) => (method === "PUT" && url.includes("/calendar") ? 503 : undefined);
  await invitedCalendar(session).opened(moved);
  expect(warning.mock.lastCall?.[0]).toBe("Couldn't update 'Late supper' in your calendar.");
  expect(offered()).toEqual(calendarEntry(invitation()));
  refuse = () => undefined;
  await invitedCalendar(session).opened(moved);
  expect(await entries()).toEqual([[calendars[0]?.title, "Late supper"]]);
});
it("ends with the last answer when somebody changes their mind quickly, or after a failure", async () => {
  await answer(invitation(), RSVP_RESPONSE.yes);
  await Promise.all([
    answer(invitation(), RSVP_RESPONSE.no),
    answer(invitation({ name: "Late supper" }), RSVP_RESPONSE.yes),
  ]);
  expect(await entries()).toEqual([[calendars[0]?.title, "Late supper"]]);
  refuse = (method, url) => (method === "DELETE" && url.includes("/calendar") ? 503 : undefined);
  await answer(invitation({ name: "Late supper" }), RSVP_RESPONSE.no);
  expect(warning).toHaveBeenCalled();
  refuse = () => undefined;
  await answer(invitation({ name: "Late supper" }), RSVP_RESPONSE.yes);
  press(warning);
  await invitedCalendar(session).answered(invitation({ name: "Late supper" }), RSVP_RESPONSE.maybe);
  expect(await entries()).toHaveLength(1);
});
it("finishes an answer that was cut off, and puts back an event the host called off and on again", async () => {
  refuse = (method, url) => (method === "PUT" && url.includes("/calendar") ? 503 : undefined);
  await answer(invitation(), RSVP_RESPONSE.yes);
  refuse = () => undefined;
  // As after a reload: nothing is remembered but what the device kept.
  const later = invitedCalendar({ ...session });
  await later.opened(invitation());
  expect(await entries()).toHaveLength(1);
  await later.opened(invitation({ eventStatus: EVENT_STATUS.cancelled }));
  expect(await entries()).toEqual([]);
  await later.opened(invitation());
  expect(await entries()).toHaveLength(1);
  // One that the person took out doesn't come back that way.
  press(success);
  await vi.waitFor(async () => expect(await entries()).toEqual([]));
  await later.opened(invitation({ eventStatus: EVENT_STATUS.cancelled }));
  await later.opened(invitation());
  expect(await entries()).toEqual([]);
});
it("puts an event back when a second try at taking it out was under way at a new yes", async () => {
  await answer(invitation(), RSVP_RESPONSE.yes);
  refuse = (method, url) => (method === "DELETE" && url.includes("/calendar") ? 503 : undefined);
  await answer(invitation(), RSVP_RESPONSE.no);
  // The new yes comes while the second try is taking the entry out.
  let yes: Promise<void> | undefined;
  refuse = (method) => {
    if (method === "DELETE") yes ??= answer(invitation(), RSVP_RESPONSE.yes);
    return undefined;
  };
  press(warning);
  await vi.waitFor(() => expect(yes).toBeDefined());
  await yes;
  expect(await entries()).toHaveLength(1);
});
it("claims no change of the person's when it can't know of one, and never writes over it", async () => {
  await answer(invitation(), RSVP_RESPONSE.yes);
  localStorage.removeItem(receiptKey(DEMO_WEBID, invitation().url));
  const moved = invitation({ startDate: new Date("2027-01-01T20:00:00Z") });
  await answer(moved, RSVP_RESPONSE.no);
  expect(info.mock.lastCall?.[0]).toBe(
    "'Launch drinks' is still in your calendar, with other details than the event has.",
  );
  await answer(moved, RSVP_RESPONSE.yes);
  expect((await entry()).said.start).toEqual(invitation().startDate);
});
