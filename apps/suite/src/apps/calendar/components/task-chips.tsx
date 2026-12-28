// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
"use client";
import { Button, Checkbox, Popover, PopoverContent, PopoverTrigger } from "@jeswr/suite-ui";
import { Circle } from "lucide-react";
import Link from "next/link";
import { useId } from "react";
import { dateLocale } from "@/lib/dates";
import { type DueTask, type DueTasksState, useShowTasks } from "../state/task-due";

const timeFormat = () =>
  new Intl.DateTimeFormat(dateLocale(), { hour: "2-digit", minute: "2-digit" });

/** One open task on the day it is due; it opens in Tasks. Read-only here. */
export function TaskChip({ task, tabIndex }: { task: DueTask; tabIndex?: number }) {
  const time = typeof task.due === "string" ? "" : timeFormat().format(task.due);
  return (
    <Link
      href={task.href}
      className="cal-task"
      title={`${task.title} · due${time && ` ${time}`} · ${task.projectTitle}`}
      tabIndex={tabIndex}
    >
      <Circle size={12} aria-hidden="true" />
      <span className="cal-task-title">
        <span className="sr-only">Task: </span>
        {time && `${time} `}
        {task.title}
        <span className="sr-only"> in {task.projectTitle}</span>
      </span>
    </Link>
  );
}
/** A day's tasks where room is short: all of them when they fit, else some and the rest behind a button. */
export function DayTasks({ tasks, day, limit }: { tasks: DueTask[]; day: string; limit: number }) {
  const shown = tasks.length > limit ? tasks.slice(0, limit - 1) : tasks;
  const hidden = tasks.length - shown.length;
  return (
    <>
      {shown.map((task) => (
        <TaskChip key={task.url} task={task} />
      ))}
      {hidden > 0 && (
        <Popover>
          <PopoverTrigger asChild>
            <button
              type="button"
              className="cal-more"
              aria-label={`${hidden} more ${hidden === 1 ? "task" : "tasks"} due on ${day}`}
            >
              +{hidden} more
            </button>
          </PopoverTrigger>
          <PopoverContent className="cal-overflow" aria-label={`Tasks due on ${day}`}>
            <h2>Tasks due on {day}</h2>
            {tasks.map((task) => (
              <TaskChip key={task.url} task={task} />
            ))}
          </PopoverContent>
        </Popover>
      )}
    </>
  );
}
/** Said only when something is missing; the tasks themselves are in the calendar. */
export function TasksNotice({ state, retry }: { state: DueTasksState; retry: () => void }) {
  const text =
    state.status === "error"
      ? "Couldn't load your tasks, so the ones due are not shown."
      : state.status === "ready" && state.incomplete
        ? "Some task lists couldn't be read, so some tasks may be missing."
        : "";
  return text ? (
    <div className="cal-warning" role="status">
      <p>{text}</p>
      <Button variant="ghost" onClick={retry}>
        Retry
      </Button>
    </div>
  ) : null;
}

/** Whether tasks with due dates are shown. */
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
