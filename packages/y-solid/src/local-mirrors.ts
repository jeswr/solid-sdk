// AUTHORED-BY GPT-6.3 Astra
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
 * A supplied state is a hint only. Never put it into storage or the document without checking
 * it first. Call openLocalMirrorWithState to share the encoding with the caller.
 */
export async function openLocalMirror(name: string, doc: Doc, state?: Uint8Array) {
  // Only use bytes encoded here. A hint can be stale or its buffer reused
  // while IndexedDB is opening.
  return attach(name, doc, state && encodeStateAsUpdate(doc));
}

/** Capture the document once, before any local edits are replayed. */
export async function openLocalMirrorWithState(name: string, doc: Doc) {
  const state = encodeStateAsUpdate(doc);
  const mirror = await attach(name, doc, state);
  return { mirror, state };
}

interface Stored {
  updates: Uint8Array[];
  last: number | undefined;
}

async function attach(name: string, doc: Doc, state?: Uint8Array) {
  let unchanged = true;
  const change = () => {
    unchanged = false;
  };
  doc.on("update", change);
  try {
    const stored = await checkAndFold(name, state);
    let mirror: IndexeddbPersistence;
    try {
      mirror = new IndexeddbPersistence(name, doc);
    } catch (cause) {
      throw new LocalMirrorError(name, cause);
    }
    await waitForLocalMirror(mirror, () => (unchanged ? state : undefined));
    return finishOpening(mirror, stored);
  } finally {
    doc.off("update", change);
  }
}

const familiar = (keys: IDBValidKey[]) =>
  keys.every((key) => Number.isSafeInteger(key) && Number(key) > 0);

function readRows(database: IDBDatabase) {
  return new Promise<Stored>((resolve, reject) => {
    const transaction = database.transaction("updates", "readonly");
    const store = transaction.objectStore("updates");
    const updates = store.getAll();
    const keys = store.getAllKeys();
    transaction.oncomplete = () => {
      // A newer store may use other keys. A range through a string key would also
      // delete every numeric key, including the replacement and later appends.
      if (!familiar(keys.result)) {
        reject(new Error("Unknown local update key"));
        return;
      }
      resolve({ updates: updates.result, last: keys.result.at(-1) as number | undefined });
    };
    transaction.onerror = transaction.onabort = () => reject(transaction.error);
  });
}

async function checkAndFold(name: string, state?: Uint8Array) {
  let database: IDBDatabase | undefined;
  let stored: Stored;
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
    stored = await readRows(database);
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
    if (
      state &&
      last !== undefined &&
      (others.length > 0 || updates.length > 1) &&
      !missing &&
      !pendingStructs &&
      !pendingDs &&
      (await replace(database, state, updates, last))
    )
      stored = { updates: [state], last: undefined };
  } catch (cause) {
    throw new LocalMirrorError(name, cause);
  } finally {
    database?.close();
    probe.destroy();
  }
  return stored;
}

async function finishOpening(mirror: IndexeddbPersistence, stored: Stored) {
  const bytes = stored.updates.reduce((sum, update) => sum + update.length, 0);
  try {
    if (stored.last !== undefined && bytes > MAX_COPIES_BYTES)
      await fold(mirror, bytes, stored.updates, stored.last);
    // Another tab that clears its copies closes this one. An edit would then throw inside it.
    (await mirror._db).transaction("updates", "readonly");
  } catch (cause) {
    void mirror.destroy().catch(() => {});
    throw new LocalMirrorError(mirror.name, cause);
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
async function fold(
  mirror: IndexeddbPersistence,
  bytes: number,
  updates: Uint8Array[],
  last: number,
) {
  const state = encodeStateAsUpdate(mirror.doc);
  if (bytes < state.length * 4) return;
  await replace((await mirror._db) as IDBDatabase, state, updates, last);
}

/**
 * Keep `state` instead of the updates up to `last`, all of which it holds. One transaction swaps
 * them, so neither a failure nor another tab can lose an edit. False if it was refused.
 */
function replace(database: IDBDatabase, state: Uint8Array, expected: Uint8Array[], last: number) {
  return new Promise<boolean>((resolve) => {
    const transaction = database.transaction("updates", "readwrite");
    const updates = transaction.objectStore("updates");
    const range = IDBKeyRange.upperBound(last);
    const current = updates.getAll(range);
    let replaced = false;
    current.onsuccess = () => {
      // Appends above the old last key are safe. A concurrent rewrite of the
      // prefix means the probe no longer proves that we could replace it.
      const rows: Uint8Array[] = current.result;
      if (
        rows.length !== expected.length ||
        !expected.every((row, i) => sameBytes(row, rows[i] as Uint8Array))
      )
        return;
      updates.add(state);
      updates.delete(range);
      replaced = true;
    };
    // Refused (a full disk, say): what was there still is.
    transaction.oncomplete = () => resolve(replaced);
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
    const { updates } = await readRows(db);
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

const EMPTY = new Uint8Array([0, 0]);

/** The last confirmed state before replacement. An older publisher can still
 * append deltas and even overwrite "confirmed" after its log has gone away. */
function retiredBase(name: string, value: unknown) {
  if (value === undefined) return;
  if (Object.prototype.toString.call(value) !== "[object ArrayBuffer]")
    throw new LocalMirrorError(name, new Error("Unrecognised local recovery state"));
  return new Uint8Array(value as ArrayBuffer);
}

/** Isolate an obsolete incarnation. Only unacknowledged work goes in the archive. */
async function retire(
  mirror: IndexeddbPersistence,
  registry: IndexeddbPersistence,
  owns?: OwnsInstance,
) {
  const database = await mirror._db;
  for (;;) {
    const base = retiredBase(mirror.name, await mirror.get("retiredBase"));
    if (base) {
      try {
        applyUpdate(mirror.doc, base, mirror);
      } catch (cause) {
        throw new LocalMirrorError(mirror.name, cause);
      }
    }
    // Another tab can append after hydration, or compact all the update keys.
    await loadPersistedLocalState(mirror.doc, mirror);
    const baseline = encodeStateAsUpdate(mirror.doc);
    const pending = base
      ? !coversUpdates(base, [baseline])
      : await hasUnconfirmedLocalState(mirror);
    const retain = !pending && !base && !sameBytes(baseline, EMPTY);
    if (pending) {
      const retired = `${mirror.name}:retired`;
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
      // A durable but unlisted archive is not recoverable through this namespace.
      // Keep the source until the registry has committed too.
      await updateRegistry(registry, { archive: retired }, owns);
    } else if (retain && mirror !== registry) {
      await updateRegistry(registry, { source: mirror.name }, owns);
    }
    const cleared = await new Promise<boolean>((resolve, reject) => {
      const transaction = database.transaction(["updates", "custom"], "readwrite");
      const updates = transaction.objectStore("updates");
      const custom = transaction.objectStore("custom");
      const current = custom.get("retiredBase");
      const keys = updates.getAllKeys();
      const request = updates.getAll();
      let cleared = false;
      request.onsuccess = () => {
        if (!familiar(keys.result)) {
          reject(new LocalMirrorError(mirror.name, new Error("Unknown local update key")));
          return;
        }
        // Keep verification and deletion in one transaction. If another tab wrote
        // during archival, include its update in a new archive before retrying.
        if (
          base
            ? Object.prototype.toString.call(current.result) !== "[object ArrayBuffer]" ||
              !sameBytes(base, new Uint8Array(current.result))
            : current.result !== undefined
        )
          return;
        if (!coversUpdates(baseline, request.result)) return;
        // A later edit may refer to any original cell, character or deletion.
        // Retain one base off the live update stream, atomically with clearing it.
        // Once archived, the archive itself holds those dependencies.
        if (pending) custom.put(EMPTY.buffer, "retiredBase");
        else if (retain) custom.put(Uint8Array.from(baseline).buffer, "retiredBase");
        updates.clear();
        // The unversioned mirror also holds the registry. Preserve that and
        // any metadata introduced by a newer tab.
        custom.delete("confirmed");
        custom.delete("pending");
        cleared = true;
      };
      transaction.oncomplete = () => resolve(cleared);
      transaction.onabort = transaction.onerror = () => reject(transaction.error);
    });
    if (cleared) return;
  }
}

/** The application knows its naming scheme. A stored pointer alone must not
 * authorise it to open or delete another account's database. */
type OwnsInstance = (name: string) => boolean;
function retained(namespace: string, value: unknown, owns?: OwnsInstance): string[] {
  if (value === undefined) return [];
  if (
    !Array.isArray(value) ||
    !value.every((name) => typeof name === "string" && (!owns || owns(name)))
  )
    throw new LocalMirrorError(namespace, new Error("Unrecognised recovery source"));
  return value;
}

function registered(
  namespace: string,
  active: unknown,
  value: unknown,
  owns?: OwnsInstance,
): string[] {
  try {
    const parsed: unknown = typeof value === "string" ? JSON.parse(value) : [];
    if (owns) {
      const archive = (name: unknown) =>
        typeof name === "string" &&
        (name === `${namespace}:retired` ||
          (name.endsWith(":retired") && owns(name.slice(0, -":retired".length))));
      if (
        (active !== undefined && (typeof active !== "string" || !owns(active))) ||
        (value !== undefined && typeof value !== "string") ||
        !Array.isArray(parsed) ||
        !parsed.every(archive)
      )
        throw new Error("Unrecognised local mirror registry");
    }
    return Array.isArray(parsed)
      ? parsed.filter((name): name is string => typeof name === "string")
      : [];
  } catch (cause) {
    throw new LocalMirrorError(namespace, cause);
  }
}

/** Merge registrations and switch the active instance in one transaction. An older tab must
 * neither remove a new active pointer nor replace another tab's list of recoverable edits. */
async function updateRegistry(
  registry: IndexeddbPersistence,
  change: { archive: string } | { source: string } | { previous: unknown; next?: string },
  owns?: OwnsInstance,
) {
  const database: IDBDatabase = await registry._db;
  await new Promise<void>((resolve, reject) => {
    const tx = database.transaction("custom", "readwrite");
    const store = tx.objectStore("custom");
    const active = store.get("activeMirror");
    const sources = store.get("retainedMirrors");
    const list = store.get("retiredMirrors");
    let failure: unknown;
    list.onsuccess = () => {
      try {
        const names = new Set(registered(registry.name, active.result, list.result, owns));
        const bases = new Set(retained(registry.name, sources.result, owns));
        if ("source" in change) {
          bases.add(change.source);
          store.put([...bases], "retainedMirrors");
        } else if ("archive" in change) names.add(change.archive);
        else if (active.result === change.previous) {
          if (change.next === undefined) store.delete("activeMirror");
          else store.put(change.next, "activeMirror");
        } else if (change.next !== undefined && change.next !== active.result) {
          throw new Error("The active local mirror changed while opening");
        }
        store.put(JSON.stringify([...names]), "retiredMirrors");
      } catch (cause) {
        failure = cause;
        tx.abort();
      }
    };
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(new LocalMirrorError(registry.name, failure ?? tx.error));
  });
}

/** Close a superseded publisher first, then retain its unacknowledged edits. */
export async function retireLocalMirror(namespace: string, name: string, owns?: OwnsInstance) {
  if (owns) registered(namespace, name, undefined, owns);
  await withMirror(namespace, async (registry) => {
    await withMirror(name, (mirror) => retire(mirror, registry, owns));
    await updateRegistry(registry, { previous: name }, owns);
  });
}

/** A namespace also quarantines updates from the former, unversioned mirror. */
export async function prepareLocalMirror(namespace: string, name: string, owns?: OwnsInstance) {
  if (owns) registered(namespace, name, undefined, owns);
  await withMirror(namespace, async (registry) => {
    const previous: unknown = await registry.get("activeMirror");
    if (previous === name) return;
    if (owns) registered(namespace, previous, await registry.get("retiredMirrors"), owns);
    if (typeof previous === "string")
      await withMirror(previous, (mirror) => retire(mirror, registry, owns));
    await retire(registry, registry, owns);
    await updateRegistry(registry, { previous, next: name }, owns);
  });
}

/** Opening a provider would itself append a row. Only inspect an existing
 * database and require that nothing except the recovery state remains. */
async function checkRetained(name: string) {
  let db: IDBDatabase | undefined;
  try {
    db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(name);
      request.onupgradeneeded = () => request.transaction?.abort();
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const { updates } = await readRows(db);
    const store = db.transaction("custom").objectStore("custom");
    const base = store.get("retiredBase");
    const keys = store.getAllKeys();
    await new Promise<void>((resolve, reject) => {
      store.transaction.oncomplete = () => resolve();
      store.transaction.onabort = () => reject(store.transaction.error);
    });
    const state = retiredBase(name, base.result);
    if (
      db.objectStoreNames.length !== 2 ||
      keys.result.length !== 1 ||
      !state ||
      !coversUpdates(state, []) ||
      !updates.every((update) => sameBytes(update, EMPTY))
    )
      throw new Error("The previous local copy has changed");
  } catch (cause) {
    throw new LocalMirrorError(name, cause);
  } finally {
    db?.close();
  }
}

/** Explicit deletion discards this namespace's active and retired local mirrors. */
export async function clearLocalMirrors(namespace: string, owns?: OwnsInstance) {
  const names = await withMirror(namespace, async (registry) => {
    const active: unknown = await registry.get("activeMirror");
    const archives = registered(namespace, active, await registry.get("retiredMirrors"), owns);
    const sources = retained(namespace, await registry.get("retainedMirrors"), owns);
    // A former publisher may have stopped before it could register its late edit.
    // Check all recorded sources before removing any part of the namespace.
    for (const name of sources) await checkRetained(name);
    return [...archives, ...sources, ...(typeof active === "string" ? [active] : [])];
  });
  for (const name of new Set([...names, namespace])) await clearDocument(name);
}
