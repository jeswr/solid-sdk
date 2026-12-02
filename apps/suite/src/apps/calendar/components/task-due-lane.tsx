// AUTHORED-BY Claude Opus 5.5
"use client";
import { Checkbox } from "@jeswr/suite-ui";
import { ListChecks } from "lucide-react";
import Link from "next/link";
import { useId } from "react";
import { useDueTasks, useShowTasks } from "../state/task-due";
import { localDate } from "../state/view";

const dayFormat = new Intl.DateTimeFormat("en-GB", {
  weekday: "short",
  day: "numeric",
  month: "short",
});
const timeFormat = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit" });

/** Read-only strip of open tasks due in the visible range; each links into Tasks. */
export function TaskDueLane({ from, to }: { from: string; to: string }) {
  const state = useDueTasks(from, to);
  if (state.status === "error")
    return (
      <p className="cal-task-lane" role="status">
        Couldn't load tasks with due dates.
      </p>
    );
  if (state.status !== "ready" || (!state.tasks.length && !state.incomplete)) return null;
  return (
    <section className="cal-task-lane" aria-label="Tasks due">
      <h2>
        <ListChecks size={16} aria-hidden="true" />
        Tasks due
      </h2>
      <ul>
        {state.tasks.map((task) => (
          <li key={task.url}>
            <Link href={task.href}>
              <span className="cal-task-when">
                {dayFormat.format(typeof task.due === "string" ? localDate(task.due) : task.due)}
                {typeof task.due === "string" ? "" : `, ${timeFormat.format(task.due)}`}
              </span>{" "}
              {task.title}
              <span className="sr-only"> in {task.projectTitle}</span>
            </Link>
          </li>
        ))}
      </ul>
      {state.incomplete && <p>Some task lists couldn't be read.</p>}
    </section>
  );
}

/** Sidebar switch for the tasks lane. */
export function ShowTasksSetting() {
  const [show, setShow] = useShowTasks();
  // The switch appears in both the sidebar and the settings page.
  const id = useId();
  return (
    <label className="cal-calendar-choice" htmlFor={id}>
      <Checkbox
        id={id}
        checked={show}
        onCheckedChange={(checked) => setShow(checked === true)}
        aria-label="Show tasks with due dates"
      />
      <span>Tasks with due dates</span>
    </label>
  );
}
