// AUTHORED-BY GPT-6.3 Astra
import { registerOpenCopy } from "@/lib/session/open-copies";
import { type PendingDocument, withItems } from "./pending-items";

/** Only the words the person typed. No quote, recipients or instruction to post. */
export interface SavedDraft {
  key: [string, string, string];
  version: string;
  kind: "new" | "reply" | "edit";
  text: string;
}

/** An editor owns its drafts, never those of another tab. On reopening we cannot
 * know if a pending post arrived, so older drafts are for review and copying only. */
export class CommentBackups {
  private readonly name: string;
  private readonly prefix: [string, string];
  private readonly fields = new Map<string, string>();
  private readonly waiting = new Map<string, SavedDraft>();
  private readonly inMemory = new Set<string>();
  private writes = Promise.resolve();
  private closed = false;

  constructor(private readonly owner: PendingDocument) {
    this.name = `suite.docs.comments:${JSON.stringify([owner.webId, owner.storageUrl])}`;
    this.prefix = [owner.url, owner.instanceId];
  }

  watch() {
    const stop = registerOpenCopy(this.owner.webId, async () => {
      this.closed = true;
      await this.writes;
      stop();
    });
    return () => {
      void this.writes.then(stop);
    };
  }

  kept(field: string) {
    return this.fields.has(field) && !this.inMemory.has(field);
  }

  keep(field: string, kind: SavedDraft["kind"], text: string) {
    if (!text || this.closed) return this.discard(field);
    const id = this.fields.get(field) ?? crypto.randomUUID();
    const entry: SavedDraft = {
      key: [...this.prefix, id],
      version: crypto.randomUUID(),
      kind,
      text,
    };
    this.fields.set(field, id);
    this.inMemory.add(field);
    this.waiting.set(id, entry);
    this.writes = this.writes.then(async () => {
      // Skip superseded keystrokes when the device is busy.
      if (this.waiting.get(id) !== entry) return;
      try {
        await withItems(this.name, "add", (store) => store.put(entry));
        if (this.waiting.get(id) === entry) this.inMemory.delete(field);
      } catch {
        // Keep the close warning. The words are still in the editor.
      } finally {
        if (this.waiting.get(id) === entry) this.waiting.delete(id);
      }
    });
  }

  discard(field: string) {
    const id = this.fields.get(field);
    if (!id || this.closed) return;
    this.fields.delete(field);
    this.inMemory.delete(field);
    this.waiting.delete(id);
    this.writes = this.writes.then(async () => {
      await withItems(this.name, "remove", (store) => store.delete([...this.prefix, id])).catch(
        () => {},
      );
    });
  }

  async earlier(): Promise<SavedDraft[]> {
    await this.writes;
    const rows = await withItems(this.name, "read", (store) =>
      store.getAll(IDBKeyRange.bound(this.prefix, [...this.prefix, []])),
    );
    const own = new Set(this.fields.values());
    return (rows ?? []).filter(
      (row): row is SavedDraft =>
        Array.isArray(row?.key) &&
        row.key.length === 3 &&
        row.key[0] === this.prefix[0] &&
        row.key[1] === this.prefix[1] &&
        typeof row.key[2] === "string" &&
        !own.has(row.key[2]) &&
        typeof row.version === "string" &&
        typeof row.text === "string" &&
        !!row.text &&
        ["new", "reply", "edit"].includes(row.kind),
    );
  }

  /** Checking and deleting share one transaction. A change in another tab wins. */
  async remove(draft: SavedDraft): Promise<boolean> {
    if (this.closed || draft.key[0] !== this.prefix[0] || draft.key[1] !== this.prefix[1])
      return false;
    const prior = await withItems<SavedDraft | undefined>(this.name, "remove", (store) => {
      const read = store.get(draft.key);
      read.onsuccess = () => {
        if (read.result?.version === draft.version) store.delete(draft.key);
      };
      return read;
    });
    return !prior || prior.version === draft.version;
  }
}
