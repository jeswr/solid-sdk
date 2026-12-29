// AUTHORED-BY Claude Opus 5.5
/** How long a sharing write (a person, general access, a group or an extra action) may take. */
export const SAVE_WRITE_TIMEOUT_MS = 30_000;
/** How long the read that confirms a write may take. */
export const SAVE_RELOAD_TIMEOUT_MS = 15_000;

/** A sharing write or reload the dialog stopped waiting for: its outcome is unknown. */
export class ShareTimeoutError extends Error {
  constructor(what: string) {
    super(`${what} timed out`);
    this.name = "ShareTimeoutError";
  }
}

/**
 * Run `task` with an abort signal and stop waiting for it after `ms`: on timeout the signal is
 * aborted and the promise rejects with a ShareTimeoutError, even when the task ignores the
 * signal. Aborting `cancel` (the dialog closed) aborts the task's signal too, but the promise
 * still waits for the task to settle or time out, so a caller's hold lasts until then.
 */
export async function bounded<T>(
  task: (signal: AbortSignal) => Promise<T>,
  ms: number,
  what: string,
  cancel?: AbortSignal,
): Promise<T> {
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (cancel?.aborted) abort();
  else cancel?.addEventListener("abort", abort, { once: true });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      abort();
      reject(new ShareTimeoutError(what));
    }, ms);
  });
  try {
    return await Promise.race([task(controller.signal), timeout]);
  } finally {
    clearTimeout(timer);
    cancel?.removeEventListener("abort", abort);
  }
}
