// AUTHORED-BY Claude Opus 5.5
// Denying an inbox member that isn't a readable access request (Home §5.4). decide() refuses these
// (there is no requester or scope to record), so the owner's denial is its own create-only record
// in the sealed settings/access-records/ folder, keyed by the member URL; listings then hide it.
import {
  accessModel,
  ensureOwnerOnlyContainer,
  recordsKey,
  UnsupportedAccessModelError,
} from "./acl.js";
import {
  deriveGrantId,
  readRecord,
  recordBody,
  recordsFolder,
  recordsRefused,
} from "./approval.js";
import {
  MAX_LISTING_BYTES,
  put,
  RequestConflictError,
  read,
  remove,
  scoped,
  transport,
} from "./http.js";
import {
  type AccessRequestEntry,
  childrenOf,
  discoverInbox,
  isListedMember,
  type ListRequestsOptions,
  project,
} from "./inbox.js";

export interface UnreadableDenial {
  status: "denied";
  /** The owner's record of the denial. Absent when the item was deleted instead (`orDelete`). */
  recordUrl?: string;
}

function storageOf(storage: string): string {
  return scoped(storage, storage.endsWith("/") ? storage : `${storage}/`);
}

/** The record address for an unreadable member: secret-keyed, so nothing can pre-empt it. */
async function recordUrl(storage: string, key: string, id: string, owner: string) {
  const name = await deriveGrantId(id, [`key ${key}`], owner, "unreadable-1");
  return scoped(storage, `${recordsFolder(storage)}unreadable-${name}.ttl`);
}

/** True when the owner's records hold a denial for exactly this member URL. */
async function isDenied(
  storage: string,
  key: string,
  id: string,
  owner: string,
  fetchFn: typeof fetch,
): Promise<boolean> {
  const record = await readRecord(await recordUrl(storage, key, id, owner), id, fetchFn);
  return record?.outcome === "denied";
}

/**
 * Record the owner's denial of an inbox member that listRequests reports as `unreadable`, so later
 * listings leave it out. Fails closed before any write unless the id is a listed member of the
 * owner's own inbox inside `storage` and still can't be read as an access request (a readable
 * request must go through decide()). The member itself is not changed and nobody is notified.
 * Idempotent: a denial already recorded for the member is returned as it is. With `orDelete`, an item
 * that was read and is no request is deleted where the storage can't keep a private record.
 */
export async function denyUnreadable(
  entry: Pick<AccessRequestEntry, "id">,
  options: ListRequestsOptions & { orDelete?: boolean },
): Promise<UnreadableDenial> {
  const storage = storageOf(options.storage);
  options = { ...options, storage };
  const id = scoped(storage, entry.id);
  const fetchFn = transport(options.fetch, options.signal);
  const inbox = await discoverInbox(options, fetchFn);
  if (inbox === undefined) throw new Error("The owner's inbox can't be found");
  const listing = await read(inbox, transport(options.fetch, options.signal, MAX_LISTING_BYTES));
  if (!listing || !isListedMember(id) || !childrenOf(listing.dataset, inbox).includes(id))
    throw new Error("This item is not in your inbox");
  let readable = false;
  let etag: string | null = null;
  try {
    const document = await read(id, fetchFn);
    if (document) {
      etag = document.etag;
      readable = project(id, document.dataset, etag).entry.status !== "unreadable";
    }
  } catch {
    options.signal?.throwIfAborted();
  }
  if (readable) throw new Error("This request can be read; review it instead");
  try {
    return { status: "denied", recordUrl: await record(id, storage, options.webId, fetchFn) };
  } catch (error) {
    // Deleting needs to have seen what is deleted: without a version there is nothing to compare.
    if (!options.orDelete || etag === null || !recordsRefused(error)) throw error;
    if (!(await remove(id, etag, fetchFn))) throw new RequestConflictError(id, "unreadable");
    return { status: "denied" };
  }
}

/** The address of the owner's create-only record of this denial. */
async function record(
  id: string,
  storage: string,
  owner: string,
  fetchFn: typeof fetch,
): Promise<string> {
  const model = await accessModel({ fetch: fetchFn, storage });
  if (model === "unknown") throw new UnsupportedAccessModelError(model);
  const key = await ensureOwnerOnlyContainer(
    recordsFolder(storage),
    storage,
    owner,
    fetchFn,
    model,
  );
  const url = await recordUrl(storage, key, id, owner);
  if (!(await put(url, await recordBody(url, id, "denied"), fetchFn, null, true))) {
    // Already recorded: only an identical denial is accepted.
    if ((await readRecord(url, id, fetchFn))?.outcome !== "denied")
      throw new Error("This item's decision was recorded differently");
  }
  return url;
}

/**
 * Leave out unreadable members the owner already denied. Read-only (the records folder is never
 * sealed or written); a folder that can't be checked, or a record that can't be read or doesn't
 * validate, keeps the entry listed. Cancellation propagates.
 */
export async function withoutDeniedUnreadable(
  entries: AccessRequestEntry[],
  options: Pick<ListRequestsOptions, "fetch" | "webId" | "storage" | "signal">,
): Promise<AccessRequestEntry[]> {
  if (!entries.some((entry) => entry.status === "unreadable")) return entries;
  const storage = storageOf(options.storage);
  const fetchFn = transport(options.fetch, options.signal);
  const owner = options.webId;
  let key: string | undefined;
  try {
    key = await recordsKey(recordsFolder(storage), storage, owner, fetchFn, undefined, true);
  } catch {
    options.signal?.throwIfAborted();
    return entries;
  }
  if (key === undefined) return entries;
  const records = key;
  const out: AccessRequestEntry[] = [];
  for (const entry of entries) {
    if (entry.status === "unreadable") {
      let denied = false;
      try {
        denied = await isDenied(storage, records, scoped(storage, entry.id), owner, fetchFn);
      } catch {
        options.signal?.throwIfAborted();
      }
      if (denied) continue;
    }
    out.push(entry);
  }
  return out;
}
