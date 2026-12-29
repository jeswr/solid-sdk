// AUTHORED-BY Claude Opus 5.6
import { expect, it, vi } from "vitest";
import type { PodSession } from "../src/lib/session/pod-session";
import { act, h, mount } from "./drive-ui-dom";
import { openSession, repeatedReads, settled } from "./open-session";

const mocks = vi.hoisted(() => ({
  // One object per session: the provider starts again whenever this changes.
  state: { status: "ready", session: undefined as PodSession | undefined },
}));
vi.mock("@/lib/session/pod-session", () => ({ usePodSessionState: () => mocks.state }));

import {
  CalendarProvider,
  useCalendars,
  useEventsInRange,
} from "../src/apps/calendar/state/calendar-context";
import { discoverCalendars, loadRange } from "../src/apps/calendar/state/repository";
import { addDays, dateKey } from "../src/apps/calendar/state/view";
import { DEMO_ROOT } from "../src/lib/demo-pod/constants";

const today = dateKey(new Date());

async function open(session: PodSession, counted: Parameters<typeof settled>[0]) {
  mocks.state = { status: "ready", session };
  let calendars: ReturnType<typeof useCalendars> | undefined;
  let week: ReturnType<typeof useEventsInRange> | undefined;
  /** The reminders read the next month beside the visible range, which is a different window. */
  function Reminders() {
    useEventsInRange(today, addDays(today, 32), false);
    return null;
  }
  function Screen() {
    calendars = useCalendars();
    week = useEventsInRange(addDays(today, -45), addDays(today, 45));
    return null;
  }
  const view = await mount(
    h(CalendarProvider, { children: [h(Reminders, { key: 1 }), h(Screen, { key: 2 })] }),
  );
  // Each state change starts the next reads only once React has flushed it.
  for (let requests = -1; requests !== counted.requests; ) {
    requests = counted.requests;
    await act(() => settled(counted));
  }
  return {
    ...view,
    calendars: () => calendars as ReturnType<typeof useCalendars>,
    week: () => week as ReturnType<typeof useEventsInRange>,
  };
}

it("opens the calendars and their events in few round trips, reading nothing twice", async () => {
  const { visit } = await openSession();
  const { session, counted } = visit();
  const app = await open(session, counted);
  expect(app.calendars()).toMatchObject({ status: "ready", warnings: [] });
  const week = app.week();
  expect(week).toMatchObject({ status: "ready", warnings: [] });
  expect(week.status === "ready" && week.events.length).toBeGreaterThan(5);
  // The events the person hosts are asked for only once those of the calendars are there.
  const hosted = counted.trips.findIndex((trip) => trip.includes(`GET ${DEMO_ROOT}events/`));
  expect(hosted).toBe(counted.trips.length - 1);
  expect(counted.trips[hosted]).toHaveLength(1);
  expect(hosted).toBeLessThanOrEqual(6);
  expect(repeatedReads(counted.trips)).toEqual([]);
  await app.unmount();
});

it("opens a pod with no calendar folder and no Type Index", async () => {
  const { visit, hooks } = await openSession();
  hooks.intercept = (_method, url) =>
    url.startsWith(`${DEMO_ROOT}calendar/`) || url.endsWith("TypeIndex.ttl")
      ? new Response(null, { status: 404 })
      : undefined;
  const { session, counted } = visit();
  const app = await open(session, counted);
  expect(app.calendars()).toMatchObject({ status: "ready", calendars: [], warnings: [] });
  await app.unmount();
});

it("lists calendars, events and warnings in order whichever answer comes first", async () => {
  const { visit, hooks } = await openSession();
  const { session } = visit();
  const account = {
    webId: session.webId,
    storageUrl: session.storageUrl,
    mode: session.mode,
    fetch: session.fetch,
  };
  let delay = 40;
  const jumbled = {
    ...account,
    fetch: (async (input, init) => {
      // Each later request is answered sooner.
      delay = Math.max(0, delay - 4);
      await new Promise((resolve) => setTimeout(resolve, delay));
      return session.fetch(input, init);
    }) as typeof fetch,
  };
  const expected = await discoverCalendars(account);
  expect(expected.calendars.length).toBeGreaterThan(1);
  delay = 40;
  expect(await discoverCalendars(jumbled)).toEqual(expected);

  // Two events that end before they start: each is reported, in listing order, beside the readable ones.
  const personal = expected.calendars.filter(({ url }) => url.endsWith("personal.ttl"));
  const broken = ["busy-1.ttl", "busy-3.ttl"].map(
    (name) => `${DEMO_ROOT}calendar/personal/${name}`,
  );
  hooks.intercept = (_method, url) =>
    broken.includes(url)
      ? new Response(
          `<#it> a <https://schema.org/Event>; <https://schema.org/name> "Broken"; <https://schema.org/startDate> "2026-12-10T10:00:00Z"^^<http://www.w3.org/2001/XMLSchema#dateTime>; <https://schema.org/endDate> "2026-12-10T09:00:00Z"^^<http://www.w3.org/2001/XMLSchema#dateTime>.`,
          {
            headers: { "Content-Type": "text/turtle" },
          },
        )
      : undefined;
  const range = [new Date(Date.now() - 9e9), new Date(Date.now() + 9e9), "UTC"] as const;
  delay = 40;
  const loaded = await loadRange(jumbled, personal, ...range);
  expect(loaded.events.length).toBeGreaterThan(0);
  expect(loaded.warnings.map(({ title }) => title)).toEqual(
    broken.map(() => "Some events in Personal could not be read"),
  );
});
