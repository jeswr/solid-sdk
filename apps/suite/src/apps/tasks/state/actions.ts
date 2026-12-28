// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Fable 5.2
import { toast } from "@jeswr/suite-ui";
import { type CompletionPlan, planComplete, toastCopy } from "../lib/views/completion";
import { type SkipPlan, skipToastCopy } from "../lib/views/skip";
import type { TaskView } from "../lib/views/types";
import { completionVisuals } from "./completion-visuals";
import { DelayedDeletes, UNDO_WINDOW } from "./delayed-delete";
import { DELETE_ONLINE, OfflineTaskStore } from "./offline";
import type { TasksCache } from "./tasks-cache";
import type { TasksContextValue } from "./tasks-context";

export { reopenTask } from "./view-actions";

/** Shown when a completion is requested while a skip of the same task is still saving. */
export const SKIP_PENDING = "Skipping this occurrence. Complete it again once the skip is saved.";
const completing = new WeakMap<TasksCache, Map<string, Promise<CompletionPlan | undefined>>>();
export function completeTask(
  view: TaskView,
  tasks: TasksContextValue,
  options: { forever?: boolean; animate?: boolean } = {},
): Promise<CompletionPlan | undefined> {
  let operations = completing.get(tasks.cache);
  if (!operations) {
    operations = new Map();
    completing.set(tasks.cache, operations);
  }
  const existing = operations.get(view.url);
  if (existing) return existing;
  if (skipping.get(tasks.cache)?.has(view.url)) {
    // Never drop the tick silently while a skip of the same occurrence is saving (int10 533-6).
    toast.info(SKIP_PENDING);
    return Promise.resolve(undefined);
  }
  const run = async () => {
    const stored = tasks.cache
      .getSnapshot()
      .tasks[view.projectUrl]?.items.find((task) => task.url === view.url);
    if (!stored) return;
    const now = new Date();
    const planned = planComplete(
      stored,
      tasks.cache.getSnapshot().views.filter((task) => task.projectUrl === view.projectUrl),
      now,
      options,
    );
    if (planned.kind === "close" && options.animate)
      await completionVisuals(tasks.cache).wait(view.url);
    const result = await tasks.cache.completeTask(stored, now, options);
    if (result) {
      toast.success(toastCopy(result, view), {
        duration: UNDO_WINDOW,
        action: {
          label: "Undo",
          onClick: () => {
            void tasks.cache.undoCompletion(stored, result);
          },
        },
      });
      return result;
    }
  };
  const running = run().finally(() => operations.delete(view.url));
  operations.set(view.url, running);
  return running;
}

const skipping = new WeakMap<TasksCache, Map<string, Promise<SkipPlan | undefined>>>();
export function skipTask(view: TaskView, tasks: TasksContextValue): Promise<SkipPlan | undefined> {
  let operations = skipping.get(tasks.cache);
  if (!operations) {
    operations = new Map();
    skipping.set(tasks.cache, operations);
  }
  const existing = operations.get(view.url);
  if (existing) return existing;
  if (completing.get(tasks.cache)?.has(view.url)) return Promise.resolve(undefined);
  const run = async () => {
    const stored = tasks.cache
      .getSnapshot()
      .tasks[view.projectUrl]?.items.find((task) => task.url === view.url);
    if (!stored) return;
    const plan = await tasks.cache.skipTask(stored);
    if (plan)
      toast.success(skipToastCopy(plan), {
        duration: UNDO_WINDOW,
        action: {
          label: "Undo",
          onClick: () => {
            void tasks.cache.undoSkip(stored, plan);
          },
        },
      });
    return plan;
  };
  const running = run().finally(() => operations.delete(view.url));
  operations.set(view.url, running);
  return running;
}

const controllers = new WeakMap<object, DelayedDeletes>();
export function pendingDeletes(cache: object): DelayedDeletes {
  let controller = controllers.get(cache);
  if (!controller) {
    controller = new DelayedDeletes();
    controllers.set(cache, controller);
  }
  return controller;
}
export function canDeleteTasks(cache: TasksCache): boolean {
  if (!(cache.store instanceof OfflineTaskStore) || cache.store.online()) return true;
  toast.error(DELETE_ONLINE);
  return false;
}
export async function deleteTask(view: TaskView, tasks: TasksContextValue): Promise<void> {
  if (!canDeleteTasks(tasks.cache)) return;
  const stored = tasks.cache
    .getSnapshot()
    .tasks[view.projectUrl]?.items.find((task) => task.url === view.url);
  if (!stored) return;
  const deletes = pendingDeletes(tasks.cache);
  const toastId = crypto.randomUUID();
  if (
    !deletes.schedule(
      view.url,
      () => tasks.cache.hideTask(view.url, true),
      () => {
        toast.dismiss(toastId);
        // Unhide only after the cache has installed its optimistic remove transform.
        const deleting = tasks.cache.deleteTask(stored, { trash: true });
        tasks.cache.hideTask(view.url, false);
        return deleting;
      },
      () => {
        // Also reached without the toast's own Undo (convert-to-project restores the row).
        toast.dismiss(toastId);
        tasks.cache.hideTask(view.url, false);
      },
    )
  )
    return;
  toast.success(`Deleted '${view.title}'`, {
    id: toastId,
    duration: UNDO_WINDOW,
    action: {
      label: "Undo",
      onClick: () => {
        deletes.undo(view.url);
      },
    },
    onDismiss: () => deletes.finish(view.url),
    onAutoClose: () => deletes.finish(view.url),
  });
}
