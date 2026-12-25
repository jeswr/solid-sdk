// AUTHORED-BY Codex

import { IndexeddbPersistence } from "y-indexeddb";
import { Doc } from "yjs";
import type { PodSession } from "@/lib/session/pod-session";
import { type DocsStore, isDirectChild, type StoredDocument } from "../lib/model";
import { sameIncarnation } from "../lib/model/incarnation";
import { hasUnconfirmedLocalState } from "./local-state";

const PREFIX = "suite.docs.draft:";
const creations = new Map<string, Promise<unknown>>();
export function draftMirrorName(webId: string, draftId: string): string {
  return `${PREFIX}${JSON.stringify([webId, draftId])}`;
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
  destination?: { session: PodSession; store: DocsStore },
): Promise<LocalDraft[]> {
  if (typeof indexedDB === "undefined" || !indexedDB.databases) return [];
  const drafts: LocalDraft[] = [];
  for (const { name } of await indexedDB.databases()) {
    if (!name?.startsWith(PREFIX)) continue;
    let identity: unknown;
    try {
      identity = JSON.parse(name.slice(PREFIX.length));
    } catch {
      continue;
    }
    if (!Array.isArray(identity) || identity[0] !== webId || typeof identity[1] !== "string")
      continue;
    const doc = new Doc();
    const mirror = new IndexeddbPersistence(name, doc);
    try {
      await mirror.whenSynced;
      const promoted: unknown = await mirror.get("promoted");
      if (promoted) {
        if (
          destination?.session.webId === webId &&
          typeof promoted === "string" &&
          (await mirror.get("startFolder"))
        )
          await withDraftLock(name, () =>
            placeDraft(destination.session, destination.store, mirror, promoted),
          );
        continue;
      }
      if (!(await mirror.get("pending")) && !(await hasUnconfirmedLocalState(mirror))) continue;
      const title: unknown = await mirror.get("title");
      drafts.push({
        id: identity[1],
        title: typeof title === "string" ? title : "Untitled document",
      });
    } finally {
      await mirror.destroy();
      doc.destroy();
    }
  }
  return drafts;
}

/**
 * Run under the draft lock, independently of the page which started the save.
 * A lost reply is safe to repeat. Drive checks for a shortcut to this document
 * before making one. Never re-add one on later opens after the job is done.
 */
export async function placeDraft(
  session: PodSession,
  store: DocsStore,
  mirror: IndexeddbPersistence,
  url: string,
) {
  try {
    const folder: unknown = await mirror.get("startFolder");
    if (
      typeof folder !== "string" ||
      !folder ||
      session.active?.() === false ||
      !isDirectChild(url, store.container)
    )
      return;
    const raw: unknown = await mirror.get("creating");
    if (typeof raw !== "string") return;
    const original = JSON.parse(raw) as StoredDocument;
    if (original?.url !== url || !original.data?.instanceId) return;
    const latest = await store.read(url);
    if (!latest || !sameIncarnation(original, latest) || session.active?.() === false) return;
    const { placeNewDocument } = await import("../../drive/state/place-new");
    if (session.active?.() === false) return;
    const result = await placeNewDocument(session, folder, url);
    if (result !== "retry") await mirror.set("startFolder", "");
  } catch {
    // When the document itself cannot be checked, keep the request with the draft.
  }
}
