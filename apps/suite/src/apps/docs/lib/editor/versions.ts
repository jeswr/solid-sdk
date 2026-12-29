// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
import { type Doc, encodeStateAsUpdate } from "yjs";
import type { DocumentVersionStore } from "../model/versions";

export function versionDisabledReason(
  saved: boolean,
  readOnly: boolean,
  online: boolean,
): string | undefined {
  if (!saved) return "Save this document to your pod before naming or restoring versions.";
  if (readOnly) return "Read-only documents cannot name or restore versions.";
  if (!online) return "Reconnect to name or restore versions.";
  return undefined;
}

const AUTOMATIC_INTERVAL = 30 * 60 * 1000;

interface SavedState {
  state: Uint8Array;
  at: number;
}

/** A single outstanding automatic snapshot per runtime; errors never reject a save.
 * A due version keeps the words as they were before the edit just saved, unless a version
 * already holds them: the edit itself is still in the document, what it replaced is not.
 * The newest version time is cached, so ordinary saves never re-read the history;
 * it is listed again only once a new automatic version could be due. */
export class AutomaticVersions {
  private pending: Promise<void> | undefined;
  /** undefined: not yet listed; null: no versions exist. */
  private latest: number | null | undefined;
  /** The document as last saved here, or as it was opened. */
  private before: SavedState | undefined;
  opened(doc: Doc, savedAt: number) {
    this.before = { state: encodeStateAsUpdate(doc), at: savedAt };
  }
  afterSave(
    store: DocumentVersionStore,
    doc: Doc,
    hasContent: boolean,
    creator: string,
    now = Date.now(),
  ): Promise<void> {
    const { before } = this;
    const saved = { state: encodeStateAsUpdate(doc), at: now };
    this.before = hasContent ? saved : undefined;
    if (this.pending) return this.pending;
    this.pending = this.run(store, before, hasContent ? saved : undefined, creator, now)
      .catch((error: unknown) => {
        // Try again with the same words: they may be nowhere else.
        this.before = before ?? this.before;
        console.warn("Automatic document version failed", error);
      })
      .finally(() => {
        this.pending = undefined;
      });
    return this.pending;
  }
  private async run(
    store: DocumentVersionStore,
    before: SavedState | undefined,
    saved: SavedState | undefined,
    creator: string,
    now: number,
  ) {
    if (this.latest === null && !before && !saved) return;
    if (typeof this.latest === "number" && now - this.latest < AUTOMATIC_INTERVAL) return;
    // Another collaborator may have saved a version meanwhile: confirm before writing.
    const newest = (await store.list())[0];
    this.latest = newest ? Date.parse(newest.created) : null;
    if (this.latest !== null && now - this.latest < AUTOMATIC_INTERVAL) return;
    const version = before && before.at > (this.latest ?? 0) ? before : saved;
    if (!version) return;
    const created = await store.create(version.state, {
      kind: "automatic",
      creator,
      now: new Date(version.at),
    });
    this.latest = Date.parse(created.created);
  }
}
