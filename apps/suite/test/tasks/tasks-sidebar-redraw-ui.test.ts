// AUTHORED-BY Claude Opus 5.6
import { act } from "react";
import { expect, it, vi } from "vitest";
import type { StoredProject } from "../../src/apps/tasks/lib/model/store";
import { setPreferencesIdentity } from "../../src/apps/tasks/state/preferences";
import type { TasksCache } from "../../src/apps/tasks/state/tasks-cache";
import { h, mount } from "../drive-ui-dom";
import { webId } from "./pod";
import { frameCache } from "./tasks-frame-fixtures";

let cache: TasksCache;
const drawn: (string | undefined)[] = vi.hoisted(() => []);
vi.mock("next/navigation", () => ({
  usePathname: () => "/tasks/inbox",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));
vi.mock("../../src/apps/tasks/components/calendar-exchange/calendar-exchange", () => ({
  useCalendarExchange: (project: StoredProject) => {
    drawn.push(project.tracker.title);
    return { items: null, dialogs: null };
  },
}));
vi.mock("../../src/apps/tasks/state/tasks-context", async () =>
  (await import("./tasks-context-mock")).tasksContext(() => ({ cache, inboxUrl: cache.inboxUrl })),
);

import { TasksSidebar } from "../../src/apps/tasks/components/sidebar";

// Adding or completing one task used to draw every project of the sidebar again, each with its
// menu and dialogs, which with 40 projects took a third of a second.
it("draws a project of the sidebar again only when its own count changes", async () => {
  localStorage.clear();
  setPreferencesIdentity(webId);
  cache = (await frameCache()).cache;
  const home = (await cache.createProject("Home")) as StoredProject;
  await cache.createProject("Work");
  const { host } = await mount(h(TasksSidebar));
  expect(new Set(drawn)).toEqual(new Set(["Home", "Work"]));
  const during = async (change: () => Promise<unknown>) => {
    drawn.length = 0;
    await act(async () => {
      await change();
    });
    return [...new Set(drawn)];
  };
  expect(await during(() => cache.createTask(home, { title: "Paint" }))).toEqual(["Home"]);
  expect(host.querySelector('[aria-label="1 open task"]')).toBeTruthy();
  const paint = cache.getSnapshot().tasks[home.url]?.items[0];
  if (!paint) throw new Error("Missing task");
  expect(
    await during(() =>
      cache.updateTask(paint, (task) => {
        task.title = "Paint the hall";
      }),
    ),
  ).toEqual([]);
  await act(() => setPreferencesIdentity(undefined));
});
