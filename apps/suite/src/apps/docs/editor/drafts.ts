// AUTHORED-BY Codex

import { isDirectChild } from "@jeswr/solid-docs/layout";
import type { IndexeddbPersistence } from "y-indexeddb";
import { withBrowserLock as withDraftLock } from "@/lib/browser-lock";
import { encodeRef } from "@/lib/refs";
import { mirrorFields } from "@/lib/session/device-databases";
import type { PodSession } from "@/lib/session/pod-session";
import type { DocsStore, StoredDocument } from "../lib/model";
import { sameIncarnation } from "../lib/model/incarnation";
import { updateMirrorMetadata } from "./mirror-metadata";

const PREFIX = "suite.docs.draft:";

export { withDraftLock };
export function draftMirrorName(webId: string, draftId: string): string {
  return `${PREFIX}${JSON.stringify([webId, draftId])}`;
}

export class DraftStorageError extends Error {
  constructor() {
    super("This draft belongs to another pod");
  }
}

/** Older mirrors are named by account and draft alone. Keep their names so
 * existing tabs still find their work. Check and record the destination in
 * one transaction, before showing a draft or attempting to save it. */
export async function claimDraftStorage(
  mirror: IndexeddbPersistence,
  storage: string,
  container: string,
  folder?: string,
) {
  const accepted = await updateMirrorMetadata(
    mirror,
    (fields) => {
      if (fields.startStorage !== undefined && fields.startStorage !== storage) return;
      const own = (url: unknown) => typeof url === "string" && isDirectChild(url, container);
      if (fields.promoted !== undefined && !own(fields.promoted)) return;
      try {
        if (fields.allocatedUrl !== undefined && !own(JSON.parse(String(fields.allocatedUrl))))
          return;
        if (
          !fields.promoted &&
          fields.creating !== undefined &&
          !own(JSON.parse(String(fields.creating))?.url)
        )
          return;
      } catch {
        return;
      }
      const fresh =
        !fields.pending && !fields.creating && !fields.promoted && fields.startFolder === undefined;
      return {
        ...(fields.startStorage === undefined && { startStorage: storage }),
        ...(fresh && folder && { startFolder: folder }),
      };
    },
    () => true,
    undefined,
    { openingDraft: true },
  );
  if (!accepted) throw new DraftStorageError();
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
async function draftNames(webId: string) {
  if (typeof indexedDB === "undefined" || !indexedDB.databases) return [];
  const drafts: { name: string; id: string }[] = [];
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
    drafts.push({ name, id: identity[1] });
  }
  return drafts;
}

/** Only replay a draft when its metadata cannot answer the question. */
async function withDraftMirror<T>(
  name: string,
  read: (mirror: IndexeddbPersistence) => Promise<T>,
) {
  const [{ Doc }, { IndexeddbPersistence }] = await Promise.all([
    import("yjs"),
    import("y-indexeddb"),
  ]);
  const doc = new Doc();
  const mirror = new IndexeddbPersistence(name, doc);
  try {
    await mirror.whenSynced;
    return await read(mirror);
  } finally {
    await mirror.destroy();
    doc.destroy();
  }
}

async function hasWords(name: string) {
  const { hasUnconfirmedLocalState } = await import("./local-state");
  return withDraftMirror(name, (mirror) => hasUnconfirmedLocalState(mirror));
}

function finishPlacement(session: PodSession, store: DocsStore, name: string, url: string) {
  return withDraftLock(name, async () => {
    if (session.active?.() !== false)
      await withDraftMirror(name, (mirror) => placeDraft(session, store, mirror, url));
  });
}

/** A closed tab may leave either a draft waiting to be saved or just a folder
 * entry to finish. Never replay the other documents to check for this work. */
export async function resumeFolderDocuments(session: PodSession, folder: string): Promise<boolean> {
  if (session.active?.() === false || !folder.startsWith(session.storageUrl)) return false;
  const target = encodeRef(folder);
  let refresh = false;
  for (const { name, id } of await draftNames(session.webId)) {
    try {
      const [requested, storage, pending, promoted] = await mirrorFields(name, [
        "startFolder",
        "startStorage",
        "pending",
        "promoted",
      ]);
      if (requested !== target || storage !== session.storageUrl) continue;
      if (typeof promoted === "string") {
        const { docsStoreFor } = await import("../hooks/use-docs-store");
        await finishPlacement(session, docsStoreFor(session), name, promoted);
      } else {
        // The last keystroke can reach IndexedDB just before its "pending" marker.
        if (!pending && !(await hasWords(name))) continue;
        const { DocumentPersistence } = await import("./persistence");
        if (session.active?.() === false) break;
        const runtime = new DocumentPersistence(session, id);
        try {
          // The editor's save takes the same lock and reuses any reserved address.
          await runtime.open();
          if (session.active?.() !== false) await runtime.flush();
        } finally {
          runtime.online = false;
          await runtime.destroy();
        }
      }
      refresh = true;
    } catch {
      // The device copy remains available from Docs, even if the pod is offline.
    }
  }
  return refresh;
}

/** Enumerate mirrors individually; opening the list must never merge their Y.Docs. */
export async function listLocalDrafts(
  webId: string,
  destination?: { session: PodSession; store: DocsStore },
): Promise<LocalDraft[]> {
  const drafts: LocalDraft[] = [];
  for (const { name, id } of await draftNames(webId)) {
    try {
      const [promoted, folder, pending, title, storage] = await mirrorFields(name, [
        "promoted",
        "startFolder",
        "pending",
        "title",
        "startStorage",
      ]);
      if (destination && storage !== undefined && storage !== destination.session.storageUrl)
        continue;
      if (promoted) {
        if (destination?.session.webId === webId && typeof promoted === "string" && folder)
          await finishPlacement(destination.session, destination.store, name, promoted);
        continue;
      }
      if (!pending && !(await hasWords(name))) continue;
      drafts.push({ id, title: typeof title === "string" ? title : "Untitled document" });
    } catch {
      // One mirror closing in a different tab cannot hide the other drafts.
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
  openShare?: () => void,
) {
  try {
    const folder: unknown = await mirror.get("startFolder");
    if (
      typeof folder !== "string" ||
      !folder ||
      (await mirror.get("startStorage")) !== session.storageUrl ||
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
    const result = await placeNewDocument(session, folder, url, openShare);
    if (result !== "retry") await mirror.set("startFolder", "");
  } catch {
    // When the document itself cannot be checked, keep the request with the draft.
  }
}
