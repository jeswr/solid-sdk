// AUTHORED-BY Codex
// AUTHORED-BY Codex GPT-6
import { IndexeddbPersistence } from "y-indexeddb";
import { Doc } from "yjs";
import { editNamespace } from "@/lib/session/edit-scope";
import { draftOwner } from "./draft-owner";
import { hasUnconfirmedLocalState } from "./local-state";

const PREFIX = "suite.docs.draft:";
const creations = new Map<string, Promise<unknown>>();
export function draftLock(webId: string, draftId: string): string {
  return `${PREFIX}${JSON.stringify([webId, draftId])}`;
}

export class UnassignedDraftError extends Error {}

export async function draftMirrorName(
  webId: string,
  draftId: string,
  storageUrl: string,
  claim: boolean,
): Promise<string> {
  const namespace = editNamespace(storageUrl);
  const scoped = `${PREFIX}${JSON.stringify([webId, draftId, namespace])}`;
  const old = draftLock(webId, draftId);
  if (typeof indexedDB === "undefined") return scoped;
  const names = await indexedDB.databases?.().catch(() => undefined);
  if (names && !names.some(({ name }) => name === old)) return scoped;
  return withDraftLock(old, async () => {
    // Never load the old Y.Doc into the editor before checking the destination.
    const doc = new Doc();
    const mirror = new IndexeddbPersistence(old, doc);
    try {
      await mirror.whenSynced;
      const waiting = (await mirror.get("pending")) || (await hasUnconfirmedLocalState(mirror));
      const owner = await draftOwner(await mirror._db, claim && waiting ? namespace : undefined);
      if (!owner && waiting) throw new UnassignedDraftError();
      return owner === namespace ? old : scoped;
    } finally {
      await mirror.destroy();
      doc.destroy();
    }
  });
}

/** Serialise promotion across tabs, including a reload during the first PUT. */
export async function withDraftLock<T>(name: string, create: () => Promise<T>): Promise<T> {
  if (typeof navigator !== "undefined" && navigator.locks)
    return navigator.locks.request(name, create);
  const previous = creations.get(name);
  const current = (async () => {
    await previous?.catch(() => {});
    return create();
  })();
  creations.set(name, current);
  try {
    return await current;
  } finally {
    if (creations.get(name) === current) creations.delete(name);
  }
}

/** A fresh /new navigation gets an id; reloading its URL resumes that tab's draft. */
export function currentDraftId(): string {
  const url = new URL(window.location.href);
  const existing = url.searchParams.get("draft");
  if (existing) return existing;
  const id = crypto.randomUUID();
  url.searchParams.set("draft", id);
  window.history.replaceState(window.history.state, "", url);
  return id;
}

export interface LocalDraft {
  id: string;
  title: string;
}
/** Enumerate mirrors individually; opening the list must never merge their Y.Docs. */
export async function listLocalDrafts(
  webId: string,
  storageUrl: string,
  unreadable?: () => void,
): Promise<LocalDraft[]> {
  if (typeof indexedDB === "undefined" || !indexedDB.databases) return [];
  const namespace = editNamespace(storageUrl);
  const drafts: LocalDraft[] = [];
  for (const { name } of await indexedDB.databases()) {
    if (!name?.startsWith(PREFIX)) continue;
    let identity: unknown;
    try {
      identity = JSON.parse(name.slice(PREFIX.length));
    } catch {
      continue;
    }
    if (
      !Array.isArray(identity) ||
      identity[0] !== webId ||
      typeof identity[1] !== "string" ||
      (identity.length !== 2 && (identity.length !== 3 || identity[2] !== namespace))
    )
      continue;
    const doc = new Doc();
    const mirror = new IndexeddbPersistence(name, doc);
    try {
      await mirror.whenSynced;
      if (await mirror.get("promoted")) continue;
      if (!(await mirror.get("pending")) && !(await hasUnconfirmedLocalState(mirror))) continue;
      const owner = identity.length === 2 ? await draftOwner(await mirror._db) : namespace;
      if (owner && owner !== namespace) continue;
      const title: unknown = owner ? await mirror.get("title") : "Draft on this device";
      drafts.push({
        id: identity[1],
        title: typeof title === "string" ? title : "Untitled document",
      });
    } catch (error) {
      if (!unreadable) throw error;
      unreadable();
    } finally {
      await mirror.destroy();
      doc.destroy();
    }
  }
  return drafts;
}
