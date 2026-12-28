// AUTHORED-BY Claude Opus 5.6
import { useSyncExternalStore } from "react";
import type { TasksCache } from "../../src/apps/tasks/state/tasks-cache";

/** Both ways into the Tasks context, over a test's own cache and the actions it needs. */
export const tasksContext = (actions: () => { cache: TasksCache }) => ({
  useTasks: () => {
    const { cache } = actions();
    return { ...useSyncExternalStore(cache.subscribe, cache.getSnapshot), ...actions() };
  },
  useTasksNow: () => () => ({ ...actions().cache.getSnapshot(), ...actions() }),
});
