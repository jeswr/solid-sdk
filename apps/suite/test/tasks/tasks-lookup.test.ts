// AUTHORED-BY Claude Opus 5.6
import { expect, it } from "vitest";
import type { StoredTask } from "../../src/apps/tasks/lib/model/store";
import { projectViews, storedTask } from "../../src/apps/tasks/lib/views/lookup";
import type { TaskView } from "../../src/apps/tasks/lib/views/types";

it("finds stored tasks by address and a project's tasks in order", () => {
  const items = [{ url: "a" }, { url: "b" }] as StoredTask[];
  expect(storedTask(items, "b")).toBe(items[1]);
  expect(storedTask(items, "c")).toBeUndefined();
  expect(storedTask(undefined, "a")).toBeUndefined();
  const views = [
    { url: "a", projectUrl: "home" },
    { url: "b", projectUrl: "work" },
    { url: "c", projectUrl: "home" },
  ] as TaskView[];
  expect(projectViews(views, "home")).toEqual([views[0], views[2]]);
  expect(projectViews(views, "elsewhere")).toEqual([]);
});
