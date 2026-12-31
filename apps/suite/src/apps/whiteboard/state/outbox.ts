// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
import type { Scene } from "@jeswr/excalidraw-scene";
import { StorageError } from "@jeswr/storage-client";
import { checkChanges } from "../lib/comment-edits";
import {
  type BoardMessage,
  type BoardThread,
  bringBack,
  hear,
  heardOf,
  isRemoval,
  type Remark,
  removeMessage,
  revise,
  sameMessage,
  threadsOf,
  withdrawn,
} from "../lib/comments";
import { QUIET_LOOK_MS } from "../lib/look";
import type { BoardRemarks, Waiting } from "../lib/remarks";

/** The old text stays in memory for a refusal. Never send it back to the folder. */
export interface LocalRevision {
  remark: Remark;
  original: BoardMessage;
  thread: BoardThread;
}

/** The pod's next drawing may still show the original while an edit is in
 * transit or waiting for an editor. Hide only that exact copy in this tab. */
export class LocalRevisions {
  private readonly changes = new Map<string, LocalRevision>();
  remember(change: LocalRevision) {
    this.changes.set(change.remark.message.id, change);
  }
  apply(scene: Scene) {
    let next = scene;
    const retired = withdrawn(scene);
    for (const { remark, original, thread } of this.changes.values()) {
      const current = threadsOf(next).find(({ id }) => thread.id === id);
      if (retired.has(original.id)) this.changes.delete(remark.message.id);
      if (!current) continue;
      const matches = current.messages.filter((m) => m.id === original.id);
      if (matches.length !== 1 || !sameMessage(matches[0] as BoardMessage, original)) continue;
      const done = current.messages.some(({ id }) => id === remark.message.id);
      next = revise(next, thread.id, original, done || isRemoval(remark) ? null : remark.message);
    }
    return next;
  }
  refused(scene: Scene, remark: Remark) {
    const { message, place } = remark;
    const change = this.changes.get(message.id);
    if (!change) return removeMessage(scene, place.id, message.id);
    this.changes.delete(message.id);
    const { original, thread } = change;
    if (isRemoval(remark)) return bringBack(scene, thread, original);
    return revise(scene, thread.id, message, original);
  }
}

/**
 * The comments that go through the folder beside a board: brings in what others left there, and
 * sends what this person says until the pod has taken it.
 */
export class RemarkPost {
  private readonly waiting = new Map<string, Remark>();
  private readonly sending = new Map<string, Promise<void>>();
  private readonly received = new Map<string, () => void>();
  private nextCheck = 0;
  private busy = false;
  constructor(
    private readonly remarks: Pick<BoardRemarks, "list" | "post" | "clear" | "useless"> & {
      readonly folder?: string;
    },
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
  send(remark: Remark, received?: () => void): Promise<void> {
    // An answer goes after what it answers, or it would seem to be to a deleted comment.
    const after = this.held(remark);
    this.waiting.set(remark.message.id, remark);
    if (received) this.received.set(remark.message.id, received);
    return after ? Promise.resolve() : this.deliver(remark, true);
  }
  /** Sends what is waiting, before the board is left. Says whether the pod has it all. */
  async settle(): Promise<boolean> {
    for (const remark of [...this.waiting.values()])
      if (this.waiting.has(remark.message.id) && !this.held(remark)) await this.deliver(remark);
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
  private accepted(id: string) {
    this.waiting.delete(id);
    const confirm = this.received.get(id);
    this.received.delete(id);
    confirm?.();
  }
  private async attempt(remark: Remark, first: boolean): Promise<void> {
    const { id } = remark.message;
    try {
      await this.remarks.post(remark);
      this.accepted(id);
    } catch (error) {
      if (error instanceof StorageError && ["forbidden", "not-found"].includes(error.code)) {
        // Return every answer to a refused first post. There is no thread to send it to.
        const refused = new Set([id]);
        for (const [key, waiting] of this.waiting)
          if (
            key === id ||
            (remark.begins && waiting.place.id === remark.place.id) ||
            (waiting.replaces && refused.has(waiting.replaces))
          ) {
            refused.add(key);
            this.waiting.delete(key);
            this.received.delete(key);
            this.told.refused(waiting);
          }
      } else if (first) this.told.late();
    }
  }
  async look(): Promise<void> {
    // A quiet board gets fewer looks. A first comment should never wait for a count of them.
    if (this.busy || (!this.unsent && Date.now() < this.nextCheck)) return;
    this.busy = true;
    try {
      const found = await this.remarks.list();
      if (!found) {
        this.nextCheck = Date.now() + QUIET_LOOK_MS;
        await this.settle();
        return;
      }
      this.nextCheck = 0;
      // An answer that got lost can hide a comment that arrived.
      for (const { message, place, replaces } of found.remarks) {
        const waiting = this.waiting.get(message.id);
        if (
          waiting?.place.id === place.id &&
          waiting.replaces === replaces &&
          sameMessage(waiting.message, message)
        )
          this.accepted(message.id);
      }
      await this.settle();
      const now = this.board.now();
      const verified = this.remarks.folder
        ? await checkChanges(this.remarks.folder, now, found.remarks)
        : undefined;
      if (hear(now, found.remarks, found.whole, verified) !== now && (await this.board.current()))
        this.told.found(verified?.size ? { ...found, verified } : found);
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
