// AUTHORED-BY Claude Opus 5.5
/**
 * The storage's optional trash and search services for Drive (04-drive §5.3, §5.4, §6):
 * discovered once per account and storage from the storage description. Each is
 * `undefined` when the storage doesn't advertise it, in the demo, offline, or when discovery
 * fails (the next caller retries), and Drive then uses its app-managed trash and its
 * breadth-first Recent scan.
 */

import { createPodClient } from "@jeswr/storage-client";
import { createTrashClient, type TrashClient } from "@jeswr/storage-client/trash";
import { createSearch, type SearchClient } from "@jeswr/suite-sdk/search";
import type { PodSession } from "../../../lib/session/pod-session";
import { type RecentFile, recentFromSearch } from "../lib/operations/recent-search";
import { listServerTrash } from "../lib/operations/server-trash";
import type { TrashEntry } from "../lib/operations/trash-index";

type Session = Pick<PodSession, "mode" | "fetch" | "storageUrl" | "webId">;

export interface StorageServices {
  readonly trash?: TrashClient;
  /** Recent and search through the storage's own search service. */
  readonly search?: Pick<SearchClient, "recent">;
}

const NONE: StorageServices = {};
/** Drive's Recent never runs the local index here: without a service it scans instead. */
export const noLocal = { search: async () => ({ source: "local" as const, results: [] }) };

const discoveries = new WeakMap<
  typeof globalThis.fetch,
  { identity: string; value: Promise<StorageServices> }
>();

export function discoverStorageServices(session: Session): Promise<StorageServices> {
  if (session.mode === "demo" || !navigator.onLine || typeof session.fetch !== "function")
    return Promise.resolve(NONE);
  const { fetch } = session;
  const identity = `${session.webId}\u0000${session.storageUrl}`;
  const hit = discoveries.get(fetch);
  if (hit?.identity === identity) return hit.value;
  const value: Promise<StorageServices> = createPodClient({
    storage: session.storageUrl,
    fetch,
  }).then(
    ({ storage, features }) => ({
      ...(features.trash.state === "available" ? { trash: createTrashClient(storage) } : {}),
      ...(features.serverSearch.state === "available"
        ? { search: createSearch({ capabilities: storage, fetch, local: noLocal }) }
        : {}),
    }),
    () => {
      if (discoveries.get(fetch)?.value === value) discoveries.delete(fetch);
      return NONE;
    },
  );
  discoveries.set(fetch, { identity, value });
  return value;
}

/**
 * Recent for Drive (04-drive §5.4): the storage's search service when it has one, else (and
 * when the service fails) the breadth-first scan, which is also the cold-cache path.
 */
export async function recentWithServices(
  session: Session,
  scan: () => Promise<RecentFile[]>,
  root: string,
  signal: AbortSignal,
): Promise<RecentFile[]> {
  const { search } = await discoverStorageServices(session);
  signal.throwIfAborted();
  if (search && root.startsWith(session.storageUrl)) {
    try {
      return await recentFromSearch(search, [root], { signal });
    } catch (error) {
      signal.throwIfAborted();
      console.debug("Drive's search service failed; scanning for Recent instead", error);
    }
  }
  return scan();
}

/**
 * Everything in the Trash view: Drive's app-managed entries plus, when the storage has a
 * TrashService, the server's entries (newest first). `server` says which retention applies.
 */
export async function listAllTrash(
  session: Session,
  listApp: () => Promise<TrashEntry[]>,
): Promise<{ entries: TrashEntry[]; server: boolean }> {
  const [app, { trash }] = await Promise.all([listApp(), discoverStorageServices(session)]);
  if (!trash) return { entries: app, server: false };
  const entries = [...(await listServerTrash(trash)), ...app].sort(
    (a, b) => b.trashedAt.getTime() - a.trashedAt.getTime(),
  );
  return { entries, server: true };
}
