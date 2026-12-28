// AUTHORED-BY Claude Opus 5.6
import { act, useSyncExternalStore } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import type { StoredProject, StoredTask } from "../../src/apps/tasks/lib/model/store";
import type { TaskView } from "../../src/apps/tasks/lib/views/types";
import type { TasksCache } from "../../src/apps/tasks/state/tasks-cache";
import { h, mount } from "../drive-ui-dom";
import { webId } from "./pod";
import { frameCache } from "./tasks-frame-fixtures";

let cache: TasksCache;
const drawn: string[] = vi.hoisted(() => []);
vi.mock("next/navigation", () => ({
  usePathname: () => "/tasks/today",
  useSearchParams: () => new URLSearchParams(),
  useParams: () => ({}),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));
vi.mock("../../src/apps/tasks/lib/format/row-name", async (original) => {
  const real = await original<typeof import("../../src/apps/tasks/lib/format/row-name")>();
  return {
    rowName: (task: TaskView, now: Date) => {
      drawn.push(task.title);
      return real.rowName(task, now);
    },
  };
});
vi.mock("../../src/apps/tasks/state/tasks-context", async () =>
  (await import("./tasks-context-mock")).tasksContext(() => ({ cache, webId })),
);

import { TaskList } from "../../src/apps/tasks/components/task-list";

let project: StoredProject;
beforeEach(async () => {
  localStorage.clear();
  cache = (await frameCache()).cache;
  project = cache.getSnapshot().projects[0] as StoredProject;
  for (const title of ["One", "Two", "Three", "Four"]) await cache.createTask(project, { title });
});
function Rows() {
  const { views } = useSyncExternalStore(cache.subscribe, cache.getSnapshot);
  return h(TaskList, {
    rows: views.map((task) => ({ task, depth: 0 })),
    container: { kind: "day", dayKey: "2026-11-02" },
  });
}
const item = (title: string) =>
  cache
    .getSnapshot()
    .tasks[project.url]?.items.find((stored) => stored.task.title === title) as StoredTask;
const during = async (change: () => Promise<unknown>) => {
  drawn.length = 0;
  await act(async () => {
    await change();
  });
  return [...new Set(drawn)];
};

// Every row used to be drawn again several times for each change to any task, which held the
// page of someone with thousands of tasks still for half a second.
it("draws only the rows that a change touches", async () => {
  await mount(h("main", null, h(Rows)));
  expect(new Set(drawn)).toEqual(new Set(["One", "Two", "Three", "Four"]));
  const before = document.querySelectorAll("[data-tsk-row]")[1];
  expect(
    await during(() =>
      cache.updateTask(item("Two"), (task) => {
        task.title = "Second";
      }),
    ),
  ).toEqual(["Second"]);
  expect(document.body.textContent).toContain("Second");
  expect(before?.isConnected).toBe(true);
  expect(await during(() => cache.createTask(project, { title: "Five" }))).toEqual(["Five"]);
  // A sub-task changes the count its parent shows.
  expect(
    await during(() =>
      cache.updateTask(item("Four"), (task) => {
        task.parent = item("One").task.id;
      }),
    ),
  ).toEqual(expect.arrayContaining(["One", "Four"]));
  expect(document.querySelector(".tsk-progress")?.textContent).toBe("0/1");
  expect(drawn).not.toContain("Three");
});
