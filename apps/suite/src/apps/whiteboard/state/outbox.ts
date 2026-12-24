// AUTHORED-BY Claude Opus 5.6
import type { Scene } from "@jeswr/excalidraw-scene";
import { StorageError } from "@jeswr/storage-client";
import { hear, heardOf, type Remark } from "../lib/comments";
import type { BoardRemarks, Waiting } from "../lib/remarks";

/** A folder that isn't there is looked for again after this many looks. */
const PATIENCE = 20;
/**
 * The comments that go through the folder beside a board: brings in what others left there, and
 * sends what this person says until the pod has taken it.
 */
export class RemarkPost {
  private readonly waiting = new Map<string, Remark>();
  private readonly sending = new Map<string, Promise<void>>();
  private absent = 0;
  private busy = false;
  constructor(
    private readonly remarks: Pick<BoardRemarks, "list" | "post" | "clear" | "useless">,
    private readonly told: {
      /** Comments in the folder that the board doesn't have. */
      found: (waiting: Waiting) => void;
      /** The first time that a comment could not be sent. It is tried again at each look. */
      late: () => void;
      /** This person may no longer comment. */
      refused: (remark: Remark) => void;
    },
    private readonly board: {
      /** The board as it is shown. */
      now: () => Scene;
      /** Whether that is what the pod has: an older copy can't tell what has been deleted. */
      current: () => Promise<boolean>;
      /** For the board's owner: the board as the pod has it, to clear away what is in it. */
      stored?: (() => Scene | null) | undefined;
    },
  ) {}
  /** Whether something said here has not reached the pod. */
  get unsent(): boolean {
    return this.waiting.size > 0;
  }
  send(remark: Remark): Promise<void> {
    // An answer goes after what it answers, or it would seem to be to a deleted comment.
    const after = this.held(remark);
    this.waiting.set(remark.message.id, remark);
    return after ? Promise.resolve() : this.deliver(remark, true);
  }
  /** Sends what is waiting, before the board is left. Says whether the pod has it all. */
  async settle(): Promise<boolean> {
    for (const remark of [...this.waiting.values()])
      if (!this.held(remark)) await this.deliver(remark);
    return !this.unsent;
  }
  /** Whether something said earlier in the same conversation has not been sent. */
  private held({ place, message }: Remark): boolean {
    for (const other of this.waiting.values()) {
      if (other.message.id === message.id) return false;
      if (other.place.id === place.id) return true;
    }
    return false;
  }
  private deliver(remark: Remark, first = false): Promise<void> {
    const { id } = remark.message;
    let sending = this.sending.get(id);
    if (!sending) {
      sending = this.attempt(remark, first).finally(() => this.sending.delete(id));
      this.sending.set(id, sending);
    }
    return sending;
  }
  private async attempt(remark: Remark, first: boolean): Promise<void> {
    const { id } = remark.message;
    try {
      await this.remarks.post(remark);
      this.waiting.delete(id);
    } catch (error) {
      if (error instanceof StorageError && ["forbidden", "not-found"].includes(error.code)) {
        this.waiting.delete(id);
        this.told.refused(remark);
      } else if (first) this.told.late();
    }
  }
  async look(): Promise<void> {
    if (this.busy) return;
    if (this.absent > 0) {
      this.absent--;
      return;
    }
    this.busy = true;
    try {
      const found = await this.remarks.list();
      if (!found) {
        this.absent = PATIENCE;
        return;
      }
      // An answer that got lost can hide a comment that arrived.
      for (const { message } of found.remarks) this.waiting.delete(message.id);
      await this.settle();
      const now = this.board.now();
      if (hear(now, found.remarks, found.whole) !== now && (await this.board.current()))
        this.told.found(found);
      const stored = this.board.stored?.();
      if (stored) {
        const heard = new Set(heardOf(stored));
        const done = found.remarks.filter(({ name }) => heard.has(name)).map(({ name }) => name);
        done.push(...this.remarks.useless());
        if (done.length) await this.remarks.clear(done);
      }
    } finally {
      this.busy = false;
    }
  }
}
