// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// @vitest-environment jsdom
// Home's events and tasks stay readable when it is opened again without a connection.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  cleanup,
  configure,
  fireEvent,
  render,
  screen,
  waitFor,
} from "../../../packages/suite-ui/node_modules/@testing-library/react";

const mocks = vi.hoisted(() => ({
  session: undefined as unknown,
  preferences: undefined as unknown,
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/home",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("../src/apps/home/components/home-app", () => ({ useHomeSession: () => mocks.session }));
vi.mock("../src/lib/shared/shared-card", () => ({ SharedCard: () => <p>Shared card</p> }));
vi.mock("../src/components/templates/start-something-new", () => ({
  StartSomethingNew: () => null,
}));
vi.mock("../src/shell/settings/preferences", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  useOptionalPreferences: () => mocks.preferences,
}));

import { HomePage } from "../src/apps/home/components/home-page";
import { HomeToday } from "../src/apps/home/components/home-today";
import { listsOn, type TodayLists } from "../src/apps/home/state/today";
import {
  readTodayCopy,
  removeTodayCopy,
  saveTodayCopy,
  type TodayCopy,
} from "../src/apps/home/state/today-copy";
import { HOME_TODAY_PREFIX } from "../src/apps/home/state/today-copy-key";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { buildDemoSeed, DEMO_NAME, DEMO_ROOT, DEMO_WEBID } from "../src/lib/demo-pod/seed";
import { OFFLINE_PAGE } from "../src/shell/sync/offline-words";

const account = { webId: DEMO_WEBID, storageUrl: DEMO_ROOT };
const NOW = new Date(2026, 11, 23, 9, 0);
const at = (day: number, hour: number) => new Date(2026, 11, day, hour);
const lists: TodayLists = {
  partial: false,
  events: [
    {
      key: "a",
      title: "Stand-up",
      day: "2026-12-23",
      start: at(23, 10),
      end: at(23, 11),
      href: "/calendar/a",
    },
    {
      key: "b",
      title: "Night train",
      day: "2026-12-23",
      start: at(23, 22),
      end: at(24, 8),
      href: "/calendar/b",
    },
    { key: "c", title: "Holiday", day: "2026-12-24", href: "/calendar/c" },
  ],
  tasks: [
    { url: "t1", title: "Pay rent", day: "2026-12-23", overdue: false, href: "/tasks/1" },
    {
      url: "t2",
      title: "Post card",
      day: "2026-12-24",
      due: at(24, 12),
      overdue: false,
      href: "/tasks/2",
    },
  ],
};
const copy: TodayCopy = { ...lists, savedAt: NOW.getTime() };
const online = (value: boolean) =>
  Object.defineProperty(navigator, "onLine", { configurable: true, value });

configure({ asyncUtilTimeout: 15_000 });
beforeEach(() => {
  localStorage.clear();
  online(true);
  mocks.preferences = undefined;
  mocks.session = { ...account, fetch: vi.fn(), subscribe: () => () => {} };
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => ({ matches: false, addEventListener() {}, removeEventListener() {} })),
  );
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(null, { status: 404 })),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  online(true);
});

it("gives the lists back as they were, times included, to their own account only", () => {
  saveTodayCopy(account, copy);
  expect(readTodayCopy(account)).toEqual(copy);
  expect(readTodayCopy({ ...account, storageUrl: "https://other.example/" })).toBeUndefined();
  removeTodayCopy(account);
  expect(readTodayCopy(account)).toBeUndefined();
});

it("never lets lists that may miss something replace whole ones", () => {
  const partial = { ...copy, events: [], partial: true, savedAt: copy.savedAt + 1 };
  saveTodayCopy(account, partial);
  expect(readTodayCopy(account)?.partial).toBe(true);
  saveTodayCopy(account, copy);
  saveTodayCopy(account, partial);
  expect(readTodayCopy(account)).toEqual(copy);
  // A whole read always counts, a quiet day too.
  saveTodayCopy(account, { ...partial, partial: false });
  expect(readTodayCopy(account)?.events).toEqual([]);
});

it("lets lists that may miss something replace an earlier day's copy, which misses more", () => {
  saveTodayCopy(account, copy);
  const partial = { ...copy, events: [], partial: true, savedAt: at(24, 9).getTime() };
  saveTodayCopy(account, partial);
  expect(readTodayCopy(account)).toEqual(partial);
});

it("never calls the coming week clear from a copy that ends before it does", () => {
  const show = (now: Date) => {
    cleanup();
    render(
      <HomeToday
        items={[]}
        status="offline"
        partial={false}
        now={now.getTime()}
        copy={{ ...copy, events: [], tasks: [] }}
      />,
    );
    return document.body.textContent;
  };
  expect(show(NOW)).toContain("Nothing on in the next week.");
  expect(show(NOW)).toContain("Nothing due today.");
  // The next day it doesn't know the week's last day, but still knows every task.
  expect(show(at(24, 9))).not.toContain("Nothing on in the next week.");
  expect(show(at(24, 9))).toContain("this may be incomplete");
  expect(show(at(30, 9))).toContain("Nothing due today.");
  expect(show(at(31, 9))).not.toContain("Nothing due today.");
});

it("ignores a damaged copy and blocked storage", () => {
  const key = `${HOME_TODAY_PREFIX}${account.webId}\u0000${account.storageUrl}`;
  for (const text of ["{", "null", '{"events":[],"tasks":[]}', '{"savedAt":1}']) {
    localStorage.setItem(key, text);
    expect(readTodayCopy(account), text).toBeUndefined();
  }
  const blocked = () => {
    throw new Error("Blocked");
  };
  const storage = { getItem: blocked, setItem: blocked, removeItem: blocked };
  expect(readTodayCopy(account, storage)).toBeUndefined();
  expect(() => saveTodayCopy(account, copy, storage)).not.toThrow();
  expect(() => removeTodayCopy(account, storage)).not.toThrow();
});

it("shows the right day of a copy made earlier", () => {
  const names = (now: Date) => {
    const shown = listsOn(lists, now);
    return [
      shown.events.map((event) => `${event.title} ${event.day}`),
      shown.tasks.map((task) => `${task.title}${task.overdue ? " overdue" : ""}`),
    ];
  };
  expect(names(NOW)).toEqual([
    ["Stand-up 2026-12-23", "Night train 2026-12-23", "Holiday 2026-12-24"],
    ["Pay rent"],
  ]);
  // The next morning: the train still runs, yesterday's task is late and today's is due.
  expect(names(at(24, 7))).toEqual([
    ["Night train 2026-12-24", "Holiday 2026-12-24"],
    ["Pay rent overdue", "Post card"],
  ]);
  expect(names(at(25, 7))).toEqual([[], ["Pay rent overdue", "Post card overdue"]]);
});

it("marks a timed task overdue without losing the time as a saved day passes", () => {
  const show = (now: Date) => (
    <HomeToday items={[]} status="offline" partial={false} now={now.getTime()} copy={copy} />
  );
  const view = render(show(at(24, 12)));
  const task = () => screen.getByRole("link", { name: "Post card" }).closest("li");
  const clock = task()?.querySelector(".hm-today-when")?.textContent;
  expect(clock).toMatch(/12:00/);
  expect(task()?.textContent).not.toContain("Overdue");
  view.rerender(show(at(24, 13)));
  expect(task()?.textContent).toContain("Overdue");
  expect(task()?.querySelector(".hm-today-when")?.textContent).toBe(clock);
  view.rerender(show(at(25, 7)));
  expect(task()?.textContent).toContain("Overdue");
  expect(task()?.querySelector(".hm-today-when")?.textContent).not.toBe(clock);
});

it("offers Retry in both cards when something couldn't be loaded, and not without a connection", () => {
  const retry = vi.fn();
  const today = (props: Partial<Parameters<typeof HomeToday>[0]>) => (
    <HomeToday items={[]} status="ready" partial now={NOW.getTime()} onRetry={retry} {...props} />
  );
  const view = render(today({}));
  const buttons = screen.getAllByRole("button", { name: "Retry" });
  expect(buttons).toHaveLength(2);
  for (const button of buttons) fireEvent.click(button);
  expect(retry).toHaveBeenCalledTimes(2);
  view.rerender(today({ onRetry: undefined }));
  expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
  view.rerender(today({ partial: false }));
  expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
  // A copy of an incomplete read says so as well.
  view.rerender(
    today({
      status: "offline",
      partial: false,
      copy: { ...lists, partial: true },
      onRetry: undefined,
    }),
  );
  expect(screen.getAllByText(/this may be incomplete/)).toHaveLength(2);
});

async function openHome() {
  const pod = createDemoPod({ root: DEMO_ROOT, seed: await buildDemoSeed(Date.now()) });
  const start = new Date(Date.now() + 60_000);
  await pod.fetch(`${DEMO_ROOT}calendar/copy-test.ttl`, {
    method: "PUT",
    headers: { "content-type": "text/turtle" },
    body: `<#it> a <https://schema.org/Event>; <https://schema.org/name> "Kept meeting";
      <https://schema.org/startDate> "${start.toISOString()}"^^<http://www.w3.org/2001/XMLSchema#dateTime>;
      <https://schema.org/endDate> "${new Date(start.getTime() + 3_600_000).toISOString()}"^^<http://www.w3.org/2001/XMLSchema#dateTime>.`,
  });
  // A new object for every opening, as after a reload: nothing is remembered in the tab.
  const session = () => ({
    mode: "solid" as const,
    displayName: DEMO_NAME,
    ...account,
    fetch: vi.fn(pod.fetch),
    subscribe: () => () => {},
    reset: async () => {},
  });
  mocks.session = session();
  render(<HomePage domain="personal" landing />);
  await screen.findByText("Kept meeting");
  return session;
}

it("still shows today's events after a reload without a connection", async () => {
  const session = await openHome();
  await waitFor(() => expect(readTodayCopy(account)?.events.length).toBeGreaterThan(0));
  expect(screen.getByText("Shared card")).toBeTruthy();
  cleanup();
  online(false);
  const cold = session();
  mocks.session = cold;
  render(<HomePage domain="personal" landing />);
  expect(await screen.findByText("Kept meeting")).toBeTruthy();
  expect(document.body.textContent).toContain(
    "You're offline. These are your events and tasks as of",
  );
  expect(cold.fetch).not.toHaveBeenCalled();
  expect(screen.queryByText("Shared card")).toBeNull();
  cleanup();
  // Nothing kept: it says so, and speaks of no copy.
  localStorage.clear();
  mocks.session = session();
  render(<HomePage domain="personal" landing />);
  expect(document.body.textContent).toContain(OFFLINE_PAGE);
  expect(document.body.textContent).not.toContain("as of");
}, 60_000);

it("keeps nothing while Settings turns saved copies off", async () => {
  saveTodayCopy(account, copy);
  mocks.preferences = { ready: true, preferences: { offline: false } };
  await openHome();
  expect(readTodayCopy(account)).toBeUndefined();
}, 60_000);
