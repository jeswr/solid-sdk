// AUTHORED-BY Claude Opus 5.5
// 06-tasks §8: `a` adds to the focused row's section, `s` opens the section picker and `v`
// the project picker, all from the focused row.
import { useSyncExternalStore } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { TasksCache } from "../../src/apps/tasks/state/tasks-cache";
import { act, h, key, mount } from "../drive-ui-dom";
import { frameCache } from "./tasks-frame-fixtures";

vi.mock("@/lib/refs", async () => import("../../src/lib/refs"));
vi.mock("next/navigation", () => ({
  usePathname: () => "/tasks/inbox",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@jeswr/suite-ui", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  toast: { success: vi.fn(), error: vi.fn(), dismiss: vi.fn() },
}));
let cache: TasksCache;
for (const name of [
  "HTMLFormElement",
  "HTMLTextAreaElement",
  "HTMLSelectElement",
  "HTMLButtonElement",
  "DocumentFragment",
  "ShadowRoot",
  "Document",
] as const)
  vi.stubGlobal(name, window[name]);
vi.stubGlobal("matchMedia", () => Object.assign(new EventTarget(), { matches: false }));
vi.mock("../../src/apps/tasks/state/tasks-context", () => ({
  useTasks: () => ({
    ...useSyncExternalStore(cache.subscribe, cache.getSnapshot),
    cache,
    inboxUrl: cache.inboxUrl,
    createTask: cache.createTask.bind(cache),
    updateTask: cache.updateTask.bind(cache),
    deleteTask: cache.deleteTask.bind(cache),
    addSection: cache.addSection,
  }),
}));

import { TaskList } from "../../src/apps/tasks/components/task-list";
import { openMoveSubmenu } from "../../src/apps/tasks/state/menu-shortcut";
import { useTasks } from "../../src/apps/tasks/state/tasks-context";

function Listing() {
  const tasks = useTasks();
  return h(
    "main",
    null,
    h(TaskList, {
      project: tasks.projects[0],
      rows: tasks.views.map((task) => ({ task, depth: 0 as const })),
    }),
  );
}
function row(title: string): HTMLElement {
  const found = [...document.querySelectorAll<HTMLElement>("[data-tsk-row]")].find((element) =>
    element.textContent?.includes(title),
  );
  if (!found) throw new Error(`Missing row ${title}`);
  return found;
}
async function frames() {
  await act(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );
  await act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));
}
beforeEach(async () => {
  localStorage.clear();
  const frame = await frameCache();
  cache = frame.cache;
  await cache.addSection(frame.inbox, "Doing");
  await cache.createTask(frame.inbox, { title: "Plain" });
});
afterEach(() => vi.restoreAllMocks());

it.each([
  ["s", "Move to section"],
  ["v", "Move to project"],
])("%s opens the row menu on its %s submenu", async (shortcut, label) => {
  await mount(h(Listing));
  await key(row("Plain"), shortcut);
  await frames();
  await act(() =>
    vi.waitFor(() => expect(document.querySelector(`[aria-label="${label}"]`)).toBeTruthy()),
  );
  expect(
    [...document.querySelectorAll('[role="menuitemradio"]')].map((item) => item.textContent),
  ).toEqual(label === "Move to section" ? ["No section", "Doing"] : ["Inbox"]);
});

it("a adds a task to the row's section, falling back to quick add without a ghost row", async () => {
  await mount(h(Listing));
  const quickAdd = vi.fn();
  addEventListener("tasks:quick-add", quickAdd);
  const ghost = document.querySelector<HTMLElement>('main [data-tsk-add=""]');
  const added = vi.fn();
  ghost?.addEventListener("tasks:add", added);
  await key(row("Plain"), "a");
  expect(added.mock.calls.length + quickAdd.mock.calls.length).toBe(1);
  ghost?.removeAttribute("data-tsk-add");
  await key(row("Plain"), "a");
  expect(quickAdd).toHaveBeenCalled();
  removeEventListener("tasks:quick-add", quickAdd);
});

it("leaves the menu alone when the submenu is missing or disabled", () => {
  const root = document.createElement("div");
  root.innerHTML =
    '<div role="menu"><div role="menuitem" data-disabled="">Move to section…</div><div role="menuitem" aria-disabled="true">Move to project…</div></div>';
  expect(openMoveSubmenu("section", root)).toBe(false);
  expect(openMoveSubmenu("project", root)).toBe(false);
  expect(openMoveSubmenu("project")).toBe(false);
});

it("sets a priority, copies the link and duplicates from the row's menu, and previews notes", async () => {
  const writeText = vi.fn(async () => {});
  vi.stubGlobal("location", window.location);
  vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
  const [stored] = cache.getSnapshot().tasks[cache.inboxUrl]?.items ?? [];
  if (!stored) throw new Error("Missing task");
  await cache.updateTask(stored, (task) => {
    task.description = "**Ring** the shop first\nthen pay";
  });
  await mount(h(Listing));
  expect(row("Plain").querySelector(".tsk-row-note")?.textContent).toBe("Ring the shop first");
  const choose = async (text: string) => {
    const item = [...document.querySelectorAll<HTMLElement>('[role^="menuitem"]')].find(
      (item) => item.textContent === text,
    );
    if (!item) throw new Error(`Missing ${text}`);
    await key(item, "Enter");
    await frames();
  };
  await key(row("Plain"), "F10", true);
  await choose("Priority…");
  await choose("P2");
  await act(() => vi.waitFor(() => expect(cache.getSnapshot().saving).toEqual([])));
  expect(cache.getSnapshot().views[0]?.priority).toBe(2);
  await key(row("Plain"), "F10", true);
  await choose("Copy link");
  expect(writeText).toHaveBeenCalledWith(expect.stringContaining("/tasks/inbox?task="));
  await key(row("Plain"), "F10", true);
  await choose("Duplicate");
  await act(() => vi.waitFor(() => expect(cache.getSnapshot().views).toHaveLength(2)));
  expect(cache.getSnapshot().views[1]).toMatchObject({ title: "Plain", priority: 2 });
});
