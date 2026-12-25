// AUTHORED-BY Claude Opus 5.5
import { beforeEach, expect, it, vi } from "vitest";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { buildDemoSeed, DEMO_ROOT, DEMO_WEBID } from "../src/lib/demo-pod/seed";
import type { PodSession } from "../src/lib/session/pod-session";
import { act, h, mount } from "./drive-ui-dom";

const mocks = vi.hoisted(() => ({
  session: undefined as PodSession | undefined,
  path: "/calendar/settings",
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
  useSearchParams: () => new URLSearchParams({ d: "2026-11-02" }),
  useRouter: () => mocks.router,
}));
vi.mock("next/link", () => ({
  default: ({ children, ...props }: Record<string, unknown>) => h("a", props, children as never),
}));

import { CalendarApp } from "../src/apps/calendar/components/calendar-app";
import { CalendarSettings } from "../src/apps/calendar/components/calendar-settings";
import { defaultReminderKey } from "../src/apps/calendar/state/default-reminder";
import {
  accountViewKey,
  calendarEntryHref,
  DEFAULT_VIEW_KEY,
  openDefaultView,
  parseDefaultView,
} from "../src/apps/calendar/state/default-view";
import {
  deviceSettings,
  isSettingsDocument,
  settingsKey,
  withAccountPart,
} from "../src/apps/calendar/state/pod-settings";
import { secondZoneKey } from "../src/apps/calendar/state/second-zone";
import { showTasksKey } from "../src/apps/calendar/state/task-due";
import { type Preferences, preferencesKey } from "../src/apps/calendar/state/view";
import { settingsDocument } from "../src/lib/app-settings";

const NOW = Date.UTC(2026, 10, 1, 12);
const listeners = new Set<(url: string) => void>();
beforeEach(async () => {
  localStorage.clear();
  listeners.clear();
  Object.defineProperty(window.navigator, "language", { value: "en-GB", configurable: true });
  Object.defineProperty(window.navigator, "languages", {
    value: ["en-GB"],
    configurable: true,
  });
  const pod = createDemoPod({ root: DEMO_ROOT, seed: await buildDemoSeed(NOW), now: () => NOW });
  mocks.session = {
    mode: "demo",
    webId: DEMO_WEBID,
    displayName: "Alice",
    storageUrl: DEMO_ROOT,
    fetch: pod.fetch,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    reset: vi.fn(),
  };
  vi.stubGlobal("HTMLButtonElement", window.HTMLButtonElement);
  vi.stubGlobal("HTMLAnchorElement", window.HTMLAnchorElement);
  vi.stubGlobal("HTMLFormElement", window.HTMLFormElement);
});
async function change(select: HTMLSelectElement, value: string) {
  await act(() => {
    Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, "value")?.set?.call(
      select,
      value,
    );
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

it("parses the default view and builds entry links", () => {
  expect(parseDefaultView("month")).toBe("month");
  expect(parseDefaultView("year")).toBe("week");
  expect(parseDefaultView(null)).toBe("week");
  expect(calendarEntryHref("day", null)).toBe("/calendar/day");
  expect(calendarEntryHref("agenda", "2026-11-02")).toBe("/calendar/agenda?d=2026-11-02");
});

it("saves default view, week start, default reminder and the tasks lane", async () => {
  const mounted = await mount(h(CalendarApp, { children: h(CalendarSettings) }));
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 50));
  });
  const host = mounted.host.ownerDocument;
  expect(host.querySelector("h1")?.textContent).toBe("Calendar settings");
  expect(host.querySelector(".cal-toolbar")).toBeNull();
  expect(host.querySelector('a[href="/calendar/settings"]')?.textContent).toBe("Calendar settings");
  const select = (label: string) =>
    host.querySelector(`.cal-settings [aria-label="${label}"]`) as HTMLSelectElement;
  await change(select("Default view"), "month");
  expect(localStorage.getItem(DEFAULT_VIEW_KEY)).toBe("month");
  expect(select("Default view").value).toBe("month");
  await change(select("Week starts on"), "0");
  expect(JSON.parse(localStorage.getItem(preferencesKey(DEMO_WEBID)) ?? "{}").weekStart).toBe(0);
  await change(select("Default reminder"), "-P1D");
  expect(localStorage.getItem(defaultReminderKey(DEMO_WEBID))).toBe("-P1D");
  expect(select("Second time zone").value).toBe("");
  await change(select("Second time zone"), "America/New_York");
  expect(localStorage.getItem(secondZoneKey(DEMO_WEBID))).toBe("America/New_York");
  expect(select("Second time zone").value).toBe("America/New_York");
  const tasks = host.querySelector(
    '.cal-settings [aria-label="Show tasks with due dates"]',
  ) as HTMLElement;
  const ids = [...host.querySelectorAll('[aria-label="Show tasks with due dates"]')].map(
    (box) => box.id,
  );
  expect(ids).toHaveLength(2);
  expect(new Set(ids).size).toBe(2);
  expect(host.querySelector(`label[for="${CSS.escape(tasks.id)}"]`)?.contains(tasks)).toBe(true);
  await act(() => tasks.dispatchEvent(new MouseEvent("click", { bubbles: true })));
  expect(localStorage.getItem(showTasksKey(DEMO_WEBID))).toBe("off");
  await mounted.unmount();
});

const DOCUMENT = settingsDocument(DEMO_ROOT, "calendar");
const podSettings = async () => {
  const response = await (mocks.session as PodSession).fetch(DOCUMENT);
  return response.ok ? ((await response.json()) as Record<string, unknown>) : undefined;
};
const storePodSettings = async (settings: Record<string, unknown>) => {
  await (mocks.session as PodSession).fetch(DOCUMENT, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(settings),
  });
};
const wait = (ms: number) =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });
/** Waits for what a sync brings about, however busy the machine is. */
const until = (check: () => unknown) =>
  vi.waitFor(async () => {
    await wait(20);
    expect(await check()).toBeTruthy();
  }, 8_000);
const field = (label: string) =>
  document.querySelector(`.cal-settings [aria-label="${label}"]`) as HTMLSelectElement;
const page = () => h(CalendarApp, { children: h(CalendarSettings) });
const hiddenHere = () =>
  JSON.parse(localStorage.getItem(preferencesKey(DEMO_WEBID)) ?? "{}").hidden as string[];

it("takes over the settings chosen on another device, and sends what is chosen here", async () => {
  const work = `${DEMO_ROOT}calendar/work.ttl`;
  await storePodSettings({
    view: "day",
    weekStart: 6,
    reminder: "-P1D",
    secondZone: "Asia/Tokyo",
    tasks: false,
    [`hidden:${work}`]: true,
    newer: 1,
  });
  const mounted = await mount(page());
  await until(() => field("Default view").value === "day");
  expect(field("Week starts on").value).toBe("6");
  expect(field("Default reminder").value).toBe("-P1D");
  expect(field("Second time zone").value).toBe("Asia/Tokyo");
  expect(localStorage.getItem(showTasksKey(DEMO_WEBID))).toBe("off");
  expect(hiddenHere()).toEqual([work]);
  expect(document.querySelector(".cal-settings")?.textContent).toContain("kept in your pod");
  await change(field("Default view"), "month");
  await change(field("Second time zone"), "");
  await until(async () => (await podSettings())?.view === "month");
  expect(await podSettings()).toEqual({
    view: "month",
    weekStart: 6,
    reminder: "-P1D",
    tasks: false,
    [`hidden:${work}`]: true,
    newer: 1,
  });
  await mounted.unmount();
});

it("follows a change made elsewhere while it is open, and sends one made while offline", async () => {
  const mounted = await mount(page());
  await wait(150);
  // Nothing was chosen, so nothing is written.
  expect(await podSettings()).toBeUndefined();
  await storePodSettings({ view: "agenda" });
  await act(() => {
    // Another tab wrote the document; or the window came back, which names the whole storage.
    for (const listener of listeners) {
      listener(`${DEMO_ROOT}calendar/work.ttl`);
      listener(DEMO_ROOT);
    }
  });
  await until(() => field("Default view").value === "agenda");
  const online = vi.spyOn(window.navigator, "onLine", "get").mockReturnValue(false);
  await act(() => window.dispatchEvent(new window.Event("offline")));
  await change(field("Week starts on"), "0");
  await wait(800);
  expect(await podSettings()).toEqual({ view: "agenda" });
  online.mockReturnValue(true);
  await act(() => window.dispatchEvent(new window.Event("online")));
  await until(async () => (await podSettings())?.weekStart === 0);
  expect(await podSettings()).toEqual({ view: "agenda", weekStart: 0 });
  await mounted.unmount();
  online.mockRestore();
});

it("sends a choice made while another one is being sent", async () => {
  const account = mocks.session as PodSession;
  const original = account.fetch;
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  let writes = 0;
  (account as { fetch: typeof fetch }).fetch = async (input, init) => {
    if (init?.method === "PUT" && String(input) === DOCUMENT && ++writes === 1) await held;
    return original(input, init);
  };
  const mounted = await mount(page());
  await wait(100);
  await change(field("Default view"), "month");
  await until(() => writes === 1);
  await change(field("Week starts on"), "0");
  await wait(700);
  release();
  await until(async () => (await podSettings())?.weekStart === 0);
  expect(await podSettings()).toEqual({ view: "month", weekStart: 0 });
  await mounted.unmount();
});

it("keeps the settings on the device, and says so, where the pod can't show they are private", async () => {
  const account = mocks.session as PodSession;
  const original = account.fetch;
  (account as { fetch: typeof fetch }).fetch = async (input, init) =>
    init?.method === "HEAD" && String(input).includes("/settings/suite/")
      ? new Response(null, { status: 403 })
      : original(input, init);
  localStorage.setItem(accountViewKey(DEMO_WEBID), "month");
  const mounted = await mount(page());
  await until(() =>
    document.querySelector(".cal-settings")?.textContent?.includes("kept on this device only"),
  );
  expect(await podSettings()).toBeUndefined();
  expect(field("Default view").value).toBe("month");
  await mounted.unmount();
});

it("works for the visit when the device keeps nothing", async () => {
  const kept = localStorage;
  vi.stubGlobal("localStorage", undefined);
  const mounted = await mount(page());
  await wait(100);
  expect(document.querySelector("h1")?.textContent).toBe("Calendar settings");
  await mounted.unmount();
  vi.stubGlobal("localStorage", kept);
});

it("reads only valid settings, whatever the document says", () => {
  const prefs: Preferences = { hidden: ["a"], view: "week", weekStart: 1, reminders: ["r"] };
  expect(withAccountPart(prefs, { weekStart: 9, "hidden:b": "yes", "hidden:a": true }, 1)).toEqual(
    prefs,
  );
  expect(withAccountPart(prefs, { "hidden:b": true, weekStart: 0 }, 1)).toEqual({
    ...prefs,
    hidden: ["b"],
    weekStart: 0,
    weekStartChosen: true,
  });
  let applied: unknown;
  const device = deviceSettings(DEMO_WEBID, (settings) => {
    applied = settings;
  });
  const odd = { view: 4, reminder: "soon", secondZone: "Moon/Base", tasks: "no" };
  device.write(odd);
  expect(applied).toBe(odd);
  expect(device.read()).toEqual({});
  expect(settingsKey("w")).toBe("suite:calendar:settings:w");
  expect(isSettingsDocument({ storageUrl: DEMO_ROOT }, DOCUMENT)).toBe(true);
  expect(isSettingsDocument({ storageUrl: DEMO_ROOT }, `${DEMO_ROOT}calendar/work.ttl`)).toBe(
    false,
  );
});

it("opens Calendar with the view of the account that is open", () => {
  localStorage.setItem(DEFAULT_VIEW_KEY, "day");
  openDefaultView(DEMO_WEBID);
  expect(localStorage.getItem(DEFAULT_VIEW_KEY)).toBe("day");
  localStorage.setItem(accountViewKey(DEMO_WEBID), "month");
  openDefaultView(DEMO_WEBID);
  expect(localStorage.getItem(DEFAULT_VIEW_KEY)).toBe("month");
});
