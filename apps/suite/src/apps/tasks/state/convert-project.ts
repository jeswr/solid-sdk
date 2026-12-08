// AUTHORED-BY Claude Opus 5.5
/**
 * Task detail ⋯ → "Convert to project" (06-tasks §2.8, parity). The task's title becomes a
 * new project and its description the project's description; its direct sub-tasks become
 * that project's top-level tasks and deeper sub-tasks keep their parents.
 *
 * Each sub-task moves first and only then loses its parent link, so a failure part-way
 * leaves every sub-task still nested (some under the original task in its new project).
 * Sub-tasks deleted elsewhere meanwhile are skipped. The original task, with its comments,
 * labels, due date and repeat, is deleted only after every sub-task moved; the UI asks
 * first (`conversionLosses`). A description that could not be copied to the project stops
 * the conversion before anything moves, so the task keeps it.
 *
 * A sub-task hidden by a pending delete-with-Undo is restored and moved with the others:
 * left behind, it would point at a deleted parent and come back as an orphan on Undo.
 */
import type { StoredProject, StoredTask } from "../lib/model/store";
import type { TaskView } from "../lib/views/types";
import { pendingDeletes } from "./actions";
import type { DelayedDeletes } from "./delayed-delete";
import type { TasksCache } from "./tasks-cache";

export type ConvertCache = Pick<
  TasksCache,
  | "getSnapshot"
  | "createProject"
  | "loadTasks"
  | "updateProject"
  | "updateTask"
  | "moveTaskToProject"
  | "deleteTask"
  | "hiddenTaskViews"
  | "hideTask"
>;

export interface Conversion {
  project: StoredProject;
  /** Sub-tasks now in the new project. */
  moved: number;
  /** Sub-tasks found when the conversion started. */
  total: number;
  /** False when a step failed: the original task (and any unmoved sub-task) stayed put. */
  complete: boolean;
}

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

/** What the confirmation names as deleted with the original task. */
export function conversionLosses(view: TaskView): string[] {
  const losses: string[] = [];
  if (view.labelIds.length) losses.push("labels");
  if (view.due || view.allDay) losses.push("due date");
  if (view.recurring) losses.push("repeat");
  if (view.hasReminders) losses.push("reminders");
  return [...losses, "comments"];
}

/** Descendants of `id`, including those a pending delete-with-Undo hides. */
export function conversionSubtasks(
  cache: Pick<ConvertCache, "getSnapshot" | "hiddenTaskViews">,
  id: string,
): { urls: string[]; hidden: string[] } {
  const concealed = cache.hiddenTaskViews();
  const urls = descendantUrls([...cache.getSnapshot().views, ...concealed], id);
  return {
    urls,
    hidden: concealed.map((task) => task.url).filter((url) => urls.includes(url)),
  };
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
  deletes: Pick<DelayedDeletes, "undo"> = pendingDeletes(cache),
): Promise<Conversion | undefined> {
  const original = storedTask(cache, view.url);
  if (!original) return;
  const created = await cache.createProject(view.title.trim() || "Untitled");
  if (!created) return;
  const description = original.task.description?.trim();
  const described = description
    ? await cache.updateProject(created, (tracker) => {
        tracker.description = description;
      })
    : created;
  // The description was promised to the project: without it, the task must stay (N1).
  if (!described)
    return {
      project: created,
      moved: 0,
      total: conversionSubtasks(cache, view.id).urls.length,
      complete: false,
    };
  const project = described;
  // Bring back sub-tasks awaiting a delete-with-Undo, so they move with the rest.
  for (const url of conversionSubtasks(cache, view.id).hidden)
    if (!deletes.undo(url)) cache.hideTask(url, false);
  const children = descendantUrls(cache.getSnapshot().views, view.id);
  const direct = new Set(
    cache
      .getSnapshot()
      .views.filter((task) => task.parentId === view.id)
      .map((task) => task.url),
  );
  await cache.loadTasks(project);
  const result = (moved: number, complete: boolean): Conversion => ({
    project,
    moved,
    total: children.length,
    complete,
  });
  let moved = 0;
  for (const url of children) {
    const item = storedTask(cache, url);
    // Deleted elsewhere since the conversion started.
    if (!item) continue;
    const copy = await cache.moveTaskToProject(item, project);
    if (!copy) return result(moved, false);
    moved += 1;
    if (
      direct.has(url) &&
      !(await cache.updateTask(storedTask(cache, copy.url) ?? copy, (task) => {
        task.parent = undefined;
      }))
    )
      return result(moved, false);
  }
  const current = storedTask(cache, view.url);
  if (current && !(await cache.deleteTask(current))) return result(moved, false);
  return result(moved, true);
}
