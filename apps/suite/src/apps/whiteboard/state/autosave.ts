// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
import { checkEdited, dropDeleted, type Scene } from "@jeswr/excalidraw-scene";
import { mergeScenes } from "../lib/merge";
import { type Board, type BoardAccess, isConflict } from "../lib/repository";
import { isSameScene } from "./history";
export type SaveState = "saved" | "saving" | "pending" | "error" | "conflict";
const LONGEST_WAIT = 30_000;
/** A board is sent whole, so a large one waits for a longer pause: a second for each megabyte. */
const BYTES_PER_MS = 1000;
const LONGEST_PAUSE = 5000;
/** Drawing without a pause is still saved this often. */
const LONGEST_UNSENT = 20_000;
function pauseFor(scene: Scene): number {
  try {
    return Math.min(LONGEST_PAUSE, checkEdited(scene) / BYTES_PER_MS);
  } catch {
    return 0;
  }
}
/** Tries to bring in what others save before asking the person. */
const MERGES = 4;
/** What the pod had when this board was last read or saved, and what it has now. */
export interface Arrival {
  base: Scene;
  theirs: Scene;
}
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
  /** The drawing the pod held at `board.etag`, when that is known. */
  private base: Scene | null;
  /** What the save under way has sent. */
  private sending: Scene | null = null;
  /** The pod being asked for a newer version. */
  private looking: Promise<boolean> | null = null;
  private refreshing: Promise<boolean> | null = null;
  /** Whether someone else's changes have come in, with a save too, since `refresh` last said so. */
  private news = false;
  /** When the oldest edit not sent yet was made. */
  private since = 0;
  constructor(
    private repository: BoardAccess,
    board: Board,
    private changed: (status: SaveState, board: Board, error?: unknown) => void,
    private delay = 700,
    /**
     * Told when someone else's changes have come in, so the editor can show them. Without it, or
     * while it is not known what the board was before its unsaved work, a person is asked instead.
     */
    private arrived?: (arrival: Arrival) => void,
    /** Whether `board` is just as the pod has it. */
    clean = false,
  ) {
    this.board = board;
    this.base = clean ? board.scene : null;
  }
  /** A new board's address in the pod, once it has one, and the drawing it was made with. */
  adopt(board: Board, drawing: Scene | null = null) {
    if (this.board.descriptor) return;
    this.board = board;
    this.base = drawing;
  }
  /** The board as the pod last took it. */
  get saved(): Board {
    return this.board;
  }
  /** The drawing as the pod has it, when that is known. */
  get stored(): Scene | null {
    return this.base;
  }
  /** Whether there are edits the pod does not have. */
  get unsent(): boolean {
    return this.pending !== null || this.blocked;
  }
  update(scene: Scene) {
    if (this.finished) return;
    // An editor hands back what came from the pod, or is on its way there.
    const known = this.flight ? this.sending : this.base;
    if (!this.pending && !this.blocked && known && isSameScene(scene, known)) return;
    if (!this.pending) this.since = Date.now();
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
      this.failures
        ? Math.min(LONGEST_WAIT, this.delay * 2 ** this.failures)
        : Math.min(
            Math.max(this.delay, pauseFor(scene)),
            Math.max(0, this.since + LONGEST_UNSENT - Date.now()),
          ),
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
        const sent = await this.saveOver(scene, keepalive);
        this.base = sent;
        this.failures = 0;
        this.changed(this.pending ? "pending" : "saved", this.board);
      } catch (error) {
        // With whatever came in from others, which a second try must not undo.
        this.pending ??= this.sending as Scene;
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
  /** Saves, taking in first whatever someone else has saved meanwhile. Gives back what was sent. */
  private async saveOver(scene: Scene, keepalive: boolean): Promise<Scene> {
    let sent = dropDeleted(scene);
    for (let tries = 0; ; tries++)
      try {
        this.sending = sent;
        this.board = await this.repository.save(
          this.board,
          sent,
          keepalive,
          this.base ?? undefined,
        );
        return sent;
      } catch (error) {
        const base = this.base;
        if (!isConflict(error) || !base || !this.arrived || tries >= MERGES) throw error;
        const theirs = await this.repository.read(this.board.descriptor).catch(() => {
          // The person is asked, as they are when the board has been deleted.
          throw error;
        });
        sent = dropDeleted(mergeScenes(base, sent, theirs.scene));
        this.take(theirs, base);
      }
  }
  private take(theirs: Board, base: Scene) {
    this.board = { ...this.board, etag: theirs.etag, blob: theirs.blob };
    this.base = theirs.scene;
    this.news = true;
    if (this.pending) this.pending = mergeScenes(base, this.pending, theirs.scene);
    this.repository.replaced?.(this.board, base, theirs.scene);
    this.arrived?.({ base, theirs: theirs.scene });
  }
  /**
   * Shows what someone else has saved since, when nothing here is waiting to be sent. Says whether
   * anything of theirs has come in since the last time, also while saving.
   */
  async refresh(): Promise<boolean> {
    // Whoever asked first is told what went wrong.
    if (this.refreshing) return this.refreshing.catch(() => false);
    this.refreshing = this.hear();
    try {
      return await this.refreshing;
    } finally {
      this.refreshing = null;
    }
  }
  private async hear(): Promise<boolean> {
    if (this.looking) await this.looking.catch(() => {});
    else await this.ask();
    const news = this.news;
    this.news = false;
    return news;
  }
  /**
   * Whether the board here is the one that the pod has now, once anything newer has come in. It is
   * not while something waits to be saved.
   */
  async confirm(): Promise<boolean> {
    // A look already under way may have had its answer before this was asked.
    await this.looking?.catch(() => {});
    return this.ask();
  }
  private async ask(): Promise<boolean> {
    this.looking = this.look();
    try {
      return await this.looking;
    } finally {
      this.looking = null;
    }
  }
  private async look(): Promise<boolean> {
    const { base } = this;
    if (!base || !this.arrived || this.pending || this.flight || this.finished || this.blocked)
      return false;
    const { etag, descriptor } = this.board;
    if ((await this.repository.version?.(this.board)) === etag) return etag !== null;
    const theirs = await this.repository.read(descriptor);
    // Saved or edited here in the meantime: the next save finds the other version.
    if (this.pending || this.flight || this.finished || this.board.etag !== etag) return false;
    if (theirs.etag === etag) return true;
    this.take(theirs, base);
    this.changed("saved", { ...this.board, scene: theirs.scene });
    return true;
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
