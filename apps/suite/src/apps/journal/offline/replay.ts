// AUTHORED-BY Codex GPT-6
import {
  createJournalStore,
  type EntryData,
  type JournalEntry,
  JournalPrivacyError,
  type JournalStore,
  serializeEntry,
} from "@jeswr/solid-journal";
import { type StorageClient, StorageError } from "@jeswr/storage-client";
import type { ReplayDelegate } from "@jeswr/suite-sdk/offline";
import { z } from "zod";
import { strongVersion } from "@/lib/session/edit-scope";
import { outboxTransport } from "@/shell/lib/real-outbox";
import type { EditVersions } from "@/shell/sync/edit-context";
import { decodeEntry, journalFolder, type Owner } from "./entry";

const conflict = (url: string) =>
  new StorageError("precondition-failed", { url, method: "PUT", status: 412 });
const collision = (error: unknown) =>
  error instanceof StorageError && (error.status === 412 || error.code === "precondition-failed");

async function same(entry: JournalEntry, next: EntryData) {
  return (await serializeEntry(entry.url, entry)) === (await serializeEntry(entry.url, next));
}

/**
 * Keep the model's privacy checks, conditional writes and typed serialization. Only the
 * create-only names come from the queue so an interrupted send cannot make two copies.
 */
function writer(
  client: StorageClient,
  url: string,
  webId: string,
  fetch: typeof globalThis.fetch,
  demo: boolean,
  signal: AbortSignal,
): JournalStore {
  const storage: StorageClient = {
    ...client,
    ...(demo
      ? {
          features: {
            ...client.features,
            accessControl: { state: "available", evidence: "demo", detail: { model: "wac" } },
          },
        }
      : {}),
    create: (container, body, opts) =>
      client.create(container, body, {
        ...opts,
        ...(opts?.kind === "container" ? {} : { name: url.slice(container.length) }),
        signal,
      }),
    write: (target, body, opts) => {
      if (target !== url || !strongVersion(opts?.ifMatch)) throw conflict(target);
      return client.write(target, body, { ...opts, signal });
    },
    read: (target, opts) => client.read(target, { ...opts, signal }),
    readRdf: (target, opts) => client.readRdf(target, { ...opts, signal }),
    head: (target, opts) => client.head(target, { ...opts, signal }),
    // Only the Journal store's conditional cleanup of a just-uploaded photo.
    delete: (target, opts) => {
      if (target !== url || !strongVersion(opts?.ifMatch) || target.endsWith(".ttl"))
        throw conflict(target);
      return client.delete(target, { ...opts, signal });
    },
  };
  return createJournalStore(
    storage,
    null,
    webId,
    outboxTransport(fetch, () => !signal.aborted, signal),
  );
}

const describe = (entry: JournalEntry) =>
  [
    entry.title,
    entry.text,
    entry.mood,
    entry.location,
    entry.weather,
    ...(entry.tags ?? []),
    entry.images?.length
      ? entry.images.length === 1
        ? "1 photo"
        : `${entry.images.length} photos`
      : undefined,
  ]
    .filter(Boolean)
    .join("\n");

/** The sync sheet never holds private text. Read it only when the person asks to compare. */
export async function reviewJournal(
  owner: Owner,
  url: string,
  body: Uint8Array | null,
  client: StorageClient,
  fetch: typeof globalThis.fetch,
  demo: boolean,
  signal: AbortSignal,
): Promise<EditVersions> {
  const { entry } = decodeEntry(owner, url, body);
  const store = writer(client, url, owner.webId, fetch, demo, signal);
  const current = await store.read(url).catch(() => undefined);
  return {
    mine: describe(entry),
    theirs: current && describe(current),
    etag: current?.etag,
    canCopy: true,
  };
}

export function journalReplay(
  owner: Owner,
  fetch: typeof globalThis.fetch,
  demo: boolean,
): ReplayDelegate {
  return async (delivery, { storage, signal }) => {
    const folder = journalFolder(owner.storageUrl);
    const { url, revision } = z
      .object({ url: z.string(), revision: z.string() })
      .parse(delivery.assertions);
    const { original, entry, pictures, revision: stored } = decodeEntry(owner, url, delivery.body);
    const copy = delivery.purpose === "resolve-both";
    const choosing = delivery.purpose === "resolve-mine";
    if (
      stored !== revision ||
      storage.protocol !== "solid" ||
      storage.root !== new URL(owner.storageUrl).href ||
      (copy ? delivery.container !== folder : delivery.url !== url) ||
      delivery.op !== (copy || (!original && !choosing) ? "create" : "write") ||
      (choosing && !strongVersion(delivery.ifMatch)) ||
      (!choosing && !copy && original && !original.previous && original.etag !== delivery.ifMatch)
    )
      throw new Error("This journal change does not match this storage.");

    const at = (target: string) => writer(storage, target, owner.webId, fetch, demo, signal);
    const destination = copy ? `${folder}${revision}-copy.ttl` : url;
    const store = at(destination);
    if (copy || (!original && !choosing)) {
      // A first entry can predate the journal folder. The model establishes owner-only
      // access on a folder it just created. It never repairs an existing one here.
      try {
        await storage.head(folder, { revalidate: true, signal });
      } catch (error) {
        if (!(error instanceof StorageError && error.code === "not-found")) throw error;
        await store.initialize();
      }
    }
    let existing: JournalEntry | undefined;
    if (!copy && (original || choosing)) {
      // Never take the pod's newest version as the base of an older edit. Only this device's
      // preceding entry, verified in full, can turn a provisional version into a pod ETag.
      try {
        const current = await store.read(url);
        if (await same(current, entry)) return;
        if (!strongVersion(current.etag)) throw conflict(url);
        const expected = choosing ? delivery.ifMatch : original?.etag;
        if (original?.previous && !choosing) {
          if (!(await same(current, original.previous))) throw conflict(url);
        } else if (current.etag !== expected) throw conflict(url);
        existing = current;
      } catch (error) {
        if (error instanceof StorageError && error.code === "not-found") throw conflict(url);
        if (error instanceof JournalPrivacyError) {
          // A deleted entry has no access document to verify. Ask only for its status,
          // never read past a failed privacy check or recreate it without a choice.
          try {
            await storage.head(url, { revalidate: true, signal });
          } catch (status) {
            if (status instanceof StorageError && status.code === "not-found") throw conflict(url);
          }
        }
        throw error;
      }
    }
    for (const photo of pictures) {
      signal.throwIfAborted();
      const upload = at(photo.url);
      try {
        await upload.attach(photo.blob);
      } catch (error) {
        if (!collision(error)) throw error;
        const saved = await upload.photo(photo.url);
        const bytes = new Uint8Array(await saved.arrayBuffer());
        if (
          bytes.length !== photo.bytes.length ||
          !bytes.every((byte, i) => byte === photo.bytes[i])
        )
          throw conflict(url);
      }
    }
    signal.throwIfAborted();
    try {
      await store.save(entry, existing);
    } catch (error) {
      if (!collision(error)) throw error;
      // A different or unreadable reservation is never adopted, even when it is empty.
      const saved = await store.read(destination).catch(() => undefined);
      if (!saved || !(await same(saved, entry))) throw conflict(url);
    }
  };
}
