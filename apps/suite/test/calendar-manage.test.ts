// AUTHORED-BY Claude Opus 5.6
import { fetchRdf } from "@jeswr/fetch-rdf";
import { beforeEach, expect, it } from "vitest";
import {
  CalendarNotEmptyError,
  calendarEvents,
  deleteCalendar,
  updateCalendar,
} from "../src/apps/calendar/state/manage";
import {
  createCalendar,
  discoverCalendars,
  eventContainer,
} from "../src/apps/calendar/state/repository";
import { PALETTE } from "../src/apps/calendar/state/view";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { buildDemoSeed, DEMO_ROOT, DEMO_WEBID } from "../src/lib/demo-pod/seed";
import type { PodSession } from "../src/lib/session/pod-session";

const WORK = `${DEMO_ROOT}calendar/work.ttl`;
const calendar = { url: WORK, container: eventContainer(WORK) };
let session: PodSession;
let intercept: ((url: string, init?: RequestInit) => Response | undefined) | undefined;
beforeEach(async () => {
  const now = Date.UTC(2026, 10, 1, 12);
  const pod = createDemoPod({ root: DEMO_ROOT, seed: await buildDemoSeed(now), now: () => now });
  intercept = undefined;
  session = {
    mode: "demo",
    webId: DEMO_WEBID,
    displayName: "Alice",
    storageUrl: DEMO_ROOT,
    fetch: async (input, init) => intercept?.(String(input), init) ?? pod.fetch(input, init),
    subscribe: () => () => {},
    reset: async () => {},
  } as PodSession;
});
const listed = async () =>
  (await discoverCalendars(session)).calendars.map(({ url, title, colour }) => ({
    url,
    title,
    colour,
  }));
const status = async (url: string) => (await session.fetch(url)).status;

it("changes a calendar's name and colour and keeps the rest of its document", async () => {
  const before = await fetchRdf(WORK, { fetch: session.fetch });
  await updateCalendar(session, calendar, { title: "  Office ", colour: PALETTE[3] as string });
  expect(await listed()).toContainEqual({ url: WORK, title: "Office", colour: PALETTE[3] });
  const after = await fetchRdf(WORK, { fetch: session.fetch });
  expect([...after.dataset].length).toBe([...before.dataset].length);
  await expect(updateCalendar(session, calendar, { title: " ", colour: "x" })).rejects.toThrow(
    "needs a name",
  );
});

it("deletes a calendar with its events and leaves the other calendars alone", async () => {
  const others = (await listed()).filter(({ url }) => url !== WORK);
  const events = await calendarEvents(session, calendar);
  expect(events.length).toBeGreaterThan(1);
  await deleteCalendar(session, calendar);
  expect(await listed()).toEqual(others);
  expect(await status(events[0] as string)).toBe(404);
  expect(await status(calendar.container)).toBe(404);
  expect(await status(WORK)).toBe(404);
  // The name can be used again, for a calendar with nothing in it.
  await createCalendar(session, "Work", PALETTE[0] as string);
  expect(await calendarEvents(session, calendar)).toEqual([]);
});

it("takes a deleted calendar off the person's index", async () => {
  const url = await createCalendar(session, "Choir", PALETTE[1] as string);
  const index = `${DEMO_ROOT}settings/privateTypeIndex.ttl`;
  const text = async () => (await session.fetch(index)).text();
  expect(await text()).toContain("choir");
  await deleteCalendar(session, { url, container: eventContainer(url) });
  expect(await text()).not.toContain("choir");
  expect(await text()).toContain("TypeRegistration");
});

it("keeps the calendar while any of its events is still there, and goes on when asked again", async () => {
  const [first] = await calendarEvents(session, calendar);
  intercept = (url, init) =>
    init?.method === "DELETE" && url === first ? new Response(null, { status: 500 }) : undefined;
  await expect(deleteCalendar(session, calendar)).rejects.toThrow(
    "1 event couldn't be deleted, so the calendar is still here. Please try again.",
  );
  expect((await listed()).map(({ url }) => url)).toContain(WORK);
  expect(await calendarEvents(session, calendar)).toEqual([first]);
  intercept = undefined;
  await deleteCalendar(session, calendar);
  expect((await listed()).map(({ url }) => url)).not.toContain(WORK);
  expect(new CalendarNotEmptyError(2).message).toMatch(/^2 events couldn't/);
});

it("goes on past what is already gone, and reports a pod that refuses", async () => {
  // The folder was never made, or somebody else has just deleted it.
  intercept = (url) =>
    url === calendar.container ? new Response(null, { status: 410 }) : undefined;
  expect(await calendarEvents(session, calendar)).toEqual([]);
  intercept = (url, init) =>
    url === WORK && init?.method === "DELETE"
      ? new Response(null, { status: 403 })
      : intercept404(url);
  await expect(deleteCalendar(session, calendar)).rejects.toMatchObject({ status: 403 });
  intercept = (url) =>
    url === calendar.container ? new Response(null, { status: 500 }) : undefined;
  await expect(calendarEvents(session, calendar)).rejects.toMatchObject({ status: 500 });
});
const intercept404 = (url: string) =>
  url === calendar.container ? new Response(null, { status: 404 }) : undefined;
