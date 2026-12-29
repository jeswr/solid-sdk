// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
import { toast } from "@jeswr/suite-ui";
import { isIssuesProject } from "../lib/issues/model";
import type { IssuesTaskStore } from "../lib/issues/store";
import { ModelError } from "../lib/model/errors";
import type { StoredProject, StoredTask } from "../lib/model/store";
import { type BulkResult, bulkSummary, runBulk } from "../lib/views/bulk";
import { descendantsFirst } from "../lib/views/clear-completed";
import type { CompletionPlan } from "../lib/views/completion";
import { type PriorityLevel, priorityValue, type TaskView } from "../lib/views/types";
import { rescheduleToDay } from "../lib/views/upcoming";
import { canDeleteTasks, pendingDeletes } from "./actions";
import { UNDO_WINDOW } from "./delayed-delete";
import type { TasksContextValue } from "./tasks-context";
import { notInTrash } from "./trash";
import { undoMove } from "./undo-move";
import { changeDue, type Undo } from "./view-actions";

/** The context surface bulk writes need; `TasksContextValue` satisfies it. */
export type BulkTasks = Pick<
  TasksContextValue,
  "cache" | "updateTask" | "moveTaskToProject" | "ensureLabels" | "groupSession"
>;

function stored(view: TaskView, tasks: BulkTasks): StoredTask {
  const item = tasks.cache
    .getSnapshot()
    .tasks[view.projectUrl]?.items.find((task) => task.url === view.url);
  if (!item) throw new Error(`Couldn't find '${view.title}'`);
  return item;
}

/** Drop issues the signed-in user can only read; bulk actions never offer writes on them. */
export function editableViews(
  views: readonly TaskView[],
  tasks: Pick<TasksContextValue, "cache">,
): TaskView[] {
  // Only the Issues store knows per-document permissions (a type import avoids an import cycle).
  const store = tasks.cache.store as Partial<Pick<IssuesTaskStore, "canEdit">>;
  if (typeof store.canEdit !== "function") return [...views];
  const snapshot = tasks.cache.getSnapshot();
  return views.filter((view) => {
    const project = snapshot.projects.find((project) => project.url === view.projectUrl);
    if (!project || !isIssuesProject(project)) return true;
    const item = snapshot.tasks[view.projectUrl]?.items.find((item) => item.url === view.url);
    return Boolean(item && store.canEdit?.(project, item));
  });
}

/** Cache mutations resolve undefined after a rollback; count that as a failure. */
function saved<T>(result: T | undefined): T {
  if (!result) throw new Error("Couldn't save your changes");
  return result;
}

/**
 * Run one write per task, at most four in flight (06-tasks §4.5), then show a
 * single summary toast: "Completed 5 tasks", or "Completed 4 of 5 — 1 failed"
 * listing the failures with Retry for exactly those tasks.
 */
export async function bulkWrite(
  action: string,
  views: readonly TaskView[],
  tasks: BulkTasks,
  write: (view: TaskView, item: StoredTask) => Promise<unknown>,
  undo?: () => void,
  /** Tasks already in the intended state (e.g. moved by their own Retry) count as done. */
  settled: (view: TaskView) => boolean = () => false,
): Promise<BulkResult<TaskView>> {
  const result = await runBulk(
    views,
    async (view) => {
      if (!settled(view)) await write(view, stored(view, tasks));
    },
    { concurrency: 4 },
  );
  if (tasks.groupSession?.active?.() === false) return result;
  const message = bulkSummary(action, result.done.length, result.failed.length);
  if (result.failed.length)
    toast.error(message, {
      description: `Failed: ${result.failed.map(({ item }) => item.title).join(", ")}`,
      action: {
        label: "Retry",
        onClick: () => {
          if (tasks.groupSession?.active?.() === false) return;
          void bulkWrite(
            action,
            result.failed.map(({ item }) => item),
            tasks,
            write,
            undefined,
            settled,
          );
        },
      },
    });
  else
    toast.success(
      message,
      undo && result.done.length
        ? {
            duration: UNDO_WINDOW,
            action: {
              label: "Undo",
              onClick: () => {
                if (tasks.groupSession?.active?.() !== false) undo();
              },
            },
          }
        : undefined,
    );
  return result;
}

export function completeTasks(views: readonly TaskView[], tasks: BulkTasks) {
  const completed: { item: StoredTask; plan: CompletionPlan }[] = [];
  const now = new Date();
  return bulkWrite(
    "Completed",
    views.filter((view) => view.state === "open"),
    tasks,
    async (_view, item) => {
      completed.push({ item, plan: saved(await tasks.cache.completeTask(item, now)) });
    },
    () => {
      for (const { item, plan } of completed) void tasks.cache.undoCompletion(item, plan);
    },
  );
}

export function prioritizeTasks(
  views: readonly TaskView[],
  level: PriorityLevel,
  tasks: BulkTasks,
) {
  const changed: { item: StoredTask; priority: StoredTask["task"]["priority"] }[] = [];
  return bulkWrite(
    `Set P${level} on`,
    views,
    tasks,
    async (_view, item) => {
      const { priority } = item.task;
      const after = await tasks.updateTask(item, (task) => {
        task.priority = priorityValue(level);
      });
      changed.push({ item: saved(after), priority });
    },
    () => {
      for (const { item, priority } of changed)
        void tasks.updateTask(item, (task) => {
          task.priority = priority;
        });
    },
  );
}

/** A day-only choice keeps each task's wall time, or its all-day marker. */
export function rescheduleMany(views: readonly TaskView[], dayKey: string, tasks: BulkTasks) {
  const undo: Undo[] = [];
  return bulkWrite(
    "Rescheduled",
    views,
    tasks,
    async (view, item) => {
      const due = rescheduleToDay(view, dayKey);
      undo.push(
        await changeDue(item, tasks, (task) => {
          task.dueDate = due.due;
          task.allDay = due.allDay;
        }),
      );
    },
    () => {
      for (const run of undo) run();
    },
  );
}

/**
 * Retry (the summary toast's or a task's own) is safe: the cache keeps one
 * move operation per task until it succeeds, so a retried move reuses its
 * destination copy instead of writing a second one; a task its own Retry has
 * already moved counts as done.
 */
export function moveTasksToProject(
  views: readonly TaskView[],
  target: StoredProject,
  tasks: BulkTasks,
) {
  const undo: Undo[] = [];
  return bulkWrite(
    "Moved",
    views.filter((view) => view.projectUrl !== target.url),
    tasks,
    async (view, item) => {
      const back = undoMove(item, view.projectUrl, tasks);
      saved(await tasks.moveTaskToProject(item, target));
      undo.push(back);
    },
    () => {
      for (const run of undo) run();
    },
    (view) => {
      const copy = tasks.cache.movedTo(view.url);
      return Boolean(
        copy &&
          tasks.cache.getSnapshot().tasks[target.url]?.items.some((item) => item.url === copy),
      );
    },
  );
}

/**
 * Add or remove a union label (case-insensitive name) on every task. Adding
 * first materialises the class once per tracker that lacks it (06-tasks §4.7).
 */
export async function labelTasks(
  views: readonly TaskView[],
  name: string,
  add: boolean,
  tasks: BulkTasks,
) {
  const key = name.toLowerCase();
  const labelIds = (project: StoredProject | undefined) =>
    (project?.tracker.labels ?? [])
      .filter((label) => label.name.toLowerCase() === key)
      .map((label) => label.id);
  const projectOf = (url: string) =>
    tasks.cache.getSnapshot().projects.find((project) => project.url === url);
  if (add)
    for (const url of new Set(views.map((view) => view.projectUrl))) {
      const project = projectOf(url);
      if (project && !labelIds(project).length) await tasks.ensureLabels(project, [name]);
    }
  return bulkWrite(
    add ? `Labelled @${name} on` : `Removed @${name} from`,
    views,
    tasks,
    async (view, item) => {
      const ids = labelIds(projectOf(view.projectUrl));
      if (add && !ids.length) throw new Error(`Couldn't add @${name}`);
      saved(
        await tasks.updateTask(item, (task) => {
          if (add) task.types.add(ids[0] as string);
          else for (const id of ids) task.types.delete(id);
        }),
      );
    },
  );
}

/**
 * Bulk delete reuses the delayed delete (06-tasks §7): every row hides now,
 * one toast offers a single Undo for the batch, and the deletes are issued
 * when that toast closes.
 */
export function deleteTasks(
  views: readonly TaskView[],
  tasks: BulkTasks,
  options: { completedOnly?: boolean; description?: () => string | undefined } = {},
): number {
  if (!canDeleteTasks(tasks.cache)) return 0;
  const deletes = pendingDeletes(tasks.cache);
  const toastId = crypto.randomUUID();
  const committing: { view: TaskView; item: StoredTask }[] = [];
  let batch: Promise<boolean> | undefined;
  const commit = async (entries: typeof committing) => {
    const refreshed = options.completedOnly ? await tasks.cache.refreshCompletedDeletion() : [];
    const fresh = new Map(refreshed?.map((view) => [view.url, view]));
    if (options.completedOnly)
      entries = descendantsFirst(
        entries.map((entry) => ({
          ...entry,
          id: entry.view.id,
          parentId: fresh.get(entry.view.url)?.parentId,
        })),
      );
    const skipped = new Set<string>();
    const notKept = new Map<number, string[]>();
    let refused = false;
    let full = false;
    let tooLarge = false;
    const result = await runBulk(
      entries,
      async ({ view, item }) => {
        if (!refreshed) {
          tasks.cache.hideTask(view.url, false);
          throw new Error("Couldn't refresh tasks before deletion");
        }
        const deleting = tasks.cache.deleteTask(item, {
          trash: true,
          onFailure: (error) => {
            if (error instanceof ModelError) {
              if (error.status === 403) refused = true;
              if (error.status === 507) full = true;
              if (error.status === 413) tooLarge = true;
            }
          },
          onSkipped: (status) => {
            const titles = notKept.get(status) ?? [];
            titles.push(view.title);
            notKept.set(status, titles);
          },
          completedOnly: options.completedOnly ?? false,
        });
        // Install the optimistic removal before releasing the delayed-delete visibility.
        tasks.cache.hideTask(view.url, false);
        const saved = await deleting;
        if (saved === undefined) throw new Error("Couldn't delete this task");
        if (!saved) skipped.add(view.url);
      },
      { concurrency: 4 },
    );
    if (tasks.groupSession?.active?.() === false) return !result.failed.length;
    const repair = refreshed ? [] : tasks.cache.projectsToRepair();
    const summary = [
      options.description?.(),
      full ? "Your storage is full" : "",
      tooLarge ? "Some tasks are too large for Trash" : "",
      refused ? "You don't have access" : "",
      repair.length
        ? `Repair ${new Intl.ListFormat("en").format(repair)} first: ${repair.length === 1 ? "its task folder was" : "their task folders were"} changed`
        : "",
      skipped.size ? `Kept ${skipped.size} changed ${skipped.size === 1 ? "task" : "tasks"}` : "",
      result.failed.length
        ? `Failed: ${result.failed.map(({ item }) => item.view.title).join(", ")}`
        : "",
    ]
      .filter(Boolean)
      .join(". ");
    const description = [
      ...[...notKept].map(([status, titles]) =>
        notInTrash(titles.length === 1 ? (titles[0] as string) : titles.length, status),
      ),
      summary,
    ]
      .filter(Boolean)
      .join(" ");
    const message = bulkSummary("Deleted", result.done.length - skipped.size, result.failed.length);
    if (result.failed.length)
      toast.error(message, {
        description,
        action: {
          label: "Retry",
          onClick: () => {
            if (tasks.groupSession?.active?.() !== false)
              void commit(result.failed.map(({ item }) => item));
          },
        },
      });
    else toast.success(message, { description });
    // The delayed-delete queue counts a batch as finished when no delete failed. A changed task
    // the batch kept on purpose was already reported in this toast, not left unfinished.
    return !result.failed.length;
  };
  const scheduled = views.filter((view) => {
    const item = tasks.cache
      .getSnapshot()
      .tasks[view.projectUrl]?.items.find((task) => task.url === view.url);
    return (
      item &&
      deletes.schedule(
        view.url,
        () => tasks.cache.hideTask(view.url, true),
        () => {
          committing.push({ view, item });
          // One batch for every row finished together; each row's commit returns its promise.
          batch ??= new Promise<boolean>((resolve) =>
            queueMicrotask(() => {
              batch = undefined;
              toast.dismiss(toastId);
              resolve(commit(committing.splice(0)));
            }),
          );
          return batch;
        },
        () => tasks.cache.hideTask(view.url, false),
      )
    );
  });
  if (!scheduled.length) return 0;
  const finish = () => {
    for (const view of scheduled) deletes.finish(view.url);
  };
  toast.success(
    scheduled.length === 1
      ? `Deleted '${scheduled[0]?.title}'`
      : `Deleted ${scheduled.length} tasks`,
    {
      id: toastId,
      duration: UNDO_WINDOW,
      description: options.description?.(),
      action: {
        label: "Undo",
        onClick: () => {
          if (tasks.groupSession?.active?.() === false) return;
          for (const view of scheduled) deletes.undo(view.url);
        },
      },
      onDismiss: finish,
      onAutoClose: finish,
    },
  );
  return scheduled.length;
}

/** Clear completed resources, retaining ancestry and all recurring-task history. */
export function deleteCompletedTasks(project: StoredProject, tasks: BulkTasks): number {
  const views = tasks.cache.getSnapshot().views;
  const completed = views.filter(
    (view) => view.projectUrl === project.url && view.state === "closed",
  );
  const candidates = new Set(completed.map((view) => view.id));
  const { parents, history } = tasks.cache.completedDeletionPlan(candidates);
  const description = () => {
    const { openSubtasks, history } = tasks.cache.completedDeletionPlan(candidates);
    const kept = openSubtasks.size;
    return (
      [
        kept
          ? `Kept ${kept} open ${kept === 1 ? "sub-task and its" : "sub-tasks and their"} completed ancestors`
          : "",
        history.size ? `Kept ${history.size} items needed by repeating tasks` : "",
      ]
        .filter(Boolean)
        .join(". ") || undefined
    );
  };
  const count = deleteTasks(
    completed.filter((view) => !parents.has(view.id) && !history.has(view.id)),
    tasks,
    { completedOnly: true, description },
  );
  if (!count && completed.length)
    toast.success("No completed tasks deleted", { description: description() });
  return count;
}
