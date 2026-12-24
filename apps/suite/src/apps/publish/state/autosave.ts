// AUTHORED-BY Claude Opus 5.6
/** Saves writing a moment after it pauses, one save at a time, and never drops the last words. */
export type SaveState = "saved" | "unsaved" | "saving" | "failed";

export interface Autosave<T> {
  change(value: T): void;
  /** Save now if anything is waiting. True once everything is saved. */
  flush(): Promise<boolean>;
  /** Stop reporting; whatever is waiting is still sent, and this settles once it has been. */
  dispose(): Promise<boolean>;
  /** Forget what is waiting, because something else has just saved or dropped it. */
  settle(): void;
}
export function createAutosave<T>(
  save: (value: T) => Promise<boolean>,
  report: (state: SaveState) => void,
  /** Pause to wait for, and the longest that steady typing may go unsaved. */
  { pause = 1200, longest = 8000 } = {},
): Autosave<T> {
  let waiting: { value: T } | undefined;
  let running: Promise<boolean> | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let since = 0;
  let urgent = false;
  let disposed = false;
  const tell = (state: SaveState) => {
    if (!disposed) report(state);
  };
  async function run(): Promise<boolean> {
    while (waiting) {
      const sent = waiting;
      since = 0;
      tell("saving");
      if (!(await save(sent.value))) {
        tell("failed");
        return false;
      }
      if (waiting === sent) waiting = undefined;
      else if (waiting && !urgent && timer !== undefined) {
        // More was written meanwhile, and its own pause is already being waited for.
        tell("unsaved");
        return false;
      }
    }
    tell("saved");
    return true;
  }
  function start(): Promise<boolean> {
    clearTimeout(timer);
    timer = undefined;
    running ??= run().finally(() => {
      running = undefined;
      urgent = false;
    });
    return running;
  }
  function flush(): Promise<boolean> {
    if (!waiting && !running) return Promise.resolve(true);
    urgent = true;
    return start();
  }
  return {
    change(value) {
      waiting = { value };
      if (!running) tell("unsaved");
      since ||= Date.now();
      clearTimeout(timer);
      timer = setTimeout(start, Math.max(0, Math.min(pause, since + longest - Date.now())));
    },
    flush,
    dispose() {
      disposed = true;
      return flush();
    },
    settle() {
      clearTimeout(timer);
      timer = undefined;
      waiting = undefined;
      since = 0;
      tell("saved");
    },
  };
}
