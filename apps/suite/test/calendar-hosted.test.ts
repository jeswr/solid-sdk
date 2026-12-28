// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
import { createEventsRepository, EVENT_STATUS, type EventData } from "@jeswr/solid-events";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PodSession } from "../src/lib/session/pod-session";
import { act, h, mount } from "./drive-ui-dom";
import { openSession } from "./open-session";

const mocks = vi.hoisted(() => ({
  state: { status: "ready", session: undefined as PodSession | undefined },
  connection: "online",
}));
vi.mock("@/lib/session/pod-session", () => ({ usePodSessionState: () => mocks.state }));
vi.mock("@/shell/sync/connection-state", () => ({ useConnectionState: () => mocks.connection }));

import { addEntries } from "../src/apps/calendar/state/add-to-calendar";
import {
  CalendarProvider,
  useCalendarState,
  useEventsInRange,
} from "../src/apps/calendar/state/calendar-context";
import {
  hostedAddress,
  hostedInRange,
  hostedLayer,
  hostedSelection,
  loadHosted,
} from "../src/apps/calendar/state/hosted-events";
import { deviceSettings, withAccountPart } from "../src/apps/calendar/state/pod-settings";
import { discoverCalendars } from "../src/apps/calendar/state/repository";
import {
  addDays,
  dateKey,
  isReadOnly,
  PALETTE,
  preferencesKey,
  readPreferences,
  storedPreferences,
} from "../src/apps/calendar/state/view";
import { calendarEntry } from "../src/apps/events/lib/calendar";
import { DEMO_ROOT, DEMO_WEBID } from "../src/lib/demo-pod/constants";
import { encodeRef } from "../src/lib/refs";

const FOLDER = `${DEMO_ROOT}events/`;
const today = dateKey(new Date());
const at = (time: string) => new Date(`${today}T${time}:00`);

type Pod = Awaited<ReturnType<typeof openSession>>;
let demo: Pod;
beforeEach(async () => {
  localStorage.clear();
  mocks.connection = "online";
  demo = await openSession();
});
const repository = () =>
  createEventsRepository({
    fetch: demo.pod.fetch,
    storageRoot: DEMO_ROOT,
    owner: DEMO_WEBID,
    demo: true,
  });
const host = (id: string, details: Partial<EventData> = {}) =>
  repository().create(
    {
      name: "Launch drinks",
      startDate: at("17:30"),
      endDate: at("20:00"),
      location: "The Blue Door",
      address: "Harbour steps",
      organizer: DEMO_WEBID,
      eventStatus: EVENT_STATUS.scheduled,
      visibility: "invitees",
      guestListVisible: false,
      publication: "published",
      created: at("09:00"),
      modified: at("09:00"),
      ...details,
    },
    [],
    id,
  );

/** The calendar's state, as a screen that shows today and the days around it has it. */
async function open(session = demo.visit().session) {
  mocks.state = { status: "ready", session };
  const seen: {
    calendar?: ReturnType<typeof useCalendarState>;
    range?: ReturnType<typeof useEventsInRange>;
  } = {};
  function Screen() {
    seen.calendar = useCalendarState();
    seen.range = useEventsInRange(addDays(today, -7), addDays(today, 7));
    return null;
  }
  const tree = () => h(CalendarProvider, { children: h(Screen) });
  const view = await mount(tree());
  const calendar = () => seen.calendar as ReturnType<typeof useCalendarState>;
  const until = async (look: () => unknown) => {
    for (let tries = 0; tries < 300; tries++) {
      if (look()) return;
      await act(() => new Promise<void>((resolve) => setTimeout(resolve, 20)));
    }
    throw new Error(`Never came true: ${look}`);
  };
  await until(() => calendar().hosted.status !== "loading");
  return {
    ...view,
    until,
    calendar,
    draw: () => view.render(tree()),
    events: (url = FOLDER) =>
      seen.range?.status === "ready"
        ? seen.range.events.filter((event) => event.calendar.url === url)
        : [],
    names: () =>
      seen.range?.status === "ready" ? seen.range.events.map(({ data }) => data.name) : [],
  };
}

const FAILED = "Couldn't load the events you host, so some may be missing.";
const PARTIAL = "Some events you host couldn't be read, so they may be missing.";
const address = (id: string) => `${FOLDER}${id}/index.ttl`;
/** Answers every request below `prefix` with `response`, or fails as an unreachable pod does. */
function failing(prefix: string, response?: () => Response) {
  demo.hooks.intercept = (_method, url) => {
    if (!url.startsWith(prefix)) return undefined;
    if (!response) throw new TypeError("Failed to fetch");
    return response();
  };
}
const refused = () => new Response(null, { status: 500 });

describe("the events a person hosts", () => {
  it("lists the next date still going ahead, with the same link and no second recurrence", async () => {
    const series = {
      startDate: new Date("2026-12-21T15:00:00Z"),
      endDate: new Date("2026-12-21T17:00:00Z"),
      timeZone: "UTC",
      repeats: "FREQ=WEEKLY;COUNT=3",
      skippedDates: [new Date("2026-12-28")],
    };
    await host("weekly", series);
    await host("none", {
      ...series,
      skippedDates: [new Date("2026-12-21"), ...series.skippedDates, new Date("2027-01-04")],
    });
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-23") });
    try {
      const { items } = await loadHosted(demo.visit().session);
      expect(items).toMatchObject([
        {
          url: address("weekly"),
          data: {
            start: new Date("2027-01-04T15:00:00Z"),
            end: new Date("2027-01-04T17:00:00Z"),
          },
        },
      ]);
      expect(items[0]?.data.recurrence).toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });

  it("are a layer beside the calendars, with only those that take place", async () => {
    await host("launch");
    await host("draft", { name: "Seed swap", publication: "draft" });
    await host("walk", { name: "Harbour walk", eventStatus: EVENT_STATUS.cancelled });
    const app = await open();
    await app.until(() => app.events().length);
    expect(app.events()).toMatchObject([
      {
        url: address("launch"),
        data: {
          name: "Launch drinks",
          start: at("17:30"),
          end: at("20:00"),
          location: "The Blue Door, Harbour steps",
          uid: `${address("launch")}#it`,
        },
      },
    ]);
    const { hosted, known, writable } = app.calendar();
    expect(hosted.calendar).toMatchObject({ title: "Events", hosted: true });
    expect(isReadOnly(hosted.calendar as NonNullable<typeof hosted.calendar>)).toBe(true);
    // No list that an event could be saved in names it.
    expect([...known, ...writable].some(({ url }) => url === FOLDER)).toBe(false);
  });

  it("leave no trace for somebody who never used Events", async () => {
    const { session, counted } = demo.visit();
    const app = await open(session);
    expect(app.calendar().hosted).toMatchObject({
      status: "ready",
      items: [],
      calendar: undefined,
      problem: undefined,
    });
    const asked = counted.trips.flat().filter((request) => request.includes(FOLDER));
    expect(asked).toEqual([`GET ${FOLDER}`]);
    expect((await demo.pod.fetch(FOLDER)).status).toBe(404);
  });

  it("are read after the calendars and the events in them, from this pod alone", async () => {
    await host("launch");
    const { session, counted } = demo.visit();
    await open(session);
    const requests = counted.trips.map((trip) => trip.map((request) => request.split(" ")[1]));
    const first = requests.findIndex((trip) => trip.some((url) => url?.startsWith(FOLDER)));
    const last = requests.findLastIndex((trip) =>
      trip.some((url) => url?.startsWith(`${DEMO_ROOT}calendar/`)),
    );
    expect(last).toBeGreaterThan(0);
    expect(first).toBeGreaterThan(last);
    expect(requests.flat().every((url) => url?.startsWith(DEMO_ROOT))).toBe(true);
    expect(counted.trips.flat().every((request) => /^(GET|HEAD) /.test(request))).toBe(true);
  });

  it("are shown once when a calendar holds one, and there", async () => {
    const event = await host("launch");
    const { session } = demo.visit();
    const { calendars } = await discoverCalendars(session);
    const target = calendars[0] as (typeof calendars)[number];
    const { entries } = await addEntries(session, calendars, target, [calendarEntry(event)]);
    const app = await open(session);
    const named = () => app.names().filter((name) => name === "Launch drinks").length;
    await app.until(() => named() === 1);
    expect(app.events()).toEqual([]);
    expect(app.events(target.url).some(({ data }) => data.name === "Launch drinks")).toBe(true);
    // Being taken out of the calendar, it is still hosted.
    const url = entries[0]?.url as string;
    let undo!: () => void;
    await act(() => {
      undo = app.calendar().preview({ kind: "delete", url, etag: "1" });
    });
    await app.until(() => app.events().length === 1);
    expect(named()).toBe(1);
    await act(() => undo());
    await app.until(() => app.events().length === 0);
    await demo.pod.fetch(url, { method: "DELETE" });
    await app.until(() => app.events().length === 1);
    expect(named()).toBe(1);
  });

  it("follow the pod, and hide with the box", async () => {
    await host("launch");
    const app = await open();
    await app.until(() => app.events().length === 1);
    await act(async () => void (await host("lunch", { name: "Studio lunch" })));
    await app.until(() => app.events().length === 2);
    await act(() => app.calendar().setPrefs((prefs) => ({ ...prefs, hidden: [FOLDER] })));
    await app.until(() => app.events().length === 0);
    expect(app.calendar().hosted.calendar).toBeDefined();
    // Nothing of them is read while they are hidden. Shown again, they are as they are by then.
    let read = 0;
    demo.hooks.intercept = (_method, url) => {
      if (url.startsWith(FOLDER)) read += 1;
      return undefined;
    };
    await act(async () => app.calendar().reload());
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, 200)));
    expect(read).toBe(0);
    await host("supper", { name: "Studio supper" });
    await act(() => app.calendar().setPrefs((prefs) => ({ ...prefs, hidden: [] })));
    await app.until(() => app.events().length === 3);
  });

  it("say so when they can't be read, and leave the calendar as it is", async () => {
    await host("launch");
    failing(FOLDER, refused);
    const app = await open();
    expect(app.calendar().hosted).toMatchObject({ status: "failed", problem: FAILED });
    expect(app.names().length).toBeGreaterThan(0);
    demo.hooks.intercept = undefined;
    await act(() => app.calendar().reload());
    await app.until(() => app.events().length === 1);
    expect(app.calendar().hosted.problem).toBeUndefined();
    // Out of reach later on, what was there stays without a word.
    failing(FOLDER);
    await act(() => app.calendar().reload());
    await app.until(() => app.calendar().hosted.status === "failed");
    expect(app.calendar().hosted.problem).toBeUndefined();
    expect(app.events()).toHaveLength(1);
  });

  it("keep one that can't be read just now, and say that some may be missing", async () => {
    await host("launch");
    await host("lunch", { name: "Studio lunch" });
    const app = await open();
    await app.until(() => app.events().length === 2);
    failing(`${FOLDER}launch/`, refused);
    await act(() => app.calendar().reload());
    await app.until(() => app.calendar().hosted.problem === PARTIAL);
    expect(app.events()).toHaveLength(2);
    // Known only by its folder, there is still a layer.
    const { items, partial } = await loadHosted(demo.visit().session);
    expect(items.map(({ url }) => url)).toEqual([address("lunch")]);
    expect(partial).toBe(true);
  });

  it("say nothing of their own while the device is offline", async () => {
    await host("launch");
    mocks.connection = "offline";
    failing(FOLDER);
    const app = await open();
    expect(app.calendar().hosted).toMatchObject({ status: "failed", problem: undefined });
    demo.hooks.intercept = undefined;
    mocks.connection = "online";
    await app.draw();
    await app.until(() => app.events().length === 1);
  });

  it("stop loading when the calendar closes", async () => {
    await host("launch");
    for (const answer of [undefined, refused]) {
      const { session, counted } = demo.visit();
      let hold!: () => void;
      const held = new Promise<void>((resolve) => {
        hold = resolve;
      });
      let asked = false;
      const app = await open({
        ...session,
        fetch: async (input, init) => {
          if (String(input) !== FOLDER || !asked) {
            asked ||= String(input) === FOLDER;
            return session.fetch(input, init);
          }
          await held;
          return answer?.() ?? session.fetch(input, init);
        },
      });
      await act(() => app.calendar().reload());
      await new Promise((resolve) => setTimeout(resolve, 200));
      await app.unmount();
      const before = app.calendar().hosted;
      hold();
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(app.calendar().hosted).toBe(before);
      expect(counted.requests).toBeGreaterThan(0);
    }
    const { session, counted } = demo.visit();
    mocks.state = { status: "ready", session };
    const closed = await mount(h(CalendarProvider, { children: null }));
    await closed.unmount();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(counted.trips.flat().some((request) => request.includes(FOLDER))).toBe(false);
  });
});

describe("a hosted event among changes that are being saved", () => {
  const layer = hostedLayer(DEMO_ROOT);
  const uid = `${address("launch")}#it`;
  const data = { name: "Launch drinks", start: at("17:30"), uid };
  const items = [{ url: address("launch"), etag: null, data }];
  const range = [today, addDays(today, 1)] as const;
  const copy = `${DEMO_ROOT}calendar/work/copy.ttl`;
  it("is shown unless a calendar is about to hold it", () => {
    const shown = (
      ...args: [Parameters<typeof hostedInRange>[1], Parameters<typeof hostedInRange>[2]]
    ) => hostedInRange({ items, calendar: layer }, ...args, ...range).length;
    expect(shown([], [])).toBe(1);
    expect(shown([{ url: copy, data }], [])).toBe(0);
    expect(shown([{ url: copy, data }], [{ kind: "delete", url: copy, etag: "1" }])).toBe(1);
    expect(shown([], [{ kind: "create", url: copy, data }])).toBe(0);
  });
  it("is shown only on its own days, and only with a layer", () => {
    expect(
      hostedInRange({ items, calendar: layer }, [], [], addDays(today, 1), addDays(today, 2)),
    ).toEqual([]);
    expect(hostedInRange({ items, calendar: undefined }, [], [], ...range)).toEqual([]);
  });
  it("opens from an address", async () => {
    expect(hostedAddress(encodeRef(address("launch")), DEMO_ROOT)).toBe(address("launch"));
    expect(hostedAddress(encodeRef(copy), DEMO_ROOT)).toBeUndefined();
    expect(hostedAddress("%", DEMO_ROOT)).toBeUndefined();
    const state = { status: "ready", items, calendar: layer, problem: undefined } as const;
    expect(await hostedSelection(state, address("launch"))).toMatchObject({
      id: JSON.stringify([address("launch"), data.start]),
      calendar: layer,
    });
    expect(await hostedSelection(state, address("gone"))).toBeUndefined();
    // Not known to be gone.
    await expect(hostedSelection({ ...state, status: "failed" }, address("gone"))).rejects.toThrow(
      "could not be read",
    );
    await expect(hostedSelection({ ...state, problem: PARTIAL }, address("gone"))).rejects.toThrow(
      "could not be read",
    );
  });
});

it("keeps the colour chosen for hosted events with the account's settings", () => {
  const colour = PALETTE[2] as string;
  const prefs = readPreferences(JSON.stringify({ hostedColour: colour }), 1);
  expect(readPreferences(storedPreferences(prefs), 1).hostedColour).toBe(colour);
  expect(hostedLayer(DEMO_ROOT, prefs.hostedColour).colour).toBe(colour);
  const device = deviceSettings(DEMO_WEBID, () => {});
  expect(device.read().hostedColour).toBeUndefined();
  localStorage.setItem(preferencesKey(DEMO_WEBID), storedPreferences(prefs));
  expect(device.read().hostedColour).toBe(colour);
  // Only a colour of the palette, or a plain one, reaches the screen.
  expect(PALETTE).toContain(hostedLayer(DEMO_ROOT, "url(https://x.example)").colour);
  expect(withAccountPart(prefs, {}, 1).hostedColour).toBeUndefined();
  expect(withAccountPart(prefs, { hostedColour: colour }, 1).hostedColour).toBe(colour);
});
