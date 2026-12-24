// AUTHORED-BY Claude Opus 5.6

/**
 * How many people or messages are saved at the same time. One, so that no more than one document
 * can land after somebody opens a folder to others in the middle of an import (README, "Why each
 * document is still checked twice"). Sixteen makes a large import several times faster on a
 * connection with ordinary delays, because almost all of the time goes on waiting, and lets up to
 * sixteen documents land in that moment, each found and removed by its own check.
 */
export const SIDE_BY_SIDE: number = 1;

/** Runs steps in the order they were asked for, each after the one before has settled. */
export function createTurns(): <T>(step: () => Promise<T>) => Promise<T> {
  let last: Promise<unknown> = Promise.resolve();
  return (step) => {
    const turn = last.then(step);
    last = turn.catch(() => {});
    return turn;
  };
}

/** Steps that name the same thing run in the order they were asked for; others don't wait. */
export function createKeyedTurns(): <T>(
  keys: Iterable<string>,
  step: () => Promise<T>,
) => Promise<T> {
  const last = new Map<string, Promise<unknown>>();
  return (keys, step) => {
    const mine = new Set(keys);
    const before = [...mine].flatMap((key) => last.get(key) ?? []);
    const turn = Promise.all(before).then(step);
    const settled = turn
      .catch(() => {})
      .then(() => {
        for (const key of mine) if (last.get(key) === settled) last.delete(key);
      });
    for (const key of mine) last.set(key, settled);
    return turn;
  };
}

export interface SideBySide {
  /**
   * Start `task` as soon as there is room, and resolve then: awaiting this keeps the caller from
   * reading ahead of what has been saved. Once a task has failed nothing more is started, and
   * this rejects with that failure when the tasks already running have settled.
   */
  start(task: () => Promise<void>, bytes?: number): Promise<void>;
  /** Wait for every task, and reject with the first failure. */
  finish(): Promise<void>;
}

/** At most `limit` tasks at a time, holding at most `maxBytes` between them (or one task). */
export function createSideBySide(
  limit: number = SIDE_BY_SIDE,
  maxBytes: number = 64 * 1024 * 1024,
): SideBySide {
  const running = new Set<Promise<void>>();
  let held = 0;
  let failure: { readonly error: unknown } | undefined;
  async function finish(): Promise<void> {
    while (running.size) await Promise.all(running);
    if (failure) throw failure.error;
  }
  return {
    finish,
    async start(task, bytes = 0) {
      while (!failure && running.size && (running.size >= limit || held + bytes > maxBytes))
        await Promise.race(running);
      if (failure) return finish();
      held += bytes;
      const run: Promise<void> = task()
        .catch((error: unknown) => {
          failure ??= { error };
        })
        .finally(() => {
          held -= bytes;
          running.delete(run);
        });
      running.add(run);
    },
  };
}
