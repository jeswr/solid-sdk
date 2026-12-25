// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Claude Opus 5.5
import type { CollabMode } from "../../editor/collaboration";

/**
 * DOC-06 §6.1, the "neither capability" row: others' changes are merged by polling. `useDocument`
 * also watches the update log, which tells of a change within seconds; this full merge is the net
 * under it.
 */
export const POLL_MERGE_INTERVAL = 30_000;

/** What a person should expect when somebody else edits the same document. */
export function collabHint(mode: CollabMode): string {
  switch (mode) {
    case "live":
      return "People you share with can edit at the same time.";
    case "reconnecting":
      return "Live editing was interrupted. Your changes are still being saved.";
    default:
      return "Other people's changes appear within a few seconds.";
  }
}

export interface PollMergeOptions {
  interval?: number;
  /** Polling pauses while the page is hidden or the device is offline. */
  visible: () => boolean;
  online: () => boolean;
  /** Called every interval on its own timer, whether or not a merge ran or settled. */
  tick?: () => void;
  /** A run still pending after this long (default twice the interval) stops holding the loop. */
  timeout?: number;
  /** Subscribes to "the page became visible"; returns its unsubscribe. */
  onVisible: (listener: () => void) => () => void;
}

/**
 * Runs `sync` every interval while the page is visible and online. The next
 * cycle is scheduled only after the previous one settles or times out, so the
 * loop never overlaps its own runs, and a run that never settles cannot stop
 * polling. `tick` keeps its own timer, so status refreshes outlive a stalled run.
 * Returning to a tab whose last cycle was skipped merges at once.
 * The returned function stops the loop; an in-flight run is not rescheduled.
 */
export function startPollMerge(sync: () => unknown, options: PollMergeOptions): () => void {
  const interval = options.interval ?? POLL_MERGE_INTERVAL;
  const limit = options.timeout ?? interval * 2;
  let stopped = false;
  let running = false;
  let skipped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const schedule = () => {
    if (!stopped) timer = setTimeout(() => void cycle(), interval);
  };
  const cycle = async () => {
    clearTimeout(timer);
    if (!options.visible() || !options.online()) {
      skipped = true;
      schedule();
      return;
    }
    skipped = false;
    running = true;
    let expiry: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        Promise.resolve().then(sync),
        new Promise<void>((resolve) => {
          expiry = setTimeout(resolve, limit);
        }),
      ]);
    } catch {
      // The persistence layer reports its own failures; the loop only keeps time.
    } finally {
      clearTimeout(expiry);
      running = false;
      schedule();
    }
  };
  const ticker = options.tick ? setInterval(options.tick, interval) : undefined;
  const unsubscribe = options.onVisible(() => {
    if (!stopped && !running && skipped) void cycle();
  });
  schedule();
  return () => {
    stopped = true;
    clearTimeout(timer);
    clearInterval(ticker);
    unsubscribe();
  };
}
