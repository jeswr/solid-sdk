// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
import { clearDocument, IndexeddbPersistence } from "y-indexeddb";
import { applyUpdate, Doc, encodeStateAsUpdate, mergeUpdates } from "yjs";
import { hasUnconfirmedLocalState, loadPersistedLocalState } from "./local.js";
import { coversUpdates, sameBytes } from "./update-coverage.js";

/** Local durability is unavailable; callers may continue with online persistence. */
export class LocalMirrorError extends Error {
  constructor(
    readonly mirrorName: string,
    cause: unknown,
  ) {
    super("Couldn't open the local document mirror", { cause });
    this.name = "LocalMirrorError";
  }
}

/**
 * y-indexeddb 9.0.12 discards its initialization promise chain. Check the
 * database and persisted bytes before constructing it to contain storage denial
 * and corrupt hydration before upstream starts that discarded promise chain.
 *
 * `state`, if given, is what `encodeStateAsUpdate(doc)` returns now. A caller that has it saves a
 * long document two more readings: stored bytes that equal it need no check of their own.
 */
export async function openLocalMirror(name: string, doc: Doc, state?: Uint8Array) {
  let database: IDBDatabase | undefined;
  let stored: { updates: Uint8Array[]; last: IDBValidKey | undefined };
  const probe = new Doc();
  try {
    database = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(name);
      request.onupgradeneeded = () => {
        request.result.createObjectStore("updates", { autoIncrement: true });
        request.result.createObjectStore("custom");
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const openedDatabase = database;
    stored = await new Promise((resolve, reject) => {
      const transaction = openedDatabase.transaction("updates", "readonly");
      const store = transaction.objectStore("updates");
      const updates = store.getAll();
      const keys = store.getAllKeys();
      transaction.oncomplete = () => resolve({ updates: updates.result, last: keys.result.at(-1) });
      transaction.onerror = transaction.onabort = () => reject(transaction.error);
    });
    const { updates, last } = stored;
    // Every opening adds the whole document again: read one of the same bytes only once.
    const seen = state ? [state] : [];
    const others = updates.filter((update) => {
      if (seen.some((earlier) => sameBytes(earlier, update))) return false;
      seen.push(update);
      return true;
    });
    let missing = !state;
    if (state && others.length) applyUpdate(probe, state);
    // Yjs reports exactly the updates that add or delete something.
    probe.on("update", () => {
      missing = true;
    });
    for (const update of others) applyUpdate(probe, update);
    const { pendingStructs, pendingDs } = probe.store;
    // Everything here is in `state`: keep that alone, or the document reads all the rest again.
    if (state && last !== undefined && updates.length > (others.length ? 0 : 1))
      if (!missing && !pendingStructs && !pendingDs && (await replace(database, state, last)))
        stored = { updates: [state], last: undefined };
  } catch (cause) {
    throw new LocalMirrorError(name, cause);
  } finally {
    database?.close();
    probe.destroy();
  }
  let mirror: IndexeddbPersistence;
  let unchanged = true;
  const change = () => {
    unchanged = false;
  };
  doc.on("update", change);
  try {
    try {
      mirror = new IndexeddbPersistence(name, doc);
    } catch (cause) {
      throw new LocalMirrorError(name, cause);
    }
    await waitForLocalMirror(mirror, () => (unchanged ? state : undefined));
  } finally {
    doc.off("update", change);
  }
  const bytes = stored.updates.reduce((sum, update) => sum + update.length, 0);
  try {
    if (stored.last !== undefined && bytes > MAX_COPIES_BYTES)
      await fold(mirror, bytes, stored.last);
    // Another tab that clears its copies closes this one. An edit would then throw inside it.
    (await mirror._db).transaction("updates", "readonly");
  } catch (cause) {
    void mirror.destroy().catch(() => {});
    throw new LocalMirrorError(name, cause);
  }
  return mirror;
}

/** How much a mirror may hold before it is worth asking whether most of it is repeated. */
const MAX_COPIES_BYTES = 1024 * 1024;

/**
 * Every opening adds the whole document to the mirror, and y-indexeddb folds them only after 500
 * updates: gigabytes for a document of a few megabytes. Fold them once they hold it four times
 * over. The document has everything up to `last`.
 */
async function fold(mirror: IndexeddbPersistence, bytes: number, last: IDBValidKey) {
  const state = encodeStateAsUpdate(mirror.doc);
  if (bytes < state.length * 4) return;
  await replace((await mirror._db) as IDBDatabase, state, last);
}

/**
 * Keep `state` instead of the updates up to `last`, all of which it holds. One transaction swaps
 * them, so neither a failure nor another tab can lose an edit. False if it was refused.
 */
function replace(database: IDBDatabase, state: Uint8Array, last: IDBValidKey) {
  return new Promise<boolean>((resolve) => {
    const transaction = database.transaction("updates", "readwrite");
    const updates = transaction.objectStore("updates");
    updates.add(state);
    updates.delete(IDBKeyRange.upperBound(last));
    // Refused (a full disk, say): what was there still is.
    transaction.oncomplete = () => resolve(true);
    transaction.onabort = () => resolve(false);
  });
}

/** whenSynced neither reports open failures nor waits for hydration to commit. */
export async function waitForLocalMirror(
  mirror: IndexeddbPersistence,
  /** The document's state, where the caller knows it. */
  known: () => Uint8Array | undefined = () => undefined,
) {
  let database: Awaited<IndexeddbPersistence["_db"]> | undefined;
  let finished = false;
  let failed: (cause: unknown) => void = () => {};
  const failure = new Promise<never>((_resolve, reject) => {
    failed = reject;
  });
  const databaseError = (event: Event) => {
    if (event.type === "error" && (event.target as IDBRequest | null)?.transaction) {
      // lib0's request handlers reject promises discarded by y-indexeddb. Route
      // these errors through the transaction's abort instead. Do not prevent the
      // default abort; wait for all failed requests before removing listeners.
      event.stopImmediatePropagation();
      return;
    }
    failed(event);
  };
  // Observable<string> permits error events, including adapters that expose
  // hydration errors. The pinned upstream version only emits "synced".
  mirror.on("error", failed);
  const opening = mirror._db.then((db) => {
    if (finished) return;
    database = db;
    db?.addEventListener("error", databaseError, true);
    db?.addEventListener("abort", databaseError);
    return db;
  });
  const hydration = Promise.all([opening, mirror.whenSynced]).then(async ([db]) => {
    if (finished || !db) return;
    const state = known() ?? encodeStateAsUpdate(mirror.doc);
    // IndexedDB queues this read behind the overlapping hydration readwrite
    // transaction. Request success (and "synced") alone cannot prove durability.
    const updates = await new Promise<Uint8Array[]>((resolve, reject) => {
      const transaction = db.transaction("updates", "readonly");
      const request = transaction.objectStore("updates").getAll();
      transaction.oncomplete = () => resolve(request.result);
      transaction.onabort = transaction.onerror = () => reject(transaction.error);
    });
    if (
      !updates.some((update) => sameBytes(update, state)) &&
      !coversUpdates(mergeUpdates(updates), [state])
    ) {
      throw new Error("Local document hydration was not persisted");
    }
  });
  try {
    await Promise.race([hydration, failure]);
  } catch (cause) {
    // destroy itself rejects if _db rejected. Preserve the initialization cause.
    void mirror.destroy().catch(() => {});
    throw new LocalMirrorError(mirror.name, cause);
  } finally {
    finished = true;
    mirror.off("error", failed);
    database?.removeEventListener("error", databaseError, true);
    database?.removeEventListener("abort", databaseError);
  }
}

async function withMirror<T>(name: string, action: (mirror: IndexeddbPersistence) => Promise<T>) {
  const doc = new Doc();
  let mirror: IndexeddbPersistence | undefined;
  try {
    mirror = await openLocalMirror(name, doc);
    return await action(mirror);
  } finally {
    await mirror?.destroy().catch(() => {});
    doc.destroy();
  }
}

/** Isolate an obsolete incarnation; only unacknowledged updates merit retention. */
async function retire(mirror: IndexeddbPersistence) {
  let retired: string | undefined;
  const database = await mirror._db;
  for (;;) {
    // Another tab can append after hydration, or compact all the update keys.
    await loadPersistedLocalState(mirror.doc, mirror);
    const pending = await hasUnconfirmedLocalState(mirror);
    const baseline = encodeStateAsUpdate(mirror.doc);
    if (pending) {
      retired = `${mirror.name}:retired`;
      await withMirror(retired, async (archive) => {
        const database = await archive._db;
        // Commit the archive before attempting to clear the source.
        await new Promise<void>((resolve, reject) => {
          const transaction = database.transaction("updates", "readwrite");
          transaction.objectStore("updates").add(baseline);
          transaction.oncomplete = () => resolve();
          transaction.onabort = transaction.onerror = () => reject(transaction.error);
        });
      });
    }
    const cleared = await new Promise<boolean>((resolve, reject) => {
      const transaction = database.transaction(["updates", "custom"], "readwrite");
      const updates = transaction.objectStore("updates");
      const request = updates.getAll();
      let cleared = false;
      request.onsuccess = () => {
        // Keep verification and deletion in one transaction. If another tab wrote
        // during archival, include its update in a new archive before retrying.
        if (!coversUpdates(baseline, request.result)) return;
        updates.clear();
        transaction.objectStore("custom").clear();
        cleared = true;
      };
      transaction.oncomplete = () => resolve(cleared);
      transaction.onabort = transaction.onerror = () => reject(transaction.error);
    });
    if (cleared) return retired;
  }
}

function retiredNames(value: unknown): string[] {
  if (typeof value !== "string") return [];
  const parsed: unknown = JSON.parse(value);
  return Array.isArray(parsed)
    ? parsed.filter((name): name is string => typeof name === "string")
    : [];
}

/** Close a superseded publisher first, then retain its unacknowledged edits. */
export async function retireLocalMirror(namespace: string, name: string) {
  await withMirror(namespace, async (registry) => {
    const retired = retiredNames(await registry.get("retiredMirrors"));
    const archive = await withMirror(name, retire);
    if (archive) retired.push(archive);
    await registry.set("retiredMirrors", JSON.stringify([...new Set(retired)]));
    if ((await registry.get("activeMirror")) === name) await registry.del("activeMirror");
  });
}

/** A namespace also quarantines updates from the former, unversioned mirror. */
export async function prepareLocalMirror(namespace: string, name: string) {
  await withMirror(namespace, async (registry) => {
    const previous: unknown = await registry.get("activeMirror");
    if (previous === name) return;
    const retired = retiredNames(await registry.get("retiredMirrors"));
    if (typeof previous === "string") {
      const archive = await withMirror(previous, retire);
      if (archive) retired.push(archive);
    }
    const legacy = await retire(registry);
    if (legacy) retired.push(legacy);
    await registry.set("retiredMirrors", JSON.stringify([...new Set(retired)]));
    await registry.set("activeMirror", name);
  });
}

/** Explicit deletion discards this namespace's active and retired local mirrors. */
export async function clearLocalMirrors(namespace: string) {
  const names = await withMirror(namespace, async (registry) => {
    const active: unknown = await registry.get("activeMirror");
    return [
      ...retiredNames(await registry.get("retiredMirrors")),
      ...(typeof active === "string" ? [active] : []),
    ];
  });
  for (const name of new Set([...names, namespace])) await clearDocument(name);
}
