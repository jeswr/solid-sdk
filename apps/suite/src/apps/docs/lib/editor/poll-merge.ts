// AUTHORED-BY Claude Fable 5.2

/** DOC-06 §6.1, the "neither capability" row: others' changes are merged by polling. */
export const POLL_MERGE_INTERVAL = 30_000;
export const COLLAB_CHIP_TEXT = "Editing alone — changes merge when others reconnect";
export const COLLAB_CHIP_HINT =
  "Live co-editing isn't available on this storage. Other people's changes are merged in about every 30 seconds.";

export interface PollMergeOptions {
  interval?: number;
  /** Polling pauses while the page is hidden or the device is offline. */
  visible: () => boolean;
  online: () => boolean;
  /** Called every cycle, whether or not a merge ran. */
  tick?: () => void;
  /** Subscribes to "the page became visible"; returns its unsubscribe. */
  onVisible: (listener: () => void) => () => void;
}

/**
 * Runs `sync` every interval while the page is visible and online. The next
 * cycle is scheduled only after the previous one settles, so runs never
 * overlap. Returning to a tab whose last cycle was skipped merges at once.
 * The returned function stops the loop; an in-flight run is not rescheduled.
 */
export function startPollMerge(sync: () => unknown, options: PollMergeOptions): () => void {
  const interval = options.interval ?? POLL_MERGE_INTERVAL;
  let stopped = false;
  let running = false;
  let skipped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const schedule = () => {
    if (!stopped) timer = setTimeout(() => void cycle(), interval);
  };
  const cycle = async () => {
    clearTimeout(timer);
    options.tick?.();
    if (!options.visible() || !options.online()) {
      skipped = true;
      schedule();
      return;
    }
    skipped = false;
    running = true;
    try {
      await sync();
    } catch {
      // The persistence layer reports its own failures; the loop only keeps time.
    } finally {
      running = false;
      schedule();
    }
  };
  const unsubscribe = options.onVisible(() => {
    if (!stopped && !running && skipped) void cycle();
  });
  schedule();
  return () => {
    stopped = true;
    clearTimeout(timer);
    unsubscribe();
  };
}
