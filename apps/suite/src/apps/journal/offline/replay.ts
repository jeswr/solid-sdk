// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex GPT-6

import { serialize } from "@jeswr/rdf-serialize";
import {
  createJournalStore,
  type EntryData,
  type JournalEntry,
  JournalPrivacyError,
  type JournalStore,
  serializeEntry,
} from "@jeswr/solid-journal";
import { type StorageClient, StorageError } from "@jeswr/storage-client";
import type { Outbox, ReplayDelegate } from "@jeswr/suite-sdk/offline";
import { z } from "zod";
import { accessDenied } from "@/lib/bin";
import { strongVersion } from "@/lib/session/edit-scope";
import { outboxTransport } from "@/shell/lib/real-outbox";
import type { EditVersions } from "@/shell/sync/edit-context";
import { photoCleanup } from "../lib/data/store";
import { decodeEntry, JOURNAL_REPLAY, journalFolder, type Owner } from "./entry";

const conflict = (url: string) =>
  new StorageError("precondition-failed", { url, method: "PUT", status: 412 });
const collision = (error: unknown) =>
  error instanceof StorageError && (error.status === 412 || error.code === "precondition-failed");

async function same(entry: JournalEntry, next: EntryData) {
  return (await serializeEntry(entry.url, entry)) === (await serializeEntry(entry.url, next));
}

async function samePhoto(saved: Blob, expected: Blob) {
  if (saved.size !== expected.size || saved.type !== expected.type) return false;
  const bytes = new Uint8Array(await saved.arrayBuffer());
  const original = new Uint8Array(await expected.arrayBuffer());
  return bytes.every((byte, i) => byte === original[i]);
}

// A prefix declaration leaves the model's empty reservation an empty graph.
// The independent nonce contains no entry data. If the pod rewrites the
// document and loses the marker, a retry cannot claim it.
function emptyReservation(nonce: string) {
  return serialize([], {
    prefixes: { reservation: `urn:uuid:${nonce}` },
    emptyAsEmptyString: false,
  });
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
  reservation?: string,
): JournalStore {
  let marker: string | undefined;
  let resuming = false;
  const cleanup = photoCleanup();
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
    async create(container, body, opts) {
      if (opts?.kind === "container") return client.create(container, body, { ...opts, signal });
      if (reservation && body === "" && url.endsWith(".ttl"))
        marker = await emptyReservation(reservation);
      try {
        return await client.create(container, marker ?? body, {
          ...opts,
          name: url.slice(container.length),
          signal,
        });
      } catch (error) {
        if (!marker || !collision(error)) throw error;
        // Let the store verify privacy, then read the reservation with a
        // fresh ETag. Only the exact marked document can be filled in.
        resuming = true;
        return { url, created: false, etag: null };
      }
    },
    write: (target, body, opts) => {
      if (target !== url || !strongVersion(opts?.ifMatch)) throw conflict(target);
      return client.write(target, body, { ...opts, signal });
    },
    async read(target, opts) {
      const read = await client.read(target, { ...opts, signal });
      if (target !== url || !marker) return read;
      return {
        ...read,
        async text() {
          const value = await read.text();
          if (value === marker) return "";
          if (resuming) throw conflict(url);
          return value;
        },
      };
    },
    readRdf: (target, opts) => client.readRdf(target, { ...opts, signal }),
    head: (target, opts) => client.head(target, { ...opts, signal }),
    // Only the Journal store's conditional cleanup of a just-uploaded photo.
    async delete(target, opts) {
      if (target !== url || !strongVersion(opts?.ifMatch) || target.endsWith(".ttl"))
        throw conflict(target);
      try {
        return await client.delete(target, { ...opts, signal });
      } catch (error) {
        if (accessDenied(error)) cleanup.refused(target);
        throw error;
      }
    },
  };
  return cleanup.watch(
    createJournalStore(
      storage,
      null,
      webId,
      outboxTransport(fetch, () => !signal.aborted, signal),
    ),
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
  client: StorageClient | null,
  fetch: typeof globalThis.fetch,
  demo: boolean,
  signal: AbortSignal,
): Promise<EditVersions> {
  const { entry } = decodeEntry(owner, url, body);
  const current = client
    ? await writer(client, url, owner.webId, fetch, demo, signal)
        .read(url)
        .catch(() => undefined)
    : undefined;
  return {
    mine: describe(entry),
    theirs: current && describe(current),
    etag: current?.etag,
    canCopy: true,
  };
}

const waitingForEarlier = "An earlier change to this journal entry needs to sync first.";

export function journalReplay(
  owner: Owner,
  fetch: typeof globalThis.fetch,
  demo: boolean,
  outbox?: Outbox,
): ReplayDelegate {
  const deliver: ReplayDelegate = async (delivery, { storage, signal }) => {
    const folder = journalFolder(owner.storageUrl);
    const { url, revision } = z
      .object({ url: z.string(), revision: z.string() })
      .parse(delivery.assertions);
    const {
      original,
      entry,
      pictures,
      reservation,
      revision: stored,
    } = decodeEntry(owner, url, delivery.body);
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
    const store = writer(storage, destination, owner.webId, fetch, demo, signal, reservation);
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
    let alreadySaved = false;
    if (!copy && (original || choosing)) {
      // Never take the pod's newest version as the base of an older edit. Only this device's
      // preceding entry, verified in full, can turn a provisional version into a pod ETag.
      try {
        const current = await store.read(url);
        existing = current;
        alreadySaved = await same(current, entry);
        if (!alreadySaved) {
          if (!strongVersion(current.etag)) throw conflict(url);
          const expected = choosing ? delivery.ifMatch : original?.etag;
          if (original?.previous && !choosing) {
            if (!(await same(current, original.previous))) throw conflict(url);
          } else if (current.etag !== expected) throw conflict(url);
        }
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
    const images = [...(entry.images ?? [])];
    for (const photo of pictures) {
      signal.throwIfAborted();
      const keep = async (target: string) => {
        const upload = at(target);
        try {
          await upload.attach(photo.blob);
          return true;
        } catch (error) {
          if (!collision(error)) throw error;
          return samePhoto(await upload.photo(target), photo.blob);
        }
      };
      if (await keep(photo.url)) continue;
      // A different picture owns that name. On an explicit choice to save
      // ours, keep the other picture intact and give ours a stable new name.
      if (!copy && (!choosing || existing?.etag !== delivery.ifMatch)) throw conflict(url);
      const alternate = `${folder}${revision}-${photo.url.slice(folder.length)}`;
      if (!(await keep(alternate))) throw conflict(url);
      // decodeEntry requires each bundled photo to have an image link.
      images[images.indexOf(photo.url)] = alternate;
      entry.images = images;
      alreadySaved = false;
    }
    // Even when the words arrived, check the photos before dropping their
    // last durable copy. The entry itself needs no further write.
    if (alreadySaved) return;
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
  if (!outbox) return deliver;
  return async (delivery, ctx) => {
    // A failed item is not automatically sent again. A later edit must not
    // turn its missing predecessor into a conflict that blocks that retry.
    const pending = outbox
      .pending()
      .filter((item) => item.url === delivery.url && item.guard?.tag === JOURNAL_REPLAY);
    if (delivery.purpose === "replay" && pending[0]?.status === "failed")
      throw new Error(waitingForEarlier);
    await deliver(delivery, ctx);
    const next = pending[1];
    if (next?.status === "failed" && next.error?.includes(waitingForEarlier))
      void outbox.retry(next.id).catch(() => {});
  };
}
