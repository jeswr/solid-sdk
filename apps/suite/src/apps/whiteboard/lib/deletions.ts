// AUTHORED-BY GPT-6.3 Astra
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
  /** Only the draft seen when Delete was chosen can go with it. Older notes have no revision. */
  revision?: string | null;
  blob?: string;
  drawingVersion?: string | null;
  /** File versions seen when Delete was chosen, never extended on a retry. */
  parts?: readonly string[];
  /** The final DELETE may have reached the pod. Only closing its remaining parts can be retried. */
  closing?: boolean;
  /** When it was asked for. */
  at: number;
}
const isDeletion = (value: unknown): value is Deletion => {
  const { id, at, parts } = (value ?? {}) as Partial<Deletion>;
  return (
    typeof id === "string" &&
    typeof at === "number" &&
    (parts === undefined ||
      (Array.isArray(parts) && parts.every((part) => typeof part === "string")))
  );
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
  private write(list: Deletion[]): boolean {
    try {
      if (list.length) this.storage.setItem(this.key, JSON.stringify(list));
      else this.storage.removeItem(this.key);
      return true;
    } catch {
      return false;
    }
  }
  add({ id, etag, descriptorEtag, blob }: Board, at = Date.now(), revision?: string | null) {
    const list = this.list();
    const parts = list.find((d) => d.id === id && d.at === at)?.parts;
    return this.write([
      ...list.filter((d) => d.id !== id),
      {
        id,
        etag,
        descriptorEtag,
        at,
        ...(parts ? { parts } : {}),
        ...(revision === undefined ? {} : { revision, blob }),
      },
    ]);
  }
  rememberParts(id: string, at: number, parts: readonly string[]) {
    const list = this.list();
    const marker = list.find((d) => d.id === id && d.at === at);
    if (marker && !marker.closing && !marker.parts) {
      marker.parts = parts;
      this.write(list);
    }
  }
  /** A completed move must not be repeated if the board is restored before the next visit. */
  closing(id: string, at: number, keepDraft = false): boolean {
    const list = this.list();
    const marker = list.find((d) => d.id === id && d.at === at);
    if (!marker || marker.closing) return true;
    // Older tabs only compare validators. They also need to leave a restore alone.
    marker.closing = true;
    marker.drawingVersion = marker.etag;
    marker.etag = null;
    marker.descriptorEtag = null;
    // If another device moved the board first, even an interruption during
    // access checks must leave our unfinished drawing available on reload.
    if (keepDraft) marker.revision = null;
    // If there is no room for the extra fields, retire just this request.
    return this.write(list) || this.write(list.filter((d) => d !== marker));
  }
  remove(id: string, at?: number) {
    const list = this.list();
    const keep = list.filter((d) => d.id !== id || (at !== undefined && d.at !== at));
    if (keep.length !== list.length) this.write(keep);
  }
  /** Undefined means no draft. A draft from an older tab has a null revision, never a match
   * for a request that identified the copy it was made against. */
  matches(id: string, revision?: string | null): Deletion | undefined {
    return this.list().find(
      (d) =>
        d.id === id &&
        (d.revision === undefined ||
          revision === undefined ||
          (revision !== null && d.revision === revision)),
    );
  }
  /** The pod may have accepted this exact draft just as the page closed, before its answer arrived. */
  due(board: Board, draft?: Board, revision: string | null = null): Deletion | undefined {
    const d = this.matches(board.id, draft ? revision : undefined);
    if (!d || d.closing || !d.descriptorEtag || d.descriptorEtag !== board.descriptorEtag) return;
    if (d.etag && d.etag === board.etag) return d;
    if (
      revision &&
      d.revision === revision &&
      draft?.blob === board.blob &&
      JSON.stringify(draft.scene) === JSON.stringify(board.scene)
    )
      return d;
  }
}
