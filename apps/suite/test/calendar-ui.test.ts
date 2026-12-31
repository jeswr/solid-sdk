// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6.2-Astra
// AUTHORED-BY GPT-6.3 Astra
import "./helpers/british-dates";
import { StrictMode } from "react";
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from "vitest";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { buildDemoSeed, DEMO_ROOT, DEMO_WEBID } from "../src/lib/demo-pod/seed";
import { mailDraftLink, readMailDraft } from "../src/lib/mail-draft";
import type { PodSession } from "../src/lib/session/pod-session";
import { act, click, deferred, h, key, mount } from "./drive-ui-dom";
import { handOver } from "./helpers/hand-over";

const mocks = vi.hoisted(() => ({
  session: undefined as PodSession | undefined,
  status: "ready" as "ready" | "loading" | "error" | "signed-out",
  path: "/calendar/week",
  date: "2026-11-01",
  query: "",
  extra: {} as Record<string, string>,
  router: { replace: vi.fn(), push: vi.fn() },
  /** Account settings, or no shell around the calendar. */
  preferences: undefined as
    | undefined
    | { ready: boolean; preferences: { offline: boolean; weekStart?: number | null } },
}));
vi.mock("@/shell/settings/preferences", async (original) => ({
  ...(await original<typeof import("../src/shell/settings/preferences")>()),
  useOptionalPreferences: () => mocks.preferences,
}));
vi.mock("@/lib/session/pod-session", () => ({
  usePodSessionState: () =>
    mocks.status === "ready"
      ? { status: "ready", session: mocks.session }
      : mocks.status === "signed-out"
        ? { status: "signed-out" }
        : mocks.status === "loading"
          ? { status: "loading" }
          : { status: "error", error: new Error("storage") },
  PodSessionProvider: ({ children }: { children: unknown }) => children,
}));
vi.mock(
  "@/components/interim-shell/suite-frame",
  async () => import("../src/components/interim-shell/suite-frame"),
);
vi.mock("next/navigation", () => ({
  usePathname: () => mocks.path,
  useSearchParams: () =>
    new URLSearchParams(
      mocks.extra.fromMail ? mocks.extra : { d: mocks.date, q: mocks.query, ...mocks.extra },
    ),
  useRouter: () => mocks.router,
}));
vi.mock("next/link", () => ({
  default: ({ children, onNavigate, prefetch: _, ...props }: Record<string, unknown>) =>
    h("a", { onClick: onNavigate, ...props }, children as string),
}));

import { CalendarApp } from "../src/apps/calendar/components/calendar-app";
import { CalendarScreen, CalendarSearch } from "../src/apps/calendar/components/calendar-views";
import { CalendarEditorRoute, CalendarSelect } from "../src/apps/calendar/components/event-editor";
import { calendarIO } from "../src/apps/calendar/lib/model";
import {
  CalendarProvider,
  useCalendarState,
  useEventMutations,
  useEventsInRange,
} from "../src/apps/calendar/state/calendar-context";
import { SKIPPED_TIME } from "../src/apps/calendar/state/time-zone";
import {
  type CalendarView,
  type Occurrence,
  PALETTE,
  preferencesKey,
  rangeKey,
  warmWindow,
} from "../src/apps/calendar/state/view";
import { encodeRef } from "../src/lib/refs";
import { answerLeaving, leavingNeedsWarning } from "../src/shell/lib/leave-warning";

const NOW = Date.UTC(2026, 10, 1, 12);
let unsubscribe: (() => void) | undefined;
let notify: ((url: string) => void) | undefined;
beforeEach(async () => {
  mocks.path = "/calendar/week";
  mocks.date = "2026-11-01";
  mocks.query = "";
  mocks.extra = {};
  mocks.preferences = undefined;
  mocks.status = "ready";
  mocks.router.replace.mockReset();
  mocks.router.push.mockReset();
  localStorage.clear();
  Object.defineProperty(window.navigator, "language", { value: "en-GB", configurable: true });
  Object.defineProperty(window.navigator, "languages", {
    value: ["en-GB"],
    configurable: true,
  });
  const pod = createDemoPod({ root: DEMO_ROOT, seed: await buildDemoSeed(NOW), now: () => NOW });
  const listeners = new Set<(url: string) => void>();
  unsubscribe = pod.subscribe((url) => {
    for (const listener of listeners) listener(url);
  });
  notify = (url) => {
    for (const listener of listeners) listener(url);
  };
  mocks.session = {
    mode: "demo",
    webId: DEMO_WEBID,
    displayName: "Alice",
    storageUrl: DEMO_ROOT,
    fetch: pod.fetch,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    reset: vi.fn(),
  };
  vi.stubGlobal("HTMLButtonElement", window.HTMLButtonElement);
  vi.stubGlobal("HTMLAnchorElement", window.HTMLAnchorElement);
  vi.stubGlobal("HTMLFormElement", window.HTMLFormElement);
});
afterEach(() => {
  unsubscribe?.();
});
function screen(view: CalendarView = "week") {
  return h(CalendarApp, { children: h(CalendarScreen, { view }) });
}
async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 80));
  });
}
it("uses the shared week start only while the account has chosen one", async () => {
  const view = await mount(screen());
  try {
    const first = () => view.host.querySelector('[data-slot$=":0"]')?.getAttribute("data-slot");
    await settle();
    expect(first()).toBe("2026-10-26:0");
    for (const [weekStart, date] of [
      [0, "2026-11-01"],
      [6, "2026-10-31"],
      [null, "2026-10-26"],
    ] as const) {
      mocks.preferences = { ready: true, preferences: { offline: true, weekStart } };
      await view.render(screen());
      await settle();
      expect(first()).toBe(`${date}:0`);
    }
  } finally {
    await view.unmount();
  }
});

function buttons(host: HTMLElement, title: string) {
  return [...host.querySelectorAll<HTMLButtonElement>("button.cal-event")].filter((button) =>
    (button.getAttribute("aria-label") ?? button.textContent ?? "").startsWith(title),
  );
}

it.each([
  ["", false],
  [" on a pod with no calendar yet", true],
])("lists the events of a file handed over by Connect%s, and adds none yet", async (_, empty) => {
  if (empty) await withoutCalendars();
  const writes = vi.fn();
  const session = mocks.session as PodSession;
  mocks.session = {
    ...session,
    fetch: (input, init) => {
      if (init?.method === "PUT" && String(input).includes("calendar")) writes(String(input));
      return session.fetch(input, init);
    },
  };
  await handOver(
    "calendar",
    new File(
      [
        "BEGIN:VCALENDAR\nBEGIN:VEVENT\nUID:a\nSUMMARY:Choir practice\nDTSTART:20261110T180000Z\nEND:VEVENT\nEND:VCALENDAR",
      ],
      "mine.ics",
    ),
  );
  await mount(screen());
  await vi.waitFor(async () => {
    await settle();
    expect(document.querySelector('[aria-label="Events to import"]')?.textContent).toContain(
      "Choir practice",
    );
  });
  expect(writes).not.toHaveBeenCalled();
});

it("renders week recurrence, filters Work everywhere and persists visibility per WebID", async () => {
  const mounted = await mount(screen());
  await settle();
  expect(buttons(mounted.host, "Team stand-up,")).toHaveLength(3);
  const checkbox = mounted.host.querySelector<HTMLElement>(
    '[aria-label="Show Work calendar"]',
  ) as HTMLElement;
  await click(checkbox);
  await settle();
  expect(buttons(mounted.host, "Team stand-up,")).toHaveLength(0);
  expect(localStorage.getItem(`suite:calendar:${DEMO_WEBID}`)).toContain("work.ttl");
  mocks.path = "/calendar/month";
  await mounted.render(screen("month"));
  await settle();
  expect(buttons(mounted.host, "Team stand-up,")).toHaveLength(0);
  expect(mounted.host.querySelectorAll('.cal-month [role="gridcell"]')).toHaveLength(42);
  // On desktop a cell is named by its date and how much is on it, not by every bar and chip.
  expect(
    mounted.host.querySelector('.cal-month [data-day="2026-11-01"]')?.getAttribute("aria-label"),
  ).toBe("Sunday, 1 November 2026, 9 events");
});
it("moves to the next day on the left of a right-to-left month, and back on the right", async () => {
  const { DirectionProvider } = await import("@jeswr/suite-ui");
  mocks.path = "/calendar/month";
  const mounted = await mount(h(DirectionProvider, { dir: "rtl", children: screen("month") }));
  await settle();
  const day = mounted.host.querySelector<HTMLElement>(
    '.cal-month [data-day="2026-11-02"]',
  ) as HTMLElement;
  await act(() => day.focus());
  await key(day, "ArrowLeft");
  expect(document.activeElement?.getAttribute("data-day")).toBe("2026-11-03");
  await key(document.activeElement as HTMLElement, "ArrowDown");
  expect(document.activeElement?.getAttribute("data-day")).toBe("2026-11-10");
  await key(document.activeElement as HTMLElement, "ArrowRight");
  expect(document.activeElement?.getAttribute("data-day")).toBe("2026-11-09");
});
it("moves month focus, handles date navigation and opens quick-create", async () => {
  mocks.path = "/calendar/month";
  const mounted = await mount(screen("month"));
  await settle();
  const day = mounted.host.querySelector<HTMLElement>(
    '.cal-month [data-day="2026-11-01"]',
  ) as HTMLElement;
  await act(() => day.focus());
  await key(day, "ArrowRight");
  expect(document.activeElement?.getAttribute("data-day")).toBe("2026-11-02");
  const monday = document.activeElement as HTMLElement;
  await key(monday, "End");
  expect(document.activeElement?.getAttribute("data-day")).toBe("2026-11-08");
  await key(document.activeElement as HTMLElement, "Home");
  expect(document.activeElement?.getAttribute("data-day")).toBe("2026-11-02");
  await key(document.activeElement as HTMLElement, "PageDown");
  expect(mocks.router.replace).toHaveBeenLastCalledWith("/calendar/month?d=2026-12-02");
  mocks.date = "2026-12-02";
  await mounted.render(screen("month"));
  await settle();
  expect(document.activeElement?.getAttribute("data-day")).toBe("2026-12-02");
  await key(document.activeElement as HTMLElement, "Enter");
  expect(document.querySelector(".cal-quick")).not.toBeNull();
  await key(document.activeElement as HTMLElement, "Escape");
  await settle();
  expect(document.activeElement?.getAttribute("data-day")).toBe("2026-12-02");
});
it("renders one continuous bar per week with named continuation ends above timed events", async () => {
  mocks.path = "/calendar/month";
  const mounted = await mount(screen("month"));
  await settle();
  const bars = [...mounted.host.querySelectorAll<HTMLButtonElement>(".cal-month-bar")].filter(
    (bar) => bar.getAttribute("aria-label")?.startsWith("Three-day trip,"),
  );
  expect(bars).toHaveLength(2);
  expect(bars[0]?.style.getPropertyValue("--cal-bar-span")).toBe("1");
  expect(bars[0]?.classList.contains("cal-continues-after")).toBe(true);
  expect(bars[1]?.style.getPropertyValue("--cal-bar-span")).toBe("2");
  expect(bars[1]?.classList.contains("cal-continues-before")).toBe(true);
  expect(bars[1]?.getAttribute("aria-label")).toBe(
    "Three-day trip, Sun 1 Nov 2026 – Tue 3 Nov 2026, Personal",
  );
  const monday = mounted.host.querySelector<HTMLElement>(
    '.cal-month [data-day="2026-11-02"]',
  ) as HTMLElement;
  await act(() => monday.focus());
  expect(bars[1]?.tabIndex).toBe(0);
  expect(bars[0]?.tabIndex).toBe(-1);
  expect(monday.querySelector(".cal-month-timed .cal-month-chip")).not.toBeNull();
  await key(monday, "Tab");
  expect(document.activeElement).toBe(bars[1]);
  await key(bars[1] as HTMLElement, "Tab");
  const timed = monday.querySelector(".cal-month-chip") as HTMLElement;
  expect(document.activeElement).toBe(timed);
  await key(timed, "Tab", true);
  expect(document.activeElement).toBe(bars[1]);
  await key(bars[1] as HTMLElement, "Tab", true);
  expect(document.activeElement).toBe(monday);
  const tuesday = mounted.host.querySelector<HTMLElement>(
    '.cal-month [data-day="2026-11-03"]',
  ) as HTMLElement;
  await act(() => tuesday.focus());
  await key(tuesday, "Tab");
  expect(document.activeElement).toBe(bars[1]);
  await click(bars[1] as HTMLElement);
  expect(mounted.host.querySelector(".cal-details h2")?.textContent).toBe("Three-day trip");
});
it("lets Shift+Tab leave the month grid from a day covered by an earlier continued bar", async () => {
  mocks.path = "/calendar/month";
  const mounted = await mount(screen("month"));
  await settle();
  const grid = mounted.host.querySelector(".cal-month") as HTMLElement;
  const bar = [...grid.querySelectorAll<HTMLButtonElement>(".cal-month-bar")].find(
    (candidate) =>
      candidate.getAttribute("aria-label")?.startsWith("Three-day trip,") &&
      candidate.classList.contains("cal-continues-before"),
  ) as HTMLButtonElement;
  // The bar starts on Monday; Tuesday's cell follows it in DOM order and the bar stays tabbable.
  const tuesday = grid.querySelector<HTMLElement>('[data-day="2026-11-03"]') as HTMLElement;
  expect(tuesday.closest("tr")?.contains(bar)).toBe(true);
  expect(tuesday.contains(bar)).toBe(false);
  await act(() => tuesday.focus());
  expect(bar.tabIndex).toBe(0);
  // Press repeatedly: focus must reach an element outside the grid, not loop back to the cell.
  for (let press = 0; press < 3 && grid.contains(document.activeElement); press++)
    await key(document.activeElement as HTMLElement, "Tab", true);
  expect(grid.contains(document.activeElement)).toBe(false);
  expect(document.activeElement).not.toBe(document.body);
});
async function mountContinuedBarGrid() {
  mocks.path = "/calendar/month";
  const mounted = await mount(screen("month"));
  await settle();
  const grid = mounted.host.querySelector(".cal-month") as HTMLElement;
  const tuesday = grid.querySelector<HTMLElement>('[data-day="2026-11-03"]') as HTMLElement;
  /** A tabbable predecessor that, like a hidden, inert or collapsed element, ignores focus(). */
  const unfocusable = (kind: "hidden" | "inert" | "disabled") => {
    const element = document.createElement("button");
    element.textContent = kind;
    if (kind === "disabled") element.disabled = true;
    else element.setAttribute(kind, "");
    if (kind !== "disabled") element.focus = () => undefined;
    grid.parentElement?.insertBefore(element, grid);
    return element;
  };
  return { grid, tuesday, unfocusable };
}
it("skips hidden, inert and disabled predecessors when Shift+Tab leaves the month grid", async () => {
  const { grid, tuesday, unfocusable } = await mountContinuedBarGrid();
  const reachable = document.createElement("button");
  grid.parentElement?.insertBefore(reachable, grid);
  // Closest to the grid first: these precede the grid but cannot take focus.
  unfocusable("disabled");
  unfocusable("inert");
  unfocusable("hidden");
  await act(() => tuesday.focus());
  for (let press = 0; press < 3 && grid.contains(document.activeElement); press++)
    await key(document.activeElement as HTMLElement, "Tab", true);
  expect(document.activeElement).toBe(reachable);
});
it("leaves Shift+Tab to the browser when no predecessor can take focus", async () => {
  const { grid, tuesday, unfocusable } = await mountContinuedBarGrid();
  unfocusable("hidden");
  unfocusable("inert");
  // Every other tabbable element before the grid refuses focus too.
  for (const element of document.querySelectorAll<HTMLElement>(
    "a[href], button, input, select, textarea, summary, [tabindex]",
  ))
    if (
      !grid.contains(element) &&
      grid.compareDocumentPosition(element) & Node.DOCUMENT_POSITION_PRECEDING
    )
      element.focus = () => undefined;
  await act(() => tuesday.focus());
  const event = new KeyboardEvent("keydown", {
    key: "Tab",
    shiftKey: true,
    bubbles: true,
    cancelable: true,
  });
  await act(async () => {
    tuesday.dispatchEvent(event);
  });
  expect(event.defaultPrevented).toBe(false);
});
it("shows up to three phone dots, opens the tapped day's agenda and preserves grid keys", async () => {
  const width = window.innerWidth;
  Object.defineProperty(window, "innerWidth", { value: 375, configurable: true });
  onTestFinished(() => {
    Object.defineProperty(window, "innerWidth", { value: width, configurable: true });
  });
  mocks.path = "/calendar/month";
  const mounted = await mount(screen("month"));
  await settle();
  expect(mounted.host.querySelectorAll(".cal-month button.cal-event")).toHaveLength(0);
  const sunday = mounted.host.querySelector<HTMLElement>(
    '.cal-month [data-day="2026-11-01"]',
  ) as HTMLElement;
  expect(sunday.querySelectorAll(".cal-month-dot")).toHaveLength(3);
  const open = sunday.querySelector<HTMLElement>(".cal-month-open") as HTMLElement;
  expect(open.textContent).toMatch(/^Show events on Sunday, 1 November 2026.*11 events$/);
  expect(open.getAttribute("aria-label")).toBeNull();
  await click(open);
  const agenda = mounted.host.querySelector<HTMLElement>("#cal-month-agenda") as HTMLElement;
  expect(agenda.getAttribute("aria-label")).toBe("Events on Sunday, 1 November 2026");
  expect(buttons(agenda, "Read in the park,")).toHaveLength(1);
  expect(buttons(agenda, "Three-day trip,")).toHaveLength(1);
  await click(buttons(agenda, "Read in the park,")[0] as HTMLElement);
  await click(mounted.host.querySelector('[aria-label="Close event details"]') as HTMLElement);
  await settle();
  expect(document.activeElement).toBe(buttons(agenda, "Read in the park,")[0]);
  const monday = mounted.host.querySelector<HTMLElement>(
    '.cal-month [data-day="2026-11-02"]',
  ) as HTMLElement;
  await click(monday.querySelector(".cal-month-open") as HTMLElement);
  expect(agenda.getAttribute("aria-label")).toBe("Events on Monday, 2 November 2026");
  // Tapping a day leaves focus on its grid cell, so the arrow keys keep working.
  expect(document.activeElement).toBe(monday);
  // The phone cell is named by its content (the "Show events" button), not by a label.
  expect(monday.getAttribute("aria-label")).toBeNull();
  expect(buttons(agenda, "Three-day trip,")).toHaveLength(1);
  expect(buttons(agenda, "Team stand-up,")).toHaveLength(1);
  expect(monday.querySelectorAll(".cal-month-dot")).toHaveLength(2);
  // The address follows the chosen day, so New event and a reload use it.
  expect(mocks.router.replace).toHaveBeenLastCalledWith("/calendar/month?d=2026-11-02");
  await act(() => monday.focus());
  await key(monday, "ArrowRight");
  expect(document.activeElement?.getAttribute("data-day")).toBe("2026-11-03");
  expect(agenda.getAttribute("aria-label")).toBe("Events on Tuesday, 3 November 2026");
  await key(document.activeElement as HTMLElement, "Enter");
  expect(document.querySelector(".cal-quick")).not.toBeNull();
  await key(document.activeElement as HTMLElement, "Escape");
  await settle();
  expect(document.querySelector(".cal-quick")).toBeNull();
  expect(document.activeElement?.getAttribute("data-day")).toBe("2026-11-03");
  const empty = mounted.host.querySelector<HTMLElement>(
    '.cal-month [data-day="2026-11-05"] .cal-month-open',
  ) as HTMLElement;
  await click(empty);
  expect(agenda.textContent).toContain("Nothing planned");
  await act(() => {
    Object.defineProperty(window, "innerWidth", { value: 1280, configurable: true });
    window.dispatchEvent(new Event("resize"));
  });
  expect(mounted.host.querySelector("#cal-month-agenda")).toBeNull();
  expect(mounted.host.querySelector("button.cal-month-bar")).not.toBeNull();
});
it("moves between week slots, tabs to an event, shows read-only details and restores focus", async () => {
  const mounted = await mount(screen());
  await settle();
  const slot = mounted.host.querySelector<HTMLElement>(
    '[data-slot="2026-10-26:14"]',
  ) as HTMLElement;
  await act(() => slot.focus());
  await key(slot, "ArrowRight");
  expect(document.activeElement?.getAttribute("data-slot")).toBe("2026-10-27:14");
  await key(document.activeElement as HTMLElement, "ArrowLeft");
  await key(document.activeElement as HTMLElement, "Tab");
  const event = document.activeElement as HTMLButtonElement;
  expect(event.getAttribute("aria-label")).toMatch(/^Team stand-up,/);
  await click(event);
  expect(mounted.host.querySelector(".cal-details")?.textContent).toContain(
    "Weekly on Mon, Wed, Fri",
  );
  expect(mounted.host.querySelector(".cal-details")?.textContent).toContain("15 minutes before");
  await click(mounted.host.querySelector('[aria-label="Close event details"]') as HTMLElement);
  await settle();
  expect(mounted.host.querySelector(".cal-details")).toBeNull();
  expect(document.activeElement).toBe(event);
});
it("restores the focused half-hour slot after loading the previous week", async () => {
  const mounted = await mount(screen());
  await settle();
  const slot = mounted.host.querySelector<HTMLElement>(
    '[data-slot="2026-10-26:13"]',
  ) as HTMLElement;
  await act(() => slot.focus());
  await key(slot, "ArrowLeft");
  expect(mocks.router.replace).toHaveBeenLastCalledWith("/calendar/week?d=2026-10-25");
  mocks.date = "2026-10-25";
  await mounted.render(screen());
  await settle();
  expect(document.activeElement?.getAttribute("data-slot")).toBe("2026-10-25:13");
});
it("shows month overflow and searches loaded event fields", async () => {
  mocks.path = "/calendar/month";
  const mounted = await mount(screen("month"));
  await settle();
  const more = mounted.host.querySelector('[data-day="2026-11-01"] .cal-more') as HTMLElement;
  expect(more.textContent).toMatch(/\+\d+ more/);
  await click(more);
  expect(document.querySelector(".cal-overflow")?.textContent).toContain("Read in the park");
  await mounted.unmount();
  mocks.path = "/calendar/search";
  mocks.query = "share";
  const search = await mount(h(CalendarApp, { children: h(CalendarSearch) }));
  await settle();
  expect(search.host.textContent).toContain("Searching events from");
  expect(buttons(search.host, "Dinner with friends,")).toHaveLength(1);
  // A series is listed once, with how it repeats; no words ask for some.
  mocks.query = "stand-up";
  await search.render(h(CalendarApp, { children: h(CalendarSearch) }));
  expect(buttons(search.host, "Team stand-up,").map((b) => b.getAttribute("aria-label"))).toEqual([
    "Team stand-up, 09:30–09:45, Work, Weekly on Mon, Wed, Fri",
  ]);
  mocks.query = " ";
  await search.render(h(CalendarApp, { children: h(CalendarSearch) }));
  expect(search.host.textContent).toContain("Search for an event by its name");
});

it("steps through adjacent search years and finds the last day of a chosen range", async () => {
  const account = mocks.session as PodSession;
  const io = calendarIO(account.fetch, account.storageUrl);
  for (const [day, name] of [
    ["2021-03-28", "York & Bath"],
    ["2021-03-29", "Bath & York tour"],
  ] as const) {
    await io.saveEvent(
      `${DEMO_ROOT}calendar/work/${day}.ttl`,
      { name, start: day },
      { create: true },
    );
  }
  mocks.path = "/calendar/search";
  mocks.query = "Bath & York";
  const content = () => h(CalendarApp, { children: h(CalendarSearch) });
  const mounted = await mount(content());
  await settle();
  const dates = () => mounted.host.querySelector(".cal-search-dates") as HTMLElement;
  expect(dates().textContent).toContain("30 Apr 2027");
  await pressIn(dates(), "Earlier year");
  expect(mocks.router.push).toHaveBeenLastCalledWith(
    "/calendar/search?q=Bath+%26+York&from=2025-05-01&to=2026-04-30",
  );
  await pressIn(dates(), "Later year");
  expect(mocks.router.push).toHaveBeenLastCalledWith(
    "/calendar/search?q=Bath+%26+York&from=2027-05-01&to=2028-04-30",
  );
  const [from, to] = dates().querySelectorAll("input");
  if (!from || !to) throw new Error("No search fields");
  await changeField(from, "2021-03-20");
  await submitForm(dates());
  expect(dates().querySelector('[role="alert"]')?.textContent).toContain("up to a year");
  expect(from.value).toBe("2021-03-20");
  await changeField(to, "2021-03-28");
  await submitForm(dates());
  const href = mocks.router.push.mock.calls.at(-1)?.[0] as string;
  expect(href).toBe("/calendar/search?q=Bath+%26+York&from=2021-03-20&to=2021-03-28");
  mocks.extra = Object.fromEntries(new URL(href, window.location.href).searchParams);
  await mounted.render(content());
  await settle();
  expect(buttons(mounted.host, "York & Bath,")).toHaveLength(1);
  expect(buttons(mounted.host, "Bath & York tour,")).toHaveLength(0);
});

it("renders an untrusted calendar colour with a safe swatch in navigation, events and Details", async () => {
  const session = mocks.session as PodSession;
  const io = calendarIO(session.fetch, session.storageUrl);
  const url = `${DEMO_ROOT}calendar/work.ttl`;
  const work = await io.loadCalendar(url);
  await io.saveCalendar(
    url,
    { title: "Work", color: "url(https://attacker.example/pixel)" },
    { etag: work?.etag as string },
  );
  const mounted = await mount(screen());
  await settle();
  await click(buttons(mounted.host, "Team stand-up,")[0] as HTMLElement);
  const swatches = mounted.host.querySelectorAll<HTMLElement>(".cal-swatch");
  expect(swatches.length).toBeGreaterThan(1);
  for (const swatch of swatches) {
    expect(swatch.style.backgroundColor).not.toBe("");
    expect(swatch.style.backgroundImage).toBe("");
  }
  expect(mounted.host.innerHTML).not.toContain("attacker.example");
});

it("keeps month overflow mounted while Details has focus and returns to its event", async () => {
  mocks.path = "/calendar/month";
  const mounted = await mount(screen("month"));
  await settle();
  const more = mounted.host.querySelector<HTMLElement>(
    '[data-day="2026-11-01"] .cal-more',
  ) as HTMLElement;
  await click(more);
  const event = document.querySelector<HTMLElement>(
    '.cal-overflow button[aria-label^="Read in the park,"]',
  ) as HTMLElement;
  await act(() => event.focus());
  await click(event);
  await settle();
  expect(document.activeElement?.getAttribute("aria-label")).toBe("Close event details");
  expect(event.isConnected).toBe(true);
  await click(document.activeElement as HTMLElement);
  await settle();
  expect(document.activeElement).toBe(event);
});

it.each([
  "overflow",
  "day",
  "main",
  "removed",
])("restores a connected %s fallback when the event trigger is unmounted", async (fallback) => {
  let context!: ReturnType<typeof useCalendarState>;
  let events!: ReturnType<typeof useEventsInRange>;
  function Probe() {
    context = useCalendarState();
    events = useEventsInRange("2026-11-01", "2026-11-02");
    return null;
  }
  const mounted = await mount(h(CalendarProvider, { children: h(Probe) }));
  await settle();
  const main = document.createElement("main");
  main.id = "main-content";
  main.tabIndex = -1;
  const day = document.createElement("div");
  day.dataset.day = "2026-11-01";
  day.tabIndex = -1;
  const more = document.createElement("button");
  more.className = "cal-more";
  const trigger = document.createElement("button");
  day.append(more, trigger);
  main.append(day);
  mounted.host.append(main);
  await act(() => {
    if (events.status !== "ready") throw new Error("Events not ready");
    context.openEvent(events.events[0] as Occurrence, trigger, day);
  });
  trigger.remove();
  if (fallback !== "overflow") more.remove();
  if (fallback === "main" || fallback === "removed") day.remove();
  if (fallback === "removed") main.remove();
  await act(() => context.closeEvent());
  await settle();
  if (fallback !== "removed")
    expect(document.activeElement).toBe(
      fallback === "overflow" ? more : fallback === "day" ? day : main,
    );
  else expect(context.eventTrigger.current).toBeNull();
  // Closing again, with nothing open, leaves the person where they have gone since.
  const elsewhere = document.createElement("button");
  mounted.host.append(elsewhere);
  elsewhere.focus();
  await act(() => context.closeEvent());
  await settle();
  expect(document.activeElement).toBe(elsewhere);
});
it("keeps events on screen while they are read again, whichever window that takes", async () => {
  let context!: ReturnType<typeof useCalendarState>;
  const seen: string[] = [];
  // Its longer range is loaded first, and its window covers the other's too.
  function Wide() {
    useEventsInRange("2026-10-31", "2026-12-02");
    return null;
  }
  function Narrow() {
    context = useCalendarState();
    seen.push(useEventsInRange("2026-11-10", "2026-11-12").status);
    return null;
  }
  await mount(h(CalendarProvider, { children: [h(Wide, { key: 1 }), h(Narrow, { key: 2 })] }));
  await settle();
  expect(seen.at(-1)).toBe("ready");
  seen.length = 0;
  await act(() => context.reload());
  await settle();
  expect(new Set(seen)).toEqual(new Set(["ready"]));
});
it("hides an event that is being taken away, though it was only just saved", async () => {
  let context!: ReturnType<typeof useCalendarState>;
  let events!: ReturnType<typeof useEventsInRange>;
  function Probe() {
    context = useCalendarState();
    events = useEventsInRange("2026-11-01", "2026-11-02");
    return null;
  }
  const names = () => (events.status === "ready" ? events.events.map((e) => e.data.name) : []);
  const url = `${DEMO_ROOT}calendar/personal/split-off.ttl`;
  const account = mocks.session as PodSession;
  const original = account.fetch;
  const gate = deferred<void>();
  let saved = false;
  // The events are not read again until the end.
  (account as { fetch: typeof fetch }).fetch = async (input, init) => {
    if (saved) await gate.promise;
    const response = await original(input, init);
    if (init?.method === "PUT" && String(input) === url) saved = true;
    return response;
  };
  await mount(h(CalendarProvider, { children: h(Probe) }));
  await settle();
  await act(async () => {
    await context.mutate({
      kind: "create",
      url,
      data: {
        name: "Split off",
        start: new Date("2026-11-01T10:00:00.000Z"),
        end: new Date("2026-11-01T11:00:00.000Z"),
        inCalendar: `${DEMO_ROOT}calendar/personal.ttl#it`,
      },
    });
  });
  expect(names()).toContain("Split off");
  let release = () => {};
  await act(() => {
    release = context.preview({ kind: "delete", url, etag: '"1"' });
  });
  expect(names()).not.toContain("Split off");
  await act(() => release());
  expect(names()).toContain("Split off");
  gate.resolve();
  await settle();
});
it("renders agenda pagination, navigation shortcuts and input exclusions", async () => {
  mocks.path = "/calendar/agenda";
  const mounted = await mount(screen("agenda"));
  await settle();
  const load = [...mounted.host.querySelectorAll("button")].find(
    (button) => button.textContent === "Load more",
  ) as HTMLElement;
  await click(load);
  await settle();
  expect(buttons(mounted.host, "Team stand-up,").length).toBeGreaterThan(12);
  await key(mounted.host, "m");
  expect(mocks.router.push).toHaveBeenLastCalledWith("/calendar/month?d=2026-11-01");
  await key(mounted.host, "n");
  expect(mocks.router.replace).toHaveBeenLastCalledWith("/calendar/agenda?d=2026-12-01");
  mocks.router.replace.mockClear();
  await key(mounted.host.querySelector("input") as HTMLElement, "t");
  expect(mocks.router.replace).not.toHaveBeenCalled();
});
async function withoutCalendars() {
  const session = mocks.session as PodSession;
  mocks.session = {
    ...session,
    fetch: createDemoPod({
      root: DEMO_ROOT,
      seed: (await buildDemoSeed(NOW)).filter(
        (file) =>
          !file.path.startsWith("calendar/") && file.path !== "settings/privateTypeIndex.ttl",
      ),
    }).fetch,
  };
}
async function nameCalendar(name: string) {
  const dialog = document.querySelector(".cal-create") as HTMLElement;
  await changeField(dialog.querySelector("input") as HTMLInputElement, name);
  await act(() =>
    dialog
      .querySelector("form")
      ?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })),
  );
  await settle();
}
it("renders first-run explanation with New event and Import .ics actions", async () => {
  await withoutCalendars();
  const mounted = await mount(screen());
  await settle();
  expect(mounted.host.textContent).toContain("Your calendar starts here");
  expect(mounted.host.textContent).not.toContain("choose a name");
  const action = mounted.host.querySelector<HTMLAnchorElement>(".cal-screen a");
  expect(action?.textContent).toBe("New event");
  const query = new URL(action?.href as string).searchParams;
  // The day only: the editor picks the usual time, as New event does everywhere.
  expect(query.get("d")).toBe("2026-11-01");
  expect(query.get("start")).toBeNull();
  expect(query.get("return")).toBe("/calendar/week?d=2026-11-01");
  const input = document.querySelector('[aria-label="Import ICS file"]') as HTMLInputElement;
  const choose = vi.spyOn(input, "click").mockImplementation(() => undefined);
  await click(
    [...mounted.host.querySelectorAll("button")].find(
      (b) => b.textContent === "Import .ics",
    ) as HTMLElement,
  );
  expect(choose).toHaveBeenCalledOnce();
  expect(mounted.host.querySelector('[aria-label="Loading events"]')).toBeNull();
});
async function pressIn(host: HTMLElement, name: string) {
  await click(
    [...host.querySelectorAll("button")].find((b) => b.textContent === name) as HTMLElement,
  );
}
async function newFirstEvent() {
  await withoutCalendars();
  mocks.path = "/calendar/e/new";
  mocks.extra = { start: "2026-11-01", end: "2026-11-02", return: "/calendar/week?d=2026-11-01" };
  await mount(h(CalendarApp, { children: h(CalendarEditorRoute, { eventRef: "new" }) }));
  await settle();
  return document.querySelector(".cal-editor-page") as HTMLElement;
}
const chosenCalendar = (host: HTMLElement) => {
  const select = host.querySelector('[aria-label="Calendar"]') as HTMLSelectElement;
  return select.selectedOptions[0]?.textContent;
};
const submitForm = (host: HTMLElement) =>
  act(() =>
    host
      .querySelector("form")
      ?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })),
  );
it("explains how to recover a draft when a private email link is reopened in another tab", async () => {
  mocks.path = "/calendar/e/new";
  mocks.extra = { fromMail: "another-tab" };
  await mount(h(CalendarApp, { children: h(CalendarEditorRoute, { eventRef: "new" }) }));
  await settle();
  const editor = document.querySelector(".cal-editor-page") as HTMLElement;
  expect(editor.textContent).toMatch(/open it in Mail and choose Create event again/);
  expect(editor.querySelector<HTMLInputElement>("#cal-event-title")?.value).toBe("");
});

it("shows a named link when turning a message into an event, even when editing it again", async () => {
  await withoutCalendars();
  const account = mocks.session as PodSession;
  const thread = `${window.location.origin}/mail/t/YWJj`;
  const line = `From this email: ${thread}`;
  const href = mailDraftLink(account, {
    name: "Lunch",
    description: `At noon?\n\n${line}`,
    people: "hi@example.org",
  });
  const { pathname, searchParams } = new URL(href, window.location.origin);
  mocks.path = pathname;
  mocks.extra = Object.fromEntries(searchParams);
  const mounted = await mount(
    h(CalendarApp, { children: h(CalendarEditorRoute, { eventRef: "new" }) }),
  );
  await vi.waitFor(async () => {
    await settle();
    expect(document.querySelector<HTMLInputElement>("#cal-event-title")?.value).toBe("Lunch");
  });
  const editor = document.querySelector(".cal-editor-page") as HTMLElement;
  const invited = () => editor.querySelector('[aria-label="Email invitations"]');
  expect(invited()?.textContent).toContain("hi@example.org");
  expect(editor.textContent).toContain("Guests don't see the email.");
  expect(editor.querySelector<HTMLTextAreaElement>("#cal-email")?.value).toBe("At noon?");
  const emailField = editor.querySelector<HTMLTextAreaElement>("#cal-email");
  expect(emailField?.labels?.[0]?.textContent?.trim()).toBe("Email text");
  expect(emailField?.labels?.[0]?.control).toBe(emailField);
  expect(editor.querySelector("a")?.textContent).toBe("Open the email");
  await submitForm(editor);
  expect(guestDialog().textContent).toContain("Lunch");
  expect(guestDialog().textContent).not.toMatch(/At noon|mail\/t\//);
  await pressIn(guestDialog(), "Keep editing");
  await click(editor.querySelector('[aria-label="Remove hi@example.org"]') as HTMLElement);
  expect(invited()).toBeNull();
  await submitForm(editor);
  await settle();
  const [created] = await calendarIO(account.fetch, account.storageUrl).eventsInRange(
    `${DEMO_ROOT}calendar/my-calendar/`,
    new Date(Date.now() - 2 * 86_400_000),
    new Date(Date.now() + 2 * 86_400_000),
  );
  if (!created) throw new Error("Missing event");
  expect(created.data.description).toBe(`At noon?\n\n${line}`);
  expect(document.querySelector('a[href^="mailto:"]')).toBeNull();
  mocks.path = `/calendar/e/${encodeRef(created.url)}`;
  mocks.extra = {};
  await mounted.render(
    h(CalendarApp, { children: h(CalendarEditorRoute, { eventRef: encodeRef(created.url) }) }),
  );
  await settle();
  const again = document.querySelector(".cal-editor-page") as HTMLElement;
  expect(again.querySelector("a")?.getAttribute("href")).toBe(thread);
  expect(again.querySelector<HTMLTextAreaElement>("#cal-email")?.value).toBe("At noon?");
  expect(again.querySelector("details")?.open).toBe(false);
  expect(again.querySelector<HTMLTextAreaElement>("#cal-event-description")?.value).toBe(line);
});

it.each([
  "all day",
  "repeats",
])("emails guests the dates that Events can't hold and keeps the addresses off the calendar (%s)", async (kind) => {
  await withoutCalendars();
  const account = mocks.session as PodSession;
  const { editor, input, title } = await guestForm({ cal: "", description: "My own notes" });
  await changeField(title, "Trip");
  if (kind === "all day") await click(editor.querySelector('[aria-label="All day"]') as Element);
  else await changeField(title, "Trip every Monday");
  await changeField(input, "unfinished@");
  await submitForm(editor);
  expect(editor.querySelector('[role="alert"]')?.textContent).toMatch(/add the guest/i);
  expect(mocks.router.push).not.toHaveBeenCalled();
  for (const address of ["first@example.org", "other@example.org"]) {
    await changeField(input, address);
    await pressIn(editor, `Add ${address} by email`);
  }
  expect(editor.textContent).toContain("Your description stays here.");
  await submitForm(editor);
  await settle();
  const dialog = guestDialog();
  expect(dialog.textContent).toContain("Event saved");
  expect(dialog.textContent).not.toContain("link");
  let opened = "";
  const click_ = vi.spyOn(window.HTMLAnchorElement.prototype, "click").mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    opened = this.href;
  });
  await pressIn(dialog, "Email guests");
  click_.mockRestore();
  const mail = new URL(opened);
  expect(mail.searchParams.get("bcc")).toBe("first@example.org,other@example.org");
  expect(mail.searchParams.get("subject")).toContain("Trip");
  expect(mail.searchParams.get("body")).not.toContain("My own notes");
  if (kind === "repeats") expect(mail.searchParams.get("body")).toContain("Weekly");
  const events = await calendarIO(account.fetch, account.storageUrl).eventsInRange(
    `${DEMO_ROOT}calendar/my-calendar/`,
    new Date("2027-01-04"),
    new Date("2027-01-05"),
  );
  expect(events.map((e) => e.data.name)).toEqual(["Trip"]);
  expect(JSON.stringify(events)).not.toContain("first@example.org");
  expect(await (await guestRecords("my-calendar")).repo.list()).toEqual([]);
});

it("saves the first event of an empty account in a new My calendar, made once", async () => {
  const editor = await newFirstEvent();
  const account = mocks.session as PodSession;
  const made: string[] = [];
  const original = account.fetch;
  (account as { fetch: typeof fetch }).fetch = async (input, init) => {
    if (init?.method === "PUT" && String(input).endsWith("/calendar/my-calendar.ttl"))
      made.push(String(input));
    return original(input, init);
  };
  // Shown as chosen before anything is written.
  expect(chosenCalendar(editor)).toBe("My calendar");
  expect(
    [...editor.querySelectorAll("button")].some((b) => b.textContent?.includes("Create calendar")),
  ).toBe(false);
  await changeField(editor.querySelector('[aria-label="Title"]') as HTMLInputElement, "First plan");
  // A double press saves one event in one calendar.
  await submitForm(editor);
  await submitForm(editor);
  await settle();
  expect(mocks.router.push).toHaveBeenCalledWith("/calendar/week?d=2026-11-01");
  expect(made).toHaveLength(1);
  const events = await calendarIO(original, account.storageUrl).eventsInRange(
    `${DEMO_ROOT}calendar/my-calendar/`,
    new Date("2026-11-01"),
    new Date("2026-11-02"),
  );
  expect(events.map((e) => e.data.name)).toEqual(["First plan"]);
});
it("keeps the first event on screen when its calendar can't be made", async () => {
  const editor = await newFirstEvent();
  const account = mocks.session as PodSession;
  const original = account.fetch;
  let answer: number | undefined = 500;
  (account as { fetch: typeof fetch }).fetch = async (input, init) =>
    answer !== undefined && init?.method === "PUT"
      ? new Response(null, { status: answer })
      : original(input, init);
  await changeField(editor.querySelector('[aria-label="Title"]') as HTMLInputElement, "First plan");
  await submitForm(editor);
  await settle();
  expect(editor.querySelector('[role="alert"]')?.textContent).toContain(
    "Couldn't make a calendar for your event. Please try again.",
  );
  const online = vi.spyOn(window.navigator, "onLine", "get").mockReturnValue(false);
  await submitForm(editor);
  await settle();
  expect(editor.querySelector('[role="alert"]')?.textContent).toContain(
    "You're offline. Reconnect to save your first event.",
  );
  online.mockRestore();
  expect((editor.querySelector('[aria-label="Title"]') as HTMLInputElement).value).toBe(
    "First plan",
  );
  answer = undefined;
  await submitForm(editor);
  await settle();
  expect(mocks.router.push).toHaveBeenCalledWith("/calendar/week?d=2026-11-01");
});
it("does not ask to discard an untouched editor whose calendar was picked for it (PR 616 F5)", async () => {
  const editor = await newFirstEvent();
  await pressIn(editor, "Cancel");
  expect(document.body.textContent).not.toContain("Discard changes?");
  expect(mocks.router.push).toHaveBeenCalledWith("/calendar/week?d=2026-11-01");
});
async function calendarContext() {
  const held = { context: undefined as unknown as ReturnType<typeof useCalendarState> };
  function Probe() {
    held.context = useCalendarState();
    return null;
  }
  await mount(h(CalendarProvider, { children: h(Probe) }));
  return held;
}
const titles = ({ calendars }: ReturnType<typeof useCalendarState>) =>
  calendars.status === "ready" ? calendars.calendars.map(({ title }) => title) : [];
it("makes a first calendar only once the calendars are known, and only where there is none", async () => {
  const account = mocks.session as PodSession;
  const original = account.fetch;
  const gate = deferred<void>();
  (account as { fetch: typeof fetch }).fetch = async (input, init) => {
    await gate.promise;
    return original(input, init);
  };
  const held = await calendarContext();
  await expect(held.context.createFirst()).rejects.toThrow("Your calendars are still loading");
  gate.resolve();
  await settle();
  const before = titles(held.context);
  await act(async () => {
    expect((await held.context.createFirst()).title).toBe(before[0]);
  });
  expect(titles(held.context)).toEqual(before);
});
it.each([
  ["before", ["Band"]],
  ["after", ["Band", "My calendar"]],
])("lists the first calendar once when the list is read again %s it is written", async (when, seen) => {
  await withoutCalendars();
  const account = mocks.session as PodSession;
  const original = account.fetch;
  const gate = deferred<void>();
  (account as { fetch: typeof fetch }).fetch = async (input, init) => {
    const first = init?.method === "PUT" && String(input).endsWith("/calendar/my-calendar.ttl");
    if (first && when === "before") await gate.promise;
    const response = await original(input, init);
    if (first) await gate.promise;
    return response;
  };
  const held = await calendarContext();
  await settle();
  let making: Promise<unknown> = Promise.resolve();
  await act(async () => {
    making = held.context.createFirst();
    await held.context.create("Band", "blue");
  });
  await settle();
  expect(titles(held.context)).toEqual(seen);
  await act(async () => {
    gate.resolve();
    await making;
  });
  expect(titles(held.context)).toEqual(["Band", "My calendar"]);
});
it("says why the first calendar can't be made where it might not stay private", async () => {
  await withoutCalendars();
  const account = mocks.session as PodSession;
  const original = account.fetch;
  (account as { fetch: typeof fetch }).fetch = async (input, init) =>
    init?.method === "HEAD" ? new Response(null, { status: 403 }) : original(input, init);
  const held = await calendarContext();
  await settle();
  await act(async () => {
    await expect(held.context.createFirst()).rejects.toThrow("would stay private");
  });
  expect(titles(held.context)).toEqual([]);
});
it("renames and deletes a calendar, and keeps both as they were when the pod refuses", async () => {
  const account = mocks.session as PodSession;
  const original = account.fetch;
  let refuse = true;
  (account as { fetch: typeof fetch }).fetch = async (input, init) =>
    refuse && (init?.method === "PUT" || init?.method === "DELETE")
      ? new Response(null, { status: 500 })
      : original(input, init);
  const held = await calendarContext();
  await settle();
  const find = (title: string) => {
    const { calendars } = held.context;
    const found =
      calendars.status === "ready" && calendars.calendars.find((one) => one.title === title);
    if (!found) throw new Error(`No ${title}`);
    return found;
  };
  const colour = PALETTE[2] as string;
  await act(async () => {
    await expect(held.context.editCalendar(find("Work"), "Office", colour)).rejects.toThrow(
      "Couldn't save the calendar.",
    );
    await expect(held.context.deleteCalendar(find("Work"))).rejects.toThrow("couldn't be deleted");
  });
  await settle();
  expect(titles(held.context)).toContain("Work");
  refuse = false;
  await act(() => held.context.editCalendar(find("Work"), "Office", colour));
  await settle();
  expect(find("Office").colour).toBe(colour);
  const { url } = find("Office");
  await act(() => held.context.setPrefs((prefs) => ({ ...prefs, hidden: [url] })));
  await act(() => held.context.deleteCalendar(find("Office")));
  await settle();
  expect(titles(held.context)).not.toContain("Office");
  // A calendar that is gone is not remembered as hidden.
  expect(held.context.prefs.hidden).toEqual([]);
  (account as { fetch: typeof fetch }).fetch = async (input, init) =>
    init?.method === "GET" || !init?.method
      ? new Response(null, { status: 500 })
      : original(input, init);
  await act(async () => {
    await expect(held.context.deleteCalendar(find("Personal"))).rejects.toThrow(
      "Couldn't delete the calendar. Check your connection and try again.",
    );
  });
});
it("does not delete a calendar while a change to one of its events is on its way", async () => {
  const account = mocks.session as PodSession;
  const original = account.fetch;
  const gate = deferred<void>();
  (account as { fetch: typeof fetch }).fetch = async (input, init) => {
    if (init?.method === "PUT") await gate.promise;
    return original(input, init);
  };
  const held = await calendarContext();
  await settle();
  const { calendars } = held.context;
  const work =
    calendars.status === "ready" ? calendars.calendars.find((one) => one.title === "Work") : null;
  if (!work) throw new Error("No Work");
  let write: Promise<void> | undefined;
  await act(() => {
    write = held.context.mutate({
      kind: "create",
      url: `${work.container}new.ttl`,
      data: { name: "New", start: new Date(NOW), inCalendar: `${work.url}#it` },
    });
  });
  await act(async () => {
    await expect(held.context.deleteCalendar(work)).rejects.toThrow("still being saved");
  });
  await act(async () => {
    gate.resolve();
    await write;
  });
});
it("follows what another tab hides", async () => {
  const held = await calendarContext();
  await settle();
  const key = preferencesKey(DEMO_WEBID);
  const newValue = JSON.stringify({ hidden: [`${DEMO_ROOT}calendar/work.ttl`], view: "month" });
  const view = held.context.prefs.view;
  await act(() => {
    window.dispatchEvent(new window.StorageEvent("storage", { key: "other", newValue: "{}" }));
    window.dispatchEvent(new window.StorageEvent("storage", { key, newValue }));
  });
  expect(held.context.prefs.hidden).toEqual([`${DEMO_ROOT}calendar/work.ttl`]);
  // Each tab keeps the view it is showing.
  expect(held.context.prefs.view).toBe(view);
});
it("says Calendar isn't kept on this device when it opens offline with nothing saved", async () => {
  const account = mocks.session as PodSession;
  const original = account.fetch;
  let down = true;
  (account as { fetch: typeof fetch }).fetch = async (input, init) => {
    if (down) throw new TypeError("Failed to fetch");
    return original(input, init);
  };
  const online = vi.spyOn(window.navigator, "onLine", "get").mockReturnValue(false);
  const mounted = await mount(screen());
  await settle();
  expect(mounted.host.textContent).toContain(
    "You're offline. This page isn't saved on this device.",
  );
  expect(mounted.host.textContent).not.toContain("Check your connection");
  down = false;
  online.mockReturnValue(true);
  await act(() => {
    window.dispatchEvent(new window.Event("online"));
  });
  await settle();
  expect(buttons(mounted.host, "Team stand-up,")).toHaveLength(3);
  online.mockRestore();
});
it("picks the first visible calendar, never a hidden one, and names why the list is empty (PR 616 F5, F6)", async () => {
  const account = mocks.session as PodSession;
  let fail = false;
  mocks.session = {
    ...account,
    fetch: async (input, init) => {
      await gate;
      if (fail) return new Response(null, { status: 500 });
      return account.fetch(input, init);
    },
  };
  let release = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let context!: ReturnType<typeof useCalendarState>;
  let chosen = "";
  const picked: string[] = [];
  function Field() {
    context = useCalendarState();
    return h(CalendarSelect, {
      value: chosen,
      onChange: (value: string) => picked.push(value),
    });
  }
  const mounted = await mount(h(CalendarProvider, { children: h(Field) }));
  const select = () => mounted.host.querySelector("select") as HTMLSelectElement;
  // Still loading: not "Create a calendar first", and no create button.
  expect(select().options[0]?.textContent).toBe("Loading calendars…");
  // No calendar, no colour: an empty swatch would look like a checkbox.
  const swatch = () => mounted.host.querySelector(".cal-swatch");
  expect(swatch()).toBeNull();
  expect(select().disabled).toBe(true);
  release();
  await settle();
  const all = context.calendars.status === "ready" ? context.calendars.calendars : [];
  expect(all.length).toBeGreaterThan(1);
  expect(picked).toContain(`${all[0]?.url}#it`);
  // With the first calendar hidden, the next visible one is picked.
  picked.length = 0;
  await act(() => context.setPrefs((prefs) => ({ ...prefs, hidden: [all[0]?.url as string] })));
  expect(picked).toContain(`${all[1]?.url}#it`);
  // With every calendar hidden nothing is picked: the person chooses.
  picked.length = 0;
  await act(() =>
    context.setPrefs((prefs) => ({ ...prefs, hidden: all.map((calendar) => calendar.url) })),
  );
  expect(picked).toEqual([]);
  expect(select().options[0]?.textContent).toBe("Choose a calendar");
  expect(select().value).toBe("");
  expect(swatch()).toBeNull();
  expect(select().disabled).toBe(false);
  chosen = `${all[0]?.url}#it`;
  await act(() => context.setPrefs((prefs) => ({ ...prefs })));
  expect(select().value).toBe(chosen);
  expect(swatch()).not.toBeNull();
  expect([...select().options].map((option) => option.textContent)).not.toContain(
    "Choose a calendar",
  );
  // A failed reload says so instead of asking for a new calendar.
  fail = true;
  await act(() => context.reload());
  await settle();
  expect(context.calendars.status).toBe("error");
  expect(select().options[0]?.textContent).toBe("Calendars could not be loaded");
  expect(mounted.host.textContent).not.toContain("Create calendar");
});
it("imports into My calendar when the account has no calendar yet", async () => {
  await withoutCalendars();
  await mount(screen());
  await settle();
  const input = document.querySelector('[aria-label="Import ICS file"]') as HTMLInputElement;
  const text =
    "BEGIN:VCALENDAR\nBEGIN:VEVENT\nUID:first\nSUMMARY:First import\nDTSTART;VALUE=DATE:20261101\nEND:VEVENT\nEND:VCALENDAR";
  Object.defineProperty(input, "files", {
    value: [{ name: "first.ics", size: text.length, text: async () => text }],
    configurable: true,
  });
  await act(() => input.dispatchEvent(new Event("change", { bubbles: true })));
  await settle();
  const dialog = document.querySelector(".cal-import-dialog") as HTMLElement;
  expect(dialog.textContent).toContain("1 event");
  const target = dialog.querySelector('[aria-label="Target calendar"]') as HTMLSelectElement;
  expect(target.selectedOptions[0]?.textContent).toBe("My calendar");
  await pressIn(dialog, "Import");
  await settle();
  expect(dialog.querySelector('[role="status"]')?.textContent).toBe("1 event imported");
  const account = mocks.session as PodSession;
  const events = await calendarIO(account.fetch, account.storageUrl).eventsInRange(
    `${DEMO_ROOT}calendar/my-calendar/`,
    new Date("2026-11-01"),
    new Date("2026-11-02"),
  );
  expect(events.map((e) => e.data.name)).toEqual(["First import"]);
});
it("renders Nothing scheduled for the visible agenda range and updates it on pagination", async () => {
  const session = mocks.session as PodSession;
  mocks.session = {
    ...session,
    fetch: createDemoPod({
      root: DEMO_ROOT,
      seed: (await buildDemoSeed(NOW)).filter(
        (file) => !/^calendar\/(work|personal)\/.+\.ttl$/.test(file.path),
      ),
    }).fetch,
  };
  mocks.path = "/calendar/agenda";
  const mounted = await mount(screen("agenda"));
  await settle();
  const agenda = mounted.host.querySelector(".cal-agenda") as HTMLElement;
  expect(agenda.textContent).toContain("Nothing scheduled");
  expect(agenda.textContent).toContain("1 Nov 2026 to 30 Nov 2026");
  expect(mounted.host.textContent).not.toContain("Your calendar starts here");
  await click(
    [...mounted.host.querySelectorAll("button")].find(
      (b) => b.textContent === "Load more",
    ) as HTMLElement,
  );
  await settle();
  expect(mounted.host.querySelector(".cal-agenda")?.textContent).toContain(
    "1 Nov 2026 to 30 Dec 2026",
  );
});
it.each([
  "unreachable",
  "load failure",
])("renders a plain-English %s state and retries successfully", async (failure) => {
  const session = mocks.session as PodSession;
  let broken = true;
  mocks.session = {
    ...session,
    fetch: async (input, init) => {
      if (broken) {
        // A browser's own network failure message; anything else is not a connection problem.
        if (failure === "unreachable")
          throw new TypeError("Failed to fetch", { cause: "private diagnostic details" });
        return new Response("private diagnostic details", { status: 500 });
      }
      return session.fetch(input, init);
    },
  };
  const mounted = await mount(screen());
  await settle();
  const error = mounted.host.querySelector('[role="alert"]') as HTMLElement;
  expect(error.textContent).toContain("Can't reach your storage");
  expect(error.textContent).toContain(
    "We couldn't load your calendar. Check your connection and try again.",
  );
  expect(error.textContent).not.toContain("private diagnostic");
  expect(mounted.host.querySelector('[aria-label="Loading events"]')).toBeNull();
  expect(mounted.host.textContent).not.toContain("Nothing scheduled");
  broken = false;
  await click(
    [...error.querySelectorAll("button")].find((b) => b.textContent === "Retry") as HTMLElement,
  );
  await settle();
  expect(mounted.host.querySelector('[role="alert"]')).toBeNull();
  expect(buttons(mounted.host, "Team stand-up,")).toHaveLength(3);
});
it("names a refused load as an access problem, not a connection one, and still retries (F7)", async () => {
  const session = mocks.session as PodSession;
  let broken = true;
  mocks.session = {
    ...session,
    fetch: async (input, init) =>
      broken
        ? new Response("private diagnostic details", { status: 403 })
        : session.fetch(input, init),
  };
  const mounted = await mount(screen());
  await settle();
  const error = mounted.host.querySelector('[role="alert"]') as HTMLElement;
  expect(error.textContent).toContain("You don't have access to this");
  expect(error.textContent).toContain("We couldn't load your calendar.");
  expect(error.textContent).not.toContain("Check your connection");
  expect(error.textContent).not.toContain("private diagnostic");
  broken = false;
  await click(
    [...error.querySelectorAll("button")].find((b) => b.textContent === "Retry") as HTMLElement,
  );
  await settle();
  expect(mounted.host.querySelector('[role="alert"]')).toBeNull();
});
it("exposes optimistic mutation hooks and refreshes subscriptions without leaking the old account", async () => {
  let latest: ReturnType<typeof useEventsInRange> | undefined;
  let mutations: ReturnType<typeof useEventMutations> | undefined;
  let selected: Occurrence | undefined;
  function Probe() {
    latest = useEventsInRange("2026-11-01", "2026-11-02");
    mutations = useEventMutations();
    selected = useCalendarState().selected;
    return null;
  }
  const mounted = await mount(h(CalendarProvider, { children: h(Probe) }));
  await settle();
  expect(latest?.status).toBe("ready");
  const account = mocks.session as PodSession;
  const pending = deferred<Response>();
  const original = account.fetch;
  mocks.session = {
    ...account,
    fetch: async (input, init) =>
      init?.method === "PUT" ? pending.promise : original(input, init),
  };
  await mounted.render(h(CalendarProvider, { children: h(Probe) }));
  await settle();
  let write: Promise<void> | undefined;
  await act(() => {
    write = mutations?.create(`${DEMO_ROOT}calendar/work/optimistic.ttl`, {
      name: "Optimistic",
      start: new Date(2026, 10, 1, 15),
      inCalendar: `${DEMO_ROOT}calendar/work.ttl#it`,
    });
  });
  expect(
    latest?.status === "ready" && latest.events.some((e) => e.data.name === "Optimistic"),
  ).toBe(true);
  await act(async () => {
    pending.resolve(new Response(null, { status: 500 }));
    await write?.catch(() => undefined);
  });
  await settle();
  expect(
    latest?.status === "ready" && latest.events.some((e) => e.data.name === "Optimistic"),
  ).toBe(false);
  await act(() => notify?.(`${DEMO_ROOT}calendar/work/changed.ttl`));
  await settle();
  expect(latest?.status).toBe("ready");
  expect(selected).toBeUndefined();
  mocks.session = {
    ...account,
    webId: `${DEMO_ROOT}profile/card#other`,
    fetch: async () => {
      throw new Error("offline");
    },
  };
  await mounted.render(h(CalendarProvider, { children: h(Probe) }));
  await settle();
  expect(latest?.status).toBe("error");
});

it.each([
  "week",
  "month",
] as const)("reconciles open %s details after remote edits and restores focus after deletion", async (view) => {
  mocks.path = `/calendar/${view}`;
  const mounted = await mount(screen(view));
  await settle();
  const trigger = buttons(mounted.host, "Team stand-up,")[0] as HTMLElement;
  const day = trigger.closest<HTMLElement>("[data-day]");
  // The week has no button for the day: its half-hour stands for where the event was.
  const fallback = day ?? mounted.host.querySelector('[data-slot="2026-10-26:19"]');
  await click(trigger);
  const account = mocks.session as PodSession;
  const io = calendarIO(account.fetch, account.storageUrl);
  const url = `${DEMO_ROOT}calendar/work/stand-up.ttl`;
  const item = await io.loadEvent(url);
  if (!item) throw new Error("Missing stand-up fixture");
  await act(async () => {
    await io.saveEvent(
      url,
      { ...item.data, name: "Renamed remotely" },
      { etag: item.etag as string },
    );
  });
  await settle();
  expect(mounted.host.querySelector(".cal-details h2")?.textContent).toBe("Renamed remotely");
  expect(document.activeElement?.getAttribute("aria-label")).toBe("Close event details");
  await act(async () => {
    const current = await io.loadEvent(url);
    await io.removeEvent(url, current?.etag as string);
  });
  await settle();
  expect(mounted.host.querySelector(".cal-details")).toBeNull();
  expect(fallback?.isConnected).toBe(true);
  expect(document.activeElement).toBe(fallback);
});

it("places adjacent 15-minute events in separate columns for their full 24px targets", async () => {
  const account = mocks.session as PodSession;
  const io = calendarIO(account.fetch, account.storageUrl);
  for (const [name, start, end] of [
    ["First short event", "13:00", "13:15"],
    ["Second short event", "13:15", "13:30"],
  ] as const) {
    await io.saveEvent(
      `${DEMO_ROOT}calendar/work/${start}.ttl`,
      {
        name,
        start: new Date(`2026-11-01T${start}:00Z`),
        end: new Date(`2026-11-01T${end}:00Z`),
        inCalendar: `${DEMO_ROOT}calendar/work.ttl#it`,
      },
      { create: true },
    );
  }
  const mounted = await mount(screen("day"));
  await settle();
  const first = buttons(mounted.host, "First short event,")[0] as HTMLButtonElement;
  const second = buttons(mounted.host, "Second short event,")[0] as HTMLButtonElement;
  expect(first.style.height).toBe("24px");
  expect(second.style.height).toBe("24px");
  expect(parseFloat(second.style.top) - parseFloat(first.style.top)).toBe(12);
  expect(first.style.left).not.toBe(second.style.left);
  for (const button of [first, second]) {
    await click(button);
    expect(mounted.host.querySelector(".cal-details h2")?.textContent).toBe(
      button.textContent?.split(",")[0],
    );
    await click(mounted.host.querySelector('[aria-label="Close event details"]') as HTMLElement);
  }
});

it.each([
  "profile/card",
  "settings/privateTypeIndex.ttl",
])("shows discovery failures and Retry in search for %s", async (path) => {
  mocks.path = "/calendar/search";
  mocks.query = "stand";
  const session = mocks.session as PodSession;
  let broken = true;
  mocks.session = {
    ...session,
    fetch: async (input, init) =>
      broken && String(input) === `${DEMO_ROOT}${path}`
        ? new Response(null, { status: 500 })
        : session.fetch(input, init),
  };
  const mounted = await mount(h(CalendarApp, { children: h(CalendarSearch) }));
  await settle();
  expect(mounted.host.querySelector('[role="alert"]')).not.toBeNull();
  expect(mounted.host.querySelector(".cal-slot")).toBeNull();
  broken = false;
  const retry = [...mounted.host.querySelectorAll("button")].find((b) =>
    b.textContent?.includes("Retry"),
  );
  await click(retry as HTMLElement);
  await settle();
  expect(mounted.host.querySelector('[role="alert"]')).toBeNull();
  expect(buttons(mounted.host, "Team stand-up,").length).toBeGreaterThan(0);
});

it.each([
  "week",
  "agenda",
  "search",
])("keeps all calendar failures and retry visible in empty %s results", async (view) => {
  mocks.path = `/calendar/${view}`;
  mocks.query = "no match";
  const session = mocks.session as PodSession;
  mocks.session = {
    ...session,
    fetch: async (input, init) =>
      /calendar\/(work|personal)\.ttl$/.test(String(input))
        ? new Response(null, { status: 500 })
        : session.fetch(input, init),
  };
  const mounted = await mount(
    view === "search"
      ? h(CalendarApp, { children: h(CalendarSearch) })
      : screen(view as CalendarView),
  );
  await settle();
  // One status region names both calendars and offers a single Retry (PR 616 review F8).
  const warnings = mounted.host.querySelectorAll(".cal-warning");
  expect(warnings).toHaveLength(1);
  expect(warnings[0]?.getAttribute("role")).toBe("status");
  // The same message for both calendars is said once.
  expect(warnings[0]?.querySelectorAll("p")).toHaveLength(2);
  expect(mounted.host.querySelectorAll(".cal-warning button")).toHaveLength(1);
  expect(mounted.host.textContent).not.toContain("Your calendar starts here");
  expect(mounted.host.textContent).not.toContain("No events");
  expect(mounted.host.textContent).not.toContain("No results for");
});

it("keeps range failures visible in search with no matching events", async () => {
  mocks.path = "/calendar/search";
  mocks.query = "no match";
  const session = mocks.session as PodSession;
  mocks.session = {
    ...session,
    fetch: async (input, init) =>
      String(input) === `${DEMO_ROOT}calendar/work/`
        ? new Response(null, { status: 500 })
        : session.fetch(input, init),
  };
  const mounted = await mount(h(CalendarApp, { children: h(CalendarSearch) }));
  await settle();
  expect(mounted.host.querySelector(".cal-warning")?.textContent).toContain(
    "Could not load events from Work",
  );
  expect(mounted.host.textContent).toContain("Search results may be incomplete");
});

it("keeps confirmed creates, updates, ETags and deletes visible during slow revalidation, then accepts remote changes", async () => {
  const account = mocks.session as PodSession;
  const io = calendarIO(account.fetch, account.storageUrl);
  let readGate: ReturnType<typeof deferred<void>> | undefined;
  mocks.session = {
    ...account,
    fetch: async (input, init) => {
      if (readGate && String(input) === `${DEMO_ROOT}calendar/work/`) await readGate.promise;
      return account.fetch(input, init);
    },
  };
  let latest!: ReturnType<typeof useEventsInRange>;
  let otherRange!: ReturnType<typeof useEventsInRange>;
  let mutations!: ReturnType<typeof useEventMutations>;
  function Probe() {
    latest = useEventsInRange("2026-11-01", "2026-11-02");
    otherRange = useEventsInRange("2026-10-01", "2026-12-01");
    mutations = useEventMutations();
    return null;
  }
  const mounted = await mount(h(CalendarProvider, { children: h(Probe) }));
  await settle();
  const url = `${DEMO_ROOT}calendar/work/confirmed.ttl`;
  const data = {
    name: "Confirmed",
    start: new Date(2026, 10, 1, 14),
    inCalendar: `${DEMO_ROOT}calendar/work.ttl#it`,
  };
  const current = () =>
    latest.status === "ready" ? latest.events.find((e) => e.url === url) : undefined;
  const other = () =>
    otherRange.status === "ready" ? otherRange.events.find((e) => e.url === url) : undefined;
  readGate = deferred<void>();
  await act(async () => {
    await mutations.create(url, data);
  });
  await settle();
  const created = await io.loadEvent(url);
  expect(current()?.data.name).toBe("Confirmed");
  expect(other()?.data.name).toBe("Confirmed");
  expect(current()?.etag).toBe(created?.etag);
  await act(() => {
    readGate?.resolve();
    readGate = undefined;
  });
  await settle();
  expect(current()?.etag).toBe(created?.etag);
  readGate = deferred<void>();
  await act(async () => {
    await mutations.update(url, { ...data, name: "Updated" }, created?.etag as string);
  });
  await settle();
  const updated = await io.loadEvent(url);
  expect(current()?.data.name).toBe("Updated");
  expect(current()?.etag).toBe(updated?.etag);
  await act(() => {
    readGate?.resolve();
    readGate = undefined;
  });
  await settle();
  await act(async () => {
    await io.saveEvent(url, { ...data, name: "Remote" }, { etag: updated?.etag as string });
  });
  await settle();
  expect(current()?.data.name).toBe("Remote");
  const remote = await io.loadEvent(url);
  readGate = deferred<void>();
  await act(async () => {
    await mutations.delete(url, remote?.etag as string);
  });
  await settle();
  expect(current()).toBeUndefined();
  expect(other()).toBeUndefined();
  await act(() => {
    readGate?.resolve();
    readGate = undefined;
  });
  await settle();
  expect(current()).toBeUndefined();
  expect(other()).toBeUndefined();
  await mounted.unmount();
});

it("renders session loading/error states and retries the session", async () => {
  mocks.status = "loading";
  const mounted = await mount(h(CalendarProvider, { children: null }));
  expect(mounted.host.textContent).toContain("Opening Calendar");
  mocks.status = "error";
  await mounted.render(h(CalendarProvider, { children: null }));
  expect(mounted.host.querySelector('[role="alert"]')).not.toBeNull();
  const reload = vi.fn();
  vi.stubGlobal("location", { reload });
  await click(
    [...mounted.host.querySelectorAll("button")].find(
      (b) => b.textContent === "Retry",
    ) as HTMLElement,
  );
  expect(reload).toHaveBeenCalledOnce();
});

it("requires a provider for calendar hooks", async () => {
  function Orphan() {
    useCalendarState();
    return null;
  }
  const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
  try {
    await expect(mount(h(Orphan))).rejects.toThrow("Calendar hooks require CalendarProvider");
  } finally {
    errors.mockRestore();
  }
});

it("shows the privacy refusal and keeps the calendar name available to retry", async () => {
  const account = mocks.session as PodSession;
  mocks.session = {
    ...account,
    fetch: async (input, init) =>
      String(input) === `${DEMO_ROOT}calendar/private.ttl` && init?.method === "HEAD"
        ? new Response(null, { status: 403 })
        : account.fetch(input, init),
  };
  const mounted = await mount(screen());
  await click(mounted.host.querySelector('button[aria-label="Create calendar"]') as HTMLElement);
  await nameCalendar("Private");
  // The dialog names the real reason too, not "try another name" (sst-46o4 item 5).
  const alert = document.querySelector('.cal-create [role="alert"]');
  expect(alert?.textContent).toBe(
    "Your pod could not confirm that this calendar would stay private, so it was not created.",
  );
  expect(document.querySelector<HTMLInputElement>(".cal-create input")?.value).toBe("Private");
});

it("retries an incomplete calendar creation through the context", async () => {
  const account = mocks.session as PodSession;
  let broken = true;
  mocks.session = {
    ...account,
    fetch: async (input, init) =>
      broken && String(input).endsWith("/recover-context/") && init?.method === "PUT"
        ? new Response(null, { status: 500 })
        : account.fetch(input, init),
  };
  let context!: ReturnType<typeof useCalendarState>;
  function Probe() {
    context = useCalendarState();
    return null;
  }
  await mount(h(CalendarProvider, { children: h(Probe) }));
  await settle();
  await act(async () => {
    await expect(context.create("Recover Context", PALETTE[0] as string)).rejects.toThrow(
      "Couldn't create this calendar. Try another name or retry.",
    );
  });
  broken = false;
  await act(async () => {
    await context.create("Recover Context", PALETTE[0] as string);
  });
  await settle();
  expect(
    context.calendars.status === "ready" &&
      context.calendars.calendars.some((c) => c.title === "Recover Context"),
  ).toBe(true);
});

it("keeps pending updates with their ETag, hides their calendar and closes its selected details", async () => {
  const account = mocks.session as PodSession;
  const io = calendarIO(account.fetch, account.storageUrl);
  const url = `${DEMO_ROOT}calendar/work/stand-up.ttl`;
  const item = await io.loadEvent(url);
  if (!item) throw new Error("Missing stand-up fixture");
  const gate = deferred<void>();
  mocks.session = {
    ...account,
    fetch: async (input, init) => {
      if (String(input) === url && init?.method === "PUT") await gate.promise;
      return account.fetch(input, init);
    },
  };
  let context!: ReturnType<typeof useCalendarState>;
  let latest!: ReturnType<typeof useEventsInRange>;
  let mutations!: ReturnType<typeof useEventMutations>;
  function Probe() {
    context = useCalendarState();
    latest = useEventsInRange("2026-10-26", "2026-11-02");
    mutations = useEventMutations();
    return null;
  }
  await mount(h(CalendarProvider, { children: h(Probe) }));
  await settle();
  await act(() => {
    if (latest.status === "ready")
      context.openEvent(latest.events.find((e) => e.url === url) as Occurrence, document.body);
  });
  let task: Promise<void> | undefined;
  await act(() => {
    task = mutations.update(url, { ...item.data, name: "Pending rename" }, item.etag as string);
  });
  expect(latest.status === "ready" && latest.events.find((e) => e.url === url)?.etag).toBe(
    item.etag,
  );
  expect(context.selected?.data.name).toBe("Pending rename");
  await act(() => {
    context.setPrefs((prefs) => ({ ...prefs, hidden: [`${DEMO_ROOT}calendar/work.ttl`] }));
  });
  await settle();
  expect(context.selected).toBeUndefined();
  expect(latest.status === "ready" && latest.events.some((e) => e.url === url)).toBe(false);
  await act(async () => {
    gate.resolve();
    await task;
  });
  await settle();
  await act(async () => {
    await expect(mutations.update(url, item.data, '"stale"')).rejects.toThrow("412");
  });
});

it("keeps legacy events without inCalendar and their open Details visible through optimistic success and rollback", async () => {
  const account = mocks.session as PodSession;
  const io = calendarIO(account.fetch, account.storageUrl);
  const url = `${DEMO_ROOT}calendar/work/stand-up.ttl`;
  const original = await io.loadEvent(url);
  if (!original) throw new Error("Missing stand-up fixture");
  const { inCalendar: _calendar, ...legacy } = original.data;
  const etag = await io.saveEvent(url, legacy, { etag: original.etag as string });
  let writeGate = deferred<boolean>();
  let readGate: ReturnType<typeof deferred<void>> | undefined;
  mocks.session = {
    ...account,
    fetch: async (input, init) => {
      if (String(input) === url && init?.method === "PUT" && !(await writeGate.promise))
        return new Response(null, { status: 500 });
      if (String(input) === `${DEMO_ROOT}calendar/work/` && readGate) await readGate.promise;
      return account.fetch(input, init);
    },
  };
  let context!: ReturnType<typeof useCalendarState>;
  let latest!: ReturnType<typeof useEventsInRange>;
  let mutations!: ReturnType<typeof useEventMutations>;
  function Probe() {
    context = useCalendarState();
    latest = useEventsInRange("2026-10-26", "2026-11-02");
    mutations = useEventMutations();
    return null;
  }
  await mount(h(CalendarProvider, { children: h(Probe) }));
  await settle();
  const occurrences = () =>
    latest.status === "ready" ? latest.events.filter((event) => event.url === url) : [];
  expect(occurrences()).toHaveLength(3);
  expect(occurrences()[0]?.data.inCalendar).toBeUndefined();
  await act(() => context.openEvent(occurrences()[0] as Occurrence, document.body));
  let task!: Promise<void>;
  await act(() => {
    task = mutations.update(url, { ...legacy, name: "Pending legacy rename" }, etag as string);
  });
  expect(occurrences()).toHaveLength(3);
  expect(
    occurrences().every((event) => event.calendar.title === "Work" && event.etag === etag),
  ).toBe(true);
  expect(context.selected?.data.name).toBe("Pending legacy rename");
  await act(async () => {
    writeGate.resolve(false);
    await expect(task).rejects.toThrow("500");
  });
  await settle();
  expect(occurrences()).toHaveLength(3);
  expect(context.selected?.data.name).toBe(legacy.name);
  writeGate = deferred<boolean>();
  readGate = deferred<void>();
  await act(() => {
    task = mutations.update(url, { ...legacy, name: "Saved legacy rename" }, etag as string);
  });
  expect(context.selected?.data.name).toBe("Saved legacy rename");
  await act(async () => {
    writeGate.resolve(true);
    await task;
  });
  await settle();
  expect(occurrences()).toHaveLength(3);
  expect(context.selected?.data.name).toBe("Saved legacy rename");
  expect(context.selected?.etag).toBe((await io.loadEvent(url))?.etag);
  await act(() => {
    readGate?.resolve();
    readGate = undefined;
  });
  await settle();
  expect(context.selected?.data.name).toBe("Saved legacy rename");
});

it("derives a missing calendar association from the scoped event container when no occurrence is cached", async () => {
  const account = mocks.session as PodSession;
  const gate = deferred<void>();
  mocks.session = {
    ...account,
    fetch: async (input, init) => {
      if (init?.method === "PUT") await gate.promise;
      return account.fetch(input, init);
    },
  };
  let latest!: ReturnType<typeof useEventsInRange>;
  let mutations!: ReturnType<typeof useEventMutations>;
  function Probe() {
    latest = useEventsInRange("2026-11-01", "2026-11-02");
    mutations = useEventMutations();
    return null;
  }
  await mount(h(CalendarProvider, { children: h(Probe) }));
  await settle();
  let task!: Promise<void>;
  const data = { name: "No predicate", start: "2026-11-01" };
  const url = `${DEMO_ROOT}calendar/work/new-legacy.ttl`;
  await act(() => {
    task = mutations.create(url, data);
  });
  const current = () =>
    latest.status === "ready" ? latest.events.find((event) => event.url === url) : undefined;
  expect(current()?.calendar.title).toBe("Work");
  expect(current()?.data.inCalendar).toBeUndefined();
  await act(async () => {
    gate.resolve();
    await task;
  });
  await settle();
  expect(current()?.calendar.title).toBe("Work");
  let rejected!: Promise<void>;
  await act(() => {
    rejected = mutations.create("https://attacker.example/calendar/work/foreign.ttl", data);
    void rejected.catch(() => undefined);
  });
  await act(async () => {
    await expect(rejected).rejects.toThrow();
  });
  expect(
    latest.status === "ready" &&
      latest.events.some((event) => event.url.includes("attacker.example")),
  ).toBe(false);
});

it("surfaces rejected cached ranges, retries them and ignores late failure after unmount", async () => {
  let context!: ReturnType<typeof useCalendarState>;
  let latest!: ReturnType<typeof useEventsInRange>;
  function Range() {
    latest = useEventsInRange("2026-11-01", "2026-11-02");
    return null;
  }
  function Harness({ show }: { show: boolean }) {
    context = useCalendarState();
    return show ? h(Range) : null;
  }
  const render = (show: boolean) => h(CalendarProvider, { children: h(Harness, { show }) });
  const mounted = await mount(render(false));
  await settle();
  const cacheKey = () => {
    if (context.calendars.status !== "ready") throw new Error("Calendars not ready");
    return rangeKey(
      context.session.webId,
      context.calendars.calendars.map((c) => JSON.stringify([c.url, c.etag, c.title, c.colour])),
      warmWindow("2026-11-01", "2026-11-02").from,
      warmWindow("2026-11-01", "2026-11-02").to,
    );
  };
  const error = new Error("cached range failed");
  const gate = deferred<never>();
  context.cache.set(cacheKey(), gate.promise);
  await mounted.render(render(true));
  await act(async () => {
    gate.reject(error);
    await gate.promise.catch(() => undefined);
  });
  expect(latest.status).toBe("error");
  expect(context.cache.has(cacheKey())).toBe(false);
  await act(() => context.reload());
  await settle();
  expect(latest.status).toBe("ready");
  await mounted.render(render(false));
  const late = deferred<never>();
  context.cache.set(cacheKey(), late.promise);
  await mounted.render(render(true));
  await mounted.unmount();
  await act(async () => {
    late.reject(error);
    await late.promise.catch(() => undefined);
  });
});

it.each([
  375, 768,
])("restores the event trigger after closing the details Sheet at %s pixels", async (width) => {
  const media = vi.spyOn(window, "matchMedia").mockImplementation((query) => ({
    matches:
      query.includes("max-width: 1023px") || (width === 375 && query.includes("max-width: 639px")),
    media: query,
    onchange: null,
    addListener() {},
    removeListener() {},
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent: () => false,
  }));
  try {
    const mounted = await mount(screen());
    await settle();
    const event = buttons(mounted.host, "Team stand-up,")[0] as HTMLElement;
    await act(() => event.focus());
    await click(event);
    expect(document.querySelector('[role="dialog"] .cal-details')).not.toBeNull();
    await click(document.querySelector('[aria-label="Close event details"]') as HTMLElement);
    await settle();
    expect(document.querySelector(".cal-details")).toBeNull();
    expect(document.activeElement).toBe(event);
  } finally {
    media.mockRestore();
  }
});

it("acknowledges writes and reconciles details per calendar while another calendar fails", async () => {
  const account = mocks.session as PodSession;
  const io = calendarIO(account.fetch, account.storageUrl);
  let failedCalendar = "";
  mocks.session = {
    ...account,
    fetch: async (input, init) =>
      failedCalendar && String(input) === `${DEMO_ROOT}calendar/${failedCalendar}/`
        ? new Response(null, { status: 500 })
        : account.fetch(input, init),
  };
  let context!: ReturnType<typeof useCalendarState>;
  let latest!: ReturnType<typeof useEventsInRange>;
  let mutations!: ReturnType<typeof useEventMutations>;
  function Probe() {
    context = useCalendarState();
    latest = useEventsInRange("2026-11-01", "2026-11-02");
    mutations = useEventMutations();
    return null;
  }
  await mount(h(CalendarProvider, { children: h(Probe) }));
  await settle();
  const url = `${DEMO_ROOT}calendar/work/partial.ttl`;
  const data = {
    name: "Saved locally",
    start: new Date(2026, 10, 1, 14),
    inCalendar: `${DEMO_ROOT}calendar/work.ttl#it`,
  };
  failedCalendar = "work";
  await act(async () => {
    await mutations.create(url, data);
  });
  await settle();
  const event = () =>
    latest.status === "ready" ? latest.events.find((e) => e.url === url) : undefined;
  expect(event()?.data.name).toBe("Saved locally");
  await act(() => {
    context.openEvent(event() as Occurrence, document.body);
  });
  expect(context.selected?.data.name).toBe("Saved locally");
  failedCalendar = "personal";
  await act(() => context.reload());
  await settle();
  const item = await io.loadEvent(url);
  await act(async () => {
    await io.saveEvent(url, { ...data, name: "Remote rename" }, { etag: item?.etag as string });
  });
  await settle();
  expect(event()?.data.name).toBe("Remote rename");
  expect(context.selected?.data.name).toBe("Remote rename");
  expect(latest.status === "ready" && latest.warnings).toHaveLength(1);
});
// A range load can commit just before a click; React then runs that render's reconcile effect
// after the click's own selection change. The late reconcile must not undo that change.
it("a reconcile from an earlier render keeps the selection the user changed since", async () => {
  let context!: ReturnType<typeof useCalendarState>;
  let latest!: ReturnType<typeof useEventsInRange>;
  function Probe() {
    context = useCalendarState();
    latest = useEventsInRange("2026-11-01", "2026-11-02");
    return null;
  }
  await mount(h(CalendarProvider, { children: h(Probe) }));
  await settle();
  if (latest.status !== "ready") throw new Error("Events not ready");
  const events = latest.events;
  const [first, second] = events as [Occurrence, Occurrence];
  expect(second).toBeDefined();
  await act(() => context.openEvent(first, document.body));
  const whileOpen = context.reconcile;
  await act(() => context.closeEvent());
  await act(() => whileOpen(events, "2026-11-01", "2026-11-02", []));
  expect(context.selected).toBeUndefined();
  const whileClosed = context.reconcile;
  await act(() => context.openEvent(second, document.body));
  await act(() => whileClosed(events, "2026-11-01", "2026-11-02", []));
  expect(context.selected?.id).toBe(second.id);
  // A reconcile that drops the selected event still closes it.
  await act(() =>
    whileClosed(
      events.filter((event) => event.id !== second.id),
      "2026-11-01",
      "2026-11-02",
      [],
    ),
  );
  expect(context.selected).toBeUndefined();
});

async function changeField(
  input: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement,
  value: string,
) {
  await act(() => {
    const prototype =
      input instanceof window.HTMLSelectElement
        ? window.HTMLSelectElement.prototype
        : input instanceof window.HTMLTextAreaElement
          ? window.HTMLTextAreaElement.prototype
          : window.HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(prototype, "value")?.set?.call(input, value);
    input.dispatchEvent(
      new Event(input instanceof window.HTMLSelectElement ? "change" : "input", { bubbles: true }),
    );
  });
}
it("creates a weekly series from the full editor and announces invalid end dates", async () => {
  mocks.path = "/calendar/e/new";
  mocks.extra = {
    start: "2027-01-04",
    end: "2027-01-05",
    cal: `${DEMO_ROOT}calendar/work.ttl#it`,
    return: "/calendar/month?d=2027-01-01",
  };
  const mounted = await mount(
    h(CalendarApp, { children: h(CalendarEditorRoute, { eventRef: "new" }) }),
  );
  await settle();
  const editor = document.querySelector(".cal-editor-page") as HTMLElement;
  await changeField(
    editor.querySelector('[aria-label="Title"]') as HTMLInputElement,
    "Weekly planning",
  );
  await changeField(
    editor.querySelector('[aria-label="End date"]') as HTMLInputElement,
    "2027-01-03",
  );
  await act(() =>
    editor
      .querySelector("form")
      ?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })),
  );
  expect(editor.querySelector('[role="alert"]')?.textContent).toBe(
    "The last day can't be before the first.",
  );
  const endDate = editor.querySelector('[aria-label="End date"]') as HTMLInputElement;
  expect(document.activeElement).toBe(endDate);
  expect(endDate.getAttribute("aria-invalid")).toBe("true");
  expect(document.getElementById(endDate.getAttribute("aria-describedby") ?? "")?.textContent).toBe(
    "The last day can't be before the first.",
  );
  await changeField(
    editor.querySelector('[aria-label="End date"]') as HTMLInputElement,
    "2027-01-04",
  );
  expect(endDate.hasAttribute("aria-invalid")).toBe(false);
  expect(endDate.hasAttribute("aria-describedby")).toBe(false);
  expect(editor.querySelector('[role="alert"]')).toBeNull();
  expect((editor.querySelector('[aria-label="Title"]') as HTMLInputElement).value).toBe(
    "Weekly planning",
  );
  const frequency = [...editor.querySelectorAll("select")].find((s) =>
    s.closest("label")?.textContent?.startsWith("Frequency"),
  ) as HTMLSelectElement;
  await changeField(frequency, "WEEKLY");
  expect((editor.querySelector('[aria-label="Title"]') as HTMLInputElement).value).toBe(
    "Weekly planning",
  );
  await act(() =>
    editor
      .querySelector("form")
      ?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })),
  );
  await settle();
  expect(editor.querySelector('[role="alert"]')?.textContent).toBeUndefined();
  expect(mocks.router.push).toHaveBeenLastCalledWith("/calendar/month?d=2027-01-01");
  const account = mocks.session as PodSession;
  const events = await calendarIO(account.fetch, account.storageUrl).eventsInRange(
    `${DEMO_ROOT}calendar/work/`,
    new Date("2027-01-01"),
    new Date("2027-02-01"),
  );
  expect(events.filter((e) => e.data.name === "Weekly planning")).toHaveLength(4);
  const created = events.find((e) => e.data.name === "Weekly planning");
  if (!created) throw new Error("Missing newly created series");
  mocks.path = `/calendar/e/${encodeRef(created.url)}`;
  mocks.extra = { occurrence: "2027-01-11", return: "/calendar/month?d=2027-01-01" };
  await mounted.render(
    h(CalendarApp, { children: h(CalendarEditorRoute, { eventRef: encodeRef(created.url) }) }),
  );
  await settle();
  const nextEditor = document.querySelector(".cal-editor-page") as HTMLElement;
  await changeField(
    nextEditor.querySelector('[aria-label="Title"]') as HTMLInputElement,
    "Changed local",
  );
  await act(() =>
    nextEditor
      .querySelector("form")
      ?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })),
  );
  await click(
    [...document.querySelectorAll(".cal-series-dialog button")].find(
      (b) => b.textContent === "This event",
    ) as HTMLElement,
  );
  await settle();
  const saved = await calendarIO(account.fetch, account.storageUrl).eventsInRange(
    `${DEMO_ROOT}calendar/work/`,
    new Date("2027-01-01"),
    new Date("2027-02-01"),
  );
  expect(saved.filter((e) => e.data.name === "Changed local")).toHaveLength(1);
  expect(saved.filter((e) => e.data.name === "Weekly planning")).toHaveLength(3);
});
it("keeps a zoned series when editing its title from a London occurrence", async () => {
  const account = mocks.session as PodSession;
  const url = `${DEMO_ROOT}calendar/work/zoned.ttl`;
  const io = calendarIO(account.fetch, account.storageUrl);
  const event = {
    name: "New York weekly",
    uid: "new-york-weekly",
    start: new Date("2026-10-18T13:00Z"),
    end: new Date("2026-10-18T14:00Z"),
    timeZone: "America/New_York",
    inCalendar: `${DEMO_ROOT}calendar/work.ttl#it`,
    recurrence: { frequency: "WEEKLY", count: 4 } as const,
  };
  await io.saveEvent(url, event, { create: true });
  mocks.path = `/calendar/e/${encodeRef(url)}`;
  mocks.extra = { occurrence: "2026-11-01T14:00:00.000Z" };
  await mount(h(CalendarApp, { children: h(CalendarEditorRoute, { eventRef: encodeRef(url) }) }));
  await settle();
  const editor = document.querySelector(".cal-editor-page") as HTMLElement;
  expect((editor.querySelector('[aria-label="Time zone"]') as HTMLSelectElement).value).toBe(
    "America/New_York",
  );
  expect(editor.textContent).toContain("Sun 1 Nov, 14:00–15:00 London time (5 hours ahead)");
  await changeField(
    editor.querySelector('[aria-label="Title"]') as HTMLInputElement,
    "Renamed New York weekly",
  );
  await act(() =>
    editor
      .querySelector("form")
      ?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })),
  );
  await click(
    [...document.querySelectorAll(".cal-series-dialog button")].find(
      (button) => button.textContent === "All events",
    ) as HTMLElement,
  );
  await settle();
  expect((await io.loadEvent(url))?.data).toMatchObject({
    ...event,
    name: "Renamed New York weekly",
  });
});
it("shows and saves a zoned time inside the browser's own skipped hour (N2)", async () => {
  // 01:30 in New York on the night London (the test browser) skips 01:00 to 02:00.
  const account = mocks.session as PodSession;
  const url = `${DEMO_ROOT}calendar/work/gap.ttl`;
  const io = calendarIO(account.fetch, account.storageUrl);
  await io.saveEvent(
    url,
    {
      name: "Night call",
      uid: "night-call",
      start: new Date("2027-03-28T05:30:00Z"),
      end: new Date("2027-03-28T06:30:00Z"),
      timeZone: "America/New_York",
      inCalendar: `${DEMO_ROOT}calendar/work.ttl#it`,
    },
    { create: true },
  );
  mocks.path = `/calendar/e/${encodeRef(url)}`;
  mocks.extra = {};
  await mount(h(CalendarApp, { children: h(CalendarEditorRoute, { eventRef: encodeRef(url) }) }));
  await settle();
  const editor = document.querySelector(".cal-editor-page") as HTMLElement;
  const field = (label: string) =>
    editor.querySelector(`[aria-label="${label}"]`) as HTMLInputElement;
  expect([field("Start date").value, field("Start time").value]).toEqual(["2027-03-28", "01:30"]);
  expect([field("End date").value, field("End time").value]).toEqual(["2027-03-28", "02:30"]);
  // A time in the same skipped hour is a real change, saved on New York's clock. The end moves too.
  await changeField(field("Start time"), "01:45");
  await act(() =>
    editor
      .querySelector("form")
      ?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })),
  );
  await settle();
  const saved = (await io.loadEvent(url))?.data;
  if (!saved) throw new Error("Missing saved event");
  expect((saved.start as Date).toISOString()).toBe("2027-03-28T05:45:00.000Z");
  expect((saved.end as Date).toISOString()).toBe("2027-03-28T06:45:00.000Z");
});
it("loads the series master for editing an occurrence and detaches just that occurrence", async () => {
  const url = `${DEMO_ROOT}calendar/work/stand-up.ttl`;
  mocks.path = `/calendar/e/${encodeRef(url)}`;
  mocks.extra = { occurrence: "2026-10-28T09:30:00.000Z", return: "/calendar/week?d=2026-11-01" };
  await mount(h(CalendarApp, { children: h(CalendarEditorRoute, { eventRef: encodeRef(url) }) }));
  await settle();
  const editor = document.querySelector(".cal-editor-page") as HTMLElement;
  await changeField(
    editor.querySelector('[aria-label="Title"]') as HTMLInputElement,
    "Changed once",
  );
  await act(() =>
    editor
      .querySelector("form")
      ?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })),
  );
  await click(
    [...document.querySelectorAll(".cal-series-dialog button")].find(
      (b) => b.textContent === "This event",
    ) as HTMLElement,
  );
  await settle();
  const account = mocks.session as PodSession;
  const events = await calendarIO(account.fetch, account.storageUrl).eventsInRange(
    `${DEMO_ROOT}calendar/work/`,
    new Date("2026-10-26"),
    new Date("2026-11-02"),
  );
  expect(events.filter((e) => e.data.name === "Changed once")).toHaveLength(1);
  expect(events.filter((e) => e.data.name === "Team stand-up")).toHaveLength(2);
});
it("keeps the loaded calendar on screen when a refresh finds the pod unreachable", async () => {
  const account = mocks.session as PodSession;
  let failure: Error | undefined;
  mocks.session = {
    ...account,
    fetch: async (input, init) => {
      if (failure) throw failure;
      // Personal already fails, so its warning stays rather than keeping stale events.
      return String(input) === `${DEMO_ROOT}calendar/personal/`
        ? new Response(null, { status: 500 })
        : account.fetch(input, init);
    },
  };
  mocks.date = "2026-10-28";
  const mounted = await mount(screen());
  await settle();
  const before = buttons(mounted.host, "Team stand-up").length;
  expect(before).toBeGreaterThan(0);
  const refresh = async () => {
    // A pod notification (e.g. a late write from another tab) asks every range to reload.
    await act(() => notify?.(`${DEMO_ROOT}calendar/work/stand-up.ttl`));
    await settle();
    await settle();
    expect(buttons(mounted.host, "Team stand-up")).toHaveLength(before);
    expect(mounted.host.textContent).not.toContain("Can't reach your storage");
    expect(mounted.host.textContent).toContain("Could not load events from Personal");
  };
  failure = new TypeError("Failed to fetch");
  await refresh();
  // Offline, any failure counts as unreachable.
  failure = new Error("connection reset");
  Object.defineProperty(window.navigator, "onLine", { value: false, configurable: true });
  onTestFinished(() => {
    Object.defineProperty(window.navigator, "onLine", { value: true, configurable: true });
  });
  await refresh();
});
it("shows the events saved on this device after an offline reload, then reloads from the pod", async () => {
  const account = mocks.session as PodSession;
  let down = false;
  const reads: string[] = [];
  mocks.session = {
    ...account,
    mode: "solid",
    publicFetch: account.fetch,
    fetch: async (input, init) => {
      reads.push(String(input instanceof Request ? input.url : input));
      if (down) throw new TypeError("Failed to fetch");
      return account.fetch(input, init);
    },
  } as PodSession;
  const key = `suite.calendar.cache.v1.${DEMO_WEBID}\u0000${DEMO_ROOT}`;
  // While the settings load, nothing is written to the device yet.
  mocks.preferences = { ready: false, preferences: { offline: true } };
  const first = await mount(screen());
  await settle();
  const before = buttons(first.host, "Team stand-up").length;
  expect(before).toBeGreaterThan(0);
  expect(localStorage.getItem(key)).toBeNull();
  mocks.preferences = { ready: true, preferences: { offline: true } };
  await first.render(screen());
  await settle();
  expect(localStorage.getItem(key)).toContain("stand-up.ttl");
  await first.unmount();
  // Offline reload: the pod cannot be reached, so the saved copy is shown and labelled.
  down = true;
  Object.defineProperty(window.navigator, "onLine", { value: false, configurable: true });
  onTestFinished(() => {
    Object.defineProperty(window.navigator, "onLine", { value: true, configurable: true });
  });
  const second = await mount(screen());
  await settle();
  await settle();
  expect(buttons(second.host, "Team stand-up")).toHaveLength(before);
  expect(second.host.textContent).toContain("These are the events saved on this device");
  // Back online: everything is read from the pod again and the note goes.
  down = false;
  reads.length = 0;
  Object.defineProperty(window.navigator, "onLine", { value: true, configurable: true });
  await act(async () => {
    window.dispatchEvent(new Event("online"));
  });
  await settle();
  await settle();
  expect(reads.some((url) => url.endsWith("stand-up.ttl"))).toBe(true);
  expect(second.host.textContent).not.toContain("These are the events saved on this device");
  expect(buttons(second.host, "Team stand-up")).toHaveLength(before);
  // Turning Settings > Offline off removes the copy.
  mocks.preferences = { ready: true, preferences: { offline: false } };
  await second.render(screen());
  expect(localStorage.getItem(key)).toBeNull();
});
it("prints the visible range with its title", async () => {
  const print = vi.spyOn(window, "print").mockImplementation(() => {});
  onTestFinished(() => print.mockRestore());
  mocks.path = "/calendar/month";
  const mounted = await mount(screen("month"));
  await settle();
  expect(mounted.host.querySelector(".cal-print-title")?.textContent).toBe("November 2026");
  await click(mounted.host.querySelector('[aria-label="Print this month"]') as HTMLElement);
  expect(print).toHaveBeenCalledOnce();
});
it("hides a detached occurrence at once while its replacement write is still confirming", async () => {
  const account = mocks.session as PodSession;
  const url = `${DEMO_ROOT}calendar/work/stand-up.ttl`;
  const gates: { resolve: (status: number) => void }[] = [];
  mocks.session = {
    ...account,
    fetch: async (input, init) => {
      if (init?.method === "PUT" && String(input) !== url) {
        const gate = deferred<number>();
        gates.push(gate);
        const status = await gate.promise;
        if (status !== 201) return new Response(null, { status });
      }
      return account.fetch(input, init);
    },
  };
  mocks.path = `/calendar/e/${encodeRef(url)}`;
  mocks.extra = { occurrence: "2026-10-28T09:30:00.000Z", return: "/calendar/week?d=2026-10-28" };
  const mounted = await mount(
    h(CalendarApp, { children: h(CalendarEditorRoute, { eventRef: encodeRef(url) }) }),
  );
  await settle();
  const background = mounted.host.querySelector(".cal-editor-background") as HTMLElement;
  const before = buttons(background, "Team stand-up").length;
  expect(before).toBeGreaterThan(0);
  const editor = document.querySelector(".cal-editor-page") as HTMLElement;
  const save = async (title: string) => {
    await changeField(editor.querySelector('[aria-label="Title"]') as HTMLInputElement, title);
    await act(() =>
      editor
        .querySelector("form")
        ?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })),
    );
    await click(
      [...document.querySelectorAll(".cal-series-dialog button")].find(
        (b) => b.textContent === "This event",
      ) as HTMLElement,
    );
    await settle();
  };
  // A failed replacement write restores the occurrence.
  await save("Not saved");
  expect(gates).toHaveLength(1);
  expect(buttons(background, "Team stand-up")).toHaveLength(before - 1);
  await act(async () => gates[0]?.resolve(500));
  await settle();
  expect(buttons(background, "Team stand-up")).toHaveLength(before);
  // A slow replacement write never shows both the occurrence and its replacement.
  await save("Changed once");
  expect(gates).toHaveLength(2);
  expect(buttons(background, "Team stand-up")).toHaveLength(before - 1);
  await act(async () => gates[1]?.resolve(201));
  await settle();
  await settle();
  expect(buttons(background, "Team stand-up")).toHaveLength(before - 1);
});
it("retains offline intents and replays them on online, while rejecting invalid ETags", async () => {
  const account = mocks.session as PodSession;
  let offline = true;
  mocks.session = {
    ...account,
    fetch: async (input, init) => {
      if (init?.method === "PUT" && offline) throw new TypeError("network");
      return account.fetch(input, init);
    },
  };
  let api: ReturnType<typeof useEventMutations> | undefined;
  let status = "";
  function Probe() {
    api = useEventMutations();
    status = useCalendarState().syncStatus;
    return null;
  }
  const mounted = await mount(h(CalendarProvider, { children: h(Probe) }));
  await settle();
  const url = `${DEMO_ROOT}calendar/work/offline.ttl`;
  const data = {
    name: "Offline",
    start: new Date("2026-11-01T15:00Z"),
    end: new Date("2026-11-01T16:00Z"),
  };
  await act(async () => {
    await api?.create(url, data);
  });
  expect(status).toBe("Saved on this device, will sync");
  expect(localStorage.getItem(`suite:calendar:outbox:${DEMO_WEBID}`)).toContain("Offline");
  offline = false;
  await act(() => window.dispatchEvent(new Event("online")));
  await settle();
  expect(status).toBe("Saved");
  expect((await calendarIO(account.fetch, account.storageUrl).loadEvent(url))?.data.name).toBe(
    "Offline",
  );
  // "Saved" is news for a moment, not a label that stays.
  await act(() => new Promise<void>((resolve) => setTimeout(resolve, 3100)));
  expect(status).toBe("");
  for (const etag of ["", "*", 'W/"1"'])
    await act(async () => {
      await expect(api?.update(url, data, etag)).rejects.toThrow("Reload");
    });
  await mounted.unmount();
});
it("keeps a refused personal offline draft after reopening and retries only when asked", async () => {
  const account = mocks.session as PodSession;
  const url = `${DEMO_ROOT}calendar/work/held.ttl`;
  let refused = true;
  let attempts = 0;
  mocks.session = {
    ...account,
    fetch: async (input, init) => {
      if (String(input) === url && init?.method === "PUT") {
        attempts++;
        if (refused) return new Response(null, { status: 403 });
      }
      return account.fetch(input, init);
    },
  };
  const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  onTestFinished(() => {
    online.mockRestore();
  });
  let calendar: ReturnType<typeof useCalendarState> | undefined;
  function Capture() {
    calendar = useCalendarState();
    return null;
  }
  const first = await mount(h(CalendarApp, { children: h(Capture) }));
  await settle();
  await act(async () =>
    calendar?.mutate({
      kind: "create",
      url,
      data: { name: "Personal draft", start: "2026-11-01", description: "Plan in pencil" },
    }),
  );
  expect(attempts).toBe(0);
  online.mockReturnValue(true);
  await act(() => window.dispatchEvent(new Event("online")));
  await settle();
  const notice = () =>
    document.querySelector('[aria-label="Unsent calendar change"]') as HTMLElement;
  expect(notice().textContent).toContain("You don't have access");
  expect(notice().textContent).toContain("Personal draft");
  expect(calendar?.syncStatus).toBe("");
  expect(calendar?.writes).toEqual([]);
  await first.unmount();
  await mount(screen());
  await settle();
  expect(attempts).toBe(1);
  expect(notice().textContent).toContain("Personal draft");
  refused = false;
  await pressIn(notice(), "Try again");
  await settle();
  expect(notice()).toBeNull();
  expect(attempts).toBe(2);
  expect(
    (await calendarIO(account.fetch, account.storageUrl).loadEvent(url))?.data.description,
  ).toBe("Plan in pencil");
});
it("warns before closing the tab when storage is full, then clears the warning after sync", async () => {
  const held = await calendarContext();
  await settle();
  const setItem = window.Storage.prototype.setItem;
  const blocked = vi.spyOn(window.Storage.prototype, "setItem").mockImplementation(function (
    this: Storage,
    key,
    value,
  ) {
    if (key.startsWith("suite:calendar:outbox:")) throw new Error("No space");
    setItem.call(this, key, value);
  });
  const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  onTestFinished(() => {
    blocked.mockRestore();
    online.mockRestore();
  });
  await act(() =>
    held.context.mutate({
      kind: "create",
      url: `${DEMO_ROOT}calendar/work/low-space.ttl`,
      data: { name: "Low space", start: "2026-11-01" },
    }),
  );
  expect(held.context.syncStatus).toContain("Keep this tab open");
  expect(leavingNeedsWarning()).toBe(true);
  online.mockReturnValue(true);
  await act(() => window.dispatchEvent(new Event("online")));
  await settle();
  expect(held.context.syncStatus).toBe("Saved");
  expect(leavingNeedsWarning()).toBe(false);
});
it("keeps offline writes when navigator reports offline and surfaces non-network transport errors", async () => {
  const account = mocks.session as PodSession;
  let failure: unknown = new Error("transport denied");
  mocks.session = {
    ...account,
    fetch: async (input, init) => {
      if (init?.method === "PUT") throw failure;
      return account.fetch(input, init);
    },
  };
  let api: ReturnType<typeof useEventMutations> | undefined;
  let status = "";
  function Probe() {
    api = useEventMutations();
    status = useCalendarState().syncStatus;
    return null;
  }
  await mount(h(CalendarProvider, { children: h(Probe) }));
  await settle();
  const url = `${DEMO_ROOT}calendar/work/network.ttl`;
  const data = { name: "Network", start: "2026-11-01" };
  await act(async () => {
    await expect(api?.create(url, data)).rejects.toThrow("transport denied");
  });
  failure = new TypeError("network");
  const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  await act(async () => {
    await api?.create(url, data);
  });
  expect(status).toBe("Saved on this device, will sync");
  online.mockRestore();
});
it("does not write before discovery has identified the user's calendars", async () => {
  const account = mocks.session as PodSession;
  const loading = deferred<Response>();
  mocks.session = {
    ...account,
    fetch: async (input, init) =>
      String(input).includes("profile/card") ? loading.promise : account.fetch(input, init),
  };
  let api: ReturnType<typeof useEventMutations> | undefined;
  function Probe() {
    api = useEventMutations();
    return null;
  }
  await mount(h(CalendarProvider, { children: h(Probe) }));
  await act(async () => {
    await expect(
      api?.create(`${DEMO_ROOT}calendar/work/e.ttl`, { name: "Early", start: "2026-11-01" }),
    ).rejects.toThrow("Calendars are still loading");
  });
});
it("parses and saves a quick-create title through the existing mutations", async () => {
  // "tomorrow" is relative to the clock: pin it to the day before the asserted date.
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-11-01T12:00:00Z") });
  onTestFinished(() => {
    vi.useRealTimers();
  });
  mocks.path = "/calendar/month";
  const mounted = await mount(screen("month"));
  await settle();
  const cell = mounted.host.querySelector('.cal-month [data-day="2026-11-02"]') as HTMLElement;
  await act(() => cell.focus());
  await key(cell, "Enter");
  await settle();
  const popover = document.querySelector(".cal-quick") as HTMLElement;
  expect(popover).not.toBeNull();
  await changeField(
    popover.querySelector('[aria-label="Title"]') as HTMLInputElement,
    "Lunch with Sam tomorrow 1pm",
  );
  await changeField(
    popover.querySelector("select") as HTMLSelectElement,
    `${DEMO_ROOT}calendar/work.ttl#it`,
  );
  await act(() =>
    popover
      .querySelector("form")
      ?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })),
  );
  await settle();
  expect(document.querySelector(".cal-quick")).toBeNull();
  const account = mocks.session as PodSession;
  const events = await calendarIO(account.fetch, account.storageUrl).eventsInRange(
    `${DEMO_ROOT}calendar/work/`,
    new Date("2026-11-02"),
    new Date("2026-11-03"),
  );
  const lunch = events.find((e) => e.data.name === "Lunch with Sam");
  expect(lunch?.data.start).toEqual(new Date("2026-11-02T13:00Z"));
  expect(lunch?.data.end).toEqual(new Date("2026-11-02T14:00Z"));
});
it.each([
  403, 500,
])("keeps quick-create words and calendar through a slow refusal (%i), Escape and retry", async (status) => {
  const account = mocks.session as PodSession;
  const response = deferred<Response>();
  let puts = 0;
  mocks.session = {
    ...account,
    fetch: async (input, init) => {
      if (init?.method === "PUT" && ++puts === 1) return response.promise;
      return account.fetch(input, init);
    },
  };
  mocks.path = "/calendar/month";
  const { host } = await mount(screen("month"));
  await settle();
  const cell = host.querySelector('.cal-month [data-day="2026-11-02"]') as HTMLElement;
  const open = async () => {
    await act(() => cell.focus());
    await key(cell, "Enter");
    await settle();
    return document.querySelector(".cal-quick") as HTMLElement;
  };
  const title = (dialog: HTMLElement) =>
    dialog.querySelector('[aria-label="Title"]') as HTMLInputElement;
  const form = await open();
  const words = "Visit York 1pm";
  const work = `${DEMO_ROOT}calendar/work.ttl#it`;
  await changeField(title(form), words);
  await changeField(form.querySelector("select") as HTMLSelectElement, work);
  expect(leavingNeedsWarning()).toBe(true);
  await submitForm(form);
  await key(title(form), "Escape");
  await submitForm(form);
  expect(puts).toBe(1);
  expect(form.isConnected).toBe(true);
  expect(form.querySelector("form")?.hasAttribute("inert")).toBe(true);
  await act(async () => response.resolve(new Response(null, { status })));
  await settle();
  expect(form.querySelector('[role="alert"]')?.textContent).toContain(
    status === 403 ? "You don't have access" : "Your draft is still here",
  );
  expect(title(form).value).toBe(words);
  await key(title(form), "Escape");
  await settle();
  expect(form.isConnected).toBe(false);
  const reopened = await open();
  expect(title(reopened).value).toBe(words);
  expect(reopened.querySelector("select")?.value).toBe(work);
  await submitForm(reopened);
  await settle();
  expect(puts).toBe(2);
  expect(document.querySelector(".cal-quick")).toBeNull();
  expect(leavingNeedsWarning()).toBe(false);
  expect(title(await open()).value).toBe("");
});
it("infers the calendar for a legacy event and saves its editor fields", async () => {
  const account = mocks.session as PodSession;
  const io = calendarIO(account.fetch, account.storageUrl);
  const url = `${DEMO_ROOT}calendar/work/stand-up.ttl`;
  const old = await io.loadEvent(url);
  if (!old?.etag) throw new Error("Missing seed");
  await io.saveEvent(
    url,
    { ...old.data, inCalendar: undefined, recurrence: undefined },
    { etag: old.etag },
  );
  mocks.path = `/calendar/e/${encodeRef(url)}`;
  await mount(h(CalendarApp, { children: h(CalendarEditorRoute, { eventRef: encodeRef(url) }) }));
  await settle();
  const form = document.querySelector(".cal-editor-page") as HTMLElement;
  expect((form.querySelector('[aria-label="Calendar"]') as HTMLSelectElement).value).toBe(
    `${DEMO_ROOT}calendar/work.ttl#it`,
  );
  await changeField(
    form.querySelector('[aria-label="Title"]') as HTMLInputElement,
    "Edited legacy",
  );
  await act(() =>
    form
      .querySelector("form")
      ?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })),
  );
  await settle();
  expect((await io.loadEvent(url))?.data.name).toBe("Edited legacy");
});
it("rejects an impossible date in a direct new-event URL", async () => {
  mocks.path = "/calendar/e/new";
  mocks.extra = { start: "2026-02-31", end: "2026-03-02", cal: `${DEMO_ROOT}calendar/work.ttl#it` };
  const mounted = await mount(
    h(CalendarApp, { children: h(CalendarEditorRoute, { eventRef: "new" }) }),
  );
  await settle();
  expect(mounted.host.querySelector('[role="alert"]')?.textContent).toBe(
    "This event reference or its dates are invalid.",
  );
  expect(mounted.host.querySelector(".cal-editor-page")).toBeNull();
});

it.each([
  ["create", "save"],
  ["create", "delete"],
  ["update", "save"],
  ["update", "delete"],
] as const)("keeps the editor draft while a pending %s resolves before %s", async (kind, action) => {
  const account = mocks.session as PodSession;
  const url = `${DEMO_ROOT}calendar/work/pending-editor.ttl`;
  const io = calendarIO(account.fetch, account.storageUrl);
  const data = {
    name: "Pending event",
    start: new Date("2026-11-01T12:00Z"),
    end: new Date("2026-11-01T13:00Z"),
    inCalendar: `${DEMO_ROOT}calendar/work.ttl#it`,
  };
  const etag = kind === "update" ? await io.saveEvent(url, data, { create: true }) : null;
  const gate = deferred<void>();
  let first = true;
  const requests: RequestInit[] = [];
  mocks.session = {
    ...account,
    fetch: async (input, init) => {
      if (String(input) === url && (init?.method === "PUT" || init?.method === "DELETE")) {
        requests.push(init);
        if (first) {
          first = false;
          await gate.promise;
        }
      }
      return account.fetch(input, init);
    },
  };
  let api!: ReturnType<typeof useEventMutations>;
  function Probe() {
    api = useEventMutations();
    return null;
  }
  const content = (edit: boolean) =>
    h(CalendarApp, {
      children: h(
        "div",
        null,
        h(Probe),
        edit ? h(CalendarEditorRoute, { eventRef: encodeRef(url) }) : null,
      ),
    });
  const mounted = await mount(content(false));
  await settle();
  let pending!: Promise<void>;
  await act(() => {
    pending = kind === "create" ? api.create(url, data) : api.update(url, data, etag as string);
  });
  mocks.path = `/calendar/e/${encodeRef(url)}`;
  await mounted.render(content(true));
  await settle();
  const form = document.querySelector(".cal-editor-page") as HTMLElement;
  await changeField(
    form.querySelector('[aria-label="Title"]') as HTMLInputElement,
    "Retained draft",
  );
  if (action === "save")
    await act(() =>
      form
        .querySelector("form")
        ?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })),
    );
  else
    await click(
      [...form.querySelectorAll("button")].find(
        (button) => button.textContent === "Delete",
      ) as HTMLElement,
    );
  expect(mocks.router.push).not.toHaveBeenCalled();
  expect((form.querySelector('[aria-label="Title"]') as HTMLInputElement).value).toBe(
    "Retained draft",
  );
  expect(requests).toHaveLength(1);
  await act(async () => {
    gate.resolve();
    await pending;
  });
  await settle();
  expect(requests).toHaveLength(2);
  expect(new Headers(requests[1]?.headers).get("If-Match")).toBeTruthy();
  expect(mocks.router.push).toHaveBeenCalled();
  if (action === "save") expect((await io.loadEvent(url))?.data.name).toBe("Retained draft");
  else expect((await account.fetch(url)).status).toBe(404);
});
it("retains the editor draft on a 412, refreshes preconditions, and allows an explicit retry", async () => {
  const account = mocks.session as PodSession;
  const io = calendarIO(account.fetch, account.storageUrl);
  const url = `${DEMO_ROOT}calendar/work/stand-up.ttl`;
  const old = (await io.loadEvent(url))!;
  await io.saveEvent(url, { ...old.data, recurrence: undefined }, { etag: old.etag as string });
  mocks.path = `/calendar/e/${encodeRef(url)}`;
  await mount(h(CalendarApp, { children: h(CalendarEditorRoute, { eventRef: encodeRef(url) }) }));
  await settle();
  const form = document.querySelector(".cal-editor-page") as HTMLElement;
  await changeField(
    form.querySelector('[aria-label="Title"]') as HTMLInputElement,
    "My conflict draft",
  );
  const current = (await io.loadEvent(url))!;
  await act(async () => {
    await io.saveEvent(
      url,
      {
        ...current.data,
        name: "Changed elsewhere",
        location: "North entrance",
        description: "Bring lunch",
        start: new Date("2026-10-28T11:05:37Z"),
        end: new Date("2026-10-28T11:50:37Z"),
        reminders: [{ triggerOffset: "-PT10M" }],
      },
      { etag: current.etag as string },
    );
  });
  const submit = () =>
    act(() =>
      form
        .querySelector("form")
        ?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })),
    );
  await submit();
  await settle();
  expect(mocks.router.push).not.toHaveBeenCalled();
  expect(form.querySelector('[role="alert"]')?.textContent).toContain("changed elsewhere");
  expect(form.querySelector(".cal-latest dd")?.textContent).toBe("Changed elsewhere");
  expect(form.querySelector<HTMLInputElement>("#cal-event-location")?.value).toBe("North entrance");
  expect(form.querySelector<HTMLTextAreaElement>("#cal-event-description")?.value).toBe(
    "Bring lunch",
  );
  expect(form.querySelector<HTMLInputElement>('[aria-label="Start time"]')?.value).toBe("11:05");
  expect((form.querySelector('[aria-label="Title"]') as HTMLInputElement).value).toBe(
    "My conflict draft",
  );
  await submit();
  await settle();
  expect(mocks.router.push).toHaveBeenCalled();
  expect((await io.loadEvent(url))?.data.name).toBe("My conflict draft");
  expect((await io.loadEvent(url))?.data).toMatchObject({
    location: "North entrance",
    description: "Bring lunch",
    reminders: [{ triggerOffset: "-PT10M" }],
    start: new Date("2026-10-28T11:05:37Z"),
    end: new Date("2026-10-28T11:50:37Z"),
  });
});
it("keeps a changed series intact and offers to copy the draft date instead of dropping a new exception", async () => {
  const account = mocks.session as PodSession;
  const io = calendarIO(account.fetch, account.storageUrl);
  const url = `${DEMO_ROOT}calendar/work/stand-up.ttl`;
  const old = await io.loadEvent(url);
  if (!old?.etag || !old.data.recurrence) throw new Error("Missing seed");
  mocks.path = `/calendar/e/${encodeRef(url)}`;
  mocks.extra = { occurrence: "2026-10-28T09:30:00.000Z" };
  const content = (eventRef: string) =>
    h(CalendarApp, { children: h(CalendarEditorRoute, { eventRef }) });
  const mounted = await mount(content(encodeRef(url)));
  await settle();
  const editor = document.querySelector(".cal-editor-page") as HTMLElement;
  await changeField(editor.querySelector("#cal-event-title") as HTMLInputElement, "Bring lunch");
  const exceptDate = [new Date("2026-10-28T09:30:00.000Z")];
  const recurrence = { ...old.data.recurrence, exceptDate };
  const etag = old.etag;
  await act(async () => {
    await io.saveEvent(url, { ...old.data, recurrence }, { etag });
  });
  await submitForm(editor);
  await pressIn(document.querySelector(".cal-series-dialog") as HTMLElement, "All events");
  await settle();
  expect(editor.textContent).toContain("This event changed elsewhere");
  expect(editor.querySelector<HTMLButtonElement>('[type="submit"]')?.disabled).toBe(true);
  await submitForm(editor);
  expect(document.querySelector(".cal-series-dialog")).toBeNull();
  expect((await io.loadEvent(url))?.data.recurrence?.exceptDate).toEqual(exceptDate);
  await pressIn(editor, "Copy this date to a new event");
  expect(mocks.router.push.mock.calls.at(-1)?.[0]).toMatch(/^\/calendar\/e\/new\?/);
  expect(mocks.router.push.mock.calls.at(-1)?.[0]).not.toContain("lunch");
  mocks.path = "/calendar/e/new";
  mocks.extra = {};
  await mounted.render(content("new"));
  await settle();
  expect(document.querySelector<HTMLInputElement>("#cal-event-title")?.value).toBe("Bring lunch");
  expect(document.querySelector<HTMLInputElement>('[aria-label="Start date"]')?.value).toBe(
    "2026-10-28",
  );
  expect(document.querySelector(".cal-options-summary")?.textContent).toContain("Does not repeat");
});
it.each([
  "This event",
  "This and following events",
])("preserves the series and draft if replacement creation fails for %s", async (mode) => {
  const account = mocks.session as PodSession;
  const url = `${DEMO_ROOT}calendar/work/stand-up.ttl`;
  const io = calendarIO(account.fetch, account.storageUrl);
  const before = await io.loadEvent(url);
  let broken = true;
  const writes: string[] = [];
  mocks.session = {
    ...account,
    fetch: async (input, init) => {
      if (init?.method === "PUT" || init?.method === "DELETE") {
        writes.push(`${init.method} ${String(input)}`);
        if (broken && String(input) !== url) return new Response(null, { status: 500 });
      }
      return account.fetch(input, init);
    },
  };
  mocks.path = `/calendar/e/${encodeRef(url)}`;
  mocks.extra = { occurrence: "2026-10-28T09:30:00.000Z" };
  await mount(h(CalendarApp, { children: h(CalendarEditorRoute, { eventRef: encodeRef(url) }) }));
  await settle();
  const form = document.querySelector(".cal-editor-page") as HTMLElement;
  await changeField(
    form.querySelector('[aria-label="Title"]') as HTMLInputElement,
    "Retry replacement",
  );
  const save = async () => {
    await act(() =>
      form
        .querySelector("form")
        ?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })),
    );
    await click(
      [...document.querySelectorAll(".cal-series-dialog button")].find(
        (button) => button.textContent === mode,
      ) as HTMLElement,
    );
    await settle();
  };
  await save();
  expect(writes).toHaveLength(1);
  expect(writes[0]).not.toContain(url);
  expect(await io.loadEvent(url)).toEqual(before);
  expect(mocks.router.push).not.toHaveBeenCalled();
  expect(form.querySelector('[role="alert"]')).not.toBeNull();
  expect((form.querySelector('[aria-label="Title"]') as HTMLInputElement).value).toBe(
    "Retry replacement",
  );
  broken = false;
  await save();
  expect(mocks.router.push).toHaveBeenCalled();
  expect(writes[2]).toBe(`PUT ${url}`);
});
it.each([
  "This event",
  "This and following events",
])("compensates the replacement when the original write fails for %s", async (mode) => {
  const account = mocks.session as PodSession;
  const url = `${DEMO_ROOT}calendar/work/stand-up.ttl`;
  const io = calendarIO(account.fetch, account.storageUrl);
  const before = await io.loadEvent(url);
  const writes: [string, string][] = [];
  mocks.session = {
    ...account,
    fetch: async (input, init) => {
      if (init?.method === "PUT" || init?.method === "DELETE") {
        writes.push([init.method, String(input)]);
        if (String(input) === url) return new Response(null, { status: 500 });
      }
      return account.fetch(input, init);
    },
  };
  mocks.path = `/calendar/e/${encodeRef(url)}`;
  mocks.extra = { occurrence: "2026-10-28T09:30:00.000Z" };
  await mount(h(CalendarApp, { children: h(CalendarEditorRoute, { eventRef: encodeRef(url) }) }));
  await settle();
  const form = document.querySelector(".cal-editor-page") as HTMLElement;
  await changeField(
    form.querySelector('[aria-label="Title"]') as HTMLInputElement,
    "Retain after rollback",
  );
  await act(() =>
    form
      .querySelector("form")
      ?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })),
  );
  await click(
    [...document.querySelectorAll(".cal-series-dialog button")].find(
      (button) => button.textContent === mode,
    ) as HTMLElement,
  );
  await settle();
  expect(writes.map(([method]) => method)).toEqual(["PUT", "PUT", "DELETE"]);
  expect(writes[1]?.[1]).toBe(url);
  expect(writes[2]?.[1]).toBe(writes[0]?.[1]);
  expect((await account.fetch(writes[0]![1])).status).toBe(404);
  expect(await io.loadEvent(url)).toEqual(before);
  expect(mocks.router.push).not.toHaveBeenCalled();
  expect((form.querySelector('[aria-label="Title"]') as HTMLInputElement).value).toBe(
    "Retain after rollback",
  );
  expect(form.querySelector('[role="alert"]')).not.toBeNull();
});
it("exports and re-imports a timed series saved through the editor's Ends on date field", async () => {
  mocks.path = "/calendar/e/new";
  mocks.extra = {
    start: "2026-10-18T08:00:00Z",
    end: "2026-10-18T09:00:00Z",
    cal: `${DEMO_ROOT}calendar/work.ttl#it`,
  };
  await mount(h(CalendarApp, { children: h(CalendarEditorRoute, { eventRef: "new" }) }));
  await settle();
  const form = document.querySelector(".cal-editor-page") as HTMLElement;
  await changeField(form.querySelector('[aria-label="Title"]') as HTMLInputElement, "Timed ending");
  const labelled = (name: string) =>
    [...form.querySelectorAll("select")].find((select) =>
      select.closest("label")?.textContent?.startsWith(name),
    ) as HTMLSelectElement;
  await changeField(labelled("Frequency"), "WEEKLY");
  await changeField(labelled("Ends"), "on");
  await changeField(
    form.querySelector('.cal-options input[type="date"]') as HTMLInputElement,
    "2026-10-25",
  );
  await act(() =>
    form
      .querySelector("form")
      ?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })),
  );
  await settle();
  expect(mocks.router.push).toHaveBeenCalled();
  const account = mocks.session as PodSession;
  const { exportCalendar } = await import("../src/apps/calendar/state/transfer");
  const { discoverCalendars } = await import("../src/apps/calendar/state/repository");
  const { importICal } = await import("../src/apps/calendar/lib/model");
  const calendar = (await discoverCalendars(account)).calendars.find(
    (calendar) => calendar.title === "Work",
  )!;
  const parsed = importICal(await exportCalendar(account, calendar));
  expect(parsed.skipped).toBe(0);
  expect(parsed.warnings).toEqual([]);
  const event = parsed.events.find((event) => event.name === "Timed ending");
  expect(event?.recurrence?.until).toEqual(new Date("2026-10-25T23:59:59Z"));
});

it("retries a failed compensation before creating another replacement and deleting the original", async () => {
  const account = mocks.session as PodSession;
  const url = `${DEMO_ROOT}calendar/work/stand-up.ttl`;
  const io = calendarIO(account.fetch, account.storageUrl);
  const original = (await io.loadEvent(url))!;
  let broken = true;
  const writes: [string, string][] = [];
  mocks.session = {
    ...account,
    fetch: async (input, init) => {
      if (init?.method === "PUT" || init?.method === "DELETE") {
        writes.push([init.method, String(input)]);
        if (broken && init.method === "DELETE") return new Response(null, { status: 500 });
      }
      return account.fetch(input, init);
    },
  };
  mocks.path = `/calendar/e/${encodeRef(url)}`;
  mocks.extra = { occurrence: new Date(original.data.start).toISOString() };
  await mount(h(CalendarApp, { children: h(CalendarEditorRoute, { eventRef: encodeRef(url) }) }));
  await settle();
  const form = document.querySelector(".cal-editor-page") as HTMLElement;
  await changeField(
    form.querySelector('[aria-label="Title"]') as HTMLInputElement,
    "Cleanup then retry",
  );
  const save = async () => {
    await act(() =>
      form
        .querySelector("form")
        ?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })),
    );
    await click(
      [...document.querySelectorAll(".cal-series-dialog button")].find(
        (button) => button.textContent === "This and following events",
      ) as HTMLElement,
    );
    await settle();
  };
  await save();
  expect(writes.map(([method]) => method)).toEqual(["PUT", "DELETE", "DELETE"]);
  expect(await io.loadEvent(url)).toEqual(original);
  expect(form.querySelector('[role="alert"]')?.textContent).toContain("retry cleanup");
  expect(mocks.router.push).not.toHaveBeenCalled();
  broken = false;
  await save();
  expect(writes.map(([method]) => method)).toEqual([
    "PUT",
    "DELETE",
    "DELETE",
    "DELETE",
    "PUT",
    "DELETE",
  ]);
  expect(writes[3]?.[1]).toBe(writes[0]?.[1]);
  expect((await account.fetch(writes[0]![1])).status).toBe(404);
  expect((await account.fetch(url)).status).toBe(404);
  const events = await io.eventsInRange(
    `${DEMO_ROOT}calendar/work/`,
    new Date("2026-10-26"),
    new Date("2026-11-02"),
  );
  expect(events.filter((event) => event.data.name === "Cleanup then retry")).toHaveLength(3);
  expect(mocks.router.push).toHaveBeenCalled();
});

it.each([
  ["America/New_York", false],
  ["Unknown/Zone", true],
] as const)("previews TZID %s and imports only supported zones", async (timeZone, skipped) => {
  await mount(screen());
  await settle();
  const text = `BEGIN:VCALENDAR\nBEGIN:VEVENT\nUID:ny\nSUMMARY:New York weekly\nDTSTART;TZID=${timeZone}:20261018T090000\nRRULE:FREQ=WEEKLY;COUNT=4\nEND:VEVENT\nEND:VCALENDAR`;
  const input = document.querySelector('[aria-label="Import ICS file"]') as HTMLInputElement;
  Object.defineProperty(input, "files", {
    value: [{ name: "new-york.ics", size: text.length, text: async () => text }],
    configurable: true,
  });
  await act(() => input.dispatchEvent(new Event("change", { bubbles: true })));
  await settle();
  const dialog = document.querySelector(".cal-import-dialog") as HTMLElement;
  expect(dialog.textContent).toContain(skipped ? "0 events · 1 left out" : "1 event");
  const button = [...dialog.querySelectorAll("button")].find(
    (button) => button.textContent === "Import",
  ) as HTMLButtonElement;
  expect(button.disabled).toBe(skipped);
  if (skipped) {
    expect(dialog.querySelector('[aria-label="Import warnings"] summary')?.textContent).toBe(
      "The time zone wasn't recognised.",
    );
    expect(dialog.querySelector('[aria-label="Import warnings"]')?.textContent).toContain(
      "Invalid IANA time zone",
    );
  } else {
    expect(dialog.querySelector('[aria-label="Import warnings"]')).toBeNull();
    await changeField(
      dialog.querySelector('[aria-label="Target calendar"]') as HTMLSelectElement,
      `${DEMO_ROOT}calendar/work.ttl#it`,
    );
    await click(button);
    await settle();
    expect(dialog.textContent).toContain("1 event imported");
    const account = mocks.session as PodSession;
    const events = await calendarIO(account.fetch, account.storageUrl).eventsInRange(
      `${DEMO_ROOT}calendar/work/`,
      new Date("2026-10-01Z"),
      new Date("2026-12-01Z"),
      "Europe/London",
    );
    const imported = events.filter((event) => event.data.name === "New York weekly");
    expect(imported.map((event) => event.data.timeZone)).toEqual(Array(4).fill(timeZone));
    expect(imported.map((event) => event.data.start)).toEqual(
      ["2026-10-18T13:00Z", "2026-10-25T13:00Z", "2026-11-01T14:00Z", "2026-11-08T14:00Z"].map(
        (instant) => new Date(instant),
      ),
    );
  }
});
it.each([
  "create",
  "update",
] as const)("keeps a draft open when its pending %s prerequisite is rejected", async (kind) => {
  const account = mocks.session as PodSession;
  const url = `${DEMO_ROOT}calendar/work/rejected-prerequisite.ttl`;
  const io = calendarIO(account.fetch, account.storageUrl);
  const data = {
    name: "Prerequisite",
    start: new Date("2026-11-01T12:00Z"),
    end: new Date("2026-11-01T13:00Z"),
    inCalendar: `${DEMO_ROOT}calendar/work.ttl#it`,
  };
  const etag = kind === "update" ? await io.saveEvent(url, data, { create: true }) : null;
  const gate = deferred<Response>();
  mocks.session = {
    ...account,
    fetch: (input, init) =>
      String(input) === url && init?.method === "PUT" ? gate.promise : account.fetch(input, init),
  };
  let api!: ReturnType<typeof useEventMutations>;
  function Probe() {
    api = useEventMutations();
    return null;
  }
  const content = (edit: boolean) =>
    h(CalendarApp, {
      children: h(
        "div",
        null,
        h(Probe),
        edit ? h(CalendarEditorRoute, { eventRef: encodeRef(url) }) : null,
      ),
    });
  const mounted = await mount(content(false));
  await settle();
  let pending!: Promise<unknown>;
  await act(() => {
    pending = (
      kind === "create" ? api.create(url, data) : api.update(url, data, etag as string)
    ).catch((error: unknown) => error);
  });
  mocks.path = `/calendar/e/${encodeRef(url)}`;
  await mounted.render(content(true));
  await settle();
  const form = document.querySelector(".cal-editor-page") as HTMLElement;
  await changeField(
    form.querySelector('[aria-label="Title"]') as HTMLInputElement,
    "Still my draft",
  );
  await act(() =>
    form
      .querySelector("form")
      ?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })),
  );
  await act(async () => {
    gate.resolve(new Response(null, { status: 500 }));
    await pending;
  });
  await settle();
  expect(mocks.router.push).not.toHaveBeenCalled();
  expect((form.querySelector('[aria-label="Title"]') as HTMLInputElement).value).toBe(
    "Still my draft",
  );
  expect(form.querySelector('[role="alert"]')?.textContent).toContain("500");
});

it("recovers a journaled series edit when the account provider starts", async () => {
  const { SeriesJournal } = await import("../src/apps/calendar/state/intents");
  const account = mocks.session as PodSession;
  const io = calendarIO(account.fetch, account.storageUrl);
  const source = (await io.loadEvent(`${DEMO_ROOT}calendar/work/stand-up.ttl`))!;
  const replacementUrl = `${DEMO_ROOT}calendar/work/recovered.ttl`;
  const replacement = {
    ...source.data,
    uid: "recovery-copy",
    recurrence: undefined,
    name: "Recovered meeting",
  };
  const replacementEtag = await io.saveEvent(replacementUrl, replacement, { create: true });
  const original = {
    ...source.data,
    recurrence: { ...source.data.recurrence!, exceptDate: [source.data.start] },
  };
  const journal = new SeriesJournal(account.webId, account.storageUrl, vi.fn());
  journal.put({
    v: 1,
    id: "recovery",
    startedAt: "2026-11-01",
    webId: account.webId,
    storageUrl: account.storageUrl,
    operation: { mode: "this", action: "edit" },
    created: { kind: "create", url: replacementUrl, data: replacement },
    original: { kind: "update", url: source.url, etag: source.etag as string, data: original },
    replacementEtag,
  });
  const mounted = await mount(screen());
  await vi.waitFor(async () => expect(journal.list()).toEqual([]));
  expect((await io.loadEvent(source.url))?.data.recurrence?.exceptDate).toEqual([
    source.data.start,
  ]);
  expect((await io.loadEvent(replacementUrl))?.data.name).toBe("Recovered meeting");
  await mounted.unmount();
  const writes: string[] = [];
  mocks.session = {
    ...account,
    fetch: (input, init) => {
      if (init?.method === "PUT" || init?.method === "DELETE") writes.push(String(input));
      return account.fetch(input, init);
    },
  };
  await mount(screen());
  await settle();
  expect(writes).toEqual([]);
});
it("asks a signed-out account to sign in before starting calendar recovery", async () => {
  mocks.status = "signed-out";
  const mounted = await mount(h(CalendarProvider, { children: null }));
  expect(mounted.host.textContent).toContain("Sign in to open your Calendar");
});

it("retries pending recovery on a journal storage event and shows conflicts without blocking Calendar", async () => {
  const { SeriesJournal, intentsKey } = await import("../src/apps/calendar/state/intents");
  const account = mocks.session as PodSession;
  const io = calendarIO(account.fetch, account.storageUrl);
  const source = (await io.loadEvent(`${DEMO_ROOT}calendar/work/stand-up.ttl`)) as NonNullable<
    Awaited<ReturnType<typeof io.loadEvent>>
  >;
  const replacementUrl = `${DEMO_ROOT}calendar/work/attention.ttl`;
  const replacement = { ...source.data, uid: "attention", recurrence: undefined };
  const replacementEtag = await io.saveEvent(replacementUrl, replacement, { create: true });
  // Both documents were edited by another client before Calendar resumed its operation.
  await io.saveEvent(
    source.url,
    { ...source.data, name: "Remote master" },
    { etag: source.etag as string },
  );
  await io.saveEvent(
    replacementUrl,
    { ...replacement, name: "Remote copy" },
    { etag: replacementEtag as string },
  );
  const mounted = await mount(screen());
  await settle();
  const journal = new SeriesJournal(account.webId, account.storageUrl, vi.fn());
  const record = {
    v: 1 as const,
    id: "attention",
    startedAt: "2026-11-01",
    webId: account.webId,
    storageUrl: account.storageUrl,
    operation: { mode: "this" as const, action: "edit" as const },
    created: { kind: "create" as const, url: replacementUrl, data: replacement },
    original: { kind: "delete" as const, url: source.url, etag: source.etag as string },
    replacementEtag,
  };
  journal.put(record);
  for (const key of [null, "other"]) {
    await act(() => window.dispatchEvent(new window.StorageEvent("storage", { key })));
    expect(journal.list()).toHaveLength(1);
  }
  await act(() =>
    window.dispatchEvent(
      new window.StorageEvent("storage", {
        key: `${intentsKey(account.webId, account.storageUrl)}attention`,
      }),
    ),
  );
  await settle();
  expect(journal.list()).toEqual([]);
  expect((await io.loadEvent(source.url))?.data.name).toBe("Remote master");
  expect((await io.loadEvent(replacementUrl))?.data.name).toBe("Remote copy");
  expect(document.body.textContent).toContain("you may see duplicate occurrences");
  expect(mounted.host.querySelector(".cal-toolbar")).not.toBeNull();
});
it("reuses the warmed two-month window when stepping between weeks", async () => {
  const session = mocks.session as PodSession;
  const reads: string[] = [];
  mocks.session = {
    ...session,
    fetch: async (input, init) => {
      // Only calendar reads count; the tasks lane reads Tasks for each visible range.
      if ((init?.method ?? "GET") === "GET" && String(input).includes("/calendar/"))
        reads.push(String(input));
      return session.fetch(input, init);
    },
  } as PodSession;
  const mounted = await mount(screen());
  await settle();
  expect(buttons(mounted.host, "Team stand-up,")).toHaveLength(3);
  const before = reads.length;
  mocks.date = "2026-11-15";
  await mounted.render(screen());
  await settle();
  expect(buttons(mounted.host, "Team stand-up,").length).toBeGreaterThan(0);
  mocks.date = "2026-12-27";
  await mounted.render(screen());
  await settle();
  expect(reads.length).toBe(before);
  // Leaving the window loads the next one.
  mocks.date = "2027-06-06";
  await mounted.render(screen());
  await settle();
  expect(reads.length).toBeGreaterThan(before);
});
it.each([
  ["winter, New York", "2027-01-04T09:00:00.000Z", "America/New_York", "2027-01-04T14:00:00.000Z"],
  ["summer, New York", "2027-07-05T08:00:00.000Z", "America/New_York", "2027-07-05T13:00:00.000Z"],
  // US clocks have changed, UK clocks have not.
  [
    "US DST only, New York",
    "2027-03-16T09:00:00.000Z",
    "America/New_York",
    "2027-03-16T13:00:00.000Z",
  ],
  ["ahead, Tokyo", "2027-01-04T09:00:00.000Z", "Asia/Tokyo", "2027-01-04T00:00:00.000Z"],
])("reads typed times in the chosen event time zone (%s)", async (_, typed, zone, saved) => {
  mocks.path = "/calendar/e/new";
  const name = `Zoned ${zone} ${typed}`;
  mocks.extra = {
    start: typed,
    end: new Date(Date.parse(typed) + 3_600_000).toISOString(),
    cal: `${DEMO_ROOT}calendar/work.ttl#it`,
    return: "/calendar/week?d=2027-01-04",
  };
  await mount(h(CalendarApp, { children: h(CalendarEditorRoute, { eventRef: "new" }) }));
  await settle();
  const editor = document.querySelector(".cal-editor-page") as HTMLElement;
  await changeField(editor.querySelector('[aria-label="Title"]') as HTMLInputElement, name);
  await changeField(editor.querySelector('[aria-label="Time zone"]') as HTMLSelectElement, zone);
  expect(editor.querySelector(".cal-field [role=status]")?.textContent).toContain("London time");
  await act(() =>
    editor
      .querySelector("form")
      ?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })),
  );
  await settle();
  const account = mocks.session as PodSession;
  const events = await calendarIO(account.fetch, account.storageUrl).eventsInRange(
    `${DEMO_ROOT}calendar/work/`,
    new Date(Date.parse(saved) - 86_400_000),
    new Date(Date.parse(saved) + 86_400_000),
  );
  const created = events.find((e) => e.data.name === name);
  if (!created) throw new Error("Missing zoned event");
  expect((created.data.start as Date).toISOString()).toBe(saved);
  expect(+(created.data.end as Date) - +(created.data.start as Date)).toBe(3_600_000);
  expect(created.data.timeZone).toBe(zone);
});
it("refuses a typed time that the event zone's clock change skips", async () => {
  mocks.path = "/calendar/e/new";
  mocks.extra = {
    start: "2027-03-14T02:30:00.000Z",
    end: "2027-03-14T03:30:00.000Z",
    cal: `${DEMO_ROOT}calendar/work.ttl#it`,
  };
  await mount(h(CalendarApp, { children: h(CalendarEditorRoute, { eventRef: "new" }) }));
  await settle();
  const editor = document.querySelector(".cal-editor-page") as HTMLElement;
  await changeField(editor.querySelector('[aria-label="Title"]') as HTMLInputElement, "Gap");
  await changeField(
    editor.querySelector('[aria-label="Time zone"]') as HTMLSelectElement,
    "America/New_York",
  );
  expect(editor.querySelector(".cal-field [role=status]")?.textContent).toBe(SKIPPED_TIME);
  await act(() =>
    editor
      .querySelector("form")
      ?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })),
  );
  expect(editor.querySelector('[role="alert"]')?.textContent).toBe(SKIPPED_TIME);
});
it("switches views with the segmented control and shows a second time zone column", async () => {
  localStorage.setItem(`suite:calendar:second-zone:${DEMO_WEBID}`, "America/New_York");
  const mounted = await mount(screen());
  await settle();
  const group = mounted.host.querySelector('[role="radiogroup"][aria-label="Calendar view"]');
  const radios = [...(group?.querySelectorAll<HTMLElement>('[role="radio"]') ?? [])];
  expect(radios.map((radio) => radio.textContent)).toEqual(["Month", "Week", "Day", "Agenda"]);
  expect(radios[1]?.getAttribute("aria-checked")).toBe("true");
  await click(radios[0] as HTMLElement);
  expect(mocks.router.push).toHaveBeenLastCalledWith("/calendar/month?d=2026-11-01");
  // Arrow keys select as well as move focus (the ARIA radio pattern).
  const press = async (target: EventTarget, key: string, init: KeyboardEventInit = {}) => {
    await act(async () => {
      target.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, ...init }));
    });
  };
  mocks.router.push.mockClear();
  await press(radios[1] as HTMLElement, "ArrowRight");
  expect(mocks.router.push).toHaveBeenLastCalledWith("/calendar/day?d=2026-11-01");
  await press(radios[0] as HTMLElement, "ArrowLeft");
  expect(mocks.router.push).toHaveBeenLastCalledWith("/calendar/agenda?d=2026-11-01");
  mocks.router.push.mockClear();
  // Moving onto the view already shown, a modified arrow, or a key outside an option: no change.
  await press(radios[2] as HTMLElement, "ArrowLeft");
  await press(radios[1] as HTMLElement, "ArrowRight", { ctrlKey: true });
  await press(group as Element, "ArrowRight");
  expect(mocks.router.push).not.toHaveBeenCalled();
  // The demo week runs Mon 26 Oct to Sun 1 Nov 2026 with Sunday selected. New York leaves
  // summer time that Sunday, so the column follows Sunday and the header says so.
  const zones = mounted.host.querySelector(".cal-two-zones") as HTMLElement;
  const note =
    "New York changes its clocks on Sun 1 Nov. The New York times beside the grid are for Sun 1 Nov";
  expect(zones.querySelector(".sr-only")?.textContent).toBe(
    `Times in New York (GMT-5) and London (GMT). ${note}`,
  );
  expect(
    [...zones.querySelectorAll('[aria-hidden="true"]')].map((part) => part.textContent),
  ).toEqual(["GMT-5", "GMT", "Clocks change Sun 1 Nov"]);
  expect(zones.title).toBe(`${note}.`);
  const hours = [...mounted.host.querySelectorAll(".cal-hour-gutter > span")];
  expect(hours[0]?.textContent).toBe("20:00−100:00");
  expect(hours[12]?.textContent).toBe("07:0012:00");
  expect(hours[15]?.textContent).toBe("10:0015:00");
  expect(
    (mounted.host.querySelector(".cal-time-scroll") as HTMLElement).style.getPropertyValue(
      "--cal-gutter",
    ),
  ).toBe("96px");
  await mounted.unmount();
});

/** An account whose only calendar is there, but can't be read until `answer` is taken away. */
async function unreadableCalendar(status = 503) {
  await withoutCalendars();
  const account = mocks.session as PodSession;
  const url = `${DEMO_ROOT}calendar/family.ttl`;
  await calendarIO(account.fetch, account.storageUrl).saveCalendar(
    url,
    { title: "Family" },
    { create: true },
  );
  const original = account.fetch;
  const pod = { answer: status as number | undefined, puts: [] as string[] };
  (account as { fetch: typeof fetch }).fetch = async (input, init) => {
    if (init?.method === "PUT") pod.puts.push(String(input));
    return pod.answer !== undefined && String(input) === url
      ? new Response(pod.answer === 200 ? "not Turtle" : null, {
          status: pod.answer,
          headers: { "content-type": "text/turtle" },
        })
      : original(input, init);
  };
  return pod;
}
it("makes no second calendar while the person's own can't be read, and offers to try again", async () => {
  const pod = await unreadableCalendar();
  const held = await calendarContext();
  await settle();
  await act(async () => {
    await expect(held.context.createFirst()).rejects.toThrow("Your calendar couldn't be loaded.");
  });
  expect(pod.puts).toEqual([]);
  mocks.path = "/calendar/e/new";
  mocks.extra = { start: "2026-11-01", end: "2026-11-02", return: "/calendar/week?d=2026-11-01" };
  await mount(h(CalendarApp, { children: h(CalendarEditorRoute, { eventRef: "new" }) }));
  await settle();
  const editor = document.querySelector(".cal-editor-page") as HTMLElement;
  expect(chosenCalendar(editor)).toBe("Calendars could not be loaded");
  expect(editor.querySelector('[role="alert"]')?.textContent).toContain(
    "Your calendar couldn't be loaded.",
  );
  await changeField(editor.querySelector('[aria-label="Title"]') as HTMLInputElement, "Plan");
  await submitForm(editor);
  await settle();
  expect(pod.puts).toEqual([]);
  pod.answer = undefined;
  await pressIn(editor, "Retry");
  await settle();
  expect(chosenCalendar(editor)).toBe("Family");
  expect(editor.querySelector('[role="alert"]')?.textContent ?? "").not.toContain(
    "couldn't be loaded",
  );
  await submitForm(editor);
  await settle();
  expect(pod.puts).toHaveLength(1);
  expect(pod.puts[0]).toMatch(/calendar\/family\/[^/]+\.ttl$/);
});
it("offers a first calendar when the one that is listed was deleted", async () => {
  const pod = await unreadableCalendar(404);
  const held = await calendarContext();
  await settle();
  await act(async () => {
    expect((await held.context.createFirst()).title).toBe("My calendar");
  });
  expect(pod.puts).toContain(`${DEMO_ROOT}calendar/my-calendar.ttl`);
});
it.each([
  403, 200,
])("makes a first calendar at an address of its own beside one that can never be read (%s)", async (status) => {
  const pod = await unreadableCalendar(status);
  const held = await calendarContext();
  await settle();
  await act(async () => {
    expect((await held.context.createFirst()).title).toBe("My calendar");
  });
  expect(pod.puts.some((url) => /calendar\/my-calendar-[^/]+\.ttl$/.test(url))).toBe(true);
});
it("doesn't open quick create or an import into a new calendar while one can't be read", async () => {
  const pod = await unreadableCalendar();
  mocks.path = "/calendar/month";
  const mounted = await mount(screen("month"));
  await settle();
  const cell = mounted.host.querySelector('.cal-month [data-day="2026-11-02"]') as HTMLElement;
  await act(() => cell.focus());
  await key(cell, "Enter");
  await settle();
  expect(document.querySelector(".cal-quick")).toBeNull();
  const input = document.querySelector('[aria-label="Import ICS file"]') as HTMLInputElement;
  const text =
    "BEGIN:VCALENDAR\nBEGIN:VEVENT\nUID:first\nSUMMARY:First import\nDTSTART;VALUE=DATE:20261101\nEND:VEVENT\nEND:VCALENDAR";
  Object.defineProperty(input, "files", {
    value: [{ name: "first.ics", size: text.length, text: async () => text }],
    configurable: true,
  });
  await act(() => input.dispatchEvent(new Event("change", { bubbles: true })));
  await settle();
  const dialog = document.querySelector(".cal-import-dialog") as HTMLElement;
  expect(dialog.textContent).toContain("Your calendar couldn't be loaded.");
  await pressIn(dialog, "Import");
  await settle();
  expect(dialog.textContent).toContain("Choose a calendar.");
  expect(pod.puts).toEqual([]);
});
it("says so before saving when the time in a quick title can't be used", async () => {
  mocks.path = "/calendar/month";
  const mounted = await mount(screen("month"));
  await settle();
  const cell = mounted.host.querySelector('.cal-month [data-day="2026-11-02"]') as HTMLElement;
  await act(() => cell.focus());
  await key(cell, "Enter");
  await settle();
  const popover = document.querySelector(".cal-quick") as HTMLElement;
  const account = mocks.session as PodSession;
  const names = async () =>
    (
      await calendarIO(account.fetch, account.storageUrl).eventsInRange(
        `${DEMO_ROOT}calendar/personal/`,
        new Date("2026-11-02"),
        new Date("2026-11-03"),
      )
    ).map(({ data }) => data.name);
  const title = popover.querySelector('[aria-label="Title"]') as HTMLInputElement;
  const alert = () => popover.querySelector('[role="alert"]')?.textContent;
  for (const phrase of ["Lunch 3-2pm friday", "Lunch 13pm"]) {
    await changeField(title, phrase);
    expect(alert()).toBeUndefined();
    await submitForm(popover);
    await settle();
    expect(alert()).toContain("The time in the title couldn't be read.");
    expect(await names()).not.toContain(phrase);
  }
  // Asked again, it is what the person wants the event to be called.
  await submitForm(popover);
  await settle();
  expect(document.querySelector(".cal-quick")).toBeNull();
  expect(await names()).toContain("Lunch 13pm");
});
it("keeps a change to an event made offline, and takes it back before it is sent", async () => {
  const account = mocks.session as PodSession;
  const url = `${DEMO_ROOT}calendar/work/moved.ttl`;
  const io = calendarIO(account.fetch, account.storageUrl);
  const data = {
    name: "Plan",
    start: new Date("2026-11-01T10:00Z"),
    end: new Date("2026-11-01T11:00Z"),
  };
  const etag = (await io.saveEvent(url, data, { create: true })) as string;
  const held = await calendarContext();
  await settle();
  const online = vi.spyOn(window.navigator, "onLine", "get").mockReturnValue(false);
  onTestFinished(() => online.mockRestore());
  const moved = { ...data, start: new Date("2026-11-01T09:00Z") };
  await act(async () => {
    await held.context.mutate({ kind: "update", url, data: moved, etag });
  });
  expect(held.context.syncStatus).toBe("Saved on this device, will sync");
  await act(async () => {
    expect(await held.context.written(url, moved)?.takeBack(data)).toBe(true);
  });
  online.mockRestore();
  await act(() => {
    window.dispatchEvent(new Event("online"));
  });
  await settle();
  expect((await io.loadEvent(url))?.data.start).toEqual(data.start);
  expect((await io.loadEvent(url))?.etag).toBe(etag);
});
it.each([
  ["sends both", false, "Second"],
  ["keeps what somebody else wrote in between", true, "Elsewhere"],
])("%s of two offline changes to one event on a pod that names no version", async (_, raced, name) => {
  const account = mocks.session as PodSession;
  const original = account.fetch;
  const url = `${DEMO_ROOT}calendar/work/twice.ttl`;
  const io = calendarIO(original, account.storageUrl);
  const data = { name: "Plan", start: new Date("2026-11-01T10:00Z") };
  const etag = (await io.saveEvent(url, data, { create: true })) as string;
  let race = raced;
  (account as { fetch: typeof fetch }).fetch = async (input, init) => {
    const response = await original(input, init);
    if (init?.method !== "PUT") return response;
    if (race && String(input) === url) {
      race = false;
      const latest = (await io.loadEvent(url))?.etag as string;
      await io.saveEvent(url, { ...data, name: "Elsewhere" }, { etag: latest });
    }
    return new Response(null, { status: response.status });
  };
  const held = await calendarContext();
  await settle();
  const online = vi.spyOn(window.navigator, "onLine", "get").mockReturnValue(false);
  onTestFinished(() => online.mockRestore());
  await act(async () => {
    for (const next of ["First", "Second"])
      await held.context.mutate({ kind: "update", url, data: { ...data, name: next }, etag });
  });
  online.mockRestore();
  await act(() => {
    window.dispatchEvent(new Event("online"));
  });
  await settle();
  await settle();
  expect((await io.loadEvent(url))?.data.name).toBe(name);
});

// AUTHORED-BY GPT-6.3 Astra
const guestAccount = "https://sam.example/profile/card#me";
async function guestForm(extra: Record<string, string> = {}) {
  mocks.path = "/calendar/e/new";
  mocks.extra = {
    start: "2027-01-04T12:00:00Z",
    end: "2027-01-04T13:00:00Z",
    cal: `${DEMO_ROOT}calendar/work.ttl#it`,
    return: "/calendar/week?d=2027-01-04",
    ...extra,
  };
  const mounted = await mount(
    h(CalendarApp, { children: h(CalendarEditorRoute, { eventRef: "new" }) }),
  );
  await vi.waitFor(
    async () => {
      await settle();
      expect(document.querySelector(".cal-guests input[role=combobox]")).not.toBeNull();
    },
    { timeout: 5000 },
  );
  const editor = document.querySelector(".cal-editor-page") as HTMLElement;
  const input = editor.querySelector(".cal-guests input[role=combobox]") as HTMLInputElement;
  const title = editor.querySelector('[aria-label="Title"]') as HTMLInputElement;
  return { mounted, editor, input, title };
}
const guestDialog = () => document.querySelector(".cal-guest-review") as HTMLElement;
it("lets keyboard users focus the invitation details to scroll through a long review", async () => {
  const { editor } = await guestForm({
    title: "Harbour lunch",
    people: guestAccount,
    description: "Notes for guests. ".repeat(250),
  });
  await submitForm(editor);
  const details = guestDialog().querySelector<HTMLElement>('[aria-label="Invitation details"]');
  expect(details?.textContent).toContain(guestAccount);
  expect(details?.tabIndex).toBe(0);
  await act(() => details?.focus());
  expect(document.activeElement).toBe(details);
  await pressIn(guestDialog(), "Keep editing");
});

it("reads contacts only when the guest picker is used for the first time", async () => {
  const session = mocks.session as PodSession;
  const found: string[] = [];
  mocks.session = {
    ...session,
    fetch: async (input, init) => {
      if (/contacts|addressbook/i.test(String(input))) found.push(String(input));
      return session.fetch(input, init);
    },
  };
  const { title, input } = await guestForm();
  await settle();
  expect(document.activeElement).toBe(title);
  expect(found).toHaveLength(0);
  await act(() => input.focus());
  await vi.waitFor(async () => {
    await settle();
    expect(found.length).toBeGreaterThan(0);
  });
  await changeField(input, guestAccount);
  await key(input, "Enter");
  expect(document.querySelector(".cal-guests")?.textContent).toContain(guestAccount);
});

async function guestRecords(folder = "work") {
  const session = mocks.session as PodSession;
  const { createEventsRepository } = await import("@jeswr/solid-events");
  const repo = createEventsRepository({
    owner: DEMO_WEBID,
    storageRoot: DEMO_ROOT,
    fetch: session.fetch,
    demo: true,
  });
  const calendar = calendarIO(session.fetch, DEMO_ROOT);
  const entries = await calendar.eventsInRange(
    `${DEMO_ROOT}calendar/${folder}/`,
    new Date("2027-01-04"),
    new Date("2027-01-05"),
  );
  return { repo, entries: entries.filter((entry) => entry.data.name === "Harbour lunch") };
}

it("creates a first calendar and a single invitation together only after review", async () => {
  await withoutCalendars();
  const { editor } = await guestForm({ cal: "", title: "Harbour lunch", people: guestAccount });
  await submitForm(editor);
  expect(guestDialog().textContent).toContain(guestAccount);
  expect(chosenCalendar(editor)).toBe("My calendar");
  const session = mocks.session as PodSession;
  expect((await session.fetch(`${DEMO_ROOT}calendar/my-calendar.ttl`)).status).toBe(404);
  await pressIn(guestDialog(), "Save and invite");
  await vi.waitFor(
    async () => {
      await settle();
      expect(mocks.router.push).toHaveBeenCalledOnce();
    },
    { timeout: 5000 },
  );
  const { entries, repo } = await guestRecords("my-calendar");
  expect(entries).toHaveLength(1);
  const list = await repo.list();
  expect(list).toMatchObject([{ publication: "published", name: "Harbour lunch" }]);
  expect(entries[0]?.data.uid).toBe(`${list[0]?.url}#it`);
});

it("keeps the first appointment and guests when the pod refuses a new calendar", async () => {
  await withoutCalendars();
  const session = mocks.session as PodSession;
  mocks.session = {
    ...session,
    fetch: async (input, init) =>
      init?.method === "PUT" && String(input).endsWith("/calendar/my-calendar.ttl")
        ? new Response(null, { status: 403 })
        : session.fetch(input, init),
  };
  const { editor, title } = await guestForm({ cal: "", people: guestAccount });
  await changeField(title, "Harbour lunch");
  await submitForm(editor);
  await pressIn(guestDialog(), "Save and invite");
  await vi.waitFor(
    async () => {
      await settle();
      expect(editor.querySelector('[role="alert"]')?.textContent).toContain(
        "You don't have access",
      );
    },
    { timeout: 5000 },
  );
  expect(title.value).toBe("Harbour lunch");
  expect(editor.textContent).toContain(guestAccount);
  expect(mocks.router.push).not.toHaveBeenCalled();
});

it("checks guests before saving, keeps unfinished text and edits the very same invitation", async () => {
  const { editor, input, title, mounted } = await guestForm();
  await changeField(title, "Harbour lunch");
  await changeField(input, "Sam");
  await submitForm(editor);
  expect(editor.querySelector('[role="alert"]')?.textContent).toContain("Add the guest");
  expect(input.value).toBe("Sam");
  await changeField(input, guestAccount);
  await key(input, "Enter");
  expect(editor.textContent).toContain(guestAccount);
  await submitForm(editor);
  expect(guestDialog().textContent).toContain("Invite 1 guest?");
  expect(guestDialog().textContent).toContain("Only invited accounts");
  expect(guestDialog().textContent).toContain("Harbour lunch");
  await pressIn(guestDialog(), "Keep editing");
  expect(mocks.router.push).not.toHaveBeenCalled();
  expect(await (await guestRecords()).repo.list()).toHaveLength(0);
  expect(editor.textContent).toContain(guestAccount);
  await submitForm(editor);
  await pressIn(guestDialog(), "Save and invite");
  await vi.waitFor(
    async () => {
      await settle();
      expect(mocks.router.push).toHaveBeenCalledWith("/calendar/week?d=2027-01-04");
    },
    { timeout: 5000 },
  );
  const { repo, entries } = await guestRecords();
  expect(entries).toHaveLength(1);
  const [event] = await repo.list();
  if (!event || !entries[0]) throw new Error("Missing event");
  expect(event.visibility).toBe("invitees");
  expect(entries[0].data.uid).toBe(`${event.url}#it`);
  expect(await repo.invitees(event)).toMatchObject([{ webId: guestAccount }]);
  mocks.router.push.mockClear();
  const eventRef = encodeRef(entries[0].url);
  mocks.path = `/calendar/e/${eventRef}`;
  mocks.extra = { return: "/calendar/week?d=2027-01-04" };
  await mounted.render(h(CalendarApp, { children: h(CalendarEditorRoute, { eventRef }) }));
  await vi.waitFor(
    async () => {
      await settle();
      expect(document.querySelector('[aria-label="Invited guests"]')?.textContent).toContain(
        guestAccount,
      );
    },
    { timeout: 5000 },
  );
  const next = document.querySelector(".cal-editor-page") as HTMLElement;
  expect(next.querySelector(".cal-guests a")?.getAttribute("href")).toContain(encodeRef(event.url));
  await changeField(next.querySelector("#cal-event-location") as HTMLInputElement, "South pier");
  const ask = vi.fn();
  const release = answerLeaving(ask);
  try {
    const move = new MouseEvent("click", { bubbles: true, cancelable: true });
    await act(() => {
      next.querySelector(".cal-guests a")?.dispatchEvent(move);
    });
    expect(ask).toHaveBeenCalledOnce();
    expect(move.defaultPrevented).toBe(true);
    expect(mocks.router.push).not.toHaveBeenCalled();
    expect(next.querySelector<HTMLInputElement>("#cal-event-location")?.value).toBe("South pier");
  } finally {
    release();
  }
  await submitForm(next);
  expect(guestDialog().textContent).toContain("Update the invitation?");
  await pressIn(guestDialog(), "Update invitation");
  await vi.waitFor(
    async () => {
      await settle();
      expect(mocks.router.push).toHaveBeenCalledOnce();
    },
    { timeout: 5000 },
  );
  expect(await repo.list()).toMatchObject([{ url: event.url, location: "South pier" }]);
  expect((await guestRecords()).entries).toHaveLength(1);
});

it("keeps the guest and title in the form after access is refused, then retries once", async () => {
  const session = mocks.session as PodSession;
  let denied = true;
  mocks.session = {
    ...session,
    fetch: async (input, init) =>
      denied && init?.method === "PUT" && String(input).includes("/calendar/work/from-")
        ? new Response(null, { status: 403 })
        : session.fetch(input, init),
  };
  const { editor, input, title } = await guestForm();
  await changeField(title, "Harbour lunch");
  await changeField(input, guestAccount);
  await pressIn(editor, "Add");
  await submitForm(editor);
  await pressIn(guestDialog(), "Save and invite");
  await vi.waitFor(
    async () => {
      await settle();
      expect(editor.querySelector('[role="alert"]')?.textContent).toContain(
        "You don't have access",
      );
    },
    { timeout: 5000 },
  );
  expect(mocks.router.push).not.toHaveBeenCalled();
  expect(title.value).toBe("Harbour lunch");
  expect(editor.textContent).toContain(guestAccount);
  const { repo, entries } = await guestRecords();
  expect(await repo.list()).toMatchObject([{ publication: "draft" }]);
  expect(entries).toHaveLength(0);
  denied = false;
  await submitForm(editor);
  await pressIn(guestDialog(), "Save and invite");
  await vi.waitFor(
    async () => {
      await settle();
      expect(mocks.router.push).toHaveBeenCalledOnce();
    },
    { timeout: 5000 },
  );
  expect(await repo.list()).toMatchObject([{ publication: "published" }]);
  expect((await guestRecords()).entries).toHaveLength(1);
});

it("only confirms the calendar write that belongs to the current edit", async () => {
  const session = mocks.session as PodSession;
  let written = false;
  let retry = false;
  mocks.session = {
    ...session,
    fetch: async (input, init) => {
      const url = String(input);
      if (init?.method === "PUT") {
        if (url.includes("/calendar/work/from-")) {
          if (retry) return new Response(null, { status: 403 });
          written = true;
        }
        if (written && url.includes("/events/") && url.endsWith("/index.ttl"))
          return new Response(null, { status: 503 });
      }
      return session.fetch(input, init);
    },
  };
  const { editor, title } = await guestForm({ title: "Harbour lunch", people: guestAccount });
  const error = () => editor.querySelector('[role="alert"]')?.textContent;
  for (const message of ["The calendar entry was saved.", "You don't have access"]) {
    if (retry) await changeField(title, "A new title");
    await submitForm(editor);
    await pressIn(guestDialog(), "Save and invite");
    await vi.waitFor(
      async () => {
        await settle();
        expect(error()).toContain(message);
      },
      { timeout: 5000 },
    );
    retry = true;
  }
  expect(error()).not.toContain("The calendar entry was saved.");
  expect(title.value).toBe("A new title");
  expect(editor.textContent).toContain(guestAccount);
  expect((await guestRecords()).entries).toHaveLength(1);
  expect(mocks.router.push).not.toHaveBeenCalled();
});

it.each([
  "open",
  "discard",
])("keeps the email recipients editable until I %s the draft", async (choice) => {
  const mail = vi.spyOn(window.HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  onTestFinished(() => mail.mockRestore());
  const { editor } = await guestForm({ title: "Harbour lunch", people: "sam@example.org" });
  await submitForm(editor);
  await pressIn(guestDialog(), "Save and share by link");
  await vi.waitFor(
    async () => {
      await settle();
      expect(document.querySelector("#cal-email-recipients")).not.toBeNull();
    },
    { timeout: 5000 },
  );
  const addresses = document.querySelector("#cal-email-recipients") as HTMLTextAreaElement;
  const draft = addresses.closest('[role="dialog"]') as HTMLElement;
  expect(addresses.value).toBe("sam@example.org");
  expect(leavingNeedsWarning()).toBe(true);
  await changeField(addresses, "new@example.org, pat@");
  await pressIn(draft, "Email invitation");
  expect(draft.querySelector('[role="alert"]')?.textContent).toContain("Check");
  expect(addresses.value).toBe("new@example.org, pat@");
  await key(addresses, "Escape");
  expect(addresses.isConnected).toBe(true);
  expect(mail).not.toHaveBeenCalled();
  expect(mocks.router.push).not.toHaveBeenCalled();
  await changeField(addresses, "new@example.org, pat@example.org");
  if (choice === "open") {
    await pressIn(draft, "Email invitation");
    expect(mail).toHaveBeenCalledOnce();
    const href = (mail.mock.contexts[0] as HTMLAnchorElement).href;
    expect(new URL(href).searchParams.get("bcc")).toBe("new@example.org,pat@example.org");
    expect(href).not.toContain("sam");
  } else {
    await pressIn(draft, "Discard email");
    expect(mail).not.toHaveBeenCalled();
  }
  expect(mocks.router.push).toHaveBeenCalledOnce();
  const { entries, repo } = await guestRecords();
  expect(entries).toHaveLength(1);
  expect(await repo.list()).toMatchObject([{ publication: "published" }]);
});

it("keeps an email guest visible, asks before sharing by link and lets the host remove them", async () => {
  const { editor, input, title } = await guestForm();
  await changeField(title, "Harbour lunch");
  await changeField(input, "sam@example.org");
  await pressIn(editor, "Add sam@example.org by email");
  expect(input.value).toBe("");
  expect(editor.textContent).toContain("Anyone with the link");
  await submitForm(editor);
  expect(guestDialog().textContent).toContain("Share this event by link?");
  expect(guestDialog().textContent).toContain("send to sam@example.org");
  await pressIn(guestDialog(), "Keep editing");
  expect(await (await guestRecords()).repo.list()).toEqual([]);
  await click(editor.querySelector('[aria-label="Remove sam@example.org"]') as HTMLElement);
  expect(editor.textContent).not.toContain("Anyone with the link");
  await submitForm(editor);
  await settle();
  expect(guestDialog()).toBeNull();
  const { entries, repo } = await guestRecords();
  expect(entries).toHaveLength(1);
  expect(await repo.list()).toEqual([]);
});

it("reads Mail's private suggestions once, together, into the actual event editor", async () => {
  const session = mocks.session as PodSession;
  const link = mailDraftLink(
    { ...session },
    {
      name: "Harbour lunch tomorrow at 4",
      description: "Bring a coat.\n\nOpen the email: https://suite.example/mail/t/abc",
      people: "noel@example.org",
    },
  );
  const url = new URL(link, window.location.origin);
  mocks.path = url.pathname;
  mocks.extra = Object.fromEntries(url.searchParams);
  const screen = () =>
    h(CalendarApp, { children: h(StrictMode, null, h(CalendarEditorRoute, { eventRef: "new" })) });
  const view = await mount(screen());
  const editor = () => document.querySelector<HTMLElement>(".cal-editor-page");
  const title = () => editor()?.querySelector<HTMLInputElement>('[aria-label="Title"]');
  await vi.waitFor(async () => {
    await settle();
    expect(title()?.value).toBe("Harbour lunch tomorrow at 4");
  });
  const text = (id: string) => editor()?.querySelector<HTMLTextAreaElement>(id)?.value;
  expect(text("#cal-email")).toBe("Bring a coat.");
  expect(text("#cal-event-description")).toMatch(/\/mail\/t\/abc$/);
  expect(editor()?.textContent).toContain("noel@example.org");
  expect(guestDialog()).toBeNull();
  expect(readMailDraft(session, "event", url.searchParams)).toBeUndefined();
  await changeField(title() as HTMLInputElement, "My own title");
  await view.render(screen());
  expect(title()?.value).toBe("My own title");
  expect(editor()?.textContent).toContain("noel@example.org");
  await view.unmount();
  await mount(screen());
  await vi.waitFor(async () => {
    await settle();
    expect(title()?.value).toBe("");
  });
  expect(editor()?.querySelector("textarea")?.value).toBe("");
  expect(editor()?.textContent).not.toContain("noel@example.org");
  expect(await (await guestRecords()).repo.list()).toHaveLength(0);
});

it("takes Mail's title, people and text as an editable suggestion without sending anything", async () => {
  const { editor, title } = await guestForm({
    title: "Harbour lunch tomorrow at 4",
    people: JSON.stringify([guestAccount, "noel@example.org", DEMO_WEBID, "javascript:alert(1)"]),
    text: "Ask about the boat.\r\nBring a coat.",
  });
  expect(title.value).toBe("Harbour lunch tomorrow at 4");
  expect(editor.querySelector("textarea")?.value).toBe("Ask about the boat.\nBring a coat.");
  expect(editor.querySelector("textarea")?.labels?.[0]?.textContent?.trim()).toBe("Description");
  expect(editor.querySelector<HTMLInputElement>('[aria-label="Start time"]')?.value).toBe("12:00");
  expect(editor.textContent).toContain(guestAccount);
  expect(editor.textContent).toContain("noel@example.org");
  expect(editor.textContent).not.toContain(DEMO_WEBID);
  expect(editor.textContent).not.toContain("javascript:");
  expect(editor.textContent).toContain("Some people couldn't be added");
  await changeField(title, "Harbour lunch tomorrow at 4!");
  await submitForm(editor);
  expect(guestDialog().textContent).toContain("Harbour lunch tomorrow at 4!");
  expect(guestDialog().textContent).toContain("Ask about the boat.");
  expect(guestDialog().textContent).toContain("Anyone with the link");
  await pressIn(guestDialog(), "Keep editing");
  expect(await (await guestRecords()).repo.list()).toHaveLength(0);
  expect(mocks.router.push).not.toHaveBeenCalled();
});

it("keeps selected guests while changing an event to all day and back", async () => {
  const { editor } = await guestForm({ title: "Harbour lunch", people: guestAccount });
  const allDay = editor.querySelector('[aria-label="All day"]') as HTMLElement;
  await click(allDay);
  await submitForm(editor);
  expect(editor.querySelector('[role="alert"]')?.textContent).toContain("start and end time");
  expect(editor.textContent).toContain(guestAccount);
  expect(guestDialog()).toBeNull();
  expect(mocks.router.push).not.toHaveBeenCalled();
  await click(allDay);
  await submitForm(editor);
  expect(guestDialog().textContent).toContain(guestAccount);
  await pressIn(guestDialog(), "Keep editing");
  expect(await (await guestRecords()).repo.list()).toEqual([]);
});

it("keeps a draft editable if the guest picker is unavailable and restores the field on retry", async () => {
  vi.doMock("@/apps/events/components/guest-picker", () => {
    throw new Error("The guest picker could not be downloaded");
  });
  onTestFinished(() => {
    vi.doUnmock("@/apps/events/components/guest-picker");
  });
  mocks.path = "/calendar/e/new";
  mocks.extra = { d: "2027-01-04", people: guestAccount };
  await mount(h(CalendarApp, { children: h(CalendarEditorRoute, { eventRef: "new" }) }));
  await settle();
  const form = document.querySelector(".cal-editor-page") as HTMLElement;
  const title = form.querySelector('[aria-label="Title"]') as HTMLInputElement;
  await changeField(title, "Harbour lunch");
  expect(form.textContent).toContain("Couldn't load guests");
  expect(form.textContent).toContain(guestAccount);
  await click(form.querySelector(`[aria-label="Remove ${guestAccount}"]`) as HTMLElement);
  expect(form.textContent).not.toContain(guestAccount);
  vi.doUnmock("@/apps/events/components/guest-picker");
  await pressIn(form, "Try again");
  await vi.waitFor(
    async () => {
      await settle();
      expect(form.querySelector(".cal-guests input[role=combobox]")).not.toBeNull();
    },
    { timeout: 5000 },
  );
  expect(title.value).toBe("Harbour lunch");
  expect(mocks.router.push).not.toHaveBeenCalled();
});

it("opens Guests on the saved appointment and converts the original once through the calendar queue", async () => {
  const { editor, mounted } = await guestForm({
    name: "Harbour lunch",
    description: "Bring a flask",
  });
  await submitForm(editor);
  await settle();
  const { entries, repo } = await guestRecords();
  const [first] = entries;
  if (!first) throw new Error("Appointment not saved");
  expect(await repo.list()).toEqual([]);
  mocks.router.push.mockClear();
  const eventRef = encodeRef(first.url);
  mocks.path = `/calendar/e/${eventRef}`;
  mocks.extra = { focus: "guests", return: "/calendar/week?d=2027-01-04" };
  await mounted.render(h(CalendarApp, { children: h(CalendarEditorRoute, { eventRef }) }));
  await settle();
  const form = document.querySelector(".cal-editor-page") as HTMLElement;
  const input = form.querySelector<HTMLInputElement>(".cal-guests input[role=combobox]");
  if (!input) throw new Error("Missing guest field");
  expect(document.activeElement).toBe(input);
  expect(form.querySelector("textarea")?.labels?.[0]?.textContent?.trim()).toBe("Description");
  await changeField(input, guestAccount);
  await key(input, "Enter");
  await submitForm(form);
  expect(guestDialog().textContent).toContain("Bring a flask");
  await pressIn(guestDialog(), "Save and invite");
  await vi.waitFor(
    async () => {
      await settle();
      expect(mocks.router.push).toHaveBeenCalledOnce();
    },
    { timeout: 5000 },
  );
  const saved = await guestRecords();
  expect(saved.entries).toHaveLength(1);
  expect(saved.entries[0]?.url).not.toBe(first.url);
  const list = await repo.list();
  expect(list).toHaveLength(1);
  expect(saved.entries[0]?.data.uid).toBe(`${list[0]?.url}#it`);
  expect(list[0]?.description).toBe("Bring a flask");
});

it("waits for the invitation before saving an edit, then lets the host keep it private", async () => {
  const session = mocks.session as PodSession;
  let waitingFor = "";
  let release = () => {};
  const hold = new Promise<void>((resolve) => {
    release = resolve;
  });
  mocks.session = {
    ...session,
    fetch: async (input, init) => {
      if (String(input) === waitingFor) await hold;
      return session.fetch(input, init);
    },
  };
  const { editor, mounted } = await guestForm({ title: "Harbour lunch", people: guestAccount });
  await submitForm(editor);
  await pressIn(guestDialog(), "Save and invite");
  await vi.waitFor(
    async () => {
      await settle();
      expect(mocks.router.push).toHaveBeenCalledOnce();
    },
    { timeout: 5000 },
  );
  const { entries, repo } = await guestRecords();
  const [event] = await repo.list();
  if (!entries[0] || !event) throw new Error("Missing invitation");
  mocks.router.push.mockClear();
  const eventRef = encodeRef(entries[0].url);
  mocks.path = `/calendar/e/${eventRef}`;
  mocks.extra = {};
  waitingFor = event.url;
  await mounted.render(h(CalendarApp, { children: h(CalendarEditorRoute, { eventRef }) }));
  await settle();
  const form = document.querySelector(".cal-editor-page") as HTMLElement;
  const field = form.querySelector("#cal-event-location") as HTMLInputElement;
  await changeField(field, "My own meeting point");
  try {
    expect(form.textContent).toContain("Checking the invitation");
    expect(form.querySelector<HTMLButtonElement>('button[type="submit"]')?.disabled).toBe(true);
    await submitForm(form);
    expect(mocks.router.push).not.toHaveBeenCalled();
  } finally {
    release();
  }
  await vi.waitFor(
    async () => {
      await settle();
      expect(form.textContent).toContain(guestAccount);
    },
    { timeout: 5000 },
  );
  expect(field.value).toBe("My own meeting point");
  await submitForm(form);
  expect(guestDialog().textContent).toContain("tell invited guests");
  await pressIn(guestDialog(), "Only my calendar");
  await settle();
  expect((await guestRecords()).entries[0]?.data.location).toBe(field.value);
  expect((await repo.read(event.url)).location).toBeUndefined();
  expect(mocks.router.push).toHaveBeenCalledOnce();
});

it("pages a long preview, then refreshes the calendar once for a batch of imports", async () => {
  const account = mocks.session as PodSession;
  const folder = `${DEMO_ROOT}calendar/work/`;
  let lists = 0;
  mocks.session = {
    ...account,
    fetch: async (input, init) => {
      if (String(input) === folder && (init?.method ?? "GET") === "GET") lists++;
      return account.fetch(input, init);
    },
  };
  await mount(screen());
  await settle();
  const choose = async (count: number) => {
    const text = [
      "BEGIN:VCALENDAR",
      ...Array.from(
        { length: count },
        (_, i) =>
          `BEGIN:VEVENT\nUID:large-${i}\nSUMMARY:Appointment ${i + 1}\nDTSTART;VALUE=DATE:20261105\nEND:VEVENT`,
      ),
      "END:VCALENDAR",
    ].join("\n");
    const input = document.querySelector('[aria-label="Import ICS file"]') as HTMLInputElement;
    Object.defineProperty(input, "files", {
      configurable: true,
      value: [{ name: "many.ics", size: text.length, text: async () => text }],
    });
    await act(() => input.dispatchEvent(new Event("change", { bubbles: true })));
    const dialog = document.querySelector(".cal-import-dialog") as HTMLElement;
    await changeField(
      dialog.querySelector('[aria-label="Target calendar"]') as HTMLSelectElement,
      `${DEMO_ROOT}calendar/work.ttl#it`,
    );
    return dialog;
  };
  const preview = await choose(101);
  expect(preview.querySelectorAll(".cal-import-list li")).toHaveLength(100);
  await pressIn(preview, "Show more events (100 of 101)");
  expect(preview.querySelectorAll(".cal-import-list li")).toHaveLength(101);
  await pressIn(preview, "Cancel");
  await settle();
  const dialog = await choose(8);
  lists = 0;
  await pressIn(dialog, "Import");
  await vi.waitFor(async () => {
    await settle();
    expect(dialog.querySelector('[role="status"]')?.textContent).toBe("8 events imported");
  });
  expect(lists).toBe(2); // The UID check and a single refresh of the visible window.
});
it("imports the same Journal writing reminder only once, preserving a later personal edit", async () => {
  const { writingReminderFile } = await import("../src/apps/journal/lib/writing-reminder");
  const session = mocks.session as PodSession;
  const io = calendarIO(session.fetch, session.storageUrl);
  const text = writingReminderFile({
    address: "https://suite.example/journal",
    days: new Set(["MO", "WE", "FR"]),
    now: new Date(NOW),
    time: "19:00",
    timeZone: "Europe/London",
  });
  const work = `${DEMO_ROOT}calendar/work/`;
  const events = async () =>
    (
      await io.eventsInRange(work, new Date("2026-11-02"), new Date("2026-11-03"), "Europe/London")
    ).filter((e) => e.data.uid === "https://suite.example/journal#writing-reminder");
  const run = async (summary: string) => {
    const mounted = await mount(screen());
    await settle();
    const input = document.querySelector('[aria-label="Import ICS file"]') as HTMLInputElement;
    Object.defineProperty(input, "files", {
      value: [{ name: "reminder.ics", size: text.length, text: async () => text }],
      configurable: true,
    });
    await act(() => input.dispatchEvent(new Event("change", { bubbles: true })));
    const dialog = document.querySelector(".cal-import-dialog") as HTMLElement;
    await changeField(
      dialog.querySelector('[aria-label="Target calendar"]') as HTMLSelectElement,
      `${DEMO_ROOT}calendar/work.ttl#it`,
    );
    await pressIn(dialog, "Import");
    await settle();
    expect(dialog.querySelector('[role="status"]')?.textContent).toBe(summary);
    await pressIn(dialog, "Done");
    await mounted.unmount();
  };
  await run("1 event imported");
  const [item] = await events();
  if (!item?.etag) throw Error("Missing reminder");
  expect(item.data.reminders).toEqual([{ triggerOffset: "PT0S" }]);
  await io.saveEvent(item.url, { ...item.data, name: "My writing time" }, { etag: item.etag });
  await run("0 events imported, 1 already in this calendar");
  expect(await events()).toMatchObject([{ url: item.url, data: { name: "My writing time" } }]);
});
