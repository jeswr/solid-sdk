// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
export const UNDO_WINDOW = 8000;
const ignore = () => {};

/** The toast owns expiry (including pauses); Undo, dismiss and teardown settle exactly once. */
export class DelayedDeletes {
  private pending = new Map<string, { commit: () => unknown; restore: () => void }>();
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
    return entry ? Promise.resolve(entry.commit()).then(ignore, ignore) : Promise.resolve();
  }
  flush = () => {
    for (const url of this.pending.keys()) void this.finish(url);
  };
  /** Commit every pending delete now and wait for their writes (before an account switch). */
  settle = async (): Promise<void> => {
    await Promise.all([...this.pending.keys()].map((url) => this.finish(url)));
  };
  private take(url: string) {
    const entry = this.pending.get(url);
    if (entry) {
      this.pending.delete(url);
    }
    return entry;
  }
}
