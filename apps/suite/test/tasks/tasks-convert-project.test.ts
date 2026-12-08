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
const toasts = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), dismiss: vi.fn() }));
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
import { deleteTask, pendingDeletes } from "../../src/apps/tasks/state/actions";
import {
  type ConvertCache,
  conversionLosses,
  conversionSubtasks,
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
  const parent = await cache.createTask(frame.inbox, {
    title: "Move house",
    description: "Before the end of the lease",
  });
  if (!parent) throw new Error("Missing parent");
  const child = await cache.createTask(frame.inbox, { title: "Pack", parent: parent.task.id });
  if (!child) throw new Error("Missing child");
  const grandchild = await cache.createTask(frame.inbox, {
    title: "Buy boxes",
    parent: child.task.id,
  });
  const second = await cache.createTask(frame.inbox, { title: "Book van", parent: parent.task.id });
  if (!second) throw new Error("Missing second child");
  await cache.createTask(frame.inbox, { title: "Unrelated" });
  return { parent, child, grandchild, second };
}
function Detail({ url }: { url: string }) {
  const snapshot = useSyncExternalStore(cache.subscribe, cache.getSnapshot);
  const stored = snapshot.tasks[frame.inbox.url]?.items.find((task) => task.url === url);
  const project = snapshot.projects.find((item) => item.url === frame.inbox.url);
  return stored && project ? h(TaskDetail, { stored, project, onClose: vi.fn() }) : null;
}
function base(): ConvertCache {
  const real = cache as unknown as ConvertCache;
  return {
    getSnapshot: () => real.getSnapshot(),
    createProject: real.createProject.bind(cache),
    loadTasks: real.loadTasks.bind(cache),
    updateProject: real.updateProject.bind(cache),
    updateTask: real.updateTask.bind(cache),
    moveTaskToProject: real.moveTaskToProject.bind(cache),
    deleteTask: real.deleteTask.bind(cache),
    hiddenTaskViews: real.hiddenTaskViews.bind(cache),
    hideTask: real.hideTask.bind(cache),
  };
}
function viewOf(url: string) {
  const found = cache.getSnapshot().views.find((task) => task.url === url);
  if (!found) throw new Error("Missing view");
  return found;
}
async function openConvert(url: string) {
  await mount(h(Detail, { url }));
  await key(document.querySelector('button[aria-label="Task actions"]') as Element, "ArrowDown");
  const item = [...document.querySelectorAll('[role="menuitem"]')].find(
    (element) => element.textContent === "Convert to project",
  );
  await click(item as Element);
  await act(() =>
    vi.waitFor(() => expect(document.querySelector('[role="alertdialog"]')).toBeTruthy()),
  );
  return document.querySelector('[role="alertdialog"]') as HTMLElement;
}
function button(root: ParentNode, label: string) {
  const found = [...root.querySelectorAll("button")].find((item) => item.textContent === label);
  if (!found) throw new Error(`Missing ${label}`);
  return found;
}

it("orders descendants parents first and ignores cycles", () => {
  const a = view("a", { id: "a", url: "ua" });
  const b = view("b", { id: "b", url: "ub", parentId: "a" });
  const c = view("c", { id: "c", url: "uc", parentId: "b" });
  const loop = view("a2", { id: "a", url: "ua2", parentId: "c" });
  expect(descendantUrls([c, b, a, loop], "a")).toEqual(["ub", "uc"]);
  expect(descendantUrls([a], "a")).toEqual([]);
});

it("names what is deleted with the original task", () => {
  expect(conversionLosses(view("Plain"))).toEqual(["comments"]);
  expect(
    conversionLosses(
      view("Full", {
        labelIds: ["l"],
        allDay: "2026-10-25",
        recurring: true,
        hasReminders: true,
      }),
    ),
  ).toEqual(["labels", "due date", "repeat", "reminders", "comments"]);
  expect(conversionLosses(view("Due", { due: new Date() }))).toEqual(["due date", "comments"]);
});

it("confirms, then turns a task into a project holding its sub-tasks and description", async () => {
  const { parent } = await family();
  const dialog = await openConvert(parent.url);
  expect(dialog.textContent).toContain("Convert 'Move house' to a project?");
  expect(dialog.textContent).toContain("Its 3 sub-tasks move into the new project.");
  expect(dialog.textContent).toContain("Its description becomes the project description.");
  expect(dialog.textContent).toContain("The task itself is deleted, with its comments.");
  await click(button(dialog, "Convert"));
  await act(() => vi.waitFor(() => expect(router.push).toHaveBeenCalled()));
  await act(() => vi.waitFor(() => expect(cache.getSnapshot().saving).toEqual([])));
  const snapshot = cache.getSnapshot();
  const project = snapshot.projects.find((item) => item.tracker.title === "Move house");
  if (!project) throw new Error("Missing project");
  expect(project.tracker.description).toBe("Before the end of the lease");
  expect(router.push).toHaveBeenCalledWith(expect.stringMatching(/^\/tasks\/p\//));
  expect(toasts.success).toHaveBeenCalledWith("Converted to project Move house");
  const moved = snapshot.views.filter((task) => task.projectUrl === project.url);
  const pack = moved.find((task) => task.title === "Pack");
  expect(pack?.parentId).toBeUndefined();
  expect(moved.find((task) => task.title === "Book van")?.parentId).toBeUndefined();
  expect(moved.find((task) => task.title === "Buy boxes")?.parentId).toBe(pack?.id);
  expect(snapshot.views.map((task) => task.title).sort()).toEqual([
    "Book van",
    "Buy boxes",
    "Pack",
    "Unrelated",
  ]);
  expect(frame.pod.files.has(parent.url)).toBe(false);
});

it("names a single sub-task, leaves out the description line, and cancels", async () => {
  const parent = await cache.createTask(frame.inbox, { title: "Solo" });
  if (!parent) throw new Error("Missing parent");
  await cache.createTask(frame.inbox, { title: "Only child", parent: parent.task.id });
  const dialog = await openConvert(parent.url);
  expect(dialog.textContent).toContain("Its 1 sub-task moves into the new project.");
  expect(dialog.textContent).not.toContain("you just deleted");
  expect(dialog.textContent).not.toContain("description");
  await click(button(dialog, "Cancel"));
  expect(cache.getSnapshot().projects.some((item) => item.tracker.title === "Solo")).toBe(false);
});

it("reports a part-done conversion with a link, and a failed one", async () => {
  const { parent } = await family();
  vi.spyOn(cache, "moveTaskToProject").mockImplementationOnce(async () => undefined);
  await click(button(await openConvert(parent.url), "Convert"));
  await act(() => vi.waitFor(() => expect(toasts.error).toHaveBeenCalled()));
  expect(toasts.error).toHaveBeenCalledWith(
    "Couldn't finish converting: 0 of 3 sub-tasks moved to Move house",
    expect.anything(),
  );
  const call = toasts.error.mock.calls[0] as unknown as [string, { action: { onClick(): void } }];
  call[1].action.onClick();
  expect(router.push).toHaveBeenCalledWith(expect.stringMatching(/^\/tasks\/p\//));
  vi.spyOn(cache, "createProject").mockImplementationOnce(async () => undefined);
  await click(button(await openConvert(parent.url), "Convert"));
  await act(() =>
    vi.waitFor(() =>
      expect(toasts.error).toHaveBeenCalledWith("Couldn't convert 'Move house' to a project"),
    ),
  );
});

it("keeps every sub-task nested when a step fails, and skips sub-tasks deleted elsewhere", async () => {
  const { parent, child, second } = await family();
  const real = base();
  const parentView = viewOf(parent.url);
  expect(
    await convertToProject({ ...real, createProject: async () => undefined }, parentView),
  ).toBeUndefined();
  expect(await convertToProject(real, view("Missing", { url: `${frame.inbox.url}x` }))).toBe(
    undefined,
  );
  // The first move fails: nothing moved and every parent link is intact.
  const failedMove = await convertToProject(
    { ...real, moveTaskToProject: async () => undefined },
    parentView,
  );
  expect(failedMove).toMatchObject({ moved: 0, total: 3, complete: false });
  expect(viewOf(child.url).parentId).toBe(parent.task.id);
  // Clearing the moved copy's parent fails: it stays nested under the original task.
  const failedUnlink = await convertToProject(
    { ...real, updateTask: async () => undefined },
    parentView,
  );
  expect(failedUnlink).toMatchObject({ moved: 1, complete: false });
  const pack = cache.getSnapshot().views.find((task) => task.title === "Pack");
  expect(pack?.projectUrl).toBe(failedUnlink?.project.url);
  expect(pack?.parentId).toBe(parent.task.id);
  // A sub-task deleted elsewhere is skipped; a refused delete leaves the original.
  const gone = viewOf(second.url).url;
  const vanishing: ConvertCache = {
    ...real,
    getSnapshot: () => {
      const snapshot = real.getSnapshot();
      return {
        ...snapshot,
        tasks: Object.fromEntries(
          Object.entries(snapshot.tasks).map(([url, load]) => [
            url,
            { ...load, items: load.items.filter((item) => item.url !== gone) },
          ]),
        ),
      };
    },
    deleteTask: async () => false,
  };
  const skipped = await convertToProject(vanishing, viewOf(parent.url));
  expect(skipped).toMatchObject({ moved: 2, total: 3, complete: false });
  expect(frame.pod.files.has(parent.url)).toBe(true);
  expect(viewOf(second.url).projectUrl).toBe(frame.inbox.url);
});

it("stops before moving or deleting anything when the description copy fails (N1)", async () => {
  const { parent, child } = await family();
  const failed = await convertToProject(
    { ...base(), updateProject: async () => undefined },
    viewOf(parent.url),
  );
  expect(failed).toMatchObject({ moved: 0, total: 3, complete: false });
  expect(failed?.project.tracker.description).toBeUndefined();
  expect(frame.pod.files.has(parent.url)).toBe(true);
  expect(viewOf(parent.url).projectUrl).toBe(frame.inbox.url);
  expect(viewOf(child.url).projectUrl).toBe(frame.inbox.url);
  expect(viewOf(child.url).parentId).toBe(parent.task.id);
});

it("says the task was kept when a conversion with no sub-tasks cannot finish", async () => {
  const solo = await cache.createTask(frame.inbox, { title: "Solo", description: "Keep me" });
  if (!solo) throw new Error("Missing task");
  vi.spyOn(cache, "updateProject").mockImplementationOnce(async () => undefined);
  await click(button(await openConvert(solo.url), "Convert"));
  await act(() => vi.waitFor(() => expect(toasts.error).toHaveBeenCalled()));
  expect(toasts.error).toHaveBeenCalledWith(
    "Couldn't finish converting 'Solo'. The task was kept.",
    expect.anything(),
  );
  const call = toasts.error.mock.calls[0] as unknown as [string, { action: { onClick(): void } }];
  call[1].action.onClick();
  expect(router.push).toHaveBeenCalledWith(expect.stringMatching(/^\/tasks\/p\//));
  expect(frame.pod.files.has(solo.url)).toBe(true);
});

it("finishes a pending delete-with-Undo first, so that sub-task is not carried (S3)", async () => {
  const { parent, child, grandchild, second } = await family();
  if (!grandchild) throw new Error("Missing grandchild");
  expect(cache.hiddenTaskViews()).toEqual([]);
  const context = { cache } as never;
  // One hidden through the delete toast, one hidden directly (no pending delete to undo).
  await deleteTask(viewOf(child.url), context);
  cache.hideTask(second.url, true);
  expect(cache.getSnapshot().views.some((task) => task.url === child.url)).toBe(false);
  expect(
    cache
      .hiddenTaskViews()
      .map((task) => task.title)
      .sort(),
  ).toEqual(["Book van", "Pack"]);
  const subtasks = conversionSubtasks(cache, parent.task.id);
  // Only the deleted sub-task's own child still moves.
  expect(subtasks.urls).toEqual([grandchild.url]);
  expect(subtasks.hidden.sort()).toEqual([child.url, second.url].sort());
  expect([...subtasks.detached].sort()).toEqual(
    [parent.task.id, child.task.id, second.task.id].sort(),
  );
  const dialog = await openConvert(parent.url);
  expect(dialog.textContent).toContain("Its 1 sub-task moves into the new project.");
  expect(dialog.textContent).toContain("Sub-tasks you just deleted stay deleted.");
  const done = await convertToProject(cache, viewOf(parent.url));
  expect(done).toMatchObject({ moved: 1, total: 1, complete: true });
  // The delete toast is gone, and its expiry has nothing left to delete.
  expect(toasts.dismiss).toHaveBeenCalled();
  pendingDeletes(cache).flush();
  await vi.waitFor(() => expect(cache.getSnapshot().saving).toEqual([]));
  expect(frame.pod.files.has(child.url)).toBe(false);
  expect(frame.pod.files.has(second.url)).toBe(false);
  const titles = cache.getSnapshot().views.map((task) => task.title);
  expect(titles.sort()).toEqual(["Buy boxes", "Unrelated"]);
  const moved = cache.getSnapshot().views.filter((task) => task.projectUrl === done?.project.url);
  // Its parent was deleted, so it becomes a top-level task of the project.
  expect(moved.map((task) => [task.title, task.parentId])).toEqual([["Buy boxes", undefined]]);
  expect(cache.hiddenTaskViews()).toEqual([]);
});

it("creates nothing when a pending sub-task delete fails", async () => {
  const { parent, child } = await family();
  await deleteTask(viewOf(child.url), { cache } as never);
  const createProject = vi.fn(async () => undefined);
  const failed = await convertToProject(
    { ...base(), deleteTask: async () => false, createProject },
    viewOf(parent.url),
  );
  expect(failed).toBeUndefined();
  expect(createProject).not.toHaveBeenCalled();
  // The pending delete was cancelled, so the sub-task is visible again under its parent.
  expect(viewOf(child.url).parentId).toBe(parent.task.id);
  expect(frame.pod.files.has(child.url)).toBe(true);
});

it("reports 0 of N in the dialog when the description copy fails with sub-tasks (N1)", async () => {
  const { parent } = await family();
  vi.spyOn(cache, "updateProject").mockImplementationOnce(async () => undefined);
  await click(button(await openConvert(parent.url), "Convert"));
  await act(() => vi.waitFor(() => expect(toasts.error).toHaveBeenCalled()));
  expect(toasts.error).toHaveBeenCalledWith(
    expect.stringMatching(/^Couldn't finish converting: 0 of 3 sub-tasks moved to /),
    expect.anything(),
  );
  expect(frame.pod.files.has(parent.url)).toBe(true);
});
