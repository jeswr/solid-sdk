// AUTHORED-BY Codex GPT-6
/** One small private document. A cleared queue is an edit, so stale devices can't bring it back. */
import { checkOwnerOnlyAuto, checkPresetAccess } from "@jeswr/pod-access";
import { verifyPrivateDemoAccess } from "@jeswr/pod-access/roles";
import { type StorageClient, StorageError } from "@jeswr/storage-client";
import { PrivateContainerError, privateContainerCheck } from "@/lib/private-container";
import { openPodClient } from "@/lib/session/pod-client";
import type { PodSession } from "@/lib/session/pod-session";
import { isStrongEtag } from "@/lib/strong-etag";
import { musicRoot } from "../lib/data/library";
import { parseQueue, type SavedQueue } from "./memory";

export interface QueueChange {
  version: 1;
  owner: string;
  id: string;
  queue: SavedQueue | null;
}
export interface QueueVersion {
  change: QueueChange;
  etag: string;
}
export interface PodQueue {
  read(signal: AbortSignal): Promise<QueueVersion | null>;
  write(change: QueueChange, etag: string | null, signal: AbortSignal): Promise<QueueVersion>;
}

const MAX_BYTES = 512 * 1024;
export const playbackFolder = (storageUrl: string) =>
  new URL("playback/", musicRoot(storageUrl)).href;
export const queueUrl = (storageUrl: string) => `${playbackFolder(storageUrl)}queue.json`;

export class UnknownQueue extends Error {}
export class QueueChanged extends Error {}
const absent = (error: unknown) => error instanceof StorageError && error.code === "not-found";

/** Return just the supported fields. Song IDs are matched against the library, never fetched. */
export function queueChange(value: unknown, owner: string): QueueChange {
  const entry = value as Partial<QueueChange> | null;
  if (
    entry?.version !== 1 ||
    entry.owner !== owner ||
    typeof entry.id !== "string" ||
    !/^[a-z0-9-]{1,64}$/iu.test(entry.id)
  )
    throw new UnknownQueue();
  const queue = entry.queue === null ? null : parseQueue(entry.queue);
  if (queue === undefined || (entry.queue?.order !== undefined && !queue?.order))
    throw new UnknownQueue();
  return { version: 1, owner, id: entry.id, queue };
}

export function podQueue(current: () => PodSession): PodQueue {
  const { webId, storageUrl, mode } = current();
  const folder = playbackFolder(storageUrl);
  const url = queueUrl(storageUrl);
  const live = (signal: AbortSignal) => {
    signal.throwIfAborted();
    const session = current();
    if (
      session.webId !== webId ||
      session.storageUrl !== storageUrl ||
      session.mode !== mode ||
      session.active?.() === false
    )
      throw new Error("This account has closed");
    return session;
  };
  const open = async (signal: AbortSignal) => {
    const session = live(signal);
    const { storage } = await openPodClient(session, { signal });
    if (storage.protocol !== "solid" || musicRoot(storage.root) !== musicRoot(storageUrl))
      throw new PrivateContainerError("Music");
    return storage;
  };
  /** Container permissions alone do not establish who can read an existing child. */
  const prove = async (storage: StorageClient, existing: boolean, signal: AbortSignal) => {
    const session = live(signal);
    const options = { storage, ownerWebId: webId, url, signal };
    if (mode === "demo") {
      if (!(await verifyPrivateDemoAccess(session, folder, webId)))
        throw new PrivateContainerError("Music");
    } else if (existing) {
      if (!(await checkOwnerOnlyAuto(options)).private) throw new PrivateContainerError("Music");
      return;
    }
    if (!(await checkPresetAccess({ ...options, acpDialect: "detect" })))
      throw new PrivateContainerError("Music");
  };
  const read = async (signal: AbortSignal): Promise<QueueVersion | null> => {
    const storage = await open(signal);
    try {
      await storage.head(url, { signal, revalidate: true });
    } catch (error) {
      if (absent(error)) return null;
      throw error;
    }
    await prove(storage, true, signal);
    live(signal);
    const file = await storage.read(url, { signal, revalidate: true, maxBytes: MAX_BYTES });
    const body = await file.text();
    live(signal);
    if (!isStrongEtag(file.etag)) throw new UnknownQueue();
    try {
      return { change: queueChange(JSON.parse(body), webId), etag: file.etag };
    } catch {
      throw new UnknownQueue();
    }
  };
  return {
    read,
    async write(change, etag, signal) {
      const body = JSON.stringify(queueChange(change, webId));
      const size = new TextEncoder().encode(body).length;
      if (size > MAX_BYTES || (etag !== null && !isStrongEtag(etag))) throw new UnknownQueue();
      const storage = await open(signal);
      if (etag === null) {
        const check = privateContainerCheck(live(signal), "Music");
        await check(musicRoot(storageUrl), false);
        let created = false;
        try {
          await storage.head(folder, { signal, revalidate: true });
        } catch (error) {
          if (!absent(error)) throw error;
          live(signal);
          await storage.create(musicRoot(storageUrl), null, {
            kind: "container",
            exactUrl: folder,
            signal,
          });
          created = true;
        }
        live(signal);
        await check(folder, created);
      }
      await prove(storage, etag !== null, signal);
      live(signal);
      const options = { signal, contentType: "application/json", keepalive: size <= 65536 };
      try {
        const result =
          etag === null
            ? await storage.create(folder, body, { ...options, exactUrl: url })
            : await storage.write(url, body, { ...options, ifMatch: etag });
        live(signal);
        // Only the reply to this write can name our version without another read.
        const confirmed = result.etagSource === "response" ? result.etag : null;
        if (isStrongEtag(confirmed)) return { change, etag: confirmed };
      } catch (error) {
        if (
          error instanceof StorageError &&
          ["conflict", "precondition-failed", "not-found"].includes(error.code)
        )
          throw new QueueChanged();
        throw error;
      }
      // A later HEAD might have observed another writer's version.
      const stored = await read(signal);
      if (stored?.change.id !== change.id) throw new QueueChanged();
      return stored;
    },
  };
}
