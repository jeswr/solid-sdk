// AUTHORED-BY Claude Opus 5.6
import type { Scene } from "@jeswr/excalidraw-scene";
import { StorageError } from "@jeswr/storage-client";
import { heardOf, type Remark } from "../lib/comments";
import type { BoardRemarks } from "../lib/remarks";

/** A folder that isn't there is looked for again after this many looks. */
const PATIENCE = 20;
/**
 * The comments that go through the folder beside a board: brings in what others left there, and
 * sends what this person says until the pod has taken it.
 */
export class RemarkPost {
  private readonly waiting = new Map<string, Remark>();
  private readonly sending = new Set<string>();
  private absent = 0;
  private busy = false;
  constructor(
    private readonly remarks: Pick<BoardRemarks, "list" | "post" | "clear">,
    private readonly told: {
      /** Every comment in the folder now. */
      found: (remarks: Remark[]) => void;
      /** The first time that a comment could not be sent. It is tried again at each look. */
      late: () => void;
      /** This person may no longer comment. */
      refused: (remark: Remark) => void;
    },
    /** For the board's owner: the board as the pod has it, to clear away what is in it. */
    private readonly stored?: () => Scene | null,
  ) {}
  /** Whether something said here has not reached the pod. */
  get unsent(): boolean {
    return this.waiting.size > 0;
  }
  send(remark: Remark): Promise<void> {
    this.waiting.set(remark.message.id, remark);
    return this.deliver(remark, true);
  }
  private async deliver(remark: Remark, first = false): Promise<void> {
    const { id } = remark.message;
    if (this.sending.has(id)) return;
    this.sending.add(id);
    try {
      await this.remarks.post(remark);
      this.waiting.delete(id);
    } catch (error) {
      if (error instanceof StorageError && ["forbidden", "not-found"].includes(error.code)) {
        this.waiting.delete(id);
        this.told.refused(remark);
      } else if (first) this.told.late();
    } finally {
      this.sending.delete(id);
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
      for (const { message } of found) this.waiting.delete(message.id);
      for (const remark of [...this.waiting.values()]) await this.deliver(remark);
      if (found.length) this.told.found(found);
      const stored = this.stored?.();
      if (stored) {
        const heard = new Set(heardOf(stored));
        const done = found.filter(({ name }) => heard.has(name)).map(({ name }) => name);
        if (done.length) await this.remarks.clear(done);
      }
    } finally {
      this.busy = false;
    }
  }
}
