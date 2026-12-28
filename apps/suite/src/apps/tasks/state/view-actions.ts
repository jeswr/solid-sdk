// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
import { toast } from "@jeswr/suite-ui";
import { formatDue } from "../lib/format/due";
import { NS, node, requireTitle } from "../lib/model/rdf";
import type { RecurrenceRule } from "../lib/model/recurrence";
import type { StoredProject, StoredTask } from "../lib/model/store";
import type { TaskItem } from "../lib/model/task";
import { fitReminders } from "../lib/reminders/choices";
import { runBulk } from "../lib/views/bulk";
import { dateFromDayKey, shortDayLabel } from "../lib/views/days";
import type { TaskView } from "../lib/views/types";
import { rescheduleToDay } from "../lib/views/upcoming";
import { UNDO_WINDOW } from "./delayed-delete";
import type { TasksContextValue } from "./tasks-context";

function storedTask(view: TaskView, tasks: TasksContextValue) {
  const stored = tasks.tasks[view.projectUrl]?.items.find((item) => item.url === view.url);
  if (!stored) throw new Error(`Couldn't find '${view.title}'`);
  return stored;
}

/** Cache mutations resolve undefined on rollback; bulk writes must count that as a failure. */
function saved<T>(result: T | undefined): T {
  if (!result) throw new Error("Couldn't save your changes");
  return result;
}

export async function rescheduleTasks(
  views: readonly TaskView[],
  dayKey: string,
  tasks: TasksContextValue,
) {
  const undo: Undo[] = [];
  const result = await runBulk(views, async (view) => {
    const due = rescheduleToDay(view, dayKey);
    undo.push(
      await changeDue(storedTask(view, tasks), tasks, (task) => {
        task.dueDate = due.due;
        task.allDay = due.allDay;
      }),
    );
  });
  const day = shortDayLabel(dateFromDayKey(dayKey));
  if (result.done.length)
    undoToast(
      result.done.length === 1 ? `Moved to ${day}` : `Moved ${result.done.length} tasks to ${day}`,
      undo,
    );
  if (result.failed.length)
    toast.error(
      result.failed.length === 1
        ? `Couldn't move '${result.failed[0]?.item.title}'`
        : `Couldn't move ${result.failed.length} tasks`,
    );
  return result;
}

export type Undo = () => unknown;
export function undoToast(message: string, undo: readonly Undo[]) {
  toast.success(message, {
    duration: UNDO_WINDOW,
    action: {
      label: "Undo",
      onClick: () => {
        for (const run of undo) run();
      },
    },
  });
}

/** Write a task's date, returning how to put the old date, repeat and reminders back. */
export async function changeDue(
  before: StoredTask,
  tasks: Pick<TasksContextValue, "updateTask">,
  write: (task: TaskItem) => void,
): Promise<Undo> {
  const undo = undoDue(before, tasks);
  saved(await tasks.updateTask(before, write));
  return undo;
}

/** Puts a task's present date, repeat and reminders back later, whatever has changed them. */
export function undoDue(before: StoredTask, tasks: Pick<TasksContextValue, "updateTask">): Undo {
  const { dueDate, allDay, recurrence, reminders } = before.task;
  return () => {
    void tasks.updateTask(before, (task) => {
      task.dueDate = dueDate;
      if (allDay) task.allDay = allDay;
      task.recurrence = recurrence;
      task.reminders = reminders;
    });
  };
}

/** A date typed or picked for one task, with its time and any repeat. */
export async function setTaskDue(
  view: TaskView,
  due: { date: Date; allDay?: string; recurrence?: RecurrenceRule | undefined },
  tasks: TasksContextValue,
): Promise<void> {
  // A failed write has already rolled back and offered its own Retry.
  const undo = await changeDue(storedTask(view, tasks), tasks, (task) => {
    task.dueDate = due.date;
    task.allDay = due.allDay;
    if (Boolean(due.allDay) !== Boolean(view.allDay))
      task.reminders = fitReminders(task.reminders, Boolean(due.allDay));
    if (due.recurrence) task.recurrence = due.recurrence;
  }).catch(() => undefined);
  if (undo)
    undoToast(`Due ${formatDue({ due: due.date, allDay: due.allDay }, new Date())}`, [undo]);
}

/** Repeats and reminders hang off the due date, so they go with it. */
export async function clearTaskDue(view: TaskView, tasks: TasksContextValue): Promise<void> {
  const undo = await changeDue(storedTask(view, tasks), tasks, (task) => {
    task.reminders = [];
    task.recurrence = undefined;
    task.dueDate = undefined;
  }).catch(() => undefined);
  if (undo) undoToast("Due date removed", [undo]);
}

export async function reopenTask(view: TaskView, tasks: TasksContextValue): Promise<void> {
  const result = await tasks.updateTask(storedTask(view, tasks), (task) => {
    task.state = "open";
    task.endedAt = undefined;
  });
  if (result) toast.success("Reopened");
}

/** Retain every tracker-local identity, including multiple spellings in one tracker. */
export function labelTargets(key: string, projects: readonly StoredProject[]) {
  return projects.flatMap((project) => {
    const labelIds = project.tracker.labels
      .filter((label) => label.name.toLowerCase() === key.toLowerCase())
      .map((label) => label.id);
    return labelIds.length ? [{ project, labelIds }] : [];
  });
}

/** Check all targets before writing. Renames only change metadata; deletion needs every task. */
function labelLoadFailure(
  key: string,
  targets: ReturnType<typeof labelTargets>,
  tasks: TasksContextValue,
  action: "rename" | "delete",
) {
  const incomplete = targets.filter(({ project }) => {
    const load = tasks.tasks[project.url];
    return (
      load?.refreshing ||
      (action === "delete" && (load?.status !== "ready" || (load.warningCount ?? 0) > 0))
    );
  });
  if (incomplete.length) {
    const error = new Error(
      `Couldn't ${action} @${key}. Reload all tasks in ${incomplete.map(({ project }) => project.tracker.title ?? "Project").join(", ")} and fix any loading errors before ${action === "delete" ? "deleting" : "renaming"} the label.`,
    );
    toast.error(error.message);
    return { done: [], failed: incomplete.map((item) => ({ item, error })) };
  }
}

export async function renameLabel(key: string, name: string, tasks: TasksContextValue) {
  requireTitle(name);
  const targets = labelTargets(key, tasks.projects);
  const failure = labelLoadFailure(key, targets, tasks, "rename");
  if (failure) return failure;
  return runBulk(targets, async ({ project, labelIds }) => {
    saved(
      await tasks.updateProject(project, (tracker) => {
        for (const id of labelIds)
          node(id, tracker.dataset).setText(`${NS.RDFS}label`, name.trim());
      }),
    );
  });
}

/** At most four projects write at once. Clear all task references before removing a class. */
export async function deleteLabel(key: string, tasks: TasksContextValue) {
  const targets = labelTargets(key, tasks.projects);
  const failure = labelLoadFailure(key, targets, tasks, "delete");
  if (failure) return failure;
  const listings = new Map<string, StoredTask[]>();
  const preflight = await runBulk(targets, async ({ project }) => {
    listings.set(
      project.url,
      await tasks.cache.store.listTasks(project.tracker.stateStore as string, { strict: true }),
    );
  });
  if (preflight.failed.length) {
    toast.error(
      `Couldn't delete @${key}. Couldn't read all tasks in ${preflight.failed.map(({ item }) => item.project.tracker.title ?? "Project").join(", ")}. Check your connection and access, then try again.`,
    );
    return { done: [], failed: preflight.failed };
  }
  return runBulk(targets, async ({ project, labelIds }) => {
    saved(await tasks.cache.deleteLabel(project, labelIds, listings.get(project.url) ?? []));
  });
}
