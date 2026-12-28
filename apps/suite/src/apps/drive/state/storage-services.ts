// AUTHORED-BY Claude Opus 5.5
/**
 * The storage's optional trash service for Drive (04-drive §5.3, §6): discovered once per
 * account and storage from the storage description. `trash` is `undefined` when the storage
 * doesn't advertise one or in the demo; `failed` says discovery could not run (offline) or
 * failed (the next caller retries), so the Trash view can say what it could not check.
 *
 * Recent (04-drive §5.4) always uses the breadth-first scan. The suite-sdk search query
 * needs a label on each subject, so it cannot list unlabelled files (binaries, plain text)
 * and is not a resource listing; Recent goes back to the storage's search service once the
 * SDK has a modified-ordered resource-listing query (review dec16 H1).
 */

import { createPodClient } from "@jeswr/storage-client";
import { createTrashClient, type TrashClient } from "@jeswr/storage-client/trash";
import type { PodSession } from "../../../lib/session/pod-session";
import { batchTrashClient, listServerTrash } from "../lib/operations/server-trash";
import type { TrashEntry } from "../lib/operations/trash-index";

type Session = Pick<PodSession, "mode" | "fetch" | "storageUrl" | "webId">;

export interface StorageServices {
  readonly trash?: TrashClient;
  /**
   * A fresh trash client for one restore or purge batch, listing the server's trash once
   * for the whole batch instead of once per entry (review dec16 M3).
   */
  readonly trashBatch?: () => TrashClient;
  /** Discovery did not run (offline) or failed: whether the storage has a trash is unknown. */
  readonly failed?: true;
}

const NONE: StorageServices = {};
const FAILED: StorageServices = { failed: true };

const discoveries = new WeakMap<
  typeof globalThis.fetch,
  { identity: string; value: Promise<StorageServices> }
>();

export function discoverStorageServices(session: Session): Promise<StorageServices> {
  if (session.mode === "demo" || typeof session.fetch !== "function") return Promise.resolve(NONE);
  const { fetch } = session;
  const identity = `${session.webId}\u0000${session.storageUrl}`;
  const hit = discoveries.get(fetch);
  // What the storage offers doesn't change with the connection: an answer from before still holds.
  if (hit?.identity === identity) return hit.value;
  if (!navigator.onLine) return Promise.resolve(FAILED);
  const value: Promise<StorageServices> = createPodClient({
    storage: session.storageUrl,
    fetch,
  }).then(
    ({ storage, features }) =>
      features.trash.state === "available"
        ? {
            trash: createTrashClient(storage),
            trashBatch: () => batchTrashClient(createTrashClient(storage)),
          }
        : NONE,
    () => {
      if (discoveries.get(fetch)?.value === value) discoveries.delete(fetch);
      return FAILED;
    },
  );
  discoveries.set(fetch, { identity, value });
  return value;
}

export interface AllTrash {
  entries: TrashEntry[];
  /** The storage's TrashService lists (and keeps) some entries. */
  server: boolean;
  /** The server's trash could not be listed, or whether there is one is unknown. */
  serverFailed?: true;
}

/**
 * Everything in the Trash view: Drive's app-managed entries plus, when the storage has a
 * TrashService, the server's entries whose original was under the Drive root (newest
 * first). The server's trash is storage-wide; other apps' items are not Drive's to show or
 * purge (review dec16 M1). A failed server listing still returns Drive's own entries, with
 * `serverFailed` set (M2).
 */
export async function listAllTrash(
  session: Session,
  driveRoot: string,
  listApp: () => Promise<TrashEntry[]>,
): Promise<AllTrash> {
  const [app, services] = await Promise.all([listApp(), discoverStorageServices(session)]);
  if (services.failed) return { entries: app, server: false, serverFailed: true };
  if (!services.trash) return { entries: app, server: false };
  let server: TrashEntry[];
  try {
    server = await listServerTrash(services.trash);
  } catch (error) {
    console.debug("Drive couldn't list the storage's trash", error);
    return { entries: app, server: true, serverFailed: true };
  }
  const entries = [...server.filter((entry) => entry.original.startsWith(driveRoot)), ...app];
  entries.sort((a, b) => b.trashedAt.getTime() - a.trashedAt.getTime());
  return { entries, server: true };
}
