// AUTHORED-BY Claude Opus 5.5
import { useEffect, useState } from "react";
import { encodeRef } from "@/lib/refs";
import type { PodSession } from "@/lib/session/pod-session";
import type { StoredProject, StoredTask } from "../../tasks/lib/model/store";
import { TaskStore } from "../../tasks/lib/model/store";
import type { CalendarDate } from "../lib/model";
import { useCalendarState } from "./calendar-context";
import { useStoredSetting } from "./stored-setting";
import { dateKey, localDate } from "./view";

/** An open task with a due date, shown read-only on the calendar. */
export interface DueTask {
  url: string;
  title: string;
  projectTitle: string;
  /** "YYYY-MM-DD" for an all-day due date, otherwise the due instant. */
  due: CalendarDate;
  href: string;
}
/** The read side of the Tasks store that the calendar needs. */
export interface DueTaskSource {
  listProjects(onError: (url: string, error: unknown) => void): Promise<StoredProject[]>;
  listTasks(stateStore: string): Promise<StoredTask[]>;
}
export interface DueTasks {
  tasks: DueTask[];
  /** Some projects or tasks could not be read, so the lane may be incomplete. */
  incomplete: boolean;
}

export function dueTaskSource(session: Pick<PodSession, "storageUrl" | "webId" | "fetch">) {
  return new TaskStore({ storage: session.storageUrl, webId: session.webId, fetch: session.fetch });
}

export function taskHref(projectUrl: string, taskUrl: string): string {
  return `/tasks/p/${encodeRef(projectUrl)}?task=${encodeRef(taskUrl)}`;
}

function readDue(stored: StoredTask): CalendarDate | undefined {
  const { task } = stored;
  if (!task.isOpen) return undefined;
  const due = task.dueDate;
  if (!due || Number.isNaN(+due)) return undefined;
  return task.allDay ?? due;
}

/** Open tasks due on a civil day in [from, to), sorted by due time, then title. */
export async function loadDueTasks(
  source: DueTaskSource,
  from: string,
  to: string,
): Promise<DueTasks> {
  let incomplete = false;
  const tasks: DueTask[] = [];
  const projects = await source.listProjects(() => {
    incomplete = true;
  });
  for (const project of projects) {
    const stateStore = project.tracker.stateStore;
    if (!stateStore) continue;
    let items: StoredTask[];
    try {
      items = await source.listTasks(stateStore);
    } catch {
      incomplete = true;
      continue;
    }
    for (const item of items) {
      try {
        const due = readDue(item);
        if (due === undefined) continue;
        const day = dateKey(due);
        if (day < from || day >= to) continue;
        tasks.push({
          url: item.url,
          title: item.task.title ?? "Untitled task",
          projectTitle: project.tracker.title ?? "Tasks",
          due,
          href: taskHref(project.url, item.url),
        });
      } catch {
        // A malformed due marker or address: leave the task out and say the lane is partial.
        incomplete = true;
      }
    }
  }
  const time = (due: CalendarDate) => +(typeof due === "string" ? localDate(due) : due);
  tasks.sort((a, b) => time(a.due) - time(b.due) || a.title.localeCompare(b.title));
  return { tasks, incomplete };
}

export function dueTasksOn(tasks: readonly DueTask[], day: string): DueTask[] {
  return tasks.filter((task) => dateKey(task.due) === day);
}

export function showTasksKey(webId: string): string {
  return `suite:calendar:show-tasks:${webId}`;
}
const parseShowTasks = (raw: string | null) => (raw === "off" ? "off" : "on");

/** Whether the read-only tasks lane is shown (on by default), per account and device. */
export function useShowTasks(): [boolean, (show: boolean) => void] {
  const { session } = useCalendarState();
  const [value, set] = useStoredSetting(showTasksKey(session.webId), parseShowTasks);
  return [value === "on", (show) => set(show ? "on" : "off")];
}

export type DueTasksState =
  | { status: "off" | "loading" | "error" }
  | ({ status: "ready" } & DueTasks);

/** Open dated tasks in the visible range; reloads when the pod changes. */
export function useDueTasks(
  from: string,
  to: string,
  source: (session: PodSession) => DueTaskSource = dueTaskSource,
): DueTasksState {
  const { session, revision } = useCalendarState();
  const [show] = useShowTasks();
  const [state, setState] = useState<DueTasksState>({ status: "loading" });
  // biome-ignore lint/correctness/useExhaustiveDependencies: revision requests a reload
  useEffect(() => {
    if (!show) {
      setState({ status: "off" });
      return;
    }
    let live = true;
    setState((current) => (current.status === "ready" ? current : { status: "loading" }));
    loadDueTasks(source(session), from, to).then(
      (result) => live && setState({ status: "ready", ...result }),
      () => live && setState({ status: "error" }),
    );
    return () => {
      live = false;
    };
  }, [session, from, to, show, revision]);
  return state;
}
