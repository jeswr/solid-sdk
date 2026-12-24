// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
import { dropDeleted, type Scene } from "@jeswr/excalidraw-scene";
import { type Board, type BoardAccess, isConflict } from "../lib/repository";
export type SaveState = "saved" | "saving" | "pending" | "error" | "conflict";
const LONGEST_WAIT = 30_000;
/** One writer per opened board. New edits never borrow an ETag from another writer. */
export class BoardAutosave {
  private board: Board;
  private pending: Scene | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private flight: Promise<void> | null = null;
  /** Another version is in the pod, so nothing is sent until the person chooses. */
  private blocked = false;
  /** Saves that failed in a row. */
  private failures = 0;
  private finished = false;
  constructor(
    private repository: BoardAccess,
    board: Board,
    private changed: (status: SaveState, board: Board, error?: unknown) => void,
    private delay = 700,
  ) {
    this.board = board;
  }
  /** A new board's address in the pod, once it has one. */
  adopt(board: Board) {
    if (!this.board.descriptor) this.board = board;
  }
  update(scene: Scene) {
    if (this.finished) return;
    this.pending = scene;
    this.changed("pending", { ...this.board, scene });
    if (this.blocked) return;
    // After a failure the wait grows, and more edits don't put it off.
    if (this.failures && this.timer !== undefined) return;
    this.stopWaiting();
    this.timer = setTimeout(
      () => {
        void this.flush();
      },
      Math.min(LONGEST_WAIT, this.delay * 2 ** this.failures),
    );
  }
  private stopWaiting() {
    clearTimeout(this.timer);
    this.timer = undefined;
  }
  async flush(keepalive = true): Promise<void> {
    this.stopWaiting();
    if (this.flight) {
      // The flight's owner drains newer edits after it; settle with that whole chain.
      while (this.flight) await this.flight;
      return;
    }
    if (!this.pending || this.blocked) return;
    const scene = this.pending;
    this.pending = null;
    this.changed("saving", { ...this.board, scene });
    this.flight = (async () => {
      try {
        this.board = await this.repository.save(this.board, dropDeleted(scene), keepalive);
        this.failures = 0;
        this.changed(this.pending ? "pending" : "saved", this.board);
      } catch (error) {
        this.pending ??= scene;
        this.failures++;
        if (isConflict(error)) this.blocked = true;
        this.changed(
          isConflict(error) ? "conflict" : "error",
          { ...this.board, scene: this.pending },
          error,
        );
      }
    })();
    await this.flight;
    this.flight = null;
    if (this.pending && !this.failures) await this.flush(keepalive);
  }
  /** Deletion needs only the in-flight result. Unsent edits no longer need saving. */
  async finish(): Promise<Board> {
    this.stopWaiting();
    this.finished = true;
    this.blocked = true;
    this.pending = null;
    if (this.flight) await this.flight;
    this.pending = null;
    return this.board;
  }
  retry() {
    if (this.finished) return Promise.resolve();
    this.blocked = false;
    return this.flush();
  }
  dispose() {
    return this.flush(true);
  }
}
