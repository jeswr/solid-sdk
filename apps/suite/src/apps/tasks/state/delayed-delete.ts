// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
export const UNDO_WINDOW = 8000;
/** Rounds `settle` runs before it gives up on deletes that keep being scheduled. */
export const SETTLE_ROUNDS = 10;

/** The toast owns expiry (including pauses); Undo, dismiss and teardown settle exactly once. */
export class DelayedDeletes {
  private pending = new Map<string, { commit: () => unknown; restore: () => void }>();
  /** Committed writes not yet landed, including those `flush` started; each resolves its outcome. */
  private writing = new Set<Promise<boolean>>();
  /** Either the Undo window is open or a move to Trash still needs this page. */
  hasWork = () => this.pending.size > 0 || this.writing.size > 0;
  /**
   * `commit` returns the write's outcome, or a promise of it, which `settle` waits for. Only
   * `true` counts as deleted: a commit that fails, keeps the task or returns nothing does not.
   */
  schedule(url: string, hide: () => void, commit: () => unknown, restore: () => void) {
    if (this.pending.has(url)) return false;
    hide();
    this.pending.set(url, {
      commit,
      restore,
    });
    return true;
  }
  undo(url: string) {
    const entry = this.take(url);
    entry?.restore();
    return !!entry;
  }
  finish(url: string): Promise<void> {
    const entry = this.take(url);
    if (!entry) return Promise.resolve();
    const write = Promise.resolve(entry.commit()).then(
      (result) => result === true,
      () => false,
    );
    this.writing.add(write);
    void write.then(() => this.writing.delete(write));
    return write.then(() => {});
  }
  flush = () => {
    // A snapshot: a commit that schedules another delete must not extend this pass.
    for (const url of [...this.pending.keys()]) void this.finish(url);
  };
  /**
   * Commit every pending delete now and wait for every write in flight (before an account
   * switch), again for any delete scheduled meanwhile. Resolves false when any write it waited
   * for did not delete its task, or when deletes are still pending or writing after
   * `SETTLE_ROUNDS` rounds.
   */
  settle = async (): Promise<boolean> => {
    let deleted = true;
    for (let round = 0; ; round++) {
      if (!this.hasWork()) return deleted;
      if (round === SETTLE_ROUNDS) return false;
      this.flush();
      for (const outcome of await Promise.all(this.writing)) deleted &&= outcome;
    }
  };
  private take(url: string) {
    const entry = this.pending.get(url);
    if (entry) {
      this.pending.delete(url);
    }
    return entry;
  }
}
