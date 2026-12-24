// AUTHORED-BY Claude Opus 5.6
import type { StoredTask } from "../model/store";
import type { TaskView } from "./types";

/** Snapshot arrays never change, so each is indexed once however many rows look into it. */
const stored = new WeakMap<readonly StoredTask[], ReadonlyMap<string, StoredTask>>();
export function storedTask(
  items: readonly StoredTask[] | undefined,
  url: string,
): StoredTask | undefined {
  if (!items) return undefined;
  let index = stored.get(items);
  if (!index) {
    index = new Map(items.map((item) => [item.url, item]));
    stored.set(items, index);
  }
  return index.get(url);
}

const byProject = new WeakMap<readonly TaskView[], ReadonlyMap<string, TaskView[]>>();
const NONE: TaskView[] = [];
export function projectViews(tasks: readonly TaskView[], projectUrl: string): TaskView[] {
  let index = byProject.get(tasks);
  if (!index) {
    const groups = new Map<string, TaskView[]>();
    for (const task of tasks) {
      const group = groups.get(task.projectUrl);
      if (group) group.push(task);
      else groups.set(task.projectUrl, [task]);
    }
    index = groups;
    byProject.set(tasks, index);
  }
  return index.get(projectUrl) ?? NONE;
}
