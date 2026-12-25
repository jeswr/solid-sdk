// AUTHORED-BY Claude Opus 5.6
import type { TaskView } from "../views/types";
import { formatDue, isOverdue } from "./due";

/**
 * What a screen reader says for a task's row: the title once, then what the row shows with colour
 * and small print. Without it, a row is read as the names of its eight buttons.
 */
export function rowName(task: TaskView, now: Date, locale?: string): string {
  const open = task.state === "open";
  return [
    task.title,
    formatDue(task, now, locale),
    open && isOverdue(task, now) && "overdue",
    task.priority < 4 && `priority ${task.priority}`,
    task.recurring && "repeats",
    !open && "completed",
  ]
    .filter(Boolean)
    .join(", ");
}
