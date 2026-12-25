// AUTHORED-BY Claude Opus 5.6
/** This browser's copy of what was drawn on someone else's board and not sent yet. */
import { type BoardDrafts, isLarge } from "./drafts";
import type { Board } from "./repository";

/** The least time between copies of a large board, which take long enough to write to be felt. */
export const COPY_GAP = 1000;
export class SharedDraft {
  private board: Board | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private stored = true;
  private over = false;
  constructor(
    private readonly drafts: BoardDrafts | null,
    private readonly id: string,
  ) {}
  /** What an earlier visit could not send. */
  read(): Board | undefined {
    return this.drafts?.read().find(({ id }) => id === this.id);
  }
  /** The same, for a board that is about to be drawn on. */
  resume(): Board | undefined {
    this.over = false;
    return this.read();
  }
  /** What is not in the pod yet, if anything. */
  get unsent(): Board | null {
    return this.board;
  }
  /** Whether closing the page now would lose something. */
  get atRisk(): boolean {
    return this.board !== null && (this.timer !== undefined || !this.stored);
  }
  keep(board: Board, pending: boolean) {
    // The closing editor still tries its last edit, which is kept elsewhere by now.
    if (this.over) return;
    this.board = pending ? board : null;
    if (!pending) {
      clearTimeout(this.timer);
      this.timer = undefined;
      this.drafts?.remove(this.id);
    } else if (!isLarge(board.scene)) this.write();
    else this.timer ??= setTimeout(() => this.write(), COPY_GAP);
  }
  /** Gives up the copy, once it is kept some other way. */
  drop() {
    this.over = true;
    this.board = null;
    this.drafts?.remove(this.id);
  }
  /** Writes a copy that is still waiting its turn. */
  write() {
    clearTimeout(this.timer);
    this.timer = undefined;
    if (this.board) this.stored = this.drafts?.write(this.board) === true;
  }
}
