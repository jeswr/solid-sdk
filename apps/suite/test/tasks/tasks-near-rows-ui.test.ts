// AUTHORED-BY Claude Opus 5.6
import { act, useSyncExternalStore } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import type { StoredProject } from "../../src/apps/tasks/lib/model/store";
import type { TasksCache } from "../../src/apps/tasks/state/tasks-cache";
import { h, mount } from "../drive-ui-dom";
import { webId } from "./pod";
import { frameCache } from "./tasks-frame-fixtures";

let cache: TasksCache;
vi.mock("next/navigation", () => ({
  usePathname: () => "/tasks/upcoming",
  useSearchParams: () => new URLSearchParams(),
  useParams: () => ({}),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));
vi.mock("@/lib/refs", async () => import("../../src/lib/refs"));
vi.mock("../../src/apps/tasks/state/tasks-context", () => ({
  useTasks: () => ({
    ...useSyncExternalStore(cache.subscribe, cache.getSnapshot),
    cache,
    webId,
  }),
}));

import { TaskList } from "../../src/apps/tasks/components/task-list";
import { FIRST_ROWS } from "../../src/apps/tasks/state/near-rows";

let report: (entries: { isIntersecting: boolean; target: Element }[]) => void;
let watched: Set<Element>;
let disconnected: boolean;
let project: StoredProject;
beforeEach(async () => {
  localStorage.clear();
  watched = new Set();
  disconnected = false;
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(callback: typeof report) {
        report = callback;
      }
      observe = (node: Element) => watched.add(node);
      unobserve = (node: Element) => watched.delete(node);
      disconnect = () => {
        disconnected = true;
      };
    },
  );
  cache = (await frameCache()).cache;
  project = cache.getSnapshot().projects[0] as StoredProject;
  for (let index = 0; index < FIRST_ROWS + 3; index++)
    await cache.createTask(project, {
      title: `Task ${index}`,
      state: index === FIRST_ROWS + 2 ? "closed" : "open",
      ...(index === FIRST_ROWS
        ? { allDay: "2020-11-02", dueDate: new Date("2020-11-02T00:00:00Z") }
        : {}),
    });
});
function Rows() {
  const { views } = useSyncExternalStore(cache.subscribe, cache.getSnapshot);
  const number = (title: string) => Number(title.slice(5));
  return h(TaskList, {
    rows: [...views]
      .sort((a, b) => number(a.title) - number(b.title))
      .map((task) => ({ task, depth: 0 })),
  });
}
const rows = () => [...document.querySelectorAll<HTMLElement>("[data-tsk-row]")];
const full = () => rows().filter((row) => row.querySelector(".tsk-select"));

it("draws rows far down a long list lightly, and completes them as they come near", async () => {
  const { unmount } = await mount(h("main", null, h(Rows)));
  expect(rows()).toHaveLength(FIRST_ROWS + 3);
  expect(full()).toHaveLength(FIRST_ROWS);
  const [due, plain, closed] = rows().slice(-3) as [HTMLElement, HTMLElement, HTMLElement];
  // A light row still has its name, link and date.
  expect(due.querySelector("a")?.textContent).toBe(`Task ${FIRST_ROWS}`);
  expect(due.querySelector("a")?.getAttribute("href")).toMatch(/^\/tasks\/upcoming\?task=/);
  expect(due.querySelector(".tsk-due")?.hasAttribute("data-overdue")).toBe(true);
  expect(plain.querySelector(".tsk-due")).toBeNull();
  expect(closed.hasAttribute("data-closed")).toBe(true);
  expect(watched.size).toBe(3);

  await act(() => report([{ isIntersecting: false, target: plain }]));
  expect(full()).toHaveLength(FIRST_ROWS);
  // Focus stays on the task when its row is completed under it.
  await act(() => plain.focus());
  await act(() =>
    report([
      { isIntersecting: true, target: due },
      { isIntersecting: true, target: plain },
    ]),
  );
  expect(full()).toHaveLength(FIRST_ROWS + 2);
  expect(watched.size).toBe(1);
  expect((document.activeElement as HTMLElement).dataset.tskRow).toBe(plain.dataset.tskRow);

  // A row pushed further down by a new one stays complete.
  await act(async () => {
    await cache.createTask(project, { title: "Task -1", state: "open" });
  });
  expect(full()).toHaveLength(FIRST_ROWS + 3);
  await unmount();
  expect(disconnected).toBe(true);
});

it("a tap on the focused row's title opens the task; only a mouse click renames it", async () => {
  await mount(h("main", null, h(Rows)));
  const row = rows()[0] as HTMLElement;
  const press = async (pointerType: string) => {
    await act(() => row.focus());
    const link = row.querySelector(".tsk-task-title") as HTMLElement;
    link.addEventListener("click", (event) => event.preventDefault(), { once: true });
    await act(() => {
      link.dispatchEvent(
        Object.assign(new Event("pointerdown", { bubbles: true }), { pointerType }),
      );
      link.click();
    });
  };
  await press("touch");
  expect(row.querySelector(".tsk-inline-title")).toBeNull();
  await press("mouse");
  expect(row.querySelector(".tsk-inline-title")).not.toBeNull();
});
