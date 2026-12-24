// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
import { dropDeleted, parseScene, type Scene, serializeScene } from "@jeswr/excalidraw-scene";
import type { Board } from "./repository";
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
/** The keys of an account's unsaved boards, in any of its pods. */
function draftKeys(storage: DraftStorage, owner: string): string[] {
  const prefix = `${PREFIX}${encodeURIComponent(owner)}:`;
  const keys: string[] = [];
  for (let i = 0; i < (storage.length ?? 0); i++) {
    const name = storage.key?.(i);
    if (name?.startsWith(prefix)) keys.push(name);
  }
  return keys;
}
/** How many unsaved boards this browser holds for an account. */
export const countDrafts = (storage: DraftStorage, owner: string): number =>
  draftKeys(storage, owner).length;
/** Purge only an account that has signed out, even when another account is active. */
export function purgeDraftOwner(storage: DraftStorage, owner: string): void {
  for (const name of draftKeys(storage, owner)) storage.removeItem(name);
  if (storage.getItem(OWNER_KEY) === owner) storage.setItem(OWNER_KEY, "");
}
/** Every account with stored drafts, including accounts that signed out while the app was closed. */
export function draftOwners(storage: DraftStorage): string[] {
  const owners = new Set<string>();
  for (let i = 0; i < (storage.length ?? 0); i++) {
    const name = storage.key?.(i);
    if (!name?.startsWith(PREFIX)) continue;
    const end = name.indexOf(":", PREFIX.length);
    if (end <= PREFIX.length) continue;
    try {
      owners.add(decodeURIComponent(name.slice(PREFIX.length, end)));
    } catch {
      // A malformed key cannot belong to a signed-in account's write path.
    }
  }
  return [...owners];
}
/** Switching accounts changes the write fence without discarding either account's drafts. */
export function activateDraftOwner(storage: DraftStorage, owner: string | null): void {
  const previous = storage.getItem(OWNER_KEY);
  if (owner === null && previous) purgeDraftOwner(storage, previous);
  storage.setItem(OWNER_KEY, owner ?? "");
}
const LONGEST = 16 * 1024 * 1024;
/** Pictures already in the pod stay out of a copy once they weigh more characters than this. */
export const PICTURE_ROOM = 1_000_000;
const weight = (file: unknown) => {
  const data = (file as { dataURL?: unknown } | null)?.dataURL;
  return typeof data === "string" ? data.length : 0;
};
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
        if (name?.startsWith(`${shared}:`)) names.push(name);
      }
      const found = new Map<string, Board>();
      for (const name of names.slice(0, 100)) {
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
