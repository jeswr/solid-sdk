// AUTHORED-BY Claude Opus 5.6

/** Runs `task` one at a time. Calls that come during a run lead to one more run after it. */
export function oneAtATime(task: () => unknown): () => Promise<void> {
  let running = false;
  let again = false;
  return async () => {
    again = true;
    if (running) return;
    running = true;
    try {
      while (again) {
        again = false;
        await task();
      }
    } finally {
      running = false;
    }
  };
}
