// AUTHORED-BY Claude Opus 5.6
/**
 * Durable storage of the browser demo pod: one full snapshot plus an ordered log of the
 * commits made since. A commit appends only the entries it changed, so an edit does not
 * rewrite every file in the pod. The log is folded into a new snapshot when it grows long.
 *
 * Records in the one object store (its version is unchanged, so saved demos stay readable):
 * - `[LOG, revision, 0]`: a snapshot;
 * - `[LOG, revision, n]`: the nth commit on top of that snapshot;
 * - `DEMO_ROOT`: what earlier versions saved, for as long as nothing newer is there. The first
 *   commit on top of it writes a snapshot of its own. A tab that still runs an earlier version
 *   goes on using this record by itself, and nothing that it does there is read again.
 *
 * The keys alone identify the latest state, so the compare-and-set never loads the snapshot.
 * The store holds only this pod.
 */
import { DEMO_ROOT } from "./constants";
import type { DemoPodSnapshot, DemoResource } from "./pod";

const DB_NAME = "solid-suite-demo";
const STORE = "pods";
const LEGACY_KEY = DEMO_ROOT;
const LOG = "demo-log";
/** Commits, and bytes of file content, that the log may hold before it becomes a new snapshot. */
export const MAX_LOG_ENTRIES = 200;
export const MAX_LOG_BYTES = 8 * 1024 * 1024;

type Container = DemoPodSnapshot["containers"][number][1];

interface StoredSnapshot {
  readonly revision: string;
  readonly snapshot: DemoPodSnapshot;
}

/** What one commit changed. `null` marks a removed entry. */
interface LogEntry {
  readonly etagSeq: number;
  readonly resources: ReadonlyArray<readonly [string, DemoResource | null]>;
  readonly containers: ReadonlyArray<readonly [string, Container | null]>;
}

/** The pod state one tab last saw as durable. */
export interface StoredPod extends StoredSnapshot {
  /** Commits on top of the snapshot record. */
  readonly entries: number;
  /** File content held by those commits. */
  readonly bytes: number;
  /** Read from the record of an earlier version. */
  readonly legacy?: boolean;
}

/** Thrown when the browser refuses storage, so the demo never accepts edits it would lose. */
export class DemoStorageError extends Error {
  constructor(cause: unknown) {
    super("This browser won't let the demo pod save anything", { cause });
    this.name = "DemoStorageError";
  }
}

/** Without an IndexedDB global (non-browser runtimes) the pod lives in memory. */
export function openDb(): Promise<IDBDatabase | undefined> {
  if (typeof indexedDB === "undefined") return Promise.resolve(undefined);
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(new DemoStorageError(request.error));
  });
}

function storedSnapshot(
  value: StoredSnapshot | DemoPodSnapshot | undefined,
): StoredSnapshot | undefined {
  // The first format stored the bare snapshot; the next commit builds on it.
  if (value && "version" in value)
    return value.version === 1 ? { revision: "legacy", snapshot: value } : undefined;
  return value;
}

function applyChanges<T>(
  entries: ReadonlyArray<readonly [string, T]>,
  log: ReadonlyArray<ReadonlyArray<readonly [string, T | null]>>,
): Array<readonly [string, T]> {
  const state = new Map(entries);
  for (const changes of log)
    for (const [url, value] of changes) {
      if (value === null) state.delete(url);
      else state.set(url, value);
    }
  return [...state];
}

/** Pods share unchanged entries with the snapshot they came from, so identity finds the edits. */
function changesBetween<T>(
  before: ReadonlyArray<readonly [string, T]>,
  after: ReadonlyArray<readonly [string, T]>,
): Array<readonly [string, T | null]> {
  const removed = new Map(before);
  const changes: Array<readonly [string, T | null]> = [];
  for (const [url, value] of after) {
    if (removed.get(url) !== value) changes.push([url, value]);
    removed.delete(url);
  }
  for (const url of removed.keys()) changes.push([url, null]);
  return changes;
}

const contentBytes = (log: readonly LogEntry[]) =>
  log.reduce(
    (total, { resources }) =>
      resources.reduce((sum, [, resource]) => sum + (resource?.body.byteLength ?? 0), total),
    0,
  );

/** Whether a key belongs to this format: `[LOG, revision, number]`. */
const isLogKey = (key: IDBValidKey | undefined): key is [string, string, number] =>
  Array.isArray(key) && key[0] === LOG;

/** The latest state in all the records of the store, with their keys in key order. */
export function latestPod(
  keys: readonly IDBValidKey[],
  values: readonly unknown[],
): StoredPod | undefined {
  // A snapshot replaces every record before it, and keys sort by commit number.
  const first = keys.findIndex(isLogKey);
  if (first < 0) {
    const old = storedSnapshot(
      values[keys.indexOf(LEGACY_KEY)] as StoredSnapshot | DemoPodSnapshot | undefined,
    );
    return old && { ...old, entries: 0, bytes: 0, legacy: true };
  }
  const { snapshot, revision } = values[first] as StoredSnapshot;
  const log = values.slice(first + 1) as LogEntry[];
  return {
    revision,
    entries: log.length,
    bytes: contentBytes(log),
    snapshot: {
      version: 1,
      etagSeq: log.at(-1)?.etagSeq ?? snapshot.etagSeq,
      resources: applyChanges(
        snapshot.resources,
        log.map((entry) => entry.resources),
      ),
      containers: applyChanges(
        snapshot.containers,
        log.map((entry) => entry.containers),
      ),
    },
  };
}

export function readStored(db: IDBDatabase): Promise<StoredPod | undefined> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE);
    const store = tx.objectStore(STORE);
    const [keys, values] = [store.getAllKeys(), store.getAll()];
    tx.oncomplete = () => resolve(latestPod(keys.result, values.result));
    tx.onabort = () => reject(tx.error);
  });
}

/** Whether `expected` is still the latest state, asked inside the caller's transaction. */
function compare(
  store: IDBObjectStore,
  expected: StoredPod | undefined,
  result: (current: boolean) => void,
): void {
  const keys = store.getAllKeys();
  keys.onsuccess = () => {
    const last = keys.result.at(-1);
    if (isLogKey(last))
      return result(
        !expected?.legacy && last[1] === expected?.revision && last[2] === expected.entries,
      );
    if (expected && !expected.legacy) return result(false);
    // An earlier version's record carries its revision inside.
    const old = store.get(LEGACY_KEY);
    old.onsuccess = () => result(storedSnapshot(old.result)?.revision === expected?.revision);
  };
}

export function isCurrent(db: IDBDatabase, expected: StoredPod | undefined): Promise<boolean> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE);
    let current = false;
    compare(tx.objectStore(STORE), expected, (value) => {
      current = value;
    });
    tx.oncomplete = () => resolve(current);
    tx.onabort = () => reject(tx.error);
  });
}

/**
 * Save `snapshot` when `expected` is still the latest state. Resolves with the new state, or
 * with undefined when another tab got there first. The comparison and the write run in the
 * same IndexedDB transaction.
 */
export async function commit(
  db: IDBDatabase,
  expected: StoredPod | undefined,
  snapshot: DemoPodSnapshot,
): Promise<StoredPod | undefined> {
  if (expected && !expected.legacy && expected.entries < MAX_LOG_ENTRIES) {
    const entry: LogEntry = {
      etagSeq: snapshot.etagSeq,
      resources: changesBetween(expected.snapshot.resources, snapshot.resources),
      containers: changesBetween(expected.snapshot.containers, snapshot.containers),
    };
    const bytes = expected.bytes + contentBytes([entry]);
    if (bytes <= MAX_LOG_BYTES)
      try {
        return await save(
          db,
          expected,
          { ...expected, entries: expected.entries + 1, bytes, snapshot },
          entry,
        );
      } catch (error) {
        // Without room for one more commit, a snapshot can still fit: it replaces the whole log.
        if ((error as DOMException | null)?.name !== "QuotaExceededError") throw error;
      }
  }
  return save(db, expected, { revision: crypto.randomUUID(), entries: 0, bytes: 0, snapshot });
}

/** Write `next`, as one log entry or else as a snapshot that replaces everything stored. */
function save(
  db: IDBDatabase,
  expected: StoredPod | undefined,
  next: StoredPod,
  entry?: LogEntry,
): Promise<StoredPod | undefined> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    const store = tx.objectStore(STORE);
    let committed: StoredPod | undefined;
    compare(store, expected, (current) => {
      if (!current) return;
      if (!entry) store.clear();
      const { revision, snapshot } = next;
      store.put(entry ?? ({ revision, snapshot } satisfies StoredSnapshot), [
        LOG,
        revision,
        next.entries,
      ]);
      committed = next;
    });
    tx.oncomplete = () => resolve(committed);
    tx.onabort = () => reject(tx.error);
  });
}

export function clearStored(db: IDBDatabase): Promise<void> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).clear();
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error);
  });
}
