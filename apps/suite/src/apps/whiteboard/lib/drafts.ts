// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
import { parseScene, serializeScene } from "@jeswr/excalidraw-scene";
import type { Board } from "./repository";
/** Only unsaved whiteboard snapshots, scoped to the active account and pod. */
export interface DraftStorage {
  readonly length?: number;
  key?(index: number): string | null;
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}
const OWNER_KEY = "whiteboard.drafts.owner";
/**
 * Switching accounts, or signing out (null), changes who drafts are written for and discards
 * nobody's: they are the only copy of unsaved boards. The sign-out notice counts them and offers
 * to discard them (`device-storage.ts`).
 */
export function activateDraftOwner(storage: DraftStorage, owner: string | null): void {
  storage.setItem(OWNER_KEY, owner ?? "");
}
const key = (owner: string, root: string) =>
  `whiteboard.drafts.v1:${encodeURIComponent(owner)}:${encodeURIComponent(root)}`;
export function readDrafts(storage: DraftStorage, owner: string, root: string): Board[] {
  try {
    activateDraftOwner(storage, owner);
    const raw = storage.getItem(key(owner, root));
    if (!raw || raw.length > 16 * 1024 * 1024) return [];
    const envelope = JSON.parse(raw);
    if (
      envelope.owner !== owner ||
      envelope.root !== root ||
      !Array.isArray(envelope.boards) ||
      envelope.boards.length > 100
    )
      return [];
    return envelope.boards.map((b: Board & { json: string }) => {
      if (
        typeof b.id !== "string" ||
        typeof b.title !== "string" ||
        typeof b.descriptor !== "string" ||
        typeof b.blob !== "string" ||
        !b.metadata ||
        typeof b.metadata.sceneDocument !== "string" ||
        (b.etag !== null && typeof b.etag !== "string") ||
        (b.descriptorEtag !== null && typeof b.descriptorEtag !== "string") ||
        (b.descriptorText !== undefined && typeof b.descriptorText !== "string")
      )
        throw new Error("Invalid draft");
      return {
        id: b.id,
        title: b.title,
        descriptor: b.descriptor,
        blob: b.blob,
        etag: b.etag,
        descriptorEtag: b.descriptorEtag,
        ...(b.descriptorText === undefined ? {} : { descriptorText: b.descriptorText }),
        metadata: b.metadata,
        scene: parseScene(b.json),
      };
    });
  } catch {
    return [];
  }
}
/** False means storage failed; fenced callbacks are intentionally silent. */
export function writeDrafts(
  storage: DraftStorage,
  owner: string,
  root: string,
  boards: Board[],
): boolean | "fenced" {
  try {
    const active = storage.getItem(OWNER_KEY);
    // A save that finishes after its account left still clears the draft it saved.
    if (!owner) return "fenced";
    if (boards.length && active !== null && active !== owner) {
      const raw = storage.getItem(key(owner, root));
      const kept = raw ? JSON.parse(raw) : undefined;
      const unsaved = new Set(boards.map(({ id }) => id));
      if (Array.isArray(kept?.boards)) {
        const left = kept.boards.filter(({ id }: Board) => unsaved.has(id));
        if (left.length < kept.boards.length)
          storage.setItem(key(owner, root), JSON.stringify({ ...kept, boards: left }));
      }
      return "fenced";
    }
    if (!boards.length) storage.removeItem(key(owner, root));
    else
      storage.setItem(
        key(owner, root),
        JSON.stringify({
          owner,
          root,
          boards: boards.map(({ scene, ...b }) => ({ ...b, json: serializeScene(scene) })),
        }),
      );
    return true;
  } catch {
    return false;
  }
}
