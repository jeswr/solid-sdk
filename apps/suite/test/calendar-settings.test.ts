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
  calendarEntryHref,
  DEFAULT_VIEW_KEY,
  parseDefaultView,
} from "../src/apps/calendar/state/default-view";
import { secondZoneKey } from "../src/apps/calendar/state/second-zone";
import { showTasksKey } from "../src/apps/calendar/state/task-due";
import { preferencesKey } from "../src/apps/calendar/state/view";

const NOW = Date.UTC(2026, 10, 1, 12);
beforeEach(async () => {
  localStorage.clear();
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
    subscribe: () => () => {},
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
