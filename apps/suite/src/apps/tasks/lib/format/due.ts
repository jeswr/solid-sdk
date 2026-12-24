// AUTHORED-BY Codex GPT-6

import type { TaskView } from "../views/types";
import { formatLocal, formatTime, readerLocale } from "./locale";

type Due = Pick<TaskView, "due" | "allDay">;
/** Calendar dates, rather than elapsed 24-hour periods, survive DST transitions. */
export function localDay(date: Date): number {
  return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
}
export function dueDate(view: Due): Date | undefined {
  return view.allDay ? new Date(`${view.allDay}T00:00:00`) : view.due;
}
export function isOverdue(view: Due, now: Date): boolean {
  const due = dueDate(view);
  return Boolean(due && (view.allDay ? localDay(due) < localDay(now) : due < now));
}
/** What a list row is called: its buttons would otherwise be read out as its name. */
export function rowName(
  task: Due & Pick<TaskView, "title" | "priority" | "state">,
  now: Date,
): string {
  return [
    task.title,
    formatDue(task, now),
    task.state === "closed" ? "completed" : isOverdue(task, now) && "overdue",
    task.priority < 4 && `priority ${task.priority}`,
  ]
    .filter(Boolean)
    .join(", ");
}
export function formatDue(view: Due, now: Date, locale = readerLocale()): string {
  const due = dueDate(view);
  if (!due) return "";
  const days = (localDay(due) - localDay(now)) / 86_400_000;
  const day =
    days === 0
      ? "Today"
      : days === 1
        ? "Tomorrow"
        : days > 1 && days <= 6
          ? formatLocal(due, locale, { weekday: "short" })
          : formatLocal(due, locale, {
              day: "numeric",
              month: "short",
              ...(due.getFullYear() !== now.getFullYear() ? { year: "numeric" } : {}),
            });
  return view.allDay ? day : `${day} ${formatTime(due, locale)}`;
}
