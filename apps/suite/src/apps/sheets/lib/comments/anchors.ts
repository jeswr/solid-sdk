// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
import { z } from "zod";
import type { Snapshot } from "../model/snapshot";
import type { StructuralEdit } from "../refs/model";
import { type CellAnchor, formatCellSelector, shiftCellAnchor } from "./selector";

const address = z.strictObject({ sheetId: z.string(), cell: z.string() }).refine((value) => {
  try {
    formatCellSelector({ ...value, deleted: false });
    return true;
  } catch {
    return false;
  }
});
const anchorEntrySchema = z.union([address, z.literal("deleted")]);
export const commentAnchorsSchema = z.strictObject({
  version: z.literal(1),
  anchors: z.record(z.string().min(1), anchorEntrySchema),
});
type Anchors = z.infer<typeof commentAnchorsSchema>["anchors"];
/** Isolate invalid optional metadata before strict workbook JSON validation. */
export function validateCommentSnapshot(snapshot: Snapshot): Snapshot {
  if (snapshot.commentAnchors === undefined) return snapshot;
  const collection = commentAnchorsSchema
    .extend({
      anchors: z.record(z.string(), z.unknown()),
    })
    .safeParse(snapshot.commentAnchors);
  if (!collection.success) {
    console.warn("Sheets: Ignored an invalid or unsupported comment anchor collection");
    const { commentAnchors: _invalid, ...workbook } = snapshot;
    return workbook;
  }
  const entries: [string, Anchors[string]][] = [];
  for (const [id, value] of Object.entries(collection.data.anchors)) {
    const parsed = anchorEntrySchema.safeParse(value);
    if (id && parsed.success) entries.push([id, parsed.data]);
    else console.warn("Sheets: Ignored an invalid comment anchor entry");
  }
  return { ...snapshot, commentAnchors: { version: 1, anchors: Object.fromEntries(entries) } };
}

export interface DraftAnchor {
  current(): CellAnchor;
  commit(annotationId: string): void;
  dispose(): void;
}
export interface AnchorDeletions {
  revision: number;
  anchors: Record<string, { sheetId: string; cell: string }>;
  drafts: Record<string, CellAnchor>;
}

/** The selector is creation provenance; workbook state owns the current address. */
export function currentCommentAnchor(
  snapshot: Snapshot,
  id: string,
  selector: CellAnchor,
): CellAnchor {
  const value = snapshot.commentAnchors as z.infer<typeof commentAnchorsSchema> | undefined;
  const anchor = value?.anchors[id];
  return anchor === "deleted"
    ? { ...selector, deleted: true }
    : anchor
      ? { ...anchor, deleted: false }
      : selector;
}

/** Changes are synchronous engine state; only cell deletions need undo history. */
export class WorkbookCommentAnchors {
  private anchors: Anchors = {};
  private drafts = new Map<string, CellAnchor>();
  private publishedDrafts = new Map<string, string>();
  private revision = 0;
  private marks = new Set<string>();
  /** The cells the marked comments are on now; undefined until asked for again. */
  private marked: Set<string> | undefined;
  constructor(snapshot: Snapshot) {
    this.load(snapshot);
  }
  load(snapshot: Snapshot) {
    ++this.revision;
    this.marked = undefined;
    this.publishedDrafts.clear();
    this.anchors =
      snapshot.commentAnchors === undefined
        ? {}
        : commentAnchorsSchema.parse(snapshot.commentAnchors).anchors;
    // A draft from a discarded revision must never target a replacement cell.
    for (const [id, anchor] of this.drafts) this.drafts.set(id, { ...anchor, deleted: true });
  }
  snapshot(): { commentAnchors?: { version: 1; anchors: Anchors } } {
    return Object.keys(this.anchors).length
      ? { commentAnchors: { version: 1, anchors: structuredClone(this.anchors) } }
      : {};
  }
  /** In-memory identity checkpoint for remote structural deletion/undo. */
  identitySnapshot(): AnchorDeletions {
    return {
      revision: this.revision,
      anchors: Object.fromEntries(
        Object.entries(this.anchors).filter(
          (entry): entry is [string, { sheetId: string; cell: string }] => entry[1] !== "deleted",
        ),
      ),
      drafts: Object.fromEntries([...this.drafts].filter(([, anchor]) => !anchor.deleted)),
    };
  }
  /** Choose the comments whose cells carry a mark. */
  mark(ids: readonly string[]) {
    this.marks = new Set(ids);
    this.marked = undefined;
  }
  hasMarks() {
    return this.marks.size > 0;
  }
  isMarked(sheetId: string, cell: string): boolean {
    this.marked ??= new Set(
      [...this.marks].flatMap((id) => {
        const anchor = Object.hasOwn(this.anchors, id) ? this.anchors[id] : undefined;
        return anchor && anchor !== "deleted" ? [`${anchor.cell} ${anchor.sheetId}`] : [];
      }),
    );
    return this.marked.has(`${cell} ${sheetId}`);
  }
  register(anchors: Record<string, CellAnchor>) {
    this.marked = undefined;
    let changed = false;
    for (const [id, anchor] of Object.entries(anchors)) {
      if (Object.hasOwn(this.anchors, id)) continue;
      changed = true;
      formatCellSelector(anchor);
      this.anchors[id] = anchor.deleted
        ? "deleted"
        : { sheetId: anchor.sheetId, cell: anchor.cell };
    }
    return changed;
  }
  track(anchor: CellAnchor): DraftAnchor {
    const id = crypto.randomUUID();
    this.drafts.set(id, { ...anchor });
    return {
      current: () => this.drafts.get(id) as CellAnchor,
      commit: (annotationId) => {
        this.register({ [annotationId]: this.drafts.get(id) as CellAnchor });
        // Existing undo entries still know this thread by its draft identity.
        this.publishedDrafts.set(id, annotationId);
      },
      dispose: () => {
        this.drafts.delete(id);
      },
    };
  }
  shift(edit: StructuralEdit): AnchorDeletions {
    this.marked = undefined;
    const deleted: AnchorDeletions = { revision: this.revision, anchors: {}, drafts: {} };
    for (const [id, anchor] of Object.entries(this.anchors)) {
      if (anchor === "deleted") continue;
      const next = shiftCellAnchor({ ...anchor, deleted: false }, edit);
      if (next.deleted) deleted.anchors[id] = anchor;
      this.anchors[id] = next.deleted ? "deleted" : { sheetId: next.sheetId, cell: next.cell };
    }
    for (const [id, anchor] of this.drafts) {
      const next = shiftCellAnchor(anchor, edit);
      if (!anchor.deleted && next.deleted) deleted.drafts[id] = anchor;
      this.drafts.set(id, next);
    }
    return deleted;
  }
  revive(deleted: AnchorDeletions) {
    if (deleted.revision !== this.revision) return;
    this.marked = undefined;
    for (const [id, anchor] of Object.entries(deleted.anchors)) {
      if (this.anchors[id] === "deleted") this.anchors[id] = anchor;
    }
    for (const [id, anchor] of Object.entries(deleted.drafts)) {
      if (this.drafts.get(id)?.deleted) this.drafts.set(id, anchor);
      const annotationId = this.publishedDrafts.get(id);
      if (annotationId && this.anchors[annotationId] === "deleted")
        this.anchors[annotationId] = { sheetId: anchor.sheetId, cell: anchor.cell };
    }
  }
}
