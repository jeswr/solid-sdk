// AUTHORED-BY Claude Opus 5.6
/**
 * Opening an account's storage over a connection that may refuse, hang or be missing. A failure
 * is never final: it is tried again after a growing delay, and at once when the person comes
 * back to the window or the browser is back online.
 */

/** The longest one attempt to open a storage may take. */
export const OPEN_TIMEOUT_MS = 15_000;
export const REOPEN_BASE_MS = 5_000;
export const REOPEN_MAX_MS = 5 * 60_000;

/** The delay after this many failures in a row. */
export const reopenDelay = (failures: number) =>
  Math.min(REOPEN_BASE_MS * 2 ** (failures - 1), REOPEN_MAX_MS);

/** Run one attempt with a deadline, which also ends an attempt that ignores its signal. */
export async function openWithin<T>(
  open: (signal: AbortSignal) => Promise<T>,
  lifetime: AbortSignal,
): Promise<T> {
  const limit = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      const error = new Error("Your storage did not answer in time.");
      reject(error);
      limit.abort(error);
    }, OPEN_TIMEOUT_MS);
  });
  try {
    return await Promise.race([open(AbortSignal.any([lifetime, limit.signal])), expired]);
  } finally {
    clearTimeout(timer);
  }
}

/** Call back when the window regains focus or the browser is back online, until stopped. */
export function onReturn(callback: () => void): () => void {
  addEventListener("online", callback);
  addEventListener("focus", callback);
  return () => {
    removeEventListener("online", callback);
    removeEventListener("focus", callback);
  };
}

/**
 * Keep trying `open` until it succeeds once or `lifetime` ends. The result tries now, or joins
 * the attempt under way, and resolves when that attempt ends either way.
 */
export function keepOpening<T>(
  open: (signal: AbortSignal) => Promise<T>,
  opened: (value: T) => void,
  lifetime: AbortSignal,
): () => Promise<void> {
  let finished = false;
  let running: Promise<void> | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let failures = 0;
  const attempt = async () => {
    try {
      const value = await openWithin(open, lifetime);
      if (lifetime.aborted) return;
      stop();
      opened(value);
    } catch {
      if (lifetime.aborted) return;
      timer = setTimeout(() => void now(), reopenDelay(++failures));
    } finally {
      running = undefined;
    }
  };
  const now = () => {
    if (finished) return Promise.resolve();
    clearTimeout(timer);
    running ??= attempt();
    return running;
  };
  const forget = onReturn(() => void now());
  const stop = () => {
    finished = true;
    clearTimeout(timer);
    forget();
  };
  lifetime.addEventListener("abort", stop, { once: true });
  void now();
  return now;
}
