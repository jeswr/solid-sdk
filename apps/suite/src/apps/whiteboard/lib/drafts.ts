// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
import {
  checkEdited,
  dropDeleted,
  parseScene,
  type Scene,
  serializeScene,
} from "@jeswr/excalidraw-scene";
import type { Board } from "./repository";

/** A local copy to read or copy, never to post automatically from another page. */
export type ReplyCopy = Pick<Board, "id" | "title"> & {
  messageId: string;
  text: string;
  draft?: true;
};
export type KeepReply = (copy: ReplyCopy, field?: string) => () => void;
/** A field can be resumed only in the tab where the draft was started. */
export type ResumeReplies = (board: string) => Map<string, { text: string; release: () => void }>;
/** Only unsaved whiteboard snapshots, scoped to the active account and pod. */
export interface DraftStorage {
  readonly length?: number;
  key?(index: number): string | null;
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}
const PREFIX = "whiteboard.drafts.v1:";
const OWNER_KEY = "whiteboard.drafts.owner";
/**
 * Switching accounts, or signing out (null), changes who drafts are written for and discards
 * nobody's: they are the only copy of unsaved boards. The sign-out notice counts them and offers
 * to discard them (`device-storage.ts`).
 */
export function activateDraftOwner(storage: DraftStorage, owner: string | null): void {
  storage.setItem(OWNER_KEY, owner ?? "");
}
const LONGEST = 16 * 1024 * 1024;
/** Pictures already in the pod stay out of a copy once they weigh more characters than this. */
export const PICTURE_ROOM = 1_000_000;
const weight = (file: unknown) => {
  const data = (file as { dataURL?: unknown } | null)?.dataURL;
  return typeof data === "string" ? data.length : 0;
};
/** A copy of a board larger than this takes long enough to write to be felt while drawing. */
const LARGE = 200_000;
export function isLarge(scene: Scene): boolean {
  try {
    return checkEdited(scene) > LARGE;
  } catch {
    return false;
  }
}
const COPIED = ["scene", "title", "etag", "descriptorEtag", "awaiting", "descriptor"] as const;
/** Whether a copy of one would say the same as a copy of the other. */
export const isSameCopy = (a: Board, b: Board) => COPIED.every((field) => a[field] === b[field]);
/** The pictures a drawing shows but does not hold. */
export const missingPictures = (scene: Scene): string[] =>
  scene.elements
    .filter((e) => !e.isDeleted && e.fileId && !Object.hasOwn(scene.files, e.fileId as string))
    .map((e) => e.fileId as string);
/** Puts back pictures that a drawing shows but does not hold. */
export function fillPictures(scene: Scene, pictures: Scene["files"]): Scene {
  const missing = missingPictures(scene).filter((id) => Object.hasOwn(pictures, id));
  if (!missing.length) return scene;
  const found = Object.fromEntries(missing.map((id) => [id, pictures[id]]));
  return { ...scene, files: { ...scene.files, ...found } };
}
function boardsIn(raw: string | null, owner: string, root: string): Board[] {
  try {
    if (!raw || raw.length > LONGEST) return [];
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
        (b.descriptorText !== undefined && typeof b.descriptorText !== "string") ||
        (b.awaiting !== undefined &&
          !(Array.isArray(b.awaiting) && b.awaiting.every((id) => typeof id === "string")))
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
        ...(b.awaiting === undefined ? {} : { awaiting: b.awaiting }),
        scene: parseScene(b.json),
      };
    });
  } catch {
    return [];
  }
}
/**
 * This tab's view of one account's unsaved boards in one pod. Each board has its own key, so tabs
 * with different boards open never touch each other's copies. A tab that finds another tab's work
 * under a board's key leaves it there and carries on under `<key>:<random>`. The next visit reads
 * one copy of each board; the others wait their turn, and saving one asks before overwriting.
 */
export class BoardDrafts {
  /** What this tab last read or wrote under each key: only that is its own to remove. */
  private readonly mine = new Map<string, string>();
  /** The key this tab uses for each board. */
  private readonly places = new Map<string, string>();
  constructor(
    private readonly storage: DraftStorage,
    private readonly owner: string,
    private readonly root: string,
  ) {}
  /** Every board of the account used to share this key. */
  private get shared() {
    return `${PREFIX}${encodeURIComponent(this.owner)}:${encodeURIComponent(this.root)}`;
  }
  private keyOf(id: string) {
    return `${this.shared}:${encodeURIComponent(id)}`;
  }
  /** Separate from drawings, with the same account, sign-out count and discard behaviour. */
  private get replyPrefix() {
    return `${this.shared}:reply:`;
  }
  private replyValue(copy: ReplyCopy) {
    return JSON.stringify({ owner: this.owner, root: this.root, boards: [copy] });
  }
  keepReply(copy: ReplyCopy): boolean {
    try {
      const active = this.storage.getItem(OWNER_KEY);
      if (active !== null && active !== this.owner) return false;
      const key = this.replyPrefix + copy.messageId;
      const raw = this.replyValue(copy);
      const old = this.storage.getItem(key);
      if (old !== null) return old === raw;
      this.storage.setItem(key, raw);
      return true;
    } catch {
      return false;
    }
  }
  clearReply(copy: ReplyCopy): boolean {
    try {
      const key = this.replyPrefix + copy.messageId;
      const raw = this.storage.getItem(key);
      if (raw === null) return true;
      if (raw !== this.replyValue(copy)) return false;
      this.storage.removeItem(key);
      return true;
    } catch {
      return false;
    }
  }
  replies(): ReplyCopy[] {
    const copies: ReplyCopy[] = [];
    try {
      for (let i = 0; i < (this.storage.length ?? 0); i++) {
        const key = this.storage.key?.(i);
        if (!key?.startsWith(this.replyPrefix)) continue;
        try {
          const { owner, root, boards } = JSON.parse(this.storage.getItem(key) as string);
          const copy = boards[0];
          if (
            owner === this.owner &&
            root === this.root &&
            typeof copy.messageId === "string" &&
            key === this.replyPrefix + copy.messageId &&
            typeof copy.id === "string" &&
            typeof copy.title === "string" &&
            typeof copy.text === "string"
          )
            copies.push(copy);
        } catch {
          // One unreadable copy never hides another.
        }
      }
    } catch {
      // Storage may be blocked.
    }
    return copies;
  }
  /** Takes a board out of the shared key, once it has a key of its own or is not needed. */
  private unshare(id: string) {
    const { storage, shared } = this;
    try {
      const raw = storage.getItem(shared);
      if (!raw) return;
      const envelope = JSON.parse(raw);
      const boards = envelope.boards.filter((board: Board) => board.id !== id);
      if (!boards.length) storage.removeItem(shared);
      else if (boards.length < envelope.boards.length)
        storage.setItem(shared, JSON.stringify({ ...envelope, boards }));
    } catch {
      // It stays there, and is offered again.
    }
  }
  /** Every stored board, but for those this tab already holds a newer version of. */
  read(held: { has(id: string): boolean } = new Set()): Board[] {
    try {
      const { storage, owner, root, shared } = this;
      activateDraftOwner(storage, owner);
      const names: string[] = [];
      for (let i = 0; i < (storage.length ?? 0); i++) {
        const name = storage.key?.(i);
        if (name?.startsWith(`${shared}:`) && !name.startsWith(this.replyPrefix)) names.push(name);
      }
      const found = new Map<string, Board>();
      for (const name of names) {
        const raw = storage.getItem(name) as string;
        const [board] = boardsIn(raw, owner, root);
        if (!board || held.has(board.id) || found.has(board.id)) continue;
        const own = this.keyOf(board.id);
        if (name !== own && !name.startsWith(`${own}:`)) continue;
        this.mine.set(name, raw);
        this.places.set(board.id, name);
        found.set(board.id, board);
      }
      const old = boardsIn(storage.getItem(shared), owner, root);
      // Each leaves the shared key only once it is stored under its own.
      for (const board of old)
        if (found.has(board.id)) this.unshare(board.id);
        else if (!held.has(board.id)) {
          found.set(board.id, board);
          this.write(board);
        }
      return [...found.values()];
    } catch {
      return [];
    }
  }
  /**
   * False means storage failed; fenced callbacks are intentionally silent. `inPod` names the
   * pictures the pod already holds for this board.
   */
  write(board: Board, inPod: ReadonlySet<string> = new Set()): boolean | "fenced" {
    try {
      const { storage, owner, root } = this;
      const active = storage.getItem(OWNER_KEY);
      if (!owner || (active !== null && active !== owner)) return "fenced";
      const { scene, awaiting = [], ...rest } = board;
      const held = Object.entries(scene.files).filter(([id]) => inPod.has(id));
      const heavy = held.reduce((sum, [, file]) => sum + weight(file), 0) > PICTURE_ROOM;
      const omitted = new Set(heavy ? held.map(([id]) => id) : []);
      const files = Object.entries(scene.files).filter(([id]) => !omitted.has(id));
      const kept = omitted.size ? { ...scene, files: Object.fromEntries(files) } : scene;
      const left = [...new Set([...awaiting, ...omitted])];
      const json = serializeScene(dropDeleted(kept));
      const raw = JSON.stringify({
        owner,
        root,
        revision: crypto.randomUUID(),
        boards: [{ ...rest, ...(left.length ? { awaiting: left } : {}), json }],
      });
      let name = this.places.get(board.id) ?? this.keyOf(board.id);
      const there = storage.getItem(name);
      if (there !== this.mine.get(name) && boardsIn(there, owner, root).length)
        name = `${this.keyOf(board.id)}:${crypto.randomUUID()}`;
      storage.setItem(name, raw);
      this.places.set(board.id, name);
      this.mine.set(name, raw);
      this.unshare(board.id);
      return true;
    } catch {
      return false;
    }
  }
  /** Identifies this exact copy across a reload, without duplicating its drawing. */
  revision(id: string): string | null {
    const raw = this.mine.get(this.places.get(id) ?? this.keyOf(id));
    if (!raw) return null;
    const { revision } = JSON.parse(raw);
    return typeof revision === "string" ? revision : null;
  }
  /** Removes a board's copy, unless another tab has written a newer one. */
  remove(id: string): void {
    const name = this.places.get(id) ?? this.keyOf(id);
    try {
      this.unshare(id);
      if (this.storage.getItem(name) === this.mine.get(name)) this.storage.removeItem(name);
    } catch {
      // Storage is blocked, so nothing was kept there.
    }
    this.mine.delete(name);
    this.places.delete(id);
  }
}
