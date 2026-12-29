// AUTHORED-BY Claude Opus 5.5
import { useCallback, useEffect, useState } from "react";
import { mapConcurrent } from "@/lib/parallel";
import { encodeRef } from "@/lib/refs";
import type { PodSession } from "@/lib/session/pod-session";
import { useConnectionState } from "@/shell/sync/connection-state";
import { isIssuesProject } from "../../tasks/lib/issues/model";
import type { StoredProject, StoredTask } from "../../tasks/lib/model/store";
import { TaskStore } from "../../tasks/lib/model/store";
import type { CalendarDate } from "../lib/model";
import { useCalendarState } from "./calendar-context";
import type { DueTask } from "./due-task";
import { unreachable } from "./offline-cache";
import { useStoredSetting } from "./stored-setting";
import { dateKey, localDate } from "./view";

export type { DueTask } from "./due-task";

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

/**
 * The Tasks store, read-only. Archived projects and Issues trackers are left out: their tasks
 * belong to the Issues view or are put away, not on the calendar.
 */
export function dueTaskSource(
  session: Pick<PodSession, "storageUrl" | "webId" | "fetch">,
): DueTaskSource {
  const store = new TaskStore({
    storage: session.storageUrl,
    webId: session.webId,
    fetch: session.fetch,
  });
  return {
    listProjects: async (onError) =>
      (await store.listProjects(onError)).filter(
        (project) => !project.tracker.archivedAt && !isIssuesProject(project),
      ),
    listTasks: (stateStore) => store.listTasks(stateStore),
  };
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

/** Every open task with a due date, sorted by due time, then title. Projects load four at a time. */
export async function loadDueTasks(source: DueTaskSource): Promise<DueTasks> {
  let incomplete = false;
  const projects = await source.listProjects(() => {
    incomplete = true;
  });
  const lists = await mapConcurrent(
    projects,
    async (project) => {
      const stateStore = project.tracker.stateStore;
      if (!stateStore) return [];
      let items: StoredTask[];
      try {
        items = await source.listTasks(stateStore);
      } catch {
        incomplete = true;
        return [];
      }
      const tasks: DueTask[] = [];
      for (const item of items) {
        try {
          const due = readDue(item);
          if (due === undefined) continue;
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
      return tasks;
    },
    4,
  );
  const time = (due: CalendarDate) => +(typeof due === "string" ? localDate(due) : due);
  const tasks = lists.flat();
  tasks.sort((a, b) => time(a.due) - time(b.due) || a.title.localeCompare(b.title));
  return { tasks, incomplete };
}

/** The tasks due on a civil day in [from, to). */
export function dueTasksIn(loaded: DueTasks, from: string, to: string): DueTasks {
  return {
    ...loaded,
    tasks: loaded.tasks.filter((task) => dateKey(task.due) >= from && dateKey(task.due) < to),
  };
}

interface Load {
  revision: number;
  promise: Promise<DueTasks>;
  /** Nothing was missing, so the same revision need not be read again. */
  whole?: boolean;
  /** What the load before this one found, shown while the pod can't be reached. */
  last?: DueTasks | undefined;
}
const loads = new WeakMap<PodSession, Load>();
/**
 * One load per session and pod revision, shared by every range and view: moving between
 * weeks or views filters in memory instead of re-reading every task. A failed load is
 * dropped so the next render retries, and leaves the tasks already on screen in place.
 */
export function sessionDueTasks(
  session: PodSession,
  revision: number,
  source: (session: PodSession) => DueTaskSource,
): Promise<DueTasks> {
  const cached = loads.get(session);
  if (cached?.revision === revision) return cached.promise;
  const last = cached?.last;
  const promise = loadDueTasks(source(session)).catch((error) => {
    if (last && unreachable(error)) {
      if (loads.get(session) === load) loads.set(session, { ...load, revision: Number.NaN });
      return last;
    }
    throw error;
  });
  const load: Load = { revision, promise, last };
  loads.set(session, load);
  promise.then(
    (result) => {
      load.last = result;
      load.whole = !result.incomplete;
    },
    () => {
      if (loads.get(session) === load) loads.delete(session);
    },
  );
  return promise;
}
/** Reads again what couldn't be read, or not all of it; a load that is whole or running stays. */
export function retryDueTasks(session: PodSession): void {
  const load = loads.get(session);
  if (load?.whole === false) loads.set(session, { ...load, revision: Number.NaN });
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

/** Open dated tasks in the visible range; reloads only when the pod changes. */
export function useDueTasks(
  from: string,
  to: string,
  source: (session: PodSession) => DueTaskSource = dueTaskSource,
): DueTasksState & { retry: () => void } {
  const { session, revision } = useCalendarState();
  const connection = useConnectionState();
  const [attempt, setAttempt] = useState(0);
  const [show] = useShowTasks();
  const [state, setState] = useState<DueTasksState>({ status: "loading" });
  const retry = useCallback(() => {
    retryDueTasks(session);
    setAttempt((count) => count + 1);
  }, [session]);
  useEffect(() => {
    if (connection === "online") retry();
  }, [connection, retry]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: revision and attempt request a reload
  useEffect(() => {
    if (!show) {
      setState({ status: "off" });
      return;
    }
    let live = true;
    setState((current) => (current.status === "ready" ? current : { status: "loading" }));
    sessionDueTasks(session, revision, source).then(
      (result) => live && setState({ status: "ready", ...dueTasksIn(result, from, to) }),
      () => live && setState({ status: "error" }),
    );
    return () => {
      live = false;
    };
  }, [session, from, to, show, revision, attempt]);
  return { ...state, retry };
}
