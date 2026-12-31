// AUTHORED-BY Codex
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY GPT-6.3 Astra
import { isDirectChild } from "@jeswr/solid-docs/layout";
import type { IndexeddbPersistence } from "y-indexeddb";
import { withBrowserLock as withDraftLock } from "@/lib/browser-lock";
import { encodeRef } from "@/lib/refs";
import { mirrorFields } from "@/lib/session/device-databases";
import { editNamespace } from "@/lib/session/edit-scope";
import type { PodSession } from "@/lib/session/pod-session";
import type { DocsStore, StoredDocument } from "../lib/model";
import { sameIncarnation } from "../lib/model/incarnation";
import { draftOwner } from "./draft-owner";
import { updateMirrorMetadata } from "./mirror-metadata";

const PREFIX = "suite.docs.draft:";

export { withDraftLock };
/** One lock for a draft, whichever name its database has. */
export function draftLock(webId: string, draftId: string): string {
  return `${PREFIX}${JSON.stringify([webId, draftId])}`;
}

/** An older draft that names no pod. The person decides where it is saved. */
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
  // Never load the old Y.Doc into the editor before checking the destination.
  return withDraftLock(old, () =>
    withDraftMirror(old, async (mirror) => {
      const waiting = (await mirror.get("pending")) || (await unconfirmed(mirror));
      const owner = await draftOwner(await mirror._db, claim && waiting ? namespace : undefined);
      if (!owner && waiting) throw new UnassignedDraftError();
      return owner === namespace ? old : scoped;
    }),
  );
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
async function draftNames(webId: string, storageUrl: string) {
  if (typeof indexedDB === "undefined" || !indexedDB.databases) return [];
  const namespace = editNamespace(storageUrl);
  const drafts: { name: string; id: string; scoped: boolean }[] = [];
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
    drafts.push({ name, id: identity[1], scoped: identity.length === 3 });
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

async function unconfirmed(mirror: IndexeddbPersistence) {
  const { hasUnconfirmedLocalState } = await import("./local-state");
  return hasUnconfirmedLocalState(mirror);
}
const hasWords = (name: string) => withDraftMirror(name, unconfirmed);

// A definite refusal ends automatic retries. Only the original button may
// try that folder again, and only while the draft still has the expected value.
interface FolderRetry {
  folder: string;
  expected: string;
  instanceId: string;
}

function finishPlacement(
  session: PodSession,
  store: DocsStore,
  { name, id }: { name: string; id: string },
  url: string,
  retry?: FolderRetry,
) {
  return withDraftLock(draftLock(session.webId, id), async () => {
    // An explicit retry can resume the closing app's save for the same account.
    if (retry ? mayFinish(session) : session.active?.() !== false)
      await withDraftMirror(name, (mirror) => placeDraft(session, store, mirror, url, id, retry));
  });
}

/** A closed tab may leave either a draft waiting to be saved or just a folder
 * entry to finish. Never replay the other documents to check for this work. */
export async function resumeFolderDocuments(session: PodSession, folder: string): Promise<boolean> {
  if (session.active?.() === false || !folder.startsWith(session.storageUrl)) return false;
  const target = encodeRef(folder);
  let refresh = false;
  for (const { name, id } of await draftNames(session.webId, session.storageUrl)) {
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
        await finishPlacement(session, docsStoreFor(session), { name, id }, promoted);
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
  storageUrl: string,
  /** One draft that can't be read must not hide the others. */
  unreadable?: () => void,
  destination?: { session: PodSession; store: DocsStore },
): Promise<LocalDraft[]> {
  const drafts: LocalDraft[] = [];
  const namespace = editNamespace(storageUrl);
  for (const { name, id, scoped } of await draftNames(webId, storageUrl)) {
    try {
      const [promoted, folder, pending, title, storage] = await mirrorFields(name, [
        "promoted",
        "startFolder",
        "pending",
        "title",
        "startStorage",
      ]);
      if (storage !== undefined && storage !== storageUrl) continue;
      if (promoted) {
        if (destination?.session.webId === webId && typeof promoted === "string" && folder)
          await finishPlacement(destination.session, destination.store, { name, id }, promoted);
        continue;
      }
      if (!pending && !(await hasWords(name))) continue;
      const owner = scoped
        ? namespace
        : await withDraftMirror(name, async (mirror) => draftOwner(await mirror._db));
      if (owner && owner !== namespace) continue;
      drafts.push({
        id,
        title: !owner
          ? "Draft on this device"
          : typeof title === "string"
            ? title
            : "Untitled document",
      });
    } catch (error) {
      if (!unreadable) throw error;
      unreadable();
    }
  }
  return drafts;
}

/** A first save may finish just after its page is left; one of a closed account may not. */
export const mayFinish = (session: PodSession) =>
  (session.canFinishSave ?? session.active)?.() !== false;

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
  id: string,
  retry?: FolderRetry,
) {
  try {
    const saved: unknown = await mirror.get("startFolder");
    if (typeof saved !== "string" || (retry && saved !== retry.expected)) return;
    const folder = retry?.folder ?? saved;
    if (
      !folder ||
      (await mirror.get("startStorage")) !== session.storageUrl ||
      !mayFinish(session) ||
      !isDirectChild(url, store.container)
    )
      return;
    const raw: unknown = await mirror.get("creating");
    if (typeof raw !== "string") return;
    const original = JSON.parse(raw) as StoredDocument;
    const instanceId = original?.data?.instanceId;
    if (original?.url !== url || !instanceId || (retry && retry.instanceId !== instanceId)) return;
    const latest = await store.read(url);
    if (
      !latest ||
      !sameIncarnation(original, latest) ||
      original.data.creator !== latest.data.creator ||
      !mayFinish(session)
    )
      return;
    const { placeNewDocument } = await import("../../drive/state/place-new");
    if (!mayFinish(session)) return;
    const draft = { name: mirror.name, id };
    const result = await placeNewDocument(session, folder, url, latest.data.title, {
      identity: { instanceId, creator: original.data.creator },
      retry: (pending) =>
        finishPlacement(session, store, draft, url, {
          folder,
          expected: pending ? saved : "",
          instanceId,
        }),
    });
    if (saved && result !== "retry")
      await updateMirrorMetadata(
        mirror,
        (fields) =>
          fields.startStorage === session.storageUrl &&
          fields.startFolder === folder &&
          fields.creating === raw
            ? { startFolder: "" }
            : undefined,
        () => mayFinish(session),
        undefined,
        { openingDraft: true },
      );
  } catch (error) {
    // When the document itself cannot be checked, keep the request with the draft.
    if (retry) throw error;
  }
}
