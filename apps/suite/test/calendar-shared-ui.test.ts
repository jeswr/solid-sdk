// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import "./helpers/british-dates";
import { createEventsRepository, EVENT_STATUS } from "@jeswr/solid-events";
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from "vitest";
import { FRIENDS_ROOT } from "../src/lib/demo-pod/constants";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { seedFriendsPod } from "../src/lib/demo-pod/seed-friends";
import type { PodSession } from "../src/lib/session/pod-session";
import { OWN, READER, type SolidSession, THEIRS, twoPeople } from "./calendar-shared-pods";
import { act, click, deferred, h, key, mount } from "./drive-ui-dom";
import { ALICE, ROOT } from "./forms-pod";

const mocks = vi.hoisted(() => ({
  session: undefined as PodSession | undefined,
  path: "/calendar/week",
  extra: {} as Record<string, string>,
  router: { replace: vi.fn(), push: vi.fn() },
}));
vi.mock("@/lib/session/pod-session", () => ({
  usePodSessionState: () => ({ status: "ready", session: mocks.session }),
  PodSessionProvider: ({ children }: { children: unknown }) => children,
}));
vi.mock(
  "@/components/interim-shell/suite-frame",
  async () => import("../src/components/interim-shell/suite-frame"),
);
vi.mock("next/navigation", () => ({
  usePathname: () => mocks.path,
  useSearchParams: () => new URLSearchParams({ d: "2026-11-01", ...mocks.extra }),
  useRouter: () => mocks.router,
}));
vi.mock("next/link", () => ({
  default: ({ children, ...props }: Record<string, unknown>) => h("a", props, children as string),
}));

import { CalendarApp } from "../src/apps/calendar/components/calendar-app";
import { reminderSink } from "../src/apps/calendar/components/calendar-reminders";
import { CalendarScreen } from "../src/apps/calendar/components/calendar-views";
import { CalendarEditorRoute } from "../src/apps/calendar/components/event-editor";
import { SharedCalendarPage } from "../src/apps/calendar/components/shared-calendar";
import { type CalendarEvent, calendarIO } from "../src/apps/calendar/lib/model";
import { entryDocumentName } from "../src/apps/calendar/state/add-to-calendar";
import { addCalendar } from "../src/apps/calendar/state/added";
import { useEventMutations } from "../src/apps/calendar/state/calendar-context";
import { discoverCalendars } from "../src/apps/calendar/state/repository";
import { SHARED_REFRESH_MS } from "../src/apps/calendar/state/shared-calendars";
import { sharedCalendarHref } from "../src/apps/calendar/state/shared-link";
import { sharedOutboxKey } from "../src/apps/calendar/state/shared-outbox";
import { type CalendarView, PALETTE } from "../src/apps/calendar/state/view";
import * as transport from "../src/apps/events/state/transport";
import { encodeRef } from "../src/lib/refs";

type Pods = Awaited<ReturnType<typeof twoPeople>>;
const meeting: CalendarEvent = {
  name: "Allotment meeting",
  start: new Date(2026, 10, 4, 14),
  end: new Date(2026, 10, 4, 15),
  reminders: [{ triggerOffset: "-PT10M" }],
};
const dayOut: CalendarEvent = { name: "Day out", start: "2026-11-05", end: "2026-11-06" };
let pods: Pods;
let session: SolidSession;

beforeEach(async () => {
  vi.stubGlobal("fetch", async () => new Response(null, { status: 401 }));
  vi.stubGlobal("HTMLButtonElement", window.HTMLButtonElement);
  vi.stubGlobal("HTMLAnchorElement", window.HTMLAnchorElement);
  vi.stubGlobal("HTMLFormElement", window.HTMLFormElement);
  vi.stubGlobal("matchMedia", window.matchMedia);
  vi.stubGlobal("DocumentFragment", (window as unknown as typeof globalThis).DocumentFragment);
  mocks.path = "/calendar/week";
  mocks.extra = {};
  mocks.router.push.mockReset();
  mocks.router.replace.mockReset();
  localStorage.clear();
  window.history.replaceState(null, "", "/calendar/week");
  pods = await twoPeople();
  session = pods.session();
  mocks.session = session;
});
afterEach(() => {
  vi.restoreAllMocks();
});

const PERSONAL = `${OWN}calendar/personal.ttl`;
let slugs = 0;
/** A calendar of Alice's on the reader's list. Its slug is its own: agreements last for the page. */
async function added(
  title: string,
  role: Parameters<Pods["calendar"]>[3],
  events: Record<string, CalendarEvent> = { meeting },
) {
  const made = await pods.calendar(`c${++slugs}`, title, events, role);
  await addCalendar(session, {
    url: made.url,
    title,
    owner: "Alice Meadow",
    colour: PALETTE[2] as string,
  });
  return made;
}
const screen = (view: CalendarView = "week") =>
  h(CalendarApp, { children: h(CalendarScreen, { view }) });
const editor = (eventRef: string) =>
  h(CalendarApp, { children: h(CalendarEditorRoute, { eventRef }) });
const page = () => h(CalendarApp, { children: h(SharedCalendarPage) });
async function until<T>(look: () => T, message = String(look)): Promise<NonNullable<T>> {
  for (let tries = 0; tries < 150; tries++) {
    const found = look();
    if (found) return found as NonNullable<T>;
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, 20)));
  }
  throw new Error(`Never came true: ${message}`);
}
const settle = (ms = 150) => act(() => new Promise<void>((resolve) => setTimeout(resolve, ms)));
const text = () => document.body.textContent ?? "";
const events = (title: string) =>
  [...document.querySelectorAll<HTMLElement>("button.cal-event")].filter((button) =>
    (button.getAttribute("aria-label") ?? button.textContent ?? "").startsWith(title),
  );
const button = (name: string, within: ParentNode = document) =>
  [...within.querySelectorAll<HTMLElement>("button, a, [role=menuitem]")].find(
    (element) =>
      element.getAttribute("aria-label") === name || element.textContent?.trim() === name,
  );
const labelled = (name: string, within: ParentNode = document) =>
  within.querySelector<HTMLElement>(`[aria-label="${name}"]`);
async function press(name: string, within?: ParentNode) {
  await click(await until(() => button(name, within), `a button named ${name}`));
}
async function choose(calendar: string, item: string) {
  const menu = await until(() => labelled(`${calendar} calendar menu`), `${calendar}'s menu`);
  await act(() => menu.focus());
  await key(menu, "Enter");
  await press(item);
}
async function change(input: Element | null | undefined, value: string) {
  const list = input instanceof window.HTMLSelectElement;
  const prototype = list ? window.HTMLSelectElement.prototype : window.HTMLInputElement.prototype;
  await act(() => {
    Object.getOwnPropertyDescriptor(prototype, "value")?.set?.call(input, value);
    input?.dispatchEvent(new Event(list ? "change" : "input", { bubbles: true }));
  });
}
const submit = (form: Element | null | undefined) =>
  act(() => {
    form?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
/** Agree at once for every calendar that waits for it. */
const openAll = () => press("Open with your account");
const form = () => document.querySelector<HTMLElement>(".cal-editor-page");

it("checks just the private invitation from Calendar on a fresh device and offers the host's new time", async () => {
  const host = createDemoPod({ root: ROOT });
  const repository = createEventsRepository({
    fetch: host.fetch,
    storageRoot: ROOT,
    owner: ALICE,
    demo: true,
  });
  const created = new Date("2026-10-01T00:00Z");
  const invitation = await repository.create({
    name: "Lunch at the pier",
    organizer: ALICE,
    startDate: new Date("2026-11-04T16:45Z"),
    eventStatus: EVENT_STATUS.scheduled,
    visibility: "invitees",
    guestListVisible: false,
    publication: "published",
    created,
    modified: created,
  });
  // In-memory transport. The session still enforces exact per-address consent.
  vi.spyOn(transport, "invitationFetch").mockReturnValue(session.fetch);
  const uid = `${invitation.url}#it`;
  const url = `${OWN}calendar/personal/${entryDocumentName(uid)}`;
  const io = calendarIO(session.fetch, OWN);
  const note = "Bring my spare glasses";
  await io.saveEvent(
    url,
    { ...meeting, name: "My lunch", uid, description: note },
    { create: true },
  );
  pods.hooks.intercept = async (method, address) =>
    address === invitation.url
      ? pods.granted.has(address)
        ? host.fetch(address, { method })
        : new Response(null, { status: 401 })
      : undefined;
  await mount(screen());
  await until(() => events("My lunch").length === 1);
  expect(pods.sent.some((request) => request.url === invitation.url)).toBe(false);
  const open = async () => click(await until(() => events("My lunch")[0]));
  await open();
  const first = await until(() => labelled("Invitation time"));
  expect(first.textContent).toContain("You don't have access");
  expect(pods.grants).toEqual([]);
  await press("Open with your account", first);
  const panel = await until(() => button("Update time") && labelled("Invitation time"));
  expect(pods.grants).toEqual([invitation.url]);
  expect(panel.textContent).toMatch(/In your calendar.*14:00.*On the invitation.*16:45/);
  await press("Keep my time", panel);
  expect((await io.loadEvent(url))?.data.start).toEqual(meeting.start);
  await press("Close event details");
  await open();
  await press("Update time");
  await until(() => !document.querySelector(".cal-details"));
  await until(() => events("My lunch")[0]?.getAttribute("aria-label")?.includes("16:45"));
  expect((await io.loadEvent(url))?.data).toMatchObject({
    name: "My lunch",
    description: note,
    reminders: meeting.reminders,
    start: invitation.startDate,
  });
  expect(pods.sent.filter((r) => r.url === invitation.url).every((r) => r.method === "GET")).toBe(
    true,
  );
});

it("asks once for every added calendar after a sign-in, while the person's own stands", async () => {
  const team = await added("Team", "viewer");
  const choir = await added("Choir", "viewer", { dayOut });
  await mount(screen());
  await until(() => events("Team stand-up,").length > 0);
  await until(() => /Choir and Team are private/.test(text()));
  expect(events("Allotment meeting")).toHaveLength(0);
  expect(pods.sent.filter(({ url, who }) => url.startsWith(THEIRS) && who)).toEqual([]);
  await openAll();
  await until(() => events("Allotment meeting").length === 1 && events("Day out").length === 1);
  expect(pods.grants.sort()).toEqual([team.url, team.folder, choir.url, choir.folder].sort());
  expect(text()).not.toContain("are private");
});
it("puts the question off without asking again on the page", async () => {
  await added("Team", "viewer");
  await mount(screen());
  await until(() => /Team is private/.test(text()));
  await press("Not now");
  expect(text()).not.toContain("Team is private");
  expect(text()).toContain("Alice Meadow (pod.example). Private");
  expect(pods.grants).toEqual([]);
});
it("shows the person's own calendar before any other pod has answered", async () => {
  const team = await added("Team", "link");
  const wait = deferred<undefined>();
  pods.hooks.intercept = (_method, url) => (url.startsWith(THEIRS) ? wait.promise : undefined);
  await mount(screen());
  await until(() => events("Team stand-up,").length > 0);
  expect(labelled("Show Team calendar")?.hasAttribute("disabled")).toBe(true);
  await act(() => wait.resolve(undefined));
  await until(() => events("Allotment meeting").length === 1);
  expect(pods.sent.some(({ url }) => url === team.url)).toBe(true);
});
it("says beside a calendar why it shows nothing, and tries again when asked", async () => {
  await added("Team", "link");
  let answer: (url: string) => Response | undefined = () => new Response(null, { status: 503 });
  pods.hooks.intercept = async (_method, url) => (url.startsWith(THEIRS) ? answer(url) : undefined);
  await mount(screen());
  await until(() => /Can't be reached right now/.test(text()));
  expect(events("Team stand-up,").length).toBeGreaterThan(0);
  // The calendar opens and one of its events can't be read.
  answer = (url) =>
    url.endsWith("meeting.ttl")
      ? new Response("not turtle {", { headers: { "content-type": "text/turtle" } })
      : undefined;
  await choose("Team", "Try again");
  await until(() => /Some of its events can't be shown/.test(text()));
  answer = () => undefined;
  await choose("Team", "Try again");
  await until(() => events("Allotment meeting").length === 1);
  expect(text()).toContain("Alice Meadow (pod.example) · View only");
});
it("keeps what a calendar showed while its pod can't be reached, and says so for its events", async () => {
  const team = await added("Team", "link");
  await mount(screen());
  await until(() => events("Allotment meeting").length === 1);
  pods.hooks.intercept = async (_method, url) => {
    if (url.startsWith(THEIRS)) throw new TypeError("Failed to fetch");
    return undefined;
  };
  await act(() => {
    window.dispatchEvent(new window.Event("online"));
  });
  await settle();
  expect(events("Allotment meeting")).toHaveLength(1);
  // The folder's list alone fails.
  pods.hooks.intercept = async (method, url) =>
    url === team.folder && method === "GET" ? new Response(null, { status: 500 }) : undefined;
  await act(() => {
    window.dispatchEvent(new window.Event("online"));
  });
  await until(() => /Its events can't be loaded right now/.test(text()));
  expect(events("Team stand-up,").length).toBeGreaterThan(0);
});
it("looks for other people's changes when the person comes back, though not each time", async () => {
  const team = await added("Team", "link");
  await mount(screen());
  await until(() => events("Allotment meeting").length === 1);
  await pods.alice.saveEvent(`${team.folder}day.ttl`, dayOut, { create: true });
  vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
  const comeBack = async () => {
    await act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await settle();
  };
  await comeBack();
  expect(events("Day out")).toHaveLength(0);
  const now = Date.now();
  vi.spyOn(Date, "now").mockReturnValue(now + SHARED_REFRESH_MS + 1);
  await comeBack();
  await until(() => events("Day out").length === 1);
});
it("offers no change to a calendar the person may only view", async () => {
  await added("Team", "viewer", { meeting, dayOut });
  await mount(screen());
  await openAll();
  await until(() => events("Allotment meeting").length === 1);
  const [event] = events("Allotment meeting");
  expect(event?.hasAttribute("data-draggable")).toBe(false);
  expect(event?.querySelector(".cal-resize-handle")).toBeNull();
  expect(events("Day out")[0]?.hasAttribute("data-draggable")).toBe(false);
  await click(event as HTMLElement);
  const details = await until(() => document.querySelector(".cal-details"));
  expect(details.textContent).toContain(
    "Shared by Alice Meadow (pod.example). You can view it, not change it",
  );
  expect(button("Edit", details)).toBeUndefined();
  expect(button("Delete", details)).toBeUndefined();
  // A copy is the person's own.
  await press("Duplicate", details);
  expect(mocks.router.push).toHaveBeenLastCalledWith(
    expect.stringMatching(/^\/calendar\/e\/new\?/),
  );
  expect(mocks.router.push.mock.lastCall?.[0]).not.toContain(encodeURIComponent(THEIRS));
});
it("refuses the editor of an event the person may only view, or whose calendar didn't open", async () => {
  const team = await added("Team", "viewer");
  const ref = encodeRef(`${team.folder}meeting.ttl`);
  mocks.path = `/calendar/e/${ref}`;
  const first = await mount(editor(ref));
  await until(() => /Couldn't open Team\. Private/.test(text()));
  await first.unmount();
  mocks.path = "/calendar/week";
  const view = await mount(screen());
  await openAll();
  await until(() => events("Allotment meeting").length === 1);
  await view.unmount();
  mocks.path = `/calendar/e/${ref}`;
  await mount(editor(ref));
  await until(() => /You can view Team, not change it/.test(text()));
  expect(form()).toBeNull();
});
it("hides, recolours and removes a calendar, and can put it back", async () => {
  const team = await added("Team", "link");
  const listed = async () => (await discoverCalendars(session)).added;
  await mount(screen());
  await until(() => events("Allotment meeting").length === 1);
  await click(labelled("Show Team calendar") as HTMLElement);
  await until(() => events("Allotment meeting").length === 0);
  expect(events("Team stand-up,").length).toBeGreaterThan(0);
  await click(labelled("Show Team calendar") as HTMLElement);
  await until(() => events("Allotment meeting").length === 1);
  await choose("Team", "Change colour…");
  await click(await until(() => labelled("Red")));
  await submit((await until(() => labelled("Red"))).closest("form"));
  await until(() => !labelled("Red"));
  expect(await listed()).toMatchObject([{ url: team.url, colour: PALETTE[4] }]);
  await choose("Team", "Remove from my calendars");
  await until(() => events("Allotment meeting").length === 0);
  expect(await listed()).toEqual([]);
  await press("Undo");
  await until(() => events("Allotment meeting").length === 1);
  expect(await listed()).toMatchObject([{ url: team.url, title: "Team", owner: "Alice Meadow" }]);
  // Alice's calendar was only ever read.
  expect(
    pods.sent.filter(
      ({ url, method }) => url.startsWith(THEIRS) && !["GET", "HEAD"].includes(method),
    ),
  ).toEqual([]);
});
it("says when the list couldn't be changed, and leaves it as it was", async () => {
  await added("Team", "link");
  await mount(screen());
  await until(() => events("Allotment meeting").length === 1);
  pods.hooks.intercept = async (method, url) =>
    url.startsWith(OWN) && method === "PUT" ? new Response(null, { status: 500 }) : undefined;
  await choose("Team", "Change colour…");
  await submit((await until(() => labelled("Red"))).closest("form"));
  await until(() => /Couldn't save the colour/.test(text()));
  await key(document.activeElement as HTMLElement, "Escape");
  await until(() => !labelled("Red"));
  await choose("Team", "Remove from my calendars");
  await until(() => /Couldn't remove Team/.test(text()));
  expect(events("Allotment meeting")).toHaveLength(1);
});
it("reminds the person of another's events only once they turn that on", async () => {
  // Keep the reminder due both before and after opt-in, however long the pod takes to load.
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 10, 4, 14) });
  onTestFinished(() => {
    vi.useRealTimers();
  });
  await added("Team", "link", {
    soon: {
      ...meeting,
      name: "Starting soon",
      start: new Date(Date.now() + 10 * 60_000),
      end: new Date(Date.now() + 60 * 60_000),
    },
  });
  const deliver = vi.spyOn(reminderSink, "deliver").mockImplementation(() => {});
  const titles = () => deliver.mock.calls.map(([{ title }]) => title);
  await mount(screen());
  await until(() => labelled("Team calendar menu"));
  await until(() => events("Starting soon").length === 1);
  await settle(300);
  expect(titles().filter((title) => title.includes("Starting soon"))).toEqual([]);
  await choose("Team", "Turn on reminders");
  await until(() => titles().some((title) => title.includes("Starting soon")));
  await choose("Team", "Turn off reminders");
  expect(localStorage.getItem(`suite:calendar:${READER}`)).not.toContain("reminders");
});

// Changing someone else's calendar.
const names = async (folder: string) =>
  (await pods.alice.eventsInRange(folder, new Date(2026, 9, 1), new Date(2026, 11, 1), "UTC"))
    .map(({ data }) => data.name)
    .sort();
async function editing(role: "editor" | "viewer" = "editor") {
  const team = await added("Team", role);
  const view = await mount(screen());
  await openAll();
  await until(() => events("Allotment meeting").length === 1);
  return { team, view };
}
it("saves a new event in a calendar the person may change, chosen by them", async () => {
  const { team, view } = await editing();
  mocks.path = "/calendar/e/new";
  mocks.extra = { start: "2026-11-06", end: "2026-11-07", return: "/calendar/week?d=2026-11-01" };
  await view.render(editor("new"));
  const field = await until(() => form() && labelled("Calendar", form() as HTMLElement));
  // Theirs is offered under its own heading, and is never the one picked for the person.
  expect((field as HTMLSelectElement).value).toMatch(new RegExp(`^${OWN}`));
  expect(field.querySelector('optgroup[label="Shared with me"]')?.textContent).toBe(
    "Team · Alice Meadow",
  );
  await change(labelled("Title", form() as HTMLElement), "Seed swap");
  await change(field, `${team.url}#it`);
  expect(form()?.textContent).toContain(
    "Alice Meadow keeps this calendar. Everyone who can open it sees the event.",
  );
  await submit(form()?.querySelector("form"));
  await until(() => mocks.router.push.mock.calls.length > 0);
  expect(await names(team.folder)).toEqual(["Allotment meeting", "Seed swap"]);
  expect(localStorage.getItem(`suite:calendar:last:${READER}`) ?? "").not.toContain(team.url);
});
it("checks the shared calendar for duplicates and imports a whole file once", async () => {
  const { team } = await editing();
  const file =
    "BEGIN:VCALENDAR\nBEGIN:VEVENT\nUID:seeds\nSUMMARY:Seeds\nDTSTART;VALUE=DATE:20261106\nEND:VEVENT\nEND:VCALENDAR";
  for (const outcome of ["1 event imported", "0 events imported, 1 already in this calendar"]) {
    const input = labelled("Import ICS file") as HTMLInputElement;
    Object.defineProperty(input, "files", {
      configurable: true,
      value: [{ name: "seeds.ics", size: file.length, text: async () => file }],
    });
    await act(() => input.dispatchEvent(new Event("change", { bubbles: true })));
    const dialog = await until(() => document.querySelector<HTMLElement>(".cal-import-dialog"));
    await change(labelled("Target calendar", dialog), `${team.url}#it`);
    await press("Import", dialog);
    await until(() => dialog.querySelector('[role="status"]')?.textContent === outcome);
    await press("Done", dialog);
    await until(() => !document.querySelector(".cal-import-dialog"));
  }
  expect(await names(team.folder)).toEqual(["Allotment meeting", "Seeds"]);
});
it("changes, moves and deletes an event there", async () => {
  const { team, view } = await editing();
  const url = `${team.folder}meeting.ttl`;
  mocks.path = `/calendar/e/${encodeRef(url)}`;
  mocks.extra = { return: "/calendar/week?d=2026-11-01" };
  await view.render(editor(encodeRef(url)));
  await until(() => form());
  await change(labelled("Title", form() as HTMLElement), "Plot meeting");
  await submit(form()?.querySelector("form"));
  await until(() => mocks.router.push.mock.calls.length > 0);
  expect((await pods.alice.loadEvent(url))?.data.name).toBe("Plot meeting");
  mocks.path = "/calendar/week";
  mocks.extra = {};
  await view.render(screen());
  await until(() => events("Plot meeting").length === 1);
  const [event] = events("Plot meeting");
  expect(event?.hasAttribute("data-draggable")).toBe(true);
  await click(event as HTMLElement);
  await press("Delete", await until(() => document.querySelector(".cal-details")));
  // It can't be undone, so it is asked first.
  const ask = await until(() => document.querySelector('[role="alertdialog"]'));
  expect(ask.textContent).toContain("Delete 'Plot meeting' from Team?");
  await press("Cancel", ask);
  await until(() => !document.querySelector('[role="alertdialog"]'));
  expect(await pods.alice.loadEvent(url)).not.toBeNull();
  await press("Delete", document.querySelector(".cal-details") as HTMLElement);
  await press("Delete", await until(() => document.querySelector('[role="alertdialog"]')));
  await until(() => events("Plot meeting").length === 0);
  expect(await names(team.folder)).toEqual([]);
  expect(text()).toContain("Deleted 'Plot meeting'");
  expect(button("Undo")).toBeUndefined();
});
it("changes one repeat of a series there, and moves an event from there to the person's own", async () => {
  const team = await added("Team", "editor", {
    weekly: { ...meeting, name: "Watering", recurrence: { frequency: "WEEKLY", count: 4 } },
    dayOut,
  });
  const view = await mount(screen());
  await openAll();
  await until(() => events("Watering").length === 1);
  const edit = async (name: string, occurrence: string) => {
    mocks.router.push.mockReset();
    const url = `${team.folder}${name}.ttl`;
    mocks.path = `/calendar/e/${encodeRef(url)}`;
    mocks.extra = { occurrence, return: "/calendar/week?d=2026-11-01" };
    await view.render(editor(encodeRef(url)));
    await until(() => form());
  };
  await edit("weekly", new Date(2026, 10, 4, 14).toISOString());
  await change(labelled("Title", form() as HTMLElement), "Deep watering");
  await submit(form()?.querySelector("form"));
  await press("This event");
  await until(() => mocks.router.push.mock.calls.length > 0);
  expect(await names(team.folder)).toEqual([
    "Day out",
    "Deep watering",
    "Watering",
    "Watering",
    "Watering",
  ]);
  await edit("dayOut", "2026-11-05");
  await change(labelled("Calendar", form() as HTMLElement), `${PERSONAL}#it`);
  await submit(form()?.querySelector("form"));
  await until(() => mocks.router.push.mock.calls.length > 0);
  expect(await names(team.folder)).not.toContain("Day out");
  const own = calendarIO(session.fetch, OWN);
  const mine = await own.eventsInRange(
    PERSONAL.replace(/\.ttl$/, "/"),
    new Date(2026, 10, 5),
    new Date(2026, 10, 6),
  );
  const moved = mine.find(({ data }) => data.name === "Day out");
  if (!moved) throw new Error("It is in the person's own calendar now");
  // And back again: it goes as a new event, which says nothing of where it was.
  mocks.router.push.mockReset();
  mocks.path = `/calendar/e/${encodeRef(moved.url)}`;
  await view.render(editor(encodeRef(moved.url)));
  await until(() => form());
  await change(labelled("Calendar", form() as HTMLElement), `${team.url}#it`);
  await submit(form()?.querySelector("form"));
  await until(() => mocks.router.push.mock.calls.length > 0);
  expect((await session.fetch(moved.url)).status).toBe(404);
  const there = await pods.alice.eventsInRange(
    team.folder,
    new Date(2026, 10, 5),
    new Date(2026, 10, 6),
  );
  expect(there.map(({ data }) => data.name)).toEqual(["Day out"]);
  expect(there[0]?.data.uid).not.toBe(moved.data.uid);
  expect(await (await pods.theirs.as(ALICE)(there[0]?.url as string)).text()).not.toContain(OWN);
});
it("keeps a quick event's text until someone else's pod has saved it", async () => {
  const { team, view } = await editing();
  mocks.path = "/calendar/month";
  await view.render(screen("month"));
  const day = await until(() =>
    document.querySelector<HTMLElement>('.cal-month [data-day="2026-11-06"]'),
  );
  await act(() => day.focus());
  await key(day, "Enter");
  const quick = await until(() => document.querySelector<HTMLElement>(".cal-quick"));
  await change(labelled("Title", quick), "Seed swap");
  await change(labelled("Calendar", quick), `${team.url}#it`);
  pods.hooks.intercept = async (method) =>
    method === "PUT" ? new Response(null, { status: 500 }) : undefined;
  await submit(quick.querySelector("form"));
  await until(() => /pod\.example didn't save the change/.test(quick.textContent ?? ""));
  expect((labelled("Title", quick) as HTMLInputElement).value).toBe("Seed swap");
  delete pods.hooks.intercept;
  await submit(quick.querySelector("form"));
  await until(() => !document.querySelector(".cal-quick"));
  expect(await names(team.folder)).toEqual(["Allotment meeting", "Seed swap"]);
});
it("keeps what was typed when the save is refused, and says why", async () => {
  const { team, view } = await editing();
  const url = `${team.folder}meeting.ttl`;
  mocks.path = `/calendar/e/${encodeRef(url)}`;
  await view.render(editor(encodeRef(url)));
  await until(() => form());
  await change(labelled("Title", form() as HTMLElement), "Plot meeting");
  await team.adapter.setPerson(team.url, READER, "viewer", { narrowOnly: true });
  await submit(form()?.querySelector("form"));
  await until(() => /Alice Meadow doesn't let you change Team/.test(form()?.textContent ?? ""));
  expect((labelled("Title", form() as HTMLElement) as HTMLInputElement).value).toBe("Plot meeting");
  expect((await pods.alice.loadEvent(url))?.data.name).toBe("Allotment meeting");
});
it("needs a connection to change someone else's calendar, and leaves nothing waiting", async () => {
  const { team, view } = await editing();
  const url = `${team.folder}meeting.ttl`;
  mocks.path = `/calendar/e/${encodeRef(url)}`;
  await view.render(editor(encodeRef(url)));
  await until(() => form());
  await change(labelled("Title", form() as HTMLElement), "Plot meeting");
  const online = vi.spyOn(window.navigator, "onLine", "get").mockReturnValue(false);
  pods.sent.length = 0;
  await submit(form()?.querySelector("form"));
  await until(() => /Changes to Team need a connection/.test(form()?.textContent ?? ""));
  expect((labelled("Title", form() as HTMLElement) as HTMLInputElement).value).toBe("Plot meeting");
  online.mockReturnValue(true);
  await act(() => {
    window.dispatchEvent(new window.Event("online"));
  });
  await settle(300);
  expect(pods.sent.filter(({ method }) => method === "PUT")).toEqual([]);
  expect((await pods.alice.loadEvent(url))?.data.name).toBe("Allotment meeting");
});

const waiting = () => JSON.parse(localStorage.getItem(sharedOutboxKey(session)) ?? "{}").writes;
it("lets the person keep an edit when the connection drops at the instant they press Save", async () => {
  const { team, view } = await editing();
  const url = `${team.folder}meeting.ttl`;
  mocks.path = `/calendar/e/${encodeRef(url)}`;
  await view.render(editor(encodeRef(url)));
  const loaded = await until(() => form());
  await change(labelled("Title", loaded), "Bring seedlings");
  // The browser has not delivered the offline event yet.
  const online = vi.spyOn(window.navigator, "onLine", "get").mockReturnValue(false);
  await submit(loaded.querySelector("form"));
  await until(() => loaded.textContent?.includes("Save again to keep your change on this device"));
  expect(waiting()).toEqual([]);
  await submit(loaded.querySelector("form"));
  await until(() => mocks.router.push.mock.calls.length > 0);
  expect(waiting()).toMatchObject([{ kind: "update", data: { name: "Bring seedlings" } }]);
  expect((await pods.alice.loadEvent(url))?.data.name).toBe(meeting.name);
  online.mockReturnValue(true);
  await act(() => window.dispatchEvent(new window.Event("online")));
  await until(() => !waiting().length);
  expect((await pods.alice.loadEvent(url))?.data.name).toBe("Bring seedlings");
});
async function disconnected() {
  const online = vi.spyOn(window.navigator, "onLine", "get").mockReturnValue(false);
  pods.hooks.intercept = async () => {
    throw new TypeError("No connection");
  };
  await act(() => window.dispatchEvent(new window.Event("offline")));
  return async (intercept?: Pods["hooks"]["intercept"]) => {
    if (intercept) pods.hooks.intercept = intercept;
    else delete pods.hooks.intercept;
    online.mockReturnValue(true);
    await act(() => window.dispatchEvent(new window.Event("online")));
  };
}
async function changeOffline(view: Awaited<ReturnType<typeof mount>>, url: string, title: string) {
  mocks.path = `/calendar/e/${encodeRef(url)}`;
  mocks.router.push.mockReset();
  await view.render(editor(encodeRef(url)));
  const loaded = await until(() => form());
  expect(loaded.textContent).toContain("Changes stay on this device");
  await change(labelled("Title", loaded), title);
  await submit(loaded.querySelector("form"));
  await until(() => mocks.router.push.mock.calls.length > 0);
  expect(text()).toContain("Saved on this device, will sync");
  mocks.path = "/calendar/week";
  await view.render(screen());
  await until(() => events(title).length === 1);
}
it("remembers each calendar's own editing permission while another is still opening", async () => {
  const fast = await added("Early", "editor");
  const slow = await added("Later", "viewer", { meeting: dayOut });
  const publicEvent = { ...dayOut, name: "Open garden" };
  const last = await added("Garden", "link", { garden: publicEvent });
  const firstAnswer = deferred<void>();
  const wait = deferred<void>();
  pods.hooks.intercept = async (method, url) => {
    if (method === "HEAD" && url === last.folder) await firstAnswer.promise;
    if (method === "HEAD" && url === slow.folder && pods.granted.has(slow.folder))
      await wait.promise;
    return undefined;
  };
  const view = await mount(screen());
  await until(
    () => text().includes("Early") && text().includes("Later") && text().includes("are private"),
  );
  await openAll();
  await until(() => events("Allotment meeting").length === 1);
  const key = Object.keys(localStorage).find((key) => key.endsWith("\u0000editable"));
  if (!key) throw new Error("Missing editable calendars");
  expect(JSON.parse(localStorage.getItem(key) ?? "[]")).toEqual([fast.url]);
  await act(() => wait.resolve());
  await until(() => events(dayOut.name).length === 1);
  expect(JSON.parse(localStorage.getItem(key) ?? "[]")).toEqual([fast.url]);
  // The link calendar has not answered even the first, anonymous request yet.
  expect(events(publicEvent.name)).toHaveLength(0);
  await act(() => firstAnswer.resolve());
  await until(() => events(publicEvent.name).length === 1);
  expect(JSON.parse(localStorage.getItem(key) ?? "[]")).toEqual([fast.url]);
  await view.unmount();
});
it("confirms that a shared deletion is permanent before keeping it offline and sending it once", async () => {
  const { team } = await editing();
  const url = `${team.folder}meeting.ttl`;
  const reconnect = await disconnected();
  pods.sent.length = 0;
  await click(await until(() => events(meeting.name)[0]));
  await press("Delete", await until(() => document.querySelector(".cal-details")));
  const confirm = await until(() => document.querySelector('[role="alertdialog"]'));
  expect(confirm.textContent).toContain("can't be brought back");
  await press("Delete", confirm);
  await until(() => events(meeting.name).length === 0);
  expect(waiting()).toMatchObject([{ kind: "delete", url }]);
  expect((await pods.alice.loadEvent(url))?.data.name).toBe(meeting.name);
  expect(pods.sent.filter((r) => r.method === "DELETE")).toEqual([]);
  await reconnect();
  await until(() => !waiting().length);
  expect(pods.sent.filter((r) => r.method === "DELETE" && r.url === url)).toHaveLength(1);
  expect(await names(team.folder)).toEqual([]);
});
it("opens an event from the saved copy offline and sends both edits in order on reconnect", async () => {
  const { team, view } = await editing();
  const url = `${team.folder}meeting.ttl`;
  const reconnect = await disconnected();
  pods.sent.length = 0;
  await changeOffline(view, url, "Plot meeting");
  await changeOffline(view, url, "Seeds and plots");
  expect(waiting()).toHaveLength(2);
  expect(pods.sent.some(({ method }) => method === "PUT")).toBe(false);
  expect((await pods.alice.loadEvent(url))?.data.name).toBe(meeting.name);
  await reconnect();
  await until(() => !waiting().length);
  expect((await pods.alice.loadEvent(url))?.data.name).toBe("Seeds and plots");
  const sent = pods.sent.filter((r) => r.url === url && r.method === "PUT");
  expect(sent).toHaveLength(2);
  expect(new Headers(sent[0]?.init.headers).get("if-match")).not.toBe(
    new Headers(sent[1]?.init.headers).get("if-match"),
  );
});
it("reopens a previously editable calendar offline but never uses saved access to send a change", async () => {
  const { team, view } = await editing();
  const url = `${team.folder}meeting.ttl`;
  await settle();
  await view.unmount();
  pods.granted.clear();
  session = pods.session();
  mocks.session = session;
  const reconnect = await disconnected();
  const again = await mount(screen());
  await until(() => events(meeting.name).length === 1);
  await changeOffline(again, url, "Weekend plans");
  pods.sent.length = 0;
  await reconnect();
  await until(() =>
    text().includes("Open Team with your account to send the changes saved on this device."),
  );
  expect(pods.sent.filter(({ url, who }) => url.startsWith(THEIRS) && who)).toEqual([]);
  expect((await pods.alice.loadEvent(url))?.data.name).toBe(meeting.name);
  await openAll();
  await until(() => !waiting().length);
  expect((await pods.alice.loadEvent(url))?.data.name).toBe("Weekend plans");
});
it("keeps an offline event on this device until the reader opens that calendar again with their account", async () => {
  const { team, view } = await editing();
  const reconnect = await disconnected();
  mocks.path = "/calendar/e/new";
  mocks.extra = { start: "2026-11-06", end: "2026-11-07" };
  await view.render(editor("new"));
  const loaded = await until(() => form());
  await change(labelled("Title", loaded), "Seed swap");
  await change(labelled("Calendar", loaded), `${team.url}#it`);
  await submit(loaded.querySelector("form"));
  await until(() => mocks.router.push.mock.calls.length > 0);
  expect(waiting()).toMatchObject([{ kind: "create", data: { name: "Seed swap" } }]);
  await view.unmount();
  pods.granted.clear();
  pods.sent.length = 0;
  session = pods.session();
  mocks.session = session;
  await reconnect();
  mocks.path = "/calendar/week";
  mocks.extra = {};
  await mount(screen());
  await until(() =>
    text().includes("Open Team with your account to send the changes saved on this device."),
  );
  expect(pods.sent.filter(({ url, who }) => url.startsWith(THEIRS) && who)).toEqual([]);
  expect(await names(team.folder)).toEqual([meeting.name]);
  await openAll();
  await until(() => !waiting().length);
  expect(await names(team.folder)).toEqual([meeting.name, "Seed swap"]);
  expect(
    pods.sent.filter(({ method, url }) => url.startsWith(THEIRS) && method === "PUT"),
  ).toHaveLength(1);
});
it("waits for the new permission check on reconnect, even with this page still open", async () => {
  const { team, view } = await editing();
  const url = `${team.folder}meeting.ttl`;
  const reconnect = await disconnected();
  await changeOffline(view, url, "Pending review");
  const wait = deferred<void>();
  pods.sent.length = 0;
  await reconnect(async (method, address) => {
    if (method === "HEAD" && address === team.folder) {
      await wait.promise;
      return new Response(null, { status: 403 });
    }
    return undefined;
  });
  await until(() => pods.sent.some((r) => r.method === "HEAD" && r.url === team.folder));
  expect(waiting()).toMatchObject([{ kind: "update", data: { name: "Pending review" } }]);
  await act(() => wait.resolve());
  const notice = await until(() => labelled("Unsent calendar change"));
  expect(notice.textContent).toContain("You don't have access to change Team any more.");
  expect(notice.textContent).toContain("Pending review");
  expect(pods.sent.filter((r) => r.url === url && r.method === "PUT")).toEqual([]);
  expect((await pods.alice.loadEvent(url))?.data.name).toBe(meeting.name);
});
it("keeps a draft available when a private calendar refuses access after a restart", async () => {
  const { team, view } = await editing();
  const url = `${team.folder}meeting.ttl`;
  const reconnect = await disconnected();
  await changeOffline(view, url, "Check my notes");
  await view.unmount();
  pods.granted.clear();
  session = pods.session();
  mocks.session = session;
  await reconnect();
  const reopened = await mount(screen());
  await until(() => text().includes("Open Team with your account to send"));
  pods.sent.length = 0;
  pods.hooks.intercept = async (_method, address) =>
    address.startsWith(THEIRS) ? new Response(null, { status: 403 }) : undefined;
  await openAll();
  const notice = await until(() => labelled("Unsent calendar change"));
  expect(notice.textContent).toContain("You don't have access to change Team any more.");
  expect(button("Save a copy…", notice)).toBeTruthy();
  expect(waiting()).toMatchObject([{ stopped: "access", data: { name: "Check my notes" } }]);
  expect(pods.sent.filter((r) => r.url === url && r.method === "PUT")).toEqual([]);
  mocks.path = `/calendar/e/${encodeRef(url)}`;
  await reopened.render(editor(encodeRef(url)));
  await until(() => text().includes("You don't have access to Team."));
  expect(waiting()).toHaveLength(1);
});
it("keeps the draft and offers a personal copy if the owner withdrew editing while offline", async () => {
  const { team, view } = await editing();
  const url = `${team.folder}meeting.ttl`;
  const reconnect = await disconnected();
  await changeOffline(view, url, "Notes for my plot");
  await team.adapter.setPerson(team.url, READER, "viewer", { narrowOnly: true });
  await reconnect();
  const notice = await until(() => labelled("Unsent calendar change"));
  expect(notice.textContent).toContain("You don't have access to change Team any more.");
  expect(notice.textContent).toContain("Notes for my plot");
  expect(waiting()).toMatchObject([{ stopped: "access", data: { name: "Notes for my plot" } }]);
  expect((await pods.alice.loadEvent(url))?.data.name).toBe(meeting.name);
  await until(() => events(meeting.name).length === 1);
  await press("Save a copy…", notice);
  expect(mocks.router.push).toHaveBeenLastCalledWith(expect.stringContaining("/calendar/e/new?"));
  mocks.path = "/calendar/e/new";
  await view.render(editor("new"));
  const loaded = await until(() => form());
  expect((labelled("Title", loaded) as HTMLInputElement).value).toBe("Notes for my plot");
  await change(labelled("Calendar", loaded), `${PERSONAL}#it`);
  await submit(loaded.querySelector("form"));
  await until(() => mocks.router.push.mock.calls.length === 3);
  mocks.path = "/calendar/week";
  await view.render(screen());
  await until(() => events("Notes for my plot").length === 1);
  await press("Discard change…");
  const confirm = await until(() => document.querySelector('[role="alertdialog"]'));
  expect(confirm.textContent).toContain("can't be undone");
  await press("Cancel", confirm);
  expect(waiting()).toHaveLength(1);
  await press("Discard change…");
  await press("Discard change");
  await until(() => !waiting().length);
  expect(events("Notes for my plot")).toHaveLength(1);
  expect((await pods.alice.loadEvent(url))?.data.name).toBe(meeting.name);
});
it("shows both versions when someone else has changed the shared event and never forces a retry", async () => {
  const { team, view } = await editing();
  const url = `${team.folder}meeting.ttl`;
  const reconnect = await disconnected();
  await changeOffline(view, url, "My plot");
  const etag = (await pods.alice.loadEvent(url))?.etag;
  if (!etag) throw new Error("Missing original version");
  await pods.alice.saveEvent(url, { ...meeting, name: "Someone else's plan" }, { etag });
  await reconnect();
  const notice = await until(() => labelled("Unsent calendar change"));
  expect(notice.textContent).toContain("The event changed in Team");
  expect(notice.textContent).toContain("My plot");
  expect(button("Try again", notice)).toBeUndefined();
  await until(() => events("Someone else's plan").length === 1);
  expect((await pods.alice.loadEvent(url))?.data.name).toBe("Someone else's plan");
  expect(waiting()).toMatchObject([{ stopped: "changed" }]);
});

it("refuses a change to a calendar the person may only view, wherever it is asked for", async () => {
  const team = await added("Team", "link");
  let write: ReturnType<typeof useEventMutations> | undefined;
  const Probe = () => {
    write = useEventMutations();
    return null;
  };
  await mount(
    h(CalendarApp, {
      children: [h(CalendarScreen, { view: "week", key: 1 }), h(Probe, { key: 2 })],
    }),
  );
  await until(() => events("Allotment meeting").length === 1);
  pods.sent.length = 0;
  await act(async () => {
    await expect(write?.create(`${team.folder}new.ttl`, dayOut)).rejects.toThrow(
      "You can only view Team.",
    );
  });
  expect(pods.sent).toEqual([]);
});
it("stops opening calendars when the person leaves", async () => {
  for (let n = 0; n < 8; n++) await added(`Team ${n}`, "link", {});
  const wait = deferred<undefined>();
  pods.hooks.intercept = (_method, url) => (url.startsWith(THEIRS) ? wait.promise : undefined);
  const documents = () =>
    new Set(
      pods.sent
        .map(({ url }) => url)
        .filter((url) => url.startsWith(THEIRS) && url.endsWith(".ttl")),
    ).size;
  const view = await mount(screen());
  await until(() => documents() === 6);
  await view.unmount();
  wait.resolve(undefined);
  await settle(300);
  expect(documents()).toBe(6);
});

// The page a link opens.
const visit = (url: string) => {
  mocks.path = "/calendar/shared";
  const href = new URL(sharedCalendarHref(url), "https://suite.example");
  mocks.extra = { calendar: href.searchParams.get("calendar") as string };
  return mount(page());
};
it("asks before opening a private calendar, then offers to add it", async () => {
  const team = await pods.calendar("invite", "Team", { meeting }, "editor");
  await visit(team.url);
  await until(() => /This calendar is private/.test(text()));
  expect(pods.sent.filter(({ url, who }) => url.startsWith(THEIRS) && who)).toEqual([]);
  await openAll();
  await until(() => /From .*pod\.example.*You can view and change it/.test(text()));
  await press("Add to my calendars");
  await until(() => /It is in your calendars/.test(text()));
  expect((await discoverCalendars(session)).added).toMatchObject([
    { url: team.url, title: "Team" },
  ]);
  // It covers a folder, so it is never kept on the device.
  expect(Object.keys(localStorage).filter((key) => key.includes("agreed"))).toEqual([]);
  expect([...pods.granted].sort()).toEqual([team.folder, team.url].sort());
  await press("Remove from my calendars");
  await until(() => button("Add to my calendars"));
  expect((await discoverCalendars(session)).added).toEqual([]);
  // What the person agreed to for it ended with it.
  expect(pods.granted.size).toBe(0);
});
it("opens a calendar for anyone without the person's account, and offers to use it", async () => {
  const team = await pods.calendar("fair", "Fair", { dayOut }, "link");
  await visit(team.url);
  await until(() => /You can view it\./.test(text()));
  expect(text()).toContain("Were you asked to help keep this calendar?");
  expect(pods.sent.filter(({ url, who }) => url.startsWith(THEIRS) && who)).toEqual([]);
  pods.hooks.intercept = async (method, url) =>
    url.startsWith(OWN) && method === "PUT" ? new Response(null, { status: 500 }) : undefined;
  await press("Add to my calendars");
  await until(() => /Couldn't add this calendar/.test(text()));
});
it("says plainly when a link leads nowhere, to the person's own, or to something else", async () => {
  mocks.path = "/calendar/shared";
  const none = await mount(page());
  await until(() => /This link can't be opened/.test(text()));
  await none.unmount();
  const own = await visit(`${OWN}calendar/work.ttl`);
  await until(() => /This is your own calendar/.test(text()));
  await own.unmount();
  const inside = await visit("https://10.0.0.1/calendar/a.ttl");
  await until(() => /public address/.test(text()));
  expect(pods.sent.filter(({ url }) => url.startsWith("https://10."))).toEqual([]);
  await inside.unmount();
  pods.hooks.intercept = async (_method, url) =>
    url.startsWith(THEIRS)
      ? new Response("<#it> a <https://schema.org/Recipe>.", {
          headers: { "content-type": "text/turtle" },
        })
      : undefined;
  await visit(`${THEIRS}soup.ttl`);
  await until(() => /This isn't a calendar/.test(text()));
});
it("lets the person take a calendar off the list from the page of one that is gone", async () => {
  const team = await added("Team", "link");
  pods.hooks.intercept = async (_method, url) =>
    url.startsWith(team.url) ? new Response(null, { status: 404 }) : undefined;
  await visit(team.url);
  await until(() => /isn't here any more/.test(text()));
  await press("Remove Team from my calendars");
  await until(() => !button("Remove Team from my calendars"));
  expect((await discoverCalendars(session)).added).toEqual([]);
});

// The owner's side.
it("shares one of the person's own calendars from its menu, and marks it in the sidebar", async () => {
  const view = await mount(screen());
  await until(() => events("Team stand-up,").length > 0);
  expect(document.querySelector(".cal-shared-mark")).toBeNull();
  await choose("Personal", "Share…");
  const dialog = await until(() => document.querySelector('[role="dialog"]'));
  await until(() => /People see every event in Personal, now and later/.test(text()));
  expect(dialog.textContent).toContain("Your other calendars stay private.");
  expect(dialog.textContent).toContain("Editors can also add, change and delete events.");
  const picker = await until(() => dialog.querySelector<HTMLElement>('input[role="combobox"]'));
  await change(picker, "https://bob.example/card#me");
  await key(picker, "Enter");
  await press("Share", dialog);
  await until(() => document.querySelector(".cal-shared-mark"));
  expect(document.querySelector(".cal-shared-mark")?.textContent).toBe("Shared with 1 person");
  await press("Done", dialog);
  // The editor says so too, where the event's calendar is chosen.
  mocks.path = "/calendar/e/new";
  mocks.extra = { start: "2026-11-06", end: "2026-11-07", cal: `${PERSONAL}#it` };
  await view.render(editor("new"));
  await until(() => /Shared with 1 person/.test(form()?.textContent ?? ""));
});

it("works in the demo, where the friends' calendar opens at once", async () => {
  const friends = createDemoPod({
    root: FRIENDS_ROOT,
    seed: await seedFriendsPod(Date.UTC(2026, 10, 1, 12)),
  });
  const { fetch, subscribe, webId, displayName, storageUrl } = session;
  mocks.session = {
    ...{ mode: "demo", webId, displayName, storageUrl, subscribe, reset: async () => {} },
    fetch: (input, init) =>
      String(input).startsWith(FRIENDS_ROOT) ? friends.fetch(input, init) : fetch(input, init),
  };
  const view = await visit(`${FRIENDS_ROOT}calendar/work.ttl`);
  await until(() => /You can view it\./.test(text()));
  await press("Add to my calendars");
  await until(() => /It is in your calendars/.test(text()));
  mocks.path = "/calendar/week";
  mocks.extra = {};
  await view.render(screen());
  await until(() => labelled("Show Team calendar calendar"));
  expect(text()).toContain("friends.demo.pod · View only");
  await choose("Work", "Share…");
  await until(() => /People see every event in Work/.test(text()));
  await until(() => document.querySelector('[role="dialog"] input[role="combobox"]'));
});
