// AUTHORED-BY GPT-6.3 Astra
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";
import { CHAT_STATE_PREFIX as PREFIX } from "@/lib/chat-blocked";

export const pollDraftKey = (room: string) => `${room}#poll`;
export const isPollDraft = (room: string) => room.endsWith("/#poll");
const draftPrefix = `${PREFIX}draft:`;

/** The first version uses the original room key. A later sign-in never writes to
 * a key an earlier Discard may still be removing, even without Web Locks. */
export function draftKey(webId: string, room: string, version = "") {
  return draftPrefix + JSON.stringify(version ? [webId, room, null, version] : [webId, room]);
}

// When writes are blocked, even replacing a stamp can fail. This tab can still
// cancel its own writers. A different stamp from another tab always wins.
interface LocalVersion {
  previous: string | null;
  version: string;
}
const versions = new WeakMap<Storage, Map<string, LocalVersion>>();

/** One random version per explicit Discard. Leave neither words nor a WebID in the stamp. */
export class DraftVersions {
  readonly key: string;
  constructor(webId: string) {
    this.key = `${PREFIX}discard:${bytesToHex(sha256(utf8ToBytes(webId)))}`;
  }

  read(): string {
    const stored = localStorage.getItem(this.key);
    const local = versions.get(localStorage)?.get(this.key);
    if (local && local.previous === stored) return local.version;
    return stored ?? "";
  }

  /** Never save a draft under a version a reload could not find. */
  publishPending(): void {
    if (typeof window === "undefined") return;
    const store = versions.get(localStorage);
    const local = store?.get(this.key);
    if (!local) return;
    if (local.previous === localStorage.getItem(this.key))
      localStorage.setItem(this.key, local.version);
    store?.delete(this.key);
  }

  advance(ownDraft: (key: string) => boolean): string | undefined {
    const next = crypto.randomUUID();
    const store = versions.get(localStorage) ?? new Map<string, LocalVersion>();
    versions.set(localStorage, store);
    store.set(this.key, { previous: localStorage.getItem(this.key), version: next });
    try {
      this.publishPending();
    } catch {
      // At quota even the stamp may not fit. Free only drafts being discarded,
      // retrying before the regular sweep and yielding to a concurrent Discard.
      for (const key of storageKeys()) {
        if (!ownDraft(key)) continue;
        if (this.read() !== next) return undefined;
        localStorage.removeItem(key);
        try {
          this.publishPending();
          break;
        } catch {
          // Try again after releasing the next draft.
        }
      }
    }
    return next;
  }
}

export interface DraftEntry {
  text: string;
  version: string;
  at: number;
  revision?: string;
  /** If storage filled up, remember which saved copy these live edits replaced. */
  unsavedFrom?: Pick<DraftEntry, "text" | "revision">;
}

/** A marker has no words. A retry copy is needed only when another tab has
 * already replaced the room draft by the time Create gets the lock. */
export function draftPart(
  webId: string,
  room: string,
  revision: string,
  version: string,
  retry = false,
) {
  const parts = [webId, room, revision];
  if (version || retry) parts.push(version);
  if (retry) parts.push("retry");
  return draftPrefix + JSON.stringify(parts);
}

/** Another tab may remove a key while we enumerate, shifting a draft past the cursor.
 * Recheck a changed listing, without spinning forever against an active writer. */
export function storageKeys(): Set<string> {
  const keys = new Set<string>();
  for (let pass = 0; pass < 3; pass++) {
    const length = localStorage.length;
    for (let index = 0; index < length; index++) {
      const key = localStorage.key(index);
      if (key !== null) keys.add(key);
    }
    if (localStorage.length === length && keys.size === length) break;
  }
  return keys;
}

/** A tab running the earlier release can pause between setting a bare UUID marker
 * and joining the lock queue. Only an explicit Discard can cancel that writer. */
const legacyRevision = /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i;
const writing = new Set<string>();

export const legacyMarker = (revision: string) => legacyRevision.test(revision);

export function mayBeWriting(revision: string): boolean {
  return legacyMarker(revision) || writing.has(revision);
}

/** Only the synchronous storage update takes the lock. A refused request can still
 * save directly. Never run a callback twice if the update itself failed. */
export async function withPollLock(
  name: string,
  update: () => void,
  waiting?: () => void,
): Promise<void> {
  let entered = false;
  try {
    const locks = globalThis.navigator?.locks;
    if (locks) {
      const saved = locks.request(name, () => {
        entered = true;
        update();
      });
      if (!entered) waiting?.();
      await saved;
      return;
    }
  } catch (error) {
    if (entered) throw error;
  }
  update();
}

export function markWriting(revision: string, pending: boolean) {
  if (pending) writing.add(revision);
  else writing.delete(revision);
}
