// AUTHORED-BY Claude Opus 5.6
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { warnBeforeLeaving } from "@/shell/lib/leave-warning";
import type { TodayLists } from "./today";

type Task = Pick<TodayLists["tasks"][number], "url" | "day">;

/**
 * The tasks ticked on Home. A tick shows at once and stays until the task leaves the list, which
 * happens when the pod has been read again. One that repeats comes back on its next day, unticked.
 */
export function useTickedTasks(tasks: readonly Task[]) {
  const [ticked, setTicked] = useState<ReadonlyMap<string, string>>(new Map());
  const saving = useRef(new Map<string, (saved: boolean) => void>());
  const waiting = useRef(new Map<string, Promise<boolean>>());
  useEffect(() => {
    setTicked((before) => {
      const kept = [...before].filter(
        ([url, day]) =>
          saving.current.has(url) || tasks.some((task) => task.url === url && task.day === day),
      );
      return kept.length === before.size ? before : new Map(kept);
    });
  }, [tasks]);
  // Tasks' code may still be loading when the person moves on: the move waits for the save.
  useEffect(
    () =>
      warnBeforeLeaving(() => waiting.current.size > 0, {
        save: () => Promise.all(waiting.current.values()).then((results) => results.every(Boolean)),
      }),
    [],
  );
  const tick = useCallback(({ url, day }: Task) => {
    if (waiting.current.has(url)) return;
    waiting.current.set(url, new Promise((resolve) => saving.current.set(url, resolve)));
    setTicked((before) => new Map(before).set(url, day));
  }, []);
  const settled = useCallback((url: string, saved: boolean) => {
    saving.current.get(url)?.(saved);
    saving.current.delete(url);
    waiting.current.delete(url);
  }, []);
  const reopened = useCallback((url: string) => {
    setTicked((before) => {
      const after = new Map(before);
      after.delete(url);
      return after;
    });
  }, []);
  const asked = useMemo(() => [...ticked.keys()], [ticked]);
  return { ticked, asked, tick, settled, reopened };
}
