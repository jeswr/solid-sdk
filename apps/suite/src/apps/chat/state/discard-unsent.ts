// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY GPT-6.3 Astra
import { createOutbox, type OutboxItem, outboxStoreLock } from "@jeswr/suite-sdk/offline";
import { ChatLocalState } from "./local-state";
import {
  CHAT_MESSAGE_TAG,
  canonicalStorage,
  chatMigrateLock,
  chatOutboxNamespace,
  formerChatOutboxNamespace,
} from "./outbox";

type ChatAccount = { webId: string; storageUrl: string };
type ChatQueue = ReturnType<typeof createOutbox>;

const DATABASE_PREFIX = "solid-offline-outbox:";
/** The database solid-offline keeps a namespaced queue in (pinned by its namespace tests). */
const queueDatabase = (namespace: string, webId: string) =>
  `${DATABASE_PREFIX}${namespace}:${encodeURIComponent(webId)}`;
/** Chat's namespaces: `chat-` and a 14-digit hash of a storage URL, however it was spelled. */
const CHAT_NAMESPACE = /^chat-[0-9a-f]{14}$/;

/**
 * The names of the databases this origin has, or undefined where the browser cannot list them.
 * Opening a queue creates its database: sign-out counts and discards unsent Chat text after the
 * account's other data is purged, and must not leave an empty database named after its WebID.
 */
async function existingDatabases(
  factory: IDBFactory | undefined,
): Promise<Set<string | undefined> | undefined> {
  if (typeof factory?.databases !== "function") return undefined;
  try {
    return new Set((await factory.databases()).map(({ name }) => name));
  } catch {
    return undefined;
  }
}

/** Web Locks, where the browser has them: solid-offline serialises each queue with them. */
const webLocks = () => (typeof navigator !== "undefined" ? navigator.locks : undefined);

/** An IndexedDB request's result. */
const settled = <T>(request: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

/** Whether a queue database holds no record at all. */
async function emptyDatabase(factory: IDBFactory, name: string): Promise<boolean> {
  const request = factory.open(name);
  // Gone meanwhile (another tab's discard): never create it again just to look inside.
  request.onupgradeneeded = () => (request.transaction as IDBTransaction).abort();
  const db = await settled(request);
  try {
    return (await settled(db.transaction("items", "readonly").objectStore("items").count())) === 0;
  } finally {
    db.close();
  }
}

/**
 * Delete a queue's database once it holds nothing, so the device no longer records that the
 * WebID used Chat (review r8 L2). It runs under both of the queue's Web Locks, the one that sending
 * takes and the one that storing a change takes, so a message queued meanwhile, here or in another
 * tab, is never deleted with it; without Web Locks that cannot be ruled out, and the empty database stays.
 * solid-offline holds no connection between transactions, so nothing blocks the deletion.
 */
async function deleteIfEmpty(factory: IDBFactory, name: string): Promise<void> {
  const locks = webLocks();
  if (!locks) return;
  await locks.request(name, () =>
    locks.request(outboxStoreLock(name), async () => {
      if (!(await emptyDatabase(factory, name))) return;
      await new Promise<void>((resolve) => {
        const request = factory.deleteDatabase(name);
        request.onsuccess = request.onerror = request.onblocked = () => resolve();
      });
    }),
  );
}

/** The live proxy made for each factory, so that each factory has only one (review r11 L5). */
const liveFactories = new WeakMap<IDBFactory, IDBFactory>();

/**
 * The IndexedDB factory Chat's live queues open through (review r9 L7). solid-offline reads a
 * queue again when another tab announces a change, outside the queue's Web Lock and with an
 * upgrade handler, so after a Discard deleted an emptied queue, that read would create its
 * database again, empty. Every open that creates a queue's database is therefore followed by
 * `deleteIfEmpty` under the queue's locks: a write that created it holds one and leaves its
 * record behind, so that database stays; a read leaves nothing to keep. Other databases, and
 * every other member of the factory, are passed through. Undefined without IndexedDB.
 *
 * One factory gives one proxy, every time: solid-offline serialises a queue's writes within a
 * tab per factory object, so every live queue, and the sign-out count and discard, open through
 * the same proxy and share that in-tab order where Web Locks are missing (review r11 L5).
 */
export function liveQueueFactory(
  factory: IDBFactory | undefined = globalThis.indexedDB,
): IDBFactory | undefined {
  if (!factory) return undefined;
  const known = liveFactories.get(factory);
  if (known) return known;
  const open = (name: string, version?: number) => {
    const request = version === undefined ? factory.open(name) : factory.open(name, version);
    if (!name.startsWith(DATABASE_PREFIX)) return request;
    let created = false;
    request.addEventListener("upgradeneeded", (event) => {
      created = event.oldVersion === 0;
    });
    request.addEventListener("success", () => {
      if (created) void deleteIfEmpty(factory, name).catch(() => undefined);
    });
    return request;
  };
  const live = new Proxy(factory, {
    get(target, property) {
      if (property === "open") return open;
      const value = Reflect.get(target, property, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  liveFactories.set(factory, live);
  return live;
}

/** Whether a queued row is a Chat message this account wrote for this storage root. */
async function writtenFor(account: ChatAccount, outbox: ChatQueue, item: OutboxItem) {
  try {
    const body = await outbox.localBody(item.id);
    if (!body) return false;
    const value = JSON.parse(new TextDecoder().decode(body));
    return (
      value?.webId === account.webId &&
      typeof value.storageUrl === "string" &&
      canonicalStorage(value.storageUrl) === canonicalStorage(account.storageUrl)
    );
  } catch {
    return false;
  }
}

/**
 * A Chat queue of the account's: `whole` when the namespace is derived from its storage URL
 * (today's, and the exact-string one before D8), otherwise only the rows written for this
 * storage count (a queue under an older spelling of the root, found by listing the databases).
 */
type Queue = { namespace: string; whole: boolean };

function queuesOf(account: ChatAccount, existing: Set<string | undefined> | undefined): Queue[] {
  const derived = [
    chatOutboxNamespace(account.storageUrl),
    formerChatOutboxNamespace(account.storageUrl),
  ].filter((namespace): namespace is string => namespace !== undefined);
  const suffix = `:${encodeURIComponent(account.webId)}`;
  const older: string[] = [];
  for (const name of existing ?? [])
    if (String(name).startsWith(DATABASE_PREFIX) && String(name).endsWith(suffix)) {
      const namespace = String(name).slice(DATABASE_PREFIX.length, -suffix.length);
      if (CHAT_NAMESPACE.test(namespace) && !derived.includes(namespace)) older.push(namespace);
    }
  return [
    ...derived.map((namespace) => ({ namespace, whole: true })),
    ...older.map((namespace) => ({ namespace, whole: false })),
  ];
}

/**
 * Run `work` on each of the account's Chat queues that this device holds, with the Chat rows
 * that are the account's. A queue whose database does not exist holds nothing and is never
 * created. A queue of the account's left empty is deleted with `cleanup`, and so is one this
 * may have created (where the browser cannot list its databases).
 */
async function eachQueue(
  account: ChatAccount,
  idb: IDBFactory | undefined,
  cleanup: boolean,
  work: (outbox: ChatQueue, rows: OutboxItem[], whole: boolean) => Promise<void> | void,
): Promise<void> {
  const factory = idb ?? globalThis.indexedDB;
  const existing = await existingDatabases(factory);
  // The live queues' own factory, so this shares their in-tab write order (review r11 L5).
  const shared = liveQueueFactory(factory);
  for (const { namespace, whole } of queuesOf(account, existing)) {
    const name = queueDatabase(namespace, account.webId);
    if (existing?.has(name) === false) continue;
    let outbox: ChatQueue | undefined;
    let ours = whole;
    try {
      outbox = createOutbox({
        webId: account.webId,
        namespace,
        ...(shared ? { idb: shared } : {}),
      });
      await outbox.ready;
      const queue = outbox;
      const chat = queue.pending().filter((item) => item.guard?.tag === CHAT_MESSAGE_TAG);
      const rows = whole
        ? chat
        : (
            await Promise.all(
              chat.map(async (item) => ((await writtenFor(account, queue, item)) ? item : null)),
            )
          ).filter((item): item is OutboxItem => item !== null);
      ours ||= rows.length > 0;
      await work(queue, rows, whole);
    } catch {
      // No IndexedDB (or it cannot open): nothing was queued there.
      continue;
    } finally {
      outbox?.close();
    }
    // Another storage's queue of the same WebID is left as it is.
    if ((cleanup && ours) || !existing) await deleteIfEmpty(factory, name).catch(() => undefined);
  }
}

/**
 * How many messages an account typed in Chat and never sent from this device: queued messages
 * (both namespaces, and the rows for this root under older spellings of it), legacy
 * localStorage queue copies and non-empty drafts. Sign-out keeps them and says how many wait
 * (review M2). The localStorage part is kept per WebID only, so it is
 * shared by every storage of that WebID: pass `includeLocal: false` while another account of the
 * WebID is still signed in, or when another storage of it is already counted. Never rejects.
 */
export async function countUnsentChat(
  account: ChatAccount,
  idb?: IDBFactory,
  includeLocal = true,
): Promise<number> {
  // Sign-out asks for the queue alone before counting local drafts once per WebID.
  const local = new ChatLocalState(account.webId);
  await local.clearAbandonedPollMarkers();
  let count = includeLocal ? local.unsentCount() : 0;
  await eachQueue(account, idb, false, (_, rows) => {
    count += rows.length;
  });
  return count;
}

/**
 * How many unsent messages a WebID keeps in localStorage (legacy queue copies and non-empty
 * drafts), whichever storage they were typed for. This synchronous snapshot counts uncertain
 * markers while their check runs. Sign-out awaits the check in countUnsentChat first.
 */
export function countLocalUnsentChat(webId: string): number {
  const local = new ChatLocalState(webId);
  void local.clearAbandonedPollMarkers();
  return local.unsentCount();
}

/** Keep just the IDs, never the words, while another tab finishes importing its copies.
 * Direct sends can add to the same room without taking the migration lock. */
function captureLocalMessages(local: ChatLocalState) {
  const copies = (room: string) => {
    const value = local.read("outbox", room);
    return Array.isArray(value) ? value : undefined;
  };
  const rooms = local.pendingRooms().map((room) => ({
    room,
    ids: new Set(copies(room)?.map((row) => row?.localId)),
  }));
  return () => {
    for (const { room, ids } of rooms) {
      const current = copies(room);
      if (!current?.length || !ids.size) continue;
      const keep = current.filter((row) => !ids.has(row?.localId));
      if (!keep.length) local.removeOutbox(room);
      else if (keep.length !== current.length) local.write("outbox", room, keep);
    }
  };
}

/**
 * Delete what an account typed in Chat and never sent from this device: its queued messages
 * (Chat's own IndexedDB queue for that WebID and storage, and its former namespace), legacy
 * localStorage queue copies and drafts. Queues under older spellings of the storage root are
 * found by listing the databases, and only their rows written for this root go. A queue left
 * empty is deleted, database and all (review r8 L2). The demo reset calls it, and so does the
 * sign-out notice's Discard: sign-out itself keeps unsent text and tells the person (#601 F6,
 * F14; review M2).
 * `includeLocal: false` leaves the WebID-wide localStorage part alone (see `countUnsentChat`).
 * Never rejects.
 */
export async function discardUnsentChat(
  account: ChatAccount,
  idb?: IDBFactory,
  includeLocal = true,
): Promise<void> {
  // Cancel waiting poll edits immediately. A later sign-in can already have new drafts
  // by the time the queue migration lock is available.
  const local = includeLocal ? new ChatLocalState(account.webId) : undefined;
  local?.discardUnsent(["draft"]);
  const discardCopies = local && captureLocalMessages(local);
  const run = async () => {
    discardCopies?.();
    await eachQueue(account, idb, true, async (outbox, rows, whole) => {
      if (whole) await outbox.purge();
      else for (const row of rows) await outbox.discard(row.id);
    });
  };
  // Under the lock Chat's one-time moves into the queue take: a move in a tab that read a row
  // before this discard cannot write it back after it (review r8 L3). Replays and status
  // updates need no fence: the purge waits for the queue's replay lock, and solid-offline never
  // writes a status back to a record that is gone.
  try {
    const locks = webLocks();
    if (locks) await locks.request(chatMigrateLock(account.webId), run);
    else await run();
  } catch {
    // Never rejects: what could not be reached stays for the notice's next Discard.
  }
}
