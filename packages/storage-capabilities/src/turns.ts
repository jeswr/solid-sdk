// AUTHORED-BY Claude Opus 5.6
import type { DescriptionCache } from "./types.js";

/** A caller whose request hangs keeps nobody else waiting for longer than this, for each answer. */
const PATIENCE_MS = 2_000;
const running = new WeakMap<DescriptionCache, Map<string, Promise<unknown>>>();

/** Resolves once `work` has ended, whichever way, or there is a reason not to wait for it. */
function ended(work: Promise<unknown>, signal: AbortSignal | undefined): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", done);
      resolve();
    };
    const timer = setTimeout(done, PATIENCE_MS);
    if (signal?.aborted) done();
    signal?.addEventListener("abort", done);
    work.then(done, done);
  });
}

/**
 * Run `work` once the same work on the same cache, if any is under way, has ended: it then finds
 * that answer in the cache instead of asking the server the same questions at the same time.
 * Callers share nothing else. Each keeps its own transport and signal, and after a failure each
 * asks for itself.
 */
export async function inTurn<T>(
  cache: DescriptionCache,
  key: string,
  signal: AbortSignal | undefined,
  work: () => Promise<T>,
): Promise<T> {
  let turns = running.get(cache);
  if (!turns) {
    turns = new Map();
    running.set(cache, turns);
  }
  const before = turns.get(key);
  if (before) await ended(before, signal);
  const mine = work();
  turns.set(key, mine);
  try {
    return await mine;
  } finally {
    if (turns.get(key) === mine) turns.delete(key);
  }
}
