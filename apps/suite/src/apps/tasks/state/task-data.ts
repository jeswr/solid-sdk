// AUTHORED-BY Claude Opus 5.6
"use client";
import { useRef, useSyncExternalStore } from "react";
import { useDateRefresh } from "@/lib/use-date-format";
import type { TasksSnapshot } from "./tasks-cache";
import { useTasksNow } from "./tasks-context";

/** The same value, or a plain object or list whose own entries are all the same. */
export function sameData(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== "object" || typeof b !== "object" || !a || !b) return false;
  const keys = Object.keys(a);
  return (
    keys.length === Object.keys(b).length &&
    keys.every((key) =>
      Object.is((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key]),
    )
  );
}

/**
 * What one row or card shows of the tasks. `useTasks` draws its component again at every change
 * to any task, which for a hundred rows holds the page still for half a second; this draws it
 * again only when what `select` returns is different.
 */
export function useTaskData<T>(select: (tasks: TasksSnapshot) => T): T {
  useDateRefresh();
  const { cache } = useTasksNow()();
  const last = useRef<{ data: T } | undefined>(undefined);
  const read = () => {
    const data = select(cache.getSnapshot());
    if (!last.current || !sameData(last.current.data, data)) last.current = { data };
    return last.current.data;
  };
  return useSyncExternalStore(cache.subscribe, read, read);
}
