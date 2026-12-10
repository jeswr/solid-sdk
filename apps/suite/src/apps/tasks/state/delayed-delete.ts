// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
export const UNDO_WINDOW = 8000;
const ignore = () => {};
/** Rounds `settle` runs before it gives up on deletes that keep being scheduled. */
export const SETTLE_ROUNDS = 10;

/** The toast owns expiry (including pauses); Undo, dismiss and teardown settle exactly once. */
export class DelayedDeletes {
  private pending = new Map<string, { commit: () => unknown; restore: () => void }>();
  /** Committed writes not yet landed, including those `flush` started. */
  private writing = new Set<Promise<void>>();
  /** `commit` may return the write's promise, which `settle` waits for. */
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
    const write = Promise.resolve(entry.commit()).then(ignore, ignore);
    this.writing.add(write);
    void write.then(() => this.writing.delete(write));
    return write;
  }
  flush = () => {
    // A snapshot: a commit that schedules another delete must not extend this pass.
    for (const url of [...this.pending.keys()]) void this.finish(url);
  };
  /**
   * Commit every pending delete now and wait for every write in flight (before an account
   * switch), again for any delete scheduled meanwhile. Resolves false when deletes are still
   * pending or writing after `SETTLE_ROUNDS` rounds.
   */
  settle = async (): Promise<boolean> => {
    for (let round = 0; ; round++) {
      if (!this.pending.size && !this.writing.size) return true;
      if (round === SETTLE_ROUNDS) return false;
      this.flush();
      await Promise.all(this.writing);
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
