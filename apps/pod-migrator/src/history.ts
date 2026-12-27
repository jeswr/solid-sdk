// AUTHORED-BY GPT-6.3 Astra
import type { MoveJournal, MoveRow } from "./engine/record.js";
import { PauseError } from "./engine/retry.js";
import type { PodSide } from "./engine/types.js";

/** Only identities, settings, versions and digests cross the storage boundary. */
type Identity = Pick<PodSide, "root" | "ownerWebId">;
export function accountPair(source: Identity, target: Identity) {
  return {
    key: JSON.stringify([source.root, source.ownerWebId, target.root, target.ownerWebId]),
    target: target.root,
  };
}
type Pair = ReturnType<typeof accountPair>;
export interface MoveOptions {
  destination: string;
  leaving: boolean;
  rewriteIris: boolean;
  rewriteWebId: boolean;
}
export interface SavedMove {
  pair: string;
  options: MoveOptions;
  id: string;
  revision: string;
  updatedAt: number;
  done: boolean;
}
interface Item {
  sourceUrl: string;
  row?: MoveRow;
  excluded?: true;
}
export interface PreparedMove {
  journal: MoveJournal;
  excluded: string[];
  run: (excluded: readonly string[], action: () => Promise<boolean>) => Promise<SavedMove>;
}
export class RecordConflict extends Error {}
const storageError = () =>
  new PauseError(
    "storage",
    "This browser couldn’t save the move. Make room for site data, then continue.",
  );
const changed = () => new RecordConflict("Another tab changed this move. Make a new plan.");
const key = (pair: Pair, options: MoveOptions) => [
  pair.key,
  JSON.stringify([options.destination, options.leaving, options.rewriteIris, options.rewriteWebId]),
];
// Arrays sort after strings in IndexedDB. Bound both ends to this one move or account pair.
const scope = (prefix: string, after?: string) =>
  IDBKeyRange.bound(
    after === undefined ? [prefix] : [prefix, after],
    [prefix, []],
    after !== undefined,
    true,
  );

async function database<T>(action: (db: IDBDatabase) => Promise<T>): Promise<T> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const open = indexedDB.open("pod-migrator", 1);
    let blocked = false;
    open.onupgradeneeded = () => {
      open.result.createObjectStore("moves");
      open.result.createObjectStore("items");
    };
    open.onerror = open.onblocked = () => {
      blocked = true;
      reject(storageError());
    };
    open.onsuccess = () => {
      if (blocked) open.result.close();
      else resolve(open.result);
    };
  }).catch(() => {
    throw storageError();
  });
  db.onversionchange = () => db.close();
  try {
    return await action(db);
  } finally {
    db.close();
  }
}

/** Await the transaction's commit, not just the individual request's success. */
function transact<T = void>(
  db: IDBDatabase,
  stores: string[],
  mode: IDBTransactionMode,
  work: (tx: IDBTransaction) => IDBRequest<T> | undefined,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction(stores, mode);
    tx.onabort = () => reject(storageError());
    try {
      const request = work(tx);
      tx.oncomplete = () => resolve(request?.result as T);
    } catch (error) {
      tx.abort();
      reject(error);
    }
  }).catch(() => {
    throw storageError();
  });
}

async function exclusive<T>(pair: Pair, action: (db: IDBDatabase) => Promise<T>): Promise<T> {
  if (!navigator.locks?.request)
    throw new RecordConflict(
      "This browser can’t keep two tabs from moving the same files. Use a newer browser.",
    );
  return navigator.locks.request(
    `pod-migrator:${pair.target}`,
    { mode: "exclusive", ifAvailable: true },
    async (lock) => {
      if (!lock)
        throw new RecordConflict(
          "Another tab is moving files to this pod. Continue there or close it first.",
        );
      return database(action);
    },
  );
}

export async function listMoves(pair: Pair): Promise<SavedMove[]> {
  const moves = await database((db) =>
    transact<SavedMove[]>(db, ["moves"], "readonly", (tx) =>
      tx.objectStore("moves").getAll(scope(pair.key)),
    ),
  );
  return moves.filter((move) => move.pair === pair.key).sort((a, b) => b.updatedAt - a.updatedAt);
}

function current(db: IDBDatabase, pair: Pair, options: MoveOptions) {
  return transact<SavedMove | undefined>(db, ["moves"], "readonly", (tx) =>
    tx.objectStore("moves").get(key(pair, options)),
  );
}

export async function removeMove(pair: Pair, move: SavedMove) {
  if (move.pair !== pair.key) throw changed();
  await exclusive(pair, async (db) => {
    const found = await current(db, pair, move.options);
    if (found?.revision !== move.revision) throw changed();
    await transact(db, ["moves", "items"], "readwrite", (tx) => {
      tx.objectStore("moves").delete(key(pair, move.options));
      tx.objectStore("items").delete(scope(found.id));
      return undefined;
    });
  });
}

function receipt(row: MoveRow): MoveRow {
  const {
    sourceUrl,
    targetUrl,
    stage,
    acl,
    aclEtag,
    marker,
    etag,
    sourceVersion,
    hash,
    contentType,
    pending,
  } = row;
  return {
    sourceUrl,
    targetUrl,
    stage,
    acl,
    aclEtag,
    marker,
    etag,
    sourceVersion,
    hash,
    contentType,
    pending,
  };
}

export async function openMove(pair: Pair, settings: MoveOptions): Promise<PreparedMove> {
  const { destination, leaving, rewriteIris, rewriteWebId } = settings;
  const options = { destination, leaving, rewriteIris, rewriteWebId };
  const previous = new Map<string, MoveRow>();
  const excluded = new Set<string>();
  const prior = await exclusive(pair, async (db) => {
    const found = await current(db, pair, options);
    if (!found) return;
    const limit = 512;
    let after: string | undefined;
    for (;;) {
      const batch = await transact<Item[]>(db, ["items"], "readonly", (tx) =>
        tx.objectStore("items").getAll(scope(found.id, after), limit),
      );
      for (const item of batch) {
        if (item.row) previous.set(item.sourceUrl, item.row);
        if (item.excluded) excluded.add(item.sourceUrl);
      }
      if (batch.length < limit) break;
      after = (batch[limit - 1] as Item).sourceUrl;
    }
    return found;
  });
  const id = prior?.id ?? crypto.randomUUID();
  let active: IDBDatabase | undefined;
  const journal: MoveJournal = {
    previous,
    async put(row) {
      if (!active) throw changed();
      const { sourceUrl } = row;
      await transact(active, ["items"], "readwrite", (tx) => {
        tx.objectStore("items").put({ sourceUrl, row: receipt(row) }, [id, sourceUrl]);
        return undefined;
      });
    },
  };
  return {
    journal,
    excluded: [...excluded],
    run: (leaveOut, action) =>
      exclusive(pair, async (db) => {
        // A plan may have sat on the review screen while a different tab finished.
        const latest = await current(db, pair, options);
        if (latest?.revision !== prior?.revision) throw changed();
        const saved: SavedMove = {
          id,
          pair: pair.key,
          options,
          revision: crypto.randomUUID(),
          updatedAt: Date.now(),
          done: false,
        };
        const chosen = new Set(leaveOut);
        await transact(db, ["moves", "items"], "readwrite", (tx) => {
          tx.objectStore("moves").put(saved, key(pair, options));
          const items = tx.objectStore("items");
          for (const sourceUrl of new Set([...excluded, ...chosen])) {
            if (chosen.has(sourceUrl) === excluded.has(sourceUrl)) continue;
            const row = previous.get(sourceUrl);
            if (!row && !chosen.has(sourceUrl)) items.delete([id, sourceUrl]);
            else items.put({ sourceUrl, row, excluded: chosen.has(sourceUrl) }, [id, sourceUrl]);
          }
          return undefined;
        });
        active = db;
        try {
          saved.done = await action();
        } finally {
          active = undefined;
        }
        await transact(db, ["moves"], "readwrite", (tx) => {
          tx.objectStore("moves").put(saved, key(pair, options));
          return undefined;
        });
        return saved;
      }),
  };
}
