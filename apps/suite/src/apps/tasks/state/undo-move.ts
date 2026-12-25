// AUTHORED-BY Claude Opus 5.6
import type { Swimlane } from "../lib/board/swimlanes";
import type { DropPlan } from "../lib/dnd/types";
import type { StoredProject, StoredTask } from "../lib/model/store";
import type { TaskItem } from "../lib/model/task";
import type { DropWriter } from "./drop-actions";
import { type Undo, undoDue } from "./view-actions";

const categories = ({ tracker }: StoredProject) =>
  [...tracker.sections, ...tracker.labels].map(({ id }) => id);

/** Puts back where a task was in `project`: its section, labels and place among the others. */
function restorePlace(before: TaskItem, project: StoredProject, lane?: Swimlane) {
  const known = categories(project);
  const had = known.filter((id) => before.types.has(id));
  const { rank, priority, assignee } = before;
  return (task: TaskItem) => {
    for (const id of known) if (!had.includes(id)) task.types.delete(id);
    for (const id of had) task.types.add(id);
    task.rank = rank;
    // Only a board's rows change these two.
    if (lane?.group === "priority") task.priority = priority;
    if (lane?.group === "assignee") task.assignee = assignee;
  };
}

/** Before a move to another project: how to bring the task back to where it is now. */
export function undoMove(before: StoredTask, projectUrl: string, tasks: DropWriter): Undo {
  return async () => {
    const { cache } = tasks;
    let url = before.url;
    for (let next = cache.movedTo(url); next; next = cache.movedTo(url)) url = next;
    const { projects, tasks: loads } = cache.getSnapshot();
    const item = Object.values(loads)
      .flatMap(({ items }) => items)
      .find((task) => task.url === url);
    const source = projects.find((project) => project.url === projectUrl);
    if (!item || !source) return;
    const back = await tasks.moveTaskToProject(item, source);
    // The move matches sections and labels by name, so those the other project lacks are put back.
    if (back) await tasks.updateTask(back, restorePlace(before.task, source));
  };
}

/** Read before a drop or a menu move is written: how to undo it, for the ones worth a message. */
export function undoDrop(plan: DropPlan, tasks: DropWriter): Undo | undefined {
  if (plan.kind === "none") return undefined;
  const { projects, tasks: loads } = tasks.cache.getSnapshot();
  const project = projects.find(({ url }) =>
    loads[url]?.items.some((item) => item.url === plan.url),
  );
  const items = project && loads[project.url]?.items;
  const before = items?.find((item) => item.url === plan.url);
  if (!project || !before) return undefined;
  if (plan.kind === "project") return undoMove(before, project.url, tasks);
  if (plan.kind === "reschedule") return undoDue(before, tasks);
  // The other rows a drop numbered again go back too, or the task would land between the wrong ones.
  const renumbered = plan.renumber.flatMap(({ url }) => {
    const item = items?.find((item) => item.url === url);
    const rank = item?.task.rank;
    const change = (task: TaskItem) => {
      task.rank = rank;
    };
    return item ? [{ item, change }] : [];
  });
  const { parent } = before.task;
  const restore = restorePlace(before.task, project, plan.lane);
  const edits = [
    ...renumbered,
    {
      item: before,
      change: (task: TaskItem) => {
        restore(task);
        if (plan.parentChanged) task.parent = parent;
      },
    },
  ];
  const run = () => void tasks.cache.updateTasks(edits, run);
  return run;
}
