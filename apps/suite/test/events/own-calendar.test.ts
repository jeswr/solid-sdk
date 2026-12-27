// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import {
  createEventsRepository,
  dayDate,
  EVENT_STATUS,
  type EventData,
  type Invitation,
  RSVP_RESPONSE,
  type RsvpData,
} from "@jeswr/solid-events";
import { withJournalLock } from "@jeswr/solid-offline/journal";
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
import { loadTrash, restoreEvent } from "../../src/apps/calendar/state/trash-store";
import type { CalendarInfo } from "../../src/apps/calendar/state/view";
import { calendarEntry } from "../../src/apps/events/lib/calendar";
import {
  hostOffered,
  readReceipt,
  receiptKey,
  writeReceipt,
} from "../../src/apps/events/lib/invitations";
import { EventsController } from "../../src/apps/events/state/controller";
import { hostedTime, invitedCalendar, ownCalendar } from "../../src/apps/events/state/own-calendar";
import { createDemoPod } from "../../src/lib/demo-pod/pod";
import { buildDemoSeed, DEMO_ROOT, DEMO_WEBID } from "../../src/lib/demo-pod/seed";
import { purgeAccountRecords } from "../../src/lib/session/app-draft-cleanup";
import { purgeDeviceKeys } from "../../src/lib/session/device-storage";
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

it("keeps the confirmed answer when the host sends an unusually long version", async () => {
  const event = invitation({ etag: `"${"a".repeat(16_384)}"` });
  await answer(event, RSVP_RESPONSE.yes);
  expect(readReceipt(DEMO_WEBID, event.url)).toMatchObject({
    response: RSVP_RESPONSE.yes,
    offered: calendarEntry(event),
  });
  expect(await entries()).toHaveLength(1);
});

it("uses a confirmed Yes even when the old No is all that fits on disk", async () => {
  const event = invitation();
  const key = receiptKey(DEMO_WEBID, event.url);
  await answer(event, RSVP_RESPONSE.no);
  const previous = localStorage.getItem(key);
  const blocked = vi
    .spyOn(Object.getPrototypeOf(localStorage), "setItem")
    .mockImplementation(() => {
      throw new DOMException("Full", "QuotaExceededError");
    });
  try {
    await answer(event, RSVP_RESPONSE.yes);
    expect(localStorage.getItem(key)).toBe(previous);
    expect(await entries()).toHaveLength(1);
    expect(readReceipt(DEMO_WEBID, event.url)).toMatchObject({
      response: RSVP_RESPONSE.yes,
      offered: calendarEntry(event),
    });
    await invitedCalendar({ ...session }).opened(event);
    expect(await entries()).toHaveLength(1);
  } finally {
    blocked.mockRestore();
  }
  // A subsequent reply made in a different tab is newer than this tab's saved answer.
  localStorage.setItem(key, JSON.stringify({ revision: "new", response: RSVP_RESPONSE.maybe }));
  expect(readReceipt(DEMO_WEBID, event.url)?.response).toBe(RSVP_RESPONSE.maybe);
});

it.each([
  "sign out",
  "remove elsewhere",
  "all accounts",
])("a pending host save cannot restore device records after %s", async (how) => {
  const event = await controller.repository.create(data(), []);
  const account = { id: "alice", kind: "solid" as const, webId: DEMO_WEBID, storageUrl: DEMO_ROOT };
  let ended = false;
  const delayed: PodSession = {
    ...session,
    fetch: async (input, init) => {
      const response = await session.fetch(input, init);
      if (response.ok && init?.method === "PUT" && isEntryDocument(String(input))) {
        if (how === "sign out") purgeAccountRecords(localStorage, account);
        purgeDeviceKeys(how === "all accounts" ? undefined : account, [], [localStorage]);
        ended = true;
      }
      return response;
    },
  };
  const old = ownCalendar(delayed);
  await old(event);
  expect(ended).toBe(true);
  expect(hostOffered(session, event)).toBe(false);
  expect(success).not.toHaveBeenCalled();
  expect(Object.keys(localStorage).filter((key) => key.startsWith("events:reply:"))).toEqual([]);
  // Signing in again must allow new saves but can't revive old callbacks.
  const fresh = await controller.repository.create(data({ name: "A new appointment" }), []);
  await ownCalendar(session)(fresh);
  expect(hostOffered(session, fresh)).toBe(true);
  await old(event);
  expect(hostOffered(session, event)).toBe(false);
});

it.each([
  "host",
  "guest",
])("never offers a private calendar title or retry after switching during a %s write", async (kind) => {
  let active = true;
  session.active = () => active;
  refuse = (method, url) => {
    if (method === "PUT" && isEntryDocument(url)) {
      active = false;
      throw new TypeError("offline");
    }
    return undefined;
  };
  if (kind === "host") await save(data(), nobody);
  else await answer(invitation(), RSVP_RESPONSE.yes);
  expect(active).toBe(false);
  expect(warning).not.toHaveBeenCalled();
  expect(success).not.toHaveBeenCalled();
  expect(info).not.toHaveBeenCalled();
  expect(error).not.toHaveBeenCalled();
});

it.each([
  "Try again",
  "Undo addition",
  "Undo removal",
])("a host's old %s cannot change their calendar after switching accounts", async (label) => {
  let active = true;
  session.active = () => active;
  if (label === "Try again")
    refuse = (method, url) => (method === "PUT" && isEntryDocument(url) ? 503 : undefined);
  const live = await save(data(), nobody);
  if (label === "Undo removal")
    await save({ ...live, eventStatus: EVENT_STATUS.cancelled }, nobody, live);
  const notice = label === "Try again" ? warning : success;
  expect(notice.mock.lastCall?.[1]?.action).toMatchObject({
    label: label.startsWith("Undo") ? "Undo" : label,
  });
  refuse = () => undefined;
  active = false;
  asked = [];
  press(notice);
  await afterAction(live.url);
  expect(asked).toEqual([]);
  expect(error).not.toHaveBeenCalled();
});

it("keeps a late Undo failure with the original host", async () => {
  let active = true;
  session.active = () => active;
  await save(data(), nobody);
  refuse = (method) => {
    if (method === "DELETE") {
      active = false;
      return 503;
    }
    return undefined;
  };
  press(success);
  await vi.waitFor(() => expect(active).toBe(false));
  expect(error).not.toHaveBeenCalled();
});

it("drops a host's private series name when the account changes during comparison", async () => {
  const live = await save(data(), nobody);
  await (await entry()).change({
    name: "My five Fridays",
    recurrence: { frequency: "WEEKLY", count: 5 },
  });
  localStorage.clear();
  let active = true;
  session.active = () => active;
  refuse = (method, url) => {
    if (method === "GET" && isEntryDocument(url)) active = false;
    return undefined;
  };
  expect(await hostedTime(session, { ...live, startDate: laterTime().startDate })).toBeUndefined();
  expect(active).toBe(false);
  expect(info).not.toHaveBeenCalled();
});

it("a time comparison cannot save after its account changes", async () => {
  let active = true;
  session.active = () => active;
  await answer(invitation(), RSVP_RESPONSE.yes);
  forget();
  const moved = laterTime();
  const review = await invitedCalendar(session).opened(moved);
  expect(review).toBeDefined();
  active = false;
  expect(await review?.update(moved)).toBe(false);
  expect((await entry()).said.start).toEqual(invitation().startDate);
});

it("a sign-out between the calendar confirmation and its receipt leaves no host record", async () => {
  success.mockImplementationOnce(() => {
    purgeAccountRecords(localStorage, { ...session, kind: "demo" });
    return "saved";
  });
  const event = await save(data(), nobody);
  expect(success).toHaveBeenCalledOnce();
  expect(hostOffered(session, event)).toBe(false);
});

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

it.each([
  "decline",
  "cancellation",
  "reopen cancellation",
  "refusal",
])("checks for an entry after losing the answer to a removal (%s)", async (caseName) => {
  const event = invitation();
  await answer(event, RSVP_RESPONSE.yes);
  const fetch = session.fetch;
  let lost = false;
  session = {
    ...session,
    fetch: async (input, init) => {
      if (!lost && init?.method === "DELETE" && isEntryDocument(String(input))) {
        lost = true;
        if (caseName === "refusal") return new Response(null, { status: 503 });
        expect((await fetch(input, init)).ok).toBe(true);
        throw new TypeError("Lost response");
      }
      return fetch(input, init);
    },
  };
  const cancelled = { ...event, eventStatus: EVENT_STATUS.cancelled };
  if (caseName.includes("cancellation")) await invitedCalendar(session).opened(cancelled);
  else await answer(event, RSVP_RESPONSE.no);
  expect(lost).toBe(true);
  expect(warning).toHaveBeenCalled();
  expect(readReceipt(DEMO_WEBID, event.url)?.calendar?.removing).toBe(true);
  if (caseName === "refusal") await (await entry()).change({ name: "My own plan" });
  else expect(await entries()).toEqual([]);
  if (caseName === "reopen cancellation") await invitedCalendar({ ...session }).opened(cancelled);
  if (!caseName.includes("cancellation")) await answer(event, RSVP_RESPONSE.yes);
  await invitedCalendar({ ...session }).opened(event);
  expect(await entries()).toEqual([
    [calendars[0]?.title, caseName === "refusal" ? "My own plan" : event.name],
  ]);
  expect(readReceipt(DEMO_WEBID, event.url)?.due).toBeUndefined();
  expect(readReceipt(DEMO_WEBID, event.url)?.calendar?.removing).toBeUndefined();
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

// AUTHORED-BY GPT-6.3 Astra
const laterTime = () => invitation({ startDate: new Date("2027-01-01T20:00:00Z") });
const forget = () => localStorage.removeItem(receiptKey(DEMO_WEBID, invitation().url));

it("doesn't let a removal proceed when the reply changes while reading the calendar", async () => {
  const event = invitation();
  await answer(event, RSVP_RESPONSE.yes);
  let changed = false;
  refuse = (method, url) => {
    if (!changed && method === "GET" && isEntryDocument(url)) {
      changed = true;
      writeReceipt(
        DEMO_WEBID,
        event.url,
        {
          event: event.url,
          response: RSVP_RESPONSE.maybe,
          additionalGuests: 0,
          repliedAt: new Date(),
        },
        event,
      );
    }
    return undefined;
  };
  await answer(event, RSVP_RESPONSE.no);
  expect(changed).toBe(true);
  expect(await entries()).toHaveLength(1);
  expect(readReceipt(DEMO_WEBID, event.url)?.response).toBe(RSVP_RESPONSE.maybe);
});

it("a guest's old prompt cannot act on a fresh session after sign-out", async () => {
  const event = invitation();
  await answer(event, RSVP_RESPONSE.yes);
  await (await entry()).change({ description: "Personal notes" });
  const former = invitedCalendar(session);
  await former.opened({ ...event, eventStatus: EVENT_STATUS.cancelled });
  expect(info.mock.lastCall?.[1]?.action).toMatchObject({ label: "Take it out" });
  purgeAccountRecords(localStorage, { ...session, kind: "demo" });
  await answer(event, RSVP_RESPONSE.yes);
  const before = asked.length;
  press(info);
  await afterAction(event.url);
  await former.opened(laterTime());
  expect(asked).toHaveLength(before);
  expect((await entry()).said.description).toBe("Personal notes");
  expect(readReceipt(DEMO_WEBID, event.url)?.response).toBe(RSVP_RESPONSE.yes);
});

it.each([
  "move",
  "decline",
])("leaves every repeat alone on a %s and links to the person's series in Calendar", async (action) => {
  await answer(invitation(), RSVP_RESPONSE.yes);
  const first = await entry();
  const mine = {
    name: "My Friday club",
    recurrence: { frequency: "WEEKLY" as const, count: 5 },
  };
  await first.change(mine);
  if (action === "move") await invitedCalendar(session).opened(laterTime());
  else await answer(invitation(), RSVP_RESPONSE.no);
  expect((await entry()).said).toMatchObject({ ...mine, start: first.said.start });
  expect(info.mock.lastCall?.[0]).toContain("My Friday club");
  expect(info.mock.lastCall?.[0]).toContain("repeats");
  expect(info.mock.lastCall?.[1]?.action).toMatchObject({
    props: {
      href: expect.stringMatching(/^\/calendar\/week\?d=2027-01-01&event=/),
      children: "Open in Calendar",
    },
  });
});

// A toast's click starts work in the background. Wait behind that exact invitation's lock.
async function afterAction(url: string) {
  await Promise.resolve();
  await withJournalLock(receiptKey(DEMO_WEBID, url), async () => {});
}

it.each([
  "Try again",
  "Take it out",
])("rechecks the host's invitation before an old '%s' after another tab republished", async (label) => {
  const live = await save(data(), nobody);
  if (label === "Take it out") await (await entry()).change({ description: "My note" });
  else refuse = (method, url) => (method === "DELETE" && isEntryDocument(url) ? 503 : undefined);
  await controller.unshare(live);
  await settled;
  refuse = () => undefined;
  const notice = label === "Take it out" ? info : warning;
  expect(notice.mock.lastCall?.[1]?.action).toMatchObject({ label });
  const draft = controller.saved(live.url) as Invitation;
  expect(draft.publication).toBe("draft");
  const published = await controller.repository.update(draft, {
    ...draft,
    publication: "published",
  });
  await ownCalendar({ ...session })(published, draft);
  const kept = (await entry()).said;
  const before = asked.length;
  press(notice);
  await afterAction(live.url);
  expect((await entry()).said).toEqual(kept);
  expect(asked.slice(before)).toContain(live.url);
});

it.each([
  1000, 2000,
])("retires a guest's cancellation prompt when another tab sees the event back on at +%i ms", async (time) => {
  await answer(invitation(), RSVP_RESPONSE.yes);
  await (await entry()).change({ description: "My directions" });
  const cancelled = invitation({
    eventStatus: EVENT_STATUS.cancelled,
    modified: new Date(NOW + 1000),
  });
  await invitedCalendar(session).opened(cancelled);
  expect(info.mock.lastCall?.[1]?.action).toMatchObject({ label: "Take it out" });
  const restored = invitation({ modified: new Date(NOW + time) });
  await invitedCalendar({ ...session }).opened(restored);
  press(info);
  await afterAction(restored.url);
  expect((await entry()).said.description).toBe("My directions");
  expect(readReceipt(DEMO_WEBID, restored.url)?.calendar?.modified).toEqual(restored.modified);
});

it("offers the new time on a second device without inferring a reply or overwriting personal text", async () => {
  await answer(invitation(), RSVP_RESPONSE.yes);
  const mine = {
    name: "Meet Sam",
    description: "Take a cake",
    reminders: [{ triggerOffset: "-PT15M" }],
  };
  await (await entry()).change(mine);
  forget();
  const moved = laterTime();
  const other = invitedCalendar({ ...session });
  const review = await other.opened(moved);
  expect(review?.before.start).toEqual(invitation().startDate);
  expect(review?.after.start).toEqual(moved.startDate);
  expect(review?.href).toMatch(/^\/calendar\/week\?d=2027-01-01&event=/);
  expect((await entry()).said).toMatchObject({ ...mine, start: invitation().startDate });
  expect(await review?.update(moved)).toBe(true);
  expect((await entry()).said).toMatchObject({
    ...mine,
    start: moved.startDate,
    end: new Date("2027-01-01T21:00:00Z"),
  });
  expect(await other.opened(moved)).toBeUndefined();
  expect(readReceipt(DEMO_WEBID, moved.url)).toBeUndefined();
  expect(asked.every((url) => url.startsWith(DEMO_ROOT))).toBe(true);
});

it("uses the exact time and calendar version reviewed, even if another tab edits either one", async () => {
  await answer(invitation(), RSVP_RESPONSE.yes);
  forget();
  const moved = laterTime();
  const review = await invitedCalendar(session).opened(moved);
  expect(await review?.update(invitation())).toBe(false);
  expect(await review?.update({ ...moved, eventStatus: EVENT_STATUS.cancelled })).toBe(false);
  await (await entry()).change({ description: "Changed in the other tab" });
  await expect(review?.update(moved)).rejects.toMatchObject({ status: 412 });
  expect((await entry()).said).toMatchObject({
    start: invitation().startDate,
    description: "Changed in the other tab",
  });
  const other = await invitedCalendar(session).opened(moved);
  await answer(moved, RSVP_RESPONSE.no);
  expect(await other?.update(moved)).toBe(false);
  expect((await entry()).said.start).toEqual(invitation().startDate);
});

it("keeps an unknown entry unknown on a new reply and never removes even a matching one silently", async () => {
  await answer(invitation(), RSVP_RESPONSE.yes);
  forget();
  await answer(invitation(), RSVP_RESPONSE.no);
  expect(await entries()).toHaveLength(1);
  await answer(laterTime(), RSVP_RESPONSE.yes);
  expect(offered()).toBeUndefined();
  const review = await invitedCalendar({ ...session }).opened(laterTime());
  expect(review?.before.start).toEqual(invitation().startDate);
  expect(await review?.update(laterTime())).toBe(true);
  expect((await entry()).said.start).toEqual(laterTime().startDate);
});

it("doesn't let an old Retry or Take it out in another tab undo the last answer", async () => {
  await answer(invitation(), RSVP_RESPONSE.yes);
  refuse = (method) => (method === "DELETE" ? 503 : undefined);
  await answer(invitation(), RSVP_RESPONSE.no);
  refuse = () => undefined;
  const other = { ...session };
  const inOtherTab = async () => {
    writeReceipt(
      DEMO_WEBID,
      invitation().url,
      {
        event: invitation().url,
        response: RSVP_RESPONSE.yes,
        additionalGuests: 0,
        repliedAt: new Date(),
      },
      invitation(),
    );
    await invitedCalendar(other).answered(invitation(), RSVP_RESPONSE.yes);
  };
  await inOtherTab();
  press(warning);
  await invitedCalendar(session).opened(invitation());
  expect(await entries()).toHaveLength(1);
  await (await entry()).change({ reminders: [{ triggerOffset: "-PT5M" }] });
  await answer(invitation(), RSVP_RESPONSE.no);
  expect(info.mock.lastCall?.[0]).toContain("you changed it there");
  await inOtherTab();
  press(info);
  await invitedCalendar(session).opened(invitation());
  expect((await entry()).said.reminders).toEqual([{ triggerOffset: "-PT5M" }]);
});

it("orders two tabs even when the newer yes comes in the middle of taking an entry out", async () => {
  await answer(invitation(), RSVP_RESPONSE.yes);
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const fetch = session.fetch;
  const other = { ...session };
  let deleting = false;
  (session as { fetch: typeof fetch }).fetch = async (input, init) => {
    if (init?.method === "DELETE") {
      deleting = true;
      await held;
    }
    return fetch(input, init);
  };
  const first = answer(invitation(), RSVP_RESPONSE.no);
  await vi.waitFor(() => expect(deleting).toBe(true));
  writeReceipt(
    DEMO_WEBID,
    invitation().url,
    {
      event: invitation().url,
      response: RSVP_RESPONSE.yes,
      additionalGuests: 0,
      repliedAt: new Date(),
    },
    invitation(),
  );
  const second = invitedCalendar(other).answered(invitation(), RSVP_RESPONSE.yes);
  release();
  await Promise.all([first, second]);
  expect(await entries()).toHaveLength(1);
  expect(offered()).toEqual(calendarEntry(invitation()));
  expect(readReceipt(DEMO_WEBID, invitation().url)?.due).toBeUndefined();
});

it("never lets an earlier event version from another tab move the time back", async () => {
  await answer(invitation(), RSVP_RESPONSE.yes);
  const changed = { ...laterTime(), modified: new Date(NOW + 1_000) };
  await invitedCalendar({ ...session }).opened(changed);
  await invitedCalendar(session).opened(invitation());
  expect((await entry()).said.start).toEqual(changed.startDate);
  expect(offered()).toEqual(calendarEntry(changed));
});

it("never treats a damaged reply as a decline or a calendar from a different storage as this one", async () => {
  await answer(invitation(), RSVP_RESPONSE.yes);
  const key = receiptKey(DEMO_WEBID, invitation().url);
  const raw = JSON.parse(localStorage.getItem(key) as string);
  localStorage.setItem(key, JSON.stringify({ ...raw, response: "unknown", due: true }));
  const review = await invitedCalendar(session).opened(laterTime());
  expect(review?.before.start).toEqual(invitation().startDate);
  localStorage.setItem(
    key,
    JSON.stringify({ ...raw, calendar: { ...raw.calendar, storage: "https://other.example/" } }),
  );
  expect((await invitedCalendar(session).opened(laterTime()))?.before.start).toEqual(
    invitation().startDate,
  );
  expect((await entry()).said.start).toEqual(invitation().startDate);
});

it("never silently follows a receipt whose calendar history is damaged", async () => {
  await answer(invitation(), RSVP_RESPONSE.yes);
  const key = receiptKey(DEMO_WEBID, invitation().url);
  const raw = JSON.parse(localStorage.getItem(key) as string);
  for (const calendar of [
    null,
    { ...raw.calendar, modified: "yesterday" },
    { ...raw.calendar, modified: "2026-11-01" },
    { ...raw.calendar, storage: false },
    { ...raw.calendar, leftOut: "false" },
  ]) {
    localStorage.setItem(key, JSON.stringify({ ...raw, calendar, due: true }));
    expect(readReceipt(DEMO_WEBID, invitation().url)).toMatchObject({
      response: RSVP_RESPONSE.yes,
    });
    expect(offered()).toBeUndefined();
    expect(readReceipt(DEMO_WEBID, invitation().url)?.due).toBeUndefined();
    const review = await invitedCalendar(session).opened(laterTime());
    expect(review?.before.start).toEqual(invitation().startDate);
  }
  expect((await entry()).said.start).toEqual(invitation().startDate);
});

it("a private draft cannot stand in for what an existing calendar entry last got", async () => {
  const draft = await save(data({ publication: "draft" }), nobody);
  await addEntries(session, calendars, calendars[0], [calendarEntry(draft)]);
  const published = await save(
    { ...draft, publication: "published", name: "At the beach" },
    nobody,
    draft,
  );
  await save({ ...published, location: "East beach" }, nobody, published);
  expect((await entry()).said).toMatchObject({ name: draft.name });
  expect((await entry()).said.location).toBeUndefined();
});

it("a browser refusing a tab lock can't cause an unlocked write or lose the reply", async () => {
  const event = invitation();
  const lock = vi.fn().mockRejectedValue(new Error("Locks unavailable"));
  const previous = navigator;
  vi.stubGlobal("navigator", { locks: { request: lock } });
  try {
    await answer(event, RSVP_RESPONSE.yes);
    expect(lock).toHaveBeenCalledOnce();
    expect(warning.mock.lastCall?.[0]).toContain("Couldn't check your calendar");
    expect(readReceipt(DEMO_WEBID, event.url)?.due).toBe(true);
    expect(await entries()).toEqual([]);
  } finally {
    vi.stubGlobal("navigator", previous);
  }
  await invitedCalendar(session).opened(event);
  expect(await entries()).toHaveLength(1);
});

it("says nothing about the last account's calendar when a browser refuses the lock late", async () => {
  let active = true;
  session.active = () => active;
  const previous = navigator;
  const request = vi.fn(async () => {
    active = false;
    throw new Error("Locks unavailable");
  });
  vi.stubGlobal("navigator", { locks: { request } });
  try {
    await answer(invitation(), RSVP_RESPONSE.yes);
    expect(request).toHaveBeenCalledOnce();
    expect(warning).not.toHaveBeenCalled();
  } finally {
    vi.stubGlobal("navigator", previous);
  }
});

it("a sign-out while the host's calendars are read ends the time comparison", async () => {
  const live = await controller.repository.create(data(), []);
  let active = true;
  session.active = () => active;
  refuse = () => {
    active = false;
    return undefined;
  };
  const reading = asked.length;
  expect(await hostedTime(session, live)).toBeUndefined();
  expect(asked.length).toBeGreaterThan(reading);
  expect(asked.slice(reading).filter(isEntryDocument)).toEqual([]);
});

it("warns once that a guest's series doesn't fit a calendar, not on each opening", async () => {
  const series = invitation({
    startDate: new Date("2027-03-13T07:30Z"),
    timeZone: "America/New_York",
    repeats: "FREQ=DAILY;COUNT=3",
  });
  await answer(series, RSVP_RESPONSE.yes);
  expect(warning).toHaveBeenCalledOnce();
  expect(warning.mock.lastCall?.[0]).toMatch(/clock/i);
  const count = asked.length;
  await invitedCalendar(session).opened(series);
  expect(warning).toHaveBeenCalledOnce();
  expect(asked).toHaveLength(count);
  expect(await entries()).toEqual([]);
});

it("can reopen a cancellation twice and follow the invitation when the host puts it back", async () => {
  await answer(invitation(), RSVP_RESPONSE.yes);
  const cancelled = invitation({ eventStatus: EVENT_STATUS.cancelled });
  const other = invitedCalendar({ ...session });
  await other.opened(cancelled);
  await other.opened(cancelled);
  expect(await entries()).toHaveLength(0);
  await other.opened(laterTime());
  expect((await entry()).said.start).toEqual(laterTime().startDate);
});

it("offers Undo on a decline, but an old Undo can never overwrite a new entry", async () => {
  await answer(invitation(), RSVP_RESPONSE.yes);
  await answer(invitation(), RSVP_RESPONSE.no);
  const undo = success.mock.lastCall?.[1]?.action as { label: string; onClick(): void };
  expect(undo.label).toBe("Undo");
  undo.onClick();
  await vi.waitFor(async () => expect(await entries()).toHaveLength(1));
  await (await entry()).change({ name: "Our plans" });
  undo.onClick();
  await vi.waitFor(() => expect(error).toHaveBeenCalledWith("Couldn't bring the event back."));
  expect((await entry()).said.name).toBe("Our plans");
});

it("says when access is refused, including during Undo, without losing the reply", async () => {
  refuse = (method, url) => (method === "PUT" && url.includes("/calendar/") ? 403 : undefined);
  await answer(invitation(), RSVP_RESPONSE.yes);
  expect(warning.mock.lastCall?.[0]).toContain("You don't have access");
  expect(readReceipt(DEMO_WEBID, invitation().url)).toMatchObject({
    response: RSVP_RESPONSE.yes,
    due: true,
  });
  refuse = () => undefined;
  press(warning);
  await vi.waitFor(() => expect(success).toHaveBeenCalled());
  refuse = (method) => (method === "DELETE" ? 403 : undefined);
  press(success);
  await vi.waitFor(() => expect(error.mock.lastCall?.[0]).toContain("You don't have access"));
  expect(await entries()).toHaveLength(1);
});

it.each([
  "accept",
  "retry then accept",
  "retry then undo",
  "restore",
  "retry then restore",
])("keeps a calendar entry when an earlier DELETE arrives after I %s", async (choice) => {
  const event = invitation();
  await answer(event, RSVP_RESPONSE.yes);
  const send = session.fetch;
  let delayed: (() => Promise<number>) | undefined;
  (session as { fetch: typeof send }).fetch = async (input, init) => {
    if (delayed || init?.method !== "DELETE" || !isEntryDocument(String(input)))
      return send(input, init);
    const original = await send(input);
    expect(new Headers(init.headers).get("If-Match")).toBe(original.headers.get("etag"));
    const version = await original.text();
    // Like a content-based ETag, the old version matches again if the bytes come back.
    delayed = async () => {
      const current = await send(input);
      if (!current.ok || (await current.text()) !== version) return 412;
      const headers = new Headers(init.headers);
      headers.set("If-Match", current.headers.get("etag") as string);
      return (await send(input, { ...init, headers })).status;
    };
    return new Response(null, { status: 504 });
  };
  await answer(event, RSVP_RESPONSE.no);
  expect(delayed).toBeDefined();
  expect(warning).toHaveBeenCalledOnce();
  const [copy] = (await loadTrash(session)).items;
  if (!copy) throw new Error("Missing copy of the pending removal");
  if (choice.startsWith("retry")) {
    press(warning);
    await afterAction(event.url);
    expect(await entries()).toEqual([]);
  }
  if (choice.endsWith("accept")) await answer(event, RSVP_RESPONSE.yes);
  else if (choice.endsWith("undo")) {
    press(success);
    await vi.waitFor(async () => expect(await entries()).toHaveLength(1));
  } else await restoreEvent(session, copy, calendars[0] as CalendarInfo);
  expect(await entries()).toHaveLength(1);
  const status = await delayed?.();
  expect(await entries()).toEqual([[calendars[0]?.title, event.name]]);
  expect(status).toBe(412);
});

it("keeps a later edit when the earlier Take it out is pressed and asks again", async () => {
  await answer(invitation(), RSVP_RESPONSE.yes);
  await (await entry()).change({ name: "My dinner" });
  await answer(invitation(), RSVP_RESPONSE.no);
  await (await entry()).change({ name: "My dinner with Sam" });
  press(info);
  await vi.waitFor(() => expect(warning).toHaveBeenCalled());
  expect((await entry()).said.name).toBe("My dinner with Sam");
  press(warning);
  await vi.waitFor(() => expect(info).toHaveBeenCalledTimes(2));
  press(info);
  await vi.waitFor(async () => expect(await entries()).toHaveLength(0));
});

it("honours the reviewed removal of a changed entry even after a cancellation", async () => {
  await answer(invitation(), RSVP_RESPONSE.yes);
  await (await entry()).change({ description: "Take a cake" });
  await invitedCalendar(session).opened(invitation({ eventStatus: EVENT_STATUS.cancelled }));
  press(info);
  await vi.waitFor(async () => expect(await entries()).toHaveLength(0));
  expect(readReceipt(DEMO_WEBID, invitation().url)?.due).toBe(true);
});

it("ignores an old answer passed on after the other tab has already replied", async () => {
  await answer(invitation(), RSVP_RESPONSE.yes);
  await invitedCalendar(session).answered(invitation(), RSVP_RESPONSE.no);
  expect(await entries()).toHaveLength(1);
  expect(offered()).toEqual(calendarEntry(invitation()));
});

it("can still restore from Trash when the event's own sharing could not be read for Undo", async () => {
  await answer(invitation(), RSVP_RESPONSE.yes);
  let seen = false;
  refuse = (method, url) => {
    if (!seen && method === "HEAD" && isEntryDocument(url)) {
      seen = true;
      return 403;
    }
    return undefined;
  };
  await answer(invitation(), RSVP_RESPONSE.no);
  expect(await entries()).toHaveLength(0);
  expect(success.mock.lastCall?.[1]).toMatchObject({
    description: "You can restore it from Trash for 30 days.",
  });
  expect(success.mock.lastCall?.[1]?.action).toBeUndefined();
});

it("discards the host's stale retry when a newer version has already been saved", async () => {
  const original = await save(data(), nobody);
  refuse = (method, url) => (method === "PUT" && isEntryDocument(url) ? 503 : undefined);
  const edited = await save({ ...original, name: "Tea" }, nobody, original);
  refuse = () => undefined;
  await save({ ...edited, name: "Lunch" }, nobody, edited);
  const before = asked.length;
  press(warning);
  await settled;
  expect(asked).toHaveLength(before);
  expect((await entry()).said.name).toEqual("Lunch");
});

it("says when the pod denies putting the event back", async () => {
  await answer(invitation(), RSVP_RESPONSE.yes);
  await answer(invitation(), RSVP_RESPONSE.no);
  refuse = (method, url) => (method === "PUT" && isEntryDocument(url) ? 403 : undefined);
  press(success);
  await vi.waitFor(() => expect(error.mock.lastCall?.[0]).toContain("You don't have access"));
  expect(await entries()).toHaveLength(0);
});

it("never assumes that a host's previous published invitation reached the calendar on another device", async () => {
  const event = await save(data(), nobody);
  await (await entry()).change({ description: "Collect the keys" });
  localStorage.clear();
  const later = await controller.repository.update(event, {
    ...event,
    name: "Evening drinks",
    startDate: laterTime().startDate,
  });
  await ownCalendar(session)(later, event);
  expect((await entry()).said).toMatchObject({
    name: event.name,
    start: event.startDate,
    description: "Collect the keys",
  });
  const review = await hostedTime(session, later);
  expect(review?.after.start).toEqual(later.startDate);
  expect(await review?.update(later)).toBe(true);
  expect((await entry()).said).toMatchObject({
    name: event.name,
    start: later.startDate,
    description: "Collect the keys",
  });
  expect(await hostedTime(session, later)).toBeUndefined();
  const cancelled = { ...later, eventStatus: EVENT_STATUS.cancelled };
  await ownCalendar(session)(cancelled, later);
  expect(await entries()).toHaveLength(1);
  expect(info.mock.lastCall?.[1]).toMatchObject({ action: { label: "Take it out" } });
});

it("recognises a confirmed host version after reopening and follows through a change of capacity", async () => {
  const live = await save(data(), nobody);
  const limited = await save({ ...live, capacity: 20 }, nobody, live);
  const count = asked.length;
  expect(await hostedTime(session, limited)).toBeUndefined();
  expect(asked).toHaveLength(count);
  const moved = await controller.repository.update(limited, {
    ...limited,
    startDate: laterTime().startDate,
  });
  await ownCalendar(session)(moved, limited);
  expect((await entry()).said.start).toEqual(moved.startDate);
});

it("a change of capacity can't turn a missing host record into permission to move an entry", async () => {
  const live = await save(data(), nobody);
  localStorage.clear();
  const limited = await controller.repository.update(live, { ...live, capacity: 15 });
  const count = asked.length;
  await ownCalendar(session)(limited, live);
  expect(asked).toHaveLength(count);
  const moved = await controller.repository.update(limited, {
    ...limited,
    startDate: laterTime().startDate,
  });
  await ownCalendar(session)(moved, limited);
  expect((await entry()).said.start).toEqual(live.startDate);
  expect((await hostedTime(session, moved))?.after.start).toEqual(moved.startDate);
});

it("can open a host's invitation without an entry and reports refused access to one", async () => {
  const live = await controller.repository.create(data(), []);
  expect(await hostedTime(session, live)).toBeUndefined();
  await addEntries(session, calendars, calendars[0], [calendarEntry(live)]);
  refuse = (method, url) => (method === "GET" && isEntryDocument(url) ? 403 : undefined);
  await expect(hostedTime(session, live)).rejects.toMatchObject({ status: 403 });
});

it("takes a returning host to Calendar to review a series with a different time", async () => {
  const live = await save(data(), nobody);
  await (await entry()).change({
    name: "My five Fridays",
    recurrence: { frequency: "WEEKLY", count: 5 },
  });
  localStorage.clear();
  const moved = { ...live, startDate: laterTime().startDate };
  expect(await hostedTime(session, moved)).toBeUndefined();
  expect(info.mock.lastCall?.[0]).toContain("My five Fridays");
  expect(info.mock.lastCall?.[1]?.action).toMatchObject({
    props: { href: expect.stringMatching(/^\/calendar\/week\?d=2027-01-01&event=/) },
  });
  expect((await entry()).said.start).toEqual(live.startDate);
});

it("reports a failed appointment read when the host compares times", async () => {
  const live = await controller.repository.create(data(), []);
  await addEntries(session, calendars, calendars[0], [calendarEntry(live)]);
  refuse = (method, url) => (method === "GET" && isEntryDocument(url) ? 503 : undefined);
  await expect(hostedTime(session, live)).rejects.toThrow("Couldn't check");
  expect((await controller.repository.read(live.url)).startDate).toEqual(live.startDate);
});
