// AUTHORED-BY Claude Opus 5.6
import { vi } from "vitest";

/**
 * A wait for the record that never succeeds, under a controlled timer. `begin` belongs in the
 * write that fails. `waiting` then says after each step whether the wait still goes on.
 */
export function controlledWait(...steps: readonly number[]) {
  const waiting: number[] = [];
  return {
    waiting,
    begin: () => {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    },
    recover: async () => {
      for (const ms of steps) {
        vi.advanceTimersByTime(ms);
        waiting.push(vi.getTimerCount());
      }
      await new Promise<void>(() => {});
    },
  };
}
