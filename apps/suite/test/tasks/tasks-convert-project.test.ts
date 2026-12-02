// AUTHORED-BY Claude Opus 5.5
// 06-tasks §2.8 detail ⋯ → "Convert to project" (parity).
import { useSyncExternalStore } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { TasksCache } from "../../src/apps/tasks/state/tasks-cache";
import { act, click, h, key, mount } from "../drive-ui-dom";
import { webId } from "./pod";
import { frameCache } from "./tasks-frame-fixtures";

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
const router = vi.hoisted(() => ({ replace: vi.fn(), push: vi.fn() }));
const toasts = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("next/navigation", () => ({
  usePathname: () => "/tasks/inbox",
  useSearchParams: () => new URLSearchParams(),
  useParams: () => ({}),
  useRouter: () => router,
}));
vi.mock("@/lib/refs", async () => import("../../src/lib/refs"));
vi.mock("@jeswr/suite-ui", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  toast: toasts,
}));
vi.mock("../../src/apps/tasks/state/tasks-context", () => ({
  useTasks: () => ({
    ...useSyncExternalStore(cache.subscribe, cache.getSnapshot),
    cache,
    webId,
    inboxUrl: cache.inboxUrl,
    createTask: cache.createTask.bind(cache),
    updateTask: cache.updateTask.bind(cache),
    updateProject: cache.updateProject.bind(cache),
    moveTaskToProject: cache.moveTaskToProject.bind(cache),
    deleteTask: cache.deleteTask.bind(cache),
  }),
}));

import { TaskDetail } from "../../src/apps/tasks/components/detail/task-detail";
import {
  type ConvertCache,
  convertToProject,
  descendantUrls,
} from "../../src/apps/tasks/state/convert-project";
import { view } from "./tasks-views-fixtures";

let frame: Awaited<ReturnType<typeof frameCache>>;
beforeEach(async () => {
  frame = await frameCache();
  cache = frame.cache;
});
afterEach(() => vi.clearAllMocks());

async function family() {
  const parent = await cache.createTask(frame.inbox, { title: "Move house" });
  if (!parent) throw new Error("Missing parent");
  const child = await cache.createTask(frame.inbox, { title: "Pack", parent: parent.task.id });
  if (!child) throw new Error("Missing child");
  const grandchild = await cache.createTask(frame.inbox, {
    title: "Buy boxes",
    parent: child.task.id,
  });
  await cache.createTask(frame.inbox, { title: "Unrelated" });
  return { parent, child, grandchild };
}
function Detail({ url }: { url: string }) {
  const snapshot = useSyncExternalStore(cache.subscribe, cache.getSnapshot);
  const stored = snapshot.tasks[frame.inbox.url]?.items.find((task) => task.url === url);
  const project = snapshot.projects.find((item) => item.url === frame.inbox.url);
  return stored && project ? h(TaskDetail, { stored, project, onClose: vi.fn() }) : null;
}

it("orders descendants parents first and ignores cycles", () => {
  const a = view("a", { id: "a", url: "ua" });
  const b = view("b", { id: "b", url: "ub", parentId: "a" });
  const c = view("c", { id: "c", url: "uc", parentId: "b" });
  const loop = view("a2", { id: "a", url: "ua2", parentId: "c" });
  expect(descendantUrls([c, b, a, loop], "a")).toEqual(["ub", "uc"]);
  expect(descendantUrls([a], "a")).toEqual([]);
});

it("turns a task into a project holding its sub-tasks, from the detail menu", async () => {
  const { parent } = await family();
  await mount(h(Detail, { url: parent.url }));
  await key(document.querySelector('button[aria-label="Task actions"]') as Element, "ArrowDown");
  const item = [...document.querySelectorAll('[role="menuitem"]')].find(
    (element) => element.textContent === "Convert to project",
  );
  await click(item as Element);
  await act(() => vi.waitFor(() => expect(router.push).toHaveBeenCalled()));
  await act(() => vi.waitFor(() => expect(cache.getSnapshot().saving).toEqual([])));
  const snapshot = cache.getSnapshot();
  const project = snapshot.projects.find((item) => item.tracker.title === "Move house");
  if (!project) throw new Error("Missing project");
  expect(router.push).toHaveBeenCalledWith(expect.stringMatching(/^\/tasks\/p\//));
  expect(toasts.success).toHaveBeenCalledWith("Converted to project Move house");
  const moved = snapshot.views.filter((task) => task.projectUrl === project.url);
  const pack = moved.find((task) => task.title === "Pack");
  const boxes = moved.find((task) => task.title === "Buy boxes");
  expect(pack?.parentId).toBeUndefined();
  expect(boxes?.parentId).toBe(pack?.id);
  expect(snapshot.views.map((task) => task.title).sort()).toEqual([
    "Buy boxes",
    "Pack",
    "Unrelated",
  ]);
  expect(await frame.pod.files.has(parent.url)).toBe(false);
});

it("stops without deleting the task when a step fails", async () => {
  const { parent } = await family();
  const real = cache as unknown as ConvertCache;
  const parentView = cache.getSnapshot().views.find((task) => task.url === parent.url);
  if (!parentView) throw new Error("Missing view");
  const deleteTask = vi.fn(real.deleteTask.bind(cache));
  const base = {
    getSnapshot: () => real.getSnapshot(),
    createProject: real.createProject.bind(cache),
    loadTasks: real.loadTasks.bind(cache),
    updateTask: real.updateTask.bind(cache),
    moveTaskToProject: real.moveTaskToProject.bind(cache),
    deleteTask,
  } satisfies ConvertCache;
  expect(
    await convertToProject({ ...base, createProject: async () => undefined }, parentView),
  ).toBe(undefined);
  // A sub-task that disappears mid-way stops the conversion.
  let calls = 0;
  const vanishing = {
    ...base,
    getSnapshot: () => {
      const snapshot = real.getSnapshot();
      calls += 1;
      return calls > 3 ? { ...snapshot, tasks: {} } : snapshot;
    },
  } satisfies ConvertCache;
  expect(await convertToProject(vanishing, parentView)).toBeUndefined();
  expect(await convertToProject({ ...base, updateTask: async () => undefined }, parentView)).toBe(
    undefined,
  );
  expect(
    await convertToProject(base, view("Missing", { url: `${frame.inbox.url}missing` })),
  ).toBeUndefined();
  expect(
    await convertToProject({ ...base, moveTaskToProject: async () => undefined }, parentView),
  ).toBe(undefined);
  expect(deleteTask).not.toHaveBeenCalled();
  expect(await convertToProject({ ...base, deleteTask: async () => false }, parentView)).toBe(
    undefined,
  );
  // The original task is still there after every failed attempt.
  expect(frame.pod.files.has(parent.url)).toBe(true);
});
