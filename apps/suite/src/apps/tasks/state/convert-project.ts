// AUTHORED-BY Claude Opus 5.5
/**
 * Task detail ⋯ → "Convert to project" (06-tasks §2.8, parity). The task's title becomes a
 * new project; its direct sub-tasks become that project's top-level tasks and deeper
 * sub-tasks keep their parents. The original task is deleted only after every sub-task
 * moved, so a failure part-way leaves it (and anything not yet moved) where it was.
 */
import type { StoredProject, StoredTask } from "../lib/model/store";
import type { TaskView } from "../lib/views/types";
import type { TasksCache } from "./tasks-cache";

export type ConvertCache = Pick<
  TasksCache,
  "getSnapshot" | "createProject" | "loadTasks" | "updateTask" | "moveTaskToProject" | "deleteTask"
>;

/** Descendant task URLs, parents before children. */
export function descendantUrls(views: readonly TaskView[], id: string): string[] {
  const order: string[] = [];
  const seen = new Set([id]);
  const queue = [id];
  for (let parent = queue.shift(); parent !== undefined; parent = queue.shift())
    for (const child of views)
      if (child.parentId === parent && !seen.has(child.id)) {
        seen.add(child.id);
        order.push(child.url);
        queue.push(child.id);
      }
  return order;
}

function storedTask(cache: ConvertCache, url: string): StoredTask | undefined {
  const snapshot = cache.getSnapshot();
  for (const project of snapshot.projects) {
    const found = snapshot.tasks[project.url]?.items.find((item) => item.url === url);
    if (found) return found;
  }
}

export async function convertToProject(
  cache: ConvertCache,
  view: TaskView,
): Promise<StoredProject | undefined> {
  const original = storedTask(cache, view.url);
  if (!original) return;
  const children = descendantUrls(cache.getSnapshot().views, view.id);
  const direct = new Set(
    cache
      .getSnapshot()
      .views.filter((task) => task.parentId === view.id)
      .map((task) => task.url),
  );
  const project = await cache.createProject(view.title.trim() || "Untitled");
  if (!project) return;
  await cache.loadTasks(project);
  for (const url of children) {
    let item = storedTask(cache, url);
    if (!item) return;
    if (direct.has(url)) {
      item = await cache.updateTask(item, (task) => {
        task.parent = undefined;
      });
      if (!item) return;
    }
    if (!(await cache.moveTaskToProject(item, project))) return;
  }
  const current = storedTask(cache, view.url);
  if (current && !(await cache.deleteTask(current))) return;
  return project;
}
