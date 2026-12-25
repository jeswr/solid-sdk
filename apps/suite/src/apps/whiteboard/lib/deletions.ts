// AUTHORED-BY Claude Opus 5.6
/**
 * Boards a person has deleted whose files are still there, because Undo was still on offer. The
 * list outlives the page, so a deletion that was announced is finished by the next visit.
 */
import type { DraftStorage } from "./drafts";
import type { Board } from "./repository";

const PREFIX = "whiteboard.deleting.v1:";
export interface Deletion {
  id: string;
  etag: string | null;
  descriptorEtag: string | null;
  /** When it was asked for. */
  at: number;
}
const isDeletion = (value: unknown): value is Deletion => {
  const { id, at } = (value ?? {}) as Partial<Deletion>;
  return typeof id === "string" && typeof at === "number";
};
export class Deletions {
  private key: string;
  constructor(
    private storage: DraftStorage,
    webId: string,
    root: string,
  ) {
    this.key = PREFIX + JSON.stringify([webId, root]);
  }
  list(): Deletion[] {
    try {
      const kept: unknown = JSON.parse(this.storage.getItem(this.key) ?? "[]");
      return Array.isArray(kept) ? kept.filter(isDeletion) : [];
    } catch {
      return [];
    }
  }
  private write(list: Deletion[]) {
    try {
      if (list.length) this.storage.setItem(this.key, JSON.stringify(list));
      else this.storage.removeItem(this.key);
    } catch {
      // Without room to note it, the board is deleted only if the page stays open long enough.
    }
  }
  add({ id, etag, descriptorEtag }: Board, at = Date.now()) {
    this.write([...this.list().filter((d) => d.id !== id), { id, etag, descriptorEtag, at }]);
  }
  remove(id: string) {
    const list = this.list();
    if (list.some((d) => d.id === id)) this.write(list.filter((d) => d.id !== id));
  }
  /** What is still to be deleted of these, unless someone has changed the board since. */
  due(board: Board): Deletion | undefined {
    return this.list().find(
      (d) =>
        d.id === board.id && d.etag === board.etag && d.descriptorEtag === board.descriptorEtag,
    );
  }
}
