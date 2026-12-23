// AUTHORED-BY Claude Opus 5.6
/**
 * Durable storage of the browser demo pod: one full snapshot plus an ordered log of the
 * commits made since. A commit appends only the entries it changed, so an edit does not
 * rewrite every file in the pod. The log is folded into a new snapshot when it grows long.
 *
 * Records in the one object store (its version is unchanged, so saved demos stay readable):
 * - `DEMO_ROOT`: `{ revision, snapshot }`, the format earlier versions wrote for every commit;
 * - `[DEMO_ROOT, revision, 0]`: marks a snapshot written by this module;
 * - `[DEMO_ROOT, revision, n]`: the nth commit on top of that snapshot.
 *
 * The keys alone identify the latest state, so the compare-and-set never loads the snapshot.
 * The store holds only this pod.
 */
import { DEMO_ROOT } from "./constants";
import type { DemoPodSnapshot, DemoResource } from "./pod";

const DB_NAME = "solid-suite-demo";
const STORE = "pods";
const KEY = DEMO_ROOT;
/** Commits kept in the log before the next one writes a full snapshot again. */
export const MAX_LOG_ENTRIES = 200;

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

export function readStored(db: IDBDatabase): Promise<StoredPod | undefined> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE);
    const store = tx.objectStore(STORE);
    const keys = store.getAllKeys();
    const values = store.getAll();
    tx.oncomplete = () => {
      // Keys sort strings before arrays, and the log by commit number.
      const stored = keys.result[0] === KEY ? storedSnapshot(values.result[0]) : undefined;
      if (!stored) return resolve(undefined);
      const log = values.result.filter((entry, index): entry is LogEntry => {
        const key = keys.result[index];
        return Array.isArray(key) && key[1] === stored.revision && entry !== null;
      });
      const { snapshot, revision } = stored;
      resolve({
        revision,
        entries: log.length,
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
      });
    };
    tx.onabort = tx.onerror = () => reject(tx.error);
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
    if (!expected) return result(keys.result.length === 0);
    const last = keys.result.at(-1);
    result(
      Array.isArray(last)
        ? last[1] === expected.revision && last[2] === expected.entries
        : // A snapshot from an earlier version has no marker until its first new commit.
          last === KEY && expected.entries === 0,
    );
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
    tx.onabort = tx.onerror = () => reject(tx.error);
  });
}

/**
 * Save `snapshot` when `expected` is still the latest state. Resolves with the new state, or
 * with undefined when another tab got there first. The comparison and the write run in the
 * same IndexedDB transaction.
 */
export function commit(
  db: IDBDatabase,
  expected: StoredPod | undefined,
  snapshot: DemoPodSnapshot,
): Promise<StoredPod | undefined> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    const store = tx.objectStore(STORE);
    let committed: StoredPod | undefined;
    compare(store, expected, (current) => {
      if (!current) return;
      if (expected && expected.entries < MAX_LOG_ENTRIES) {
        const entries = expected.entries + 1;
        store.put(
          {
            etagSeq: snapshot.etagSeq,
            resources: changesBetween(expected.snapshot.resources, snapshot.resources),
            containers: changesBetween(expected.snapshot.containers, snapshot.containers),
          } satisfies LogEntry,
          [KEY, expected.revision, entries],
        );
        committed = { revision: expected.revision, entries, snapshot };
        return;
      }
      const revision = crypto.randomUUID();
      store.clear();
      store.put({ revision, snapshot } satisfies StoredSnapshot, KEY);
      store.put(null, [KEY, revision, 0]);
      committed = { revision, entries: 0, snapshot };
    });
    tx.oncomplete = () => resolve(committed);
    tx.onabort = tx.onerror = () => reject(tx.error);
  });
}

export function clearStored(db: IDBDatabase): Promise<void> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).clear();
    tx.oncomplete = () => resolve();
    tx.onabort = tx.onerror = () => reject(tx.error);
  });
}
