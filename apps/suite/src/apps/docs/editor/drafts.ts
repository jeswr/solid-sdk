// AUTHORED-BY Codex
// AUTHORED-BY Codex GPT-6
import { isDirectChild } from "@jeswr/solid-docs/layout";
import type { IndexeddbPersistence } from "y-indexeddb";
import { withBrowserLock as withDraftLock } from "@/lib/browser-lock";
import { encodeRef } from "@/lib/refs";
import { mirrorFields, unreadableDraft } from "@/lib/session/device-databases";
import { editNamespace } from "@/lib/session/edit-scope";
import type { PodSession } from "@/lib/session/pod-session";
import type { DocsStore, StoredDocument } from "../lib/model";
import { sameIncarnation } from "../lib/model/incarnation";
import { draftOwner, InvalidDraftAddress, recordedOwner } from "./draft-owner";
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
  return withDraftLock(old, async () => {
    try {
      // A corrupt or foreign legacy mirror cannot take precedence over an
      // existing scoped one. Inspect the address before replaying any updates.
      if (names?.some(({ name }) => name === scoped)) {
        const [promoted, creating, assigned] = await mirrorFields(old, [
          "promoted",
          "creating",
          "draftStorage",
        ]);
        const owner = recordedOwner(promoted, creating, assigned);
        if (owner && owner !== namespace) return scoped;
      }
      return await withDraftMirror(old, async (mirror) => {
        const waiting = (await mirror.get("pending")) || (await unconfirmed(mirror));
        const owner = await draftOwner(await mirror._db, claim && waiting ? namespace : undefined);
        if (!owner && waiting) throw new UnassignedDraftError();
        return owner === namespace ? old : scoped;
      });
    } catch (error) {
      // The list can offer a working pod copy alongside a damaged older one.
      if (error instanceof InvalidDraftAddress && names?.some(({ name }) => name === scoped))
        return scoped;
      throw error;
    }
  });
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

export type BrokenDraft = NonNullable<Awaited<ReturnType<typeof unreadableDraft>>>;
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

function finishPlacement(
  session: PodSession,
  store: DocsStore,
  { name, id }: { name: string; id: string },
  url: string,
) {
  return withDraftLock(draftLock(session.webId, id), async () => {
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
  unreadable?: (draft?: BrokenDraft) => void,
  destination?: { session: PodSession; store: DocsStore },
): Promise<LocalDraft[]> {
  const drafts: LocalDraft[] = [];
  const namespace = editNamespace(storageUrl);
  for (const { name, id, scoped } of await draftNames(webId, storageUrl)) {
    try {
      const [promoted, folder, pending, title, storage, creating, assigned] = await mirrorFields(
        name,
        ["promoted", "startFolder", "pending", "title", "startStorage", "creating", "draftStorage"],
      );
      if (storage !== undefined && storage !== storageUrl) continue;
      const owner = scoped ? namespace : recordedOwner(promoted, creating, assigned);
      if (owner && owner !== namespace) continue;
      if (promoted) {
        if (destination?.session.webId === webId && typeof promoted === "string" && folder)
          await finishPlacement(destination.session, destination.store, { name, id }, promoted);
        continue;
      }
      if (!pending && !(await hasWords(name))) continue;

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
      const broken =
        error instanceof InvalidDraftAddress && name === draftLock(webId, id)
          ? await unreadableDraft(webId, id, storageUrl).catch(() => undefined)
          : undefined;
      unreadable(
        broken && {
          id,
          discard: (active) => withDraftLock(name, () => broken.discard(active)).catch(() => false),
        },
      );
    }
  }
  return drafts;
}

/**
 * Run under the draft lock, independently of the page which started the save.
 * A lost reply is safe to repeat. Drive checks for a shortcut to this document
 * before making one. Never re-add one on later opens after the job is done.
 */
/** A first save may finish just after its page is left; one of a closed account may not. */
export const mayFinish = (session: PodSession) =>
  (session.canFinishSave ?? session.active)?.() !== false;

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
      (await mirror.get("startStorage")) !== session.storageUrl ||
      !mayFinish(session) ||
      !isDirectChild(url, store.container)
    )
      return;
    const raw: unknown = await mirror.get("creating");
    if (typeof raw !== "string") return;
    const original = JSON.parse(raw) as StoredDocument;
    if (original?.url !== url || !original.data?.instanceId) return;
    const latest = await store.read(url);
    if (!latest || !sameIncarnation(original, latest) || !mayFinish(session)) return;
    const { placeNewDocument } = await import("../../drive/state/place-new");
    if (!mayFinish(session)) return;
    const result = await placeNewDocument(session, folder, url, latest.data.title);
    if (result !== "retry") await mirror.set("startFolder", "");
  } catch {
    // When the document itself cannot be checked, keep the request with the draft.
  }
}
