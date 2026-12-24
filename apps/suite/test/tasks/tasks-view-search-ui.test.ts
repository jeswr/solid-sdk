// AUTHORED-BY Claude Opus 5.5
// 06-tasks §1 "Search tasks", §3 "No tasks match '{q}'" + Clear, §8 `f`; plus the archived
// projects list with Restore (§5.2) and the productivity view.
import "./en-gb-reader";
import { useSyncExternalStore } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { TasksCache } from "../../src/apps/tasks/state/tasks-cache";
import { act, click, h, key, mount } from "../drive-ui-dom";
import { now } from "./pod";
import { frameCache } from "./tasks-frame-fixtures";

let pathname = "/tasks/inbox";
vi.mock("@/lib/refs", async () => import("../../src/lib/refs"));
vi.mock("next/navigation", () => ({
  usePathname: () => pathname,
  useParams: () => ({}),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
const toasts = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), dismiss: vi.fn() }));
vi.mock("@jeswr/suite-ui", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  toast: toasts,
}));
vi.mock("../../src/apps/tasks/state/clock", () => ({ useNow: () => now }));
let cache: TasksCache;
vi.mock("../../src/apps/tasks/state/tasks-context", () => ({
  useTasks: () => ({
    ...useSyncExternalStore(cache.subscribe, cache.getSnapshot),
    cache,
    inboxUrl: cache.inboxUrl,
    createTask: cache.createTask.bind(cache),
    updateTask: cache.updateTask.bind(cache),
    updateProject: cache.updateProject.bind(cache),
    deleteTask: cache.deleteTask.bind(cache),
    addSection: cache.addSection,
  }),
}));

import { BoardView } from "../../src/apps/tasks/components/board/board-view";
import { ViewSearchField } from "../../src/apps/tasks/components/view-search";
import { ArchivedView } from "../../src/apps/tasks/components/views/archived-view";
import { ProductivityView } from "../../src/apps/tasks/components/views/productivity-view";
import { ProjectView } from "../../src/apps/tasks/components/views/project-view";
import { TodayView } from "../../src/apps/tasks/components/views/today-view";
import {
  isFilterKey,
  useSearchedViews,
  useViewSearch,
  ViewSearchProvider,
} from "../../src/apps/tasks/state/view-search";

let frame: Awaited<ReturnType<typeof frameCache>>;
beforeEach(async () => {
  localStorage.clear();
  pathname = "/tasks/inbox";
  frame = await frameCache();
  cache = frame.cache;
});
afterEach(() => vi.clearAllMocks());

function field() {
  return document.querySelector<HTMLInputElement>('input[aria-label="Filter tasks"]');
}
async function type(value: string) {
  const input = field();
  if (!input) throw new Error("Missing filter");
  await act(() => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    setter?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function frames() {
  await act(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );
}
function app(view: unknown) {
  return h(ViewSearchProvider, null, h(ViewSearchField), h("main", null, view as never));
}

it("f opens the filter, narrows the Inbox, shows No tasks match and clears", async () => {
  await cache.createTask(frame.inbox, { title: "Pay rent", description: "Standing order" });
  await cache.createTask(frame.inbox, { title: "Call plumber" });
  const { host } = await mount(app(h(ProjectView, { inbox: true })));
  expect(host.textContent).toContain("Pay rent");
  expect(field()).toBeNull();
  await key(document.body, "f");
  await frames();
  expect(document.activeElement).toBe(field());
  await type("standing");
  expect(host.textContent).toContain("Pay rent");
  expect(host.textContent).not.toContain("Call plumber");
  await type("nothing here");
  expect(host.textContent).toContain("No tasks match 'nothing here'");
  const clear = [...host.querySelectorAll("button")].find((b) => b.textContent === "Clear");
  await click(clear as Element);
  expect(field()).toBeNull();
  expect(host.textContent).toContain("Call plumber");
});

it("Escape and the clear button close it; a blank blur closes it; f is ignored in fields", async () => {
  await cache.createTask(frame.inbox, { title: "Pay rent" });
  const { host } = await mount(app(h(ProjectView, { inbox: true })));
  const opener = host.querySelector<HTMLButtonElement>('button[aria-label="Filter tasks (f)"]');
  await click(opener as Element);
  await type("rent");
  await click(host.querySelector('button[aria-label="Clear filter"]') as Element);
  expect(field()).toBeNull();
  await click(host.querySelector('button[aria-label="Filter tasks (f)"]') as Element);
  await type("zzz");
  await key(field() as Element, "a");
  await key(field() as Element, "Escape");
  expect(field()).toBeNull();
  expect(host.textContent).toContain("Pay rent");
  await click(host.querySelector('button[aria-label="Filter tasks (f)"]') as Element);
  await act(() => {
    field()?.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
  });
  expect(field()).toBeNull();
  const input = document.createElement("input");
  document.body.append(input);
  const typed = new KeyboardEvent("keydown", { key: "f", bubbles: true });
  Object.defineProperty(typed, "target", { value: input });
  expect(isFilterKey(typed)).toBe(false);
  expect(isFilterKey(new KeyboardEvent("keydown", { key: "f", ctrlKey: true }))).toBe(false);
  expect(isFilterKey(new KeyboardEvent("keydown", { key: "g" }))).toBe(false);
  input.remove();
});

it("filters cross-project views and the board, and resets on another route", async () => {
  await cache.createTask(frame.inbox, { title: "Pay rent", allDay: "2026-10-25" });
  await cache.createTask(frame.inbox, { title: "Call plumber", allDay: "2026-10-25" });
  pathname = "/tasks/today";
  let search: ReturnType<typeof useViewSearch> | undefined;
  let count = 0;
  function Probe() {
    search = useViewSearch();
    count = useSearchedViews().length;
    return null;
  }
  const view = await mount(app([h(Probe, { key: "p" }), h(TodayView, { key: "t" })]));
  await act(() => search?.setDraft("plumber"));
  expect(count).toBe(1);
  expect(view.host.textContent).not.toContain("Pay rent");
  await act(() => search?.setDraft("nope"));
  expect(view.host.textContent).toContain("No tasks match 'nope'");
  pathname = "/tasks/p/x/board";
  await view.render(
    app([h(Probe, { key: "p" }), h(BoardView, { key: "b", projectUrl: frame.inbox.url })]),
  );
  expect(search?.query).toBe("");
  expect(count).toBe(2);
  await act(() => search?.setDraft("nope"));
  expect(view.host.textContent).toContain("No tasks match 'nope'");
  await act(() => search?.setDraft("rent"));
  expect(view.host.textContent).toContain("Pay rent");
  expect(view.host.textContent).not.toContain("Call plumber");
  await act(() => search?.focus());
  await frames();
  expect(search?.draft).toBe("rent");
});

it("lists archived projects and restores one to the sidebar data", async () => {
  const home = await cache.createProject("Home");
  if (!home) throw new Error("Missing project");
  const { host } = await mount(h(ArchivedView));
  expect(host.textContent).toContain("No archived projects");
  await act(() => cache.archiveProject(home));
  expect(host.textContent).toContain("Home");
  expect(host.textContent).toMatch(/Archived \d+ \w+ \d{4}/);
  await click(host.querySelector('button[aria-label="Restore Home"]') as Element);
  await act(() => vi.waitFor(() => expect(cache.getSnapshot().saving).toEqual([])));
  expect(cache.getSnapshot().projects.find((p) => p.url === home.url)?.tracker.archivedAt).toBe(
    undefined,
  );
  expect((await frame.store.readProject(home.url)).tracker.archivedAt).toBeUndefined();
  expect(toasts.success).toHaveBeenCalledWith("Restored Home");
  expect(host.textContent).toContain("No archived projects");
});

it("restores an archived project with its sub-projects, and only the owner's", async () => {
  const home = await cache.createProject("Home");
  const garden = await cache.createProject("Garden");
  const shed = await cache.createProject("Shed");
  if (!home || !garden || !shed) throw new Error("Missing project");
  await act(() =>
    cache.updateProject(garden, (tracker) => {
      tracker.parent = home.tracker.id;
    }),
  );
  await act(() =>
    cache.updateProject(shed, (tracker) => {
      tracker.parent = garden.tracker.id;
    }),
  );
  await act(() => cache.archiveProject(home, "cascade"));
  await act(() => vi.waitFor(() => expect(cache.getSnapshot().saving).toEqual([])));
  const own = vi.spyOn(cache, "isOwnProject");
  own.mockImplementation((url) => url !== shed.url);
  const view = await mount(h(ArchivedView));
  const { host } = view;
  expect(host.textContent).toContain("Garden in Home");
  expect(host.textContent).toContain("Restore with sub-projects");
  expect(host.textContent).toContain("Only the owner can restore it");
  own.mockRestore();
  await view.render(h(ArchivedView, { key: "again" }));
  // A failed write stops the family restore without a success toast.
  toasts.success.mockClear();
  const update = vi.spyOn(cache, "updateProject").mockResolvedValueOnce(undefined);
  await view.render(h(ArchivedView, { key: "spied" }));
  await click(
    host.querySelector('button[aria-label="Restore Home and 2 sub-projects"]') as Element,
  );
  expect(toasts.success).not.toHaveBeenCalled();
  update.mockRestore();
  await view.render(h(ArchivedView, { key: "restored" }));
  await click(
    host.querySelector('button[aria-label="Restore Garden and 1 sub-project"]') as Element,
  );
  await act(() => vi.waitFor(() => expect(cache.getSnapshot().saving).toEqual([])));
  expect(toasts.success).toHaveBeenCalledWith("Restored Garden and 1 sub-project");
  await click(host.querySelector('button[aria-label="Restore Home"]') as Element);
  await act(() => vi.waitFor(() => expect(cache.getSnapshot().saving).toEqual([])));
  expect(host.textContent).toContain("No archived projects");
  expect(cache.getSnapshot().projects.map((item) => item.tracker.title)).toEqual(
    expect.arrayContaining(["Home", "Garden", "Shed"]),
  );
});

it("shows productivity stats from completed tasks", async () => {
  const { host } = await mount(h(ProductivityView));
  expect(host.textContent).toContain("Nothing to count yet");
  await act(() => cache.createTask(frame.inbox, { title: "Book train", allDay: "2026-10-25" }));
  // Work ahead counts too, and a day with nothing done says so rather than showing a bare 0.
  expect(host.textContent).toContain("Completed todayNone");
  expect(host.textContent).toContain("Due today1");
  expect(host.textContent).not.toContain("Last 7 days");
  const task = await cache.createTask(frame.inbox, { title: "Pay rent" });
  if (!task) throw new Error("Missing task");
  await act(() =>
    cache.updateTask(task, (item) => {
      item.state = "closed";
      item.endedAt = new Date("2026-10-25T09:00:00Z");
    }),
  );
  expect(host.textContent).toContain("Completed today1");
  expect(host.textContent).toContain("This week by project");
  expect(host.textContent).toContain("Inbox");
  // One day is not a run.
  expect(host.textContent).not.toContain("Days in a row");
  for (const [title, day] of [
    ["Post letter", "2026-10-24"],
    ["Water plants", "2026-10-18"],
  ] as const) {
    const done = await cache.createTask(frame.inbox, { title });
    if (!done) throw new Error("Missing task");
    await act(() =>
      cache.updateTask(done, (item) => {
        item.state = "closed";
        item.endedAt = new Date(`${day}T09:00:00Z`);
      }),
    );
  }
  expect(host.textContent).toContain("Days in a row2");
  expect(host.textContent).toContain("1 by this day last week");
});

// Only "no match" was said; a filter that did match was silent (a11y T5).
it("says how many tasks the filter shows, once typing pauses", async () => {
  await cache.createTask(frame.inbox, { title: "Pay rent" });
  await cache.createTask(frame.inbox, { title: "Pay gas" });
  await cache.createTask(frame.inbox, { title: "Call plumber" });
  await mount(app(h(ProjectView, { inbox: true })));
  await key(document.body, "f");
  await frames();
  const pause = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 450)));
  const said = () => document.querySelector(".tsk-view-search-count")?.textContent;
  await type("pay");
  expect(said()).toBe("");
  await pause();
  expect(said()).toBe("2 tasks");
  await type("gas");
  await pause();
  expect(said()).toBe("1 task");
  await type("nothing");
  await pause();
  expect(said()).toBe("");
});
