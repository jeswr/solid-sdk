// AUTHORED-BY Claude Opus 5.6
/** Nobody can tell whether a workout was deleted: its answer was lost, and so was the check. */
export class UnansweredDeleteError extends Error {
  constructor(
    /** Puts the workout back if it did go. */
    readonly restore: () => Promise<void>,
    readonly cause: unknown,
  ) {
    super("Couldn't tell whether the workout was deleted.");
  }
}
