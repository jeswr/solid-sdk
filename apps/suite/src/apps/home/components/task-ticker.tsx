// AUTHORED-BY Claude Opus 5.6
"use client";
/** Completes tasks from Home with Tasks' own code: the same write, message, Undo and offline queue. */
import { toast } from "@jeswr/suite-ui";
import { useEffect, useRef } from "react";
import { localDayKey } from "@/apps/tasks/lib/views/days";
import type { TaskView } from "@/apps/tasks/lib/views/types";
import { completeTask } from "@/apps/tasks/state/actions";
import { TasksProvider, useTasks } from "@/apps/tasks/state/tasks-context";
import type { PodSession } from "@/lib/session/pod-session";

interface TickerProps {
  /** The tasks to complete, and the day that each was shown under. */
  asked: ReadonlyMap<string, string>;
  /** Called once a task is saved, or could not be. */
  onSettled: (url: string, saved: boolean) => void;
  /** The task is open after all: it was not saved, or Undo was pressed. */
  onReopened: (url: string) => void;
  /** Home's list was out of date. */
  onOutdated: () => void;
}

const SAVING = "saving";
const dueOf = (task: TaskView) => `due ${task.allDay ?? task.due?.toISOString()}`;
/** The day Home lists it under. */
const dayOf = (task: TaskView) => task.allDay ?? (task.due && localDayKey(task.due));

export function Ticks({ asked, onSettled, onReopened, onOutdated }: TickerProps) {
  const tasks = useTasks();
  /** Being saved, or when the task that was completed was due. */
  const progress = useRef(new Map<string, string>());
  useEffect(() => {
    const known = progress.current;
    for (const url of known.keys()) if (!asked.has(url)) known.delete(url);
    const fail = (url: string) => {
      known.delete(url);
      onSettled(url, false);
      onReopened(url);
    };
    const reading =
      tasks.status === "loading" ||
      tasks.projects.some(({ url }) => (tasks.tasks[url]?.status ?? "loading") === "loading");
    for (const [url, day] of asked) {
      const view = tasks.views.find((task) => task.url === url);
      // One that repeats is open as well once it has moved on, but on another day.
      if (view?.state === "open" && known.get(url) === dueOf(view)) {
        known.delete(url);
        onReopened(url);
      } else if (!known.has(url) && view && (view.state !== "open" || dayOf(view) !== day)) {
        // Completing it now would close its next day, or write over what was done elsewhere.
        if (reading) continue;
        toast.info(
          view.state === "open"
            ? "That task was already done, or moved to another day."
            : "That task was already done.",
        );
        fail(url);
        onOutdated();
      } else if (!known.has(url) && view) {
        known.set(url, SAVING);
        void completeTask(view, tasks).then((plan) => {
          // Tasks has said what went wrong, and offers to try again.
          if (!plan) return fail(url);
          known.set(url, dueOf(view));
          onSettled(url, true);
        });
      } else if (!known.has(url) && (tasks.status === "error" || !reading)) {
        toast.error("Couldn't complete that task here. Open it in Tasks.");
        fail(url);
      }
    }
  }, [asked, tasks, onSettled, onReopened, onOutdated]);
  return null;
}

export default function TaskTicker({ session, ...props }: TickerProps & { session: PodSession }) {
  return (
    <TasksProvider session={session}>
      <Ticks {...props} />
    </TasksProvider>
  );
}
