// AUTHORED-BY GPT-6.1-Sol (Codex)
// AUTHORED-BY Codex GPT-6
import { vi } from 'vitest';

/** Minimal fixture IndexedDB: named stores, async transactions and structured-cloned values. */
export function fixtureIdb() {
  const stores = new Map<string, Map<IDBValidKey, unknown>>();
  const keyPaths = new Map<string, string>();
  const indexes = new Map<string, Map<string, string>>();
  let created = false;
  let failOpen = false;
  let failCommit = false;
  let abortNext = false;
  let failRead = false;
  let closed = 0;
  let beforeCommit: (() => void) | undefined;
  let afterCommit: (() => void) | undefined;
  const abortTransaction = vi.fn();
  const db = {
    objectStoreNames: { contains: (name: string) => stores.has(name) },
    createObjectStore(name: string, options?: { keyPath: string }) {
      stores.set(name, new Map());
      if (options) keyPaths.set(name, options.keyPath);
      const paths = new Map<string, string>();
      indexes.set(name, paths);
      return { createIndex: (index: string, keyPath: string) => paths.set(index, keyPath) };
    },
    close: () => closed++,
    transaction: (_names: string | string[], mode: string) => {
      const snapshot = structuredClone(stores);
      let pending = 0;
      let settled = false;
      const tx = {
        oncomplete: null as (() => void) | null,
        onerror: null as (() => void) | null,
        onabort: null as (() => void) | null,
        error: new Error('fixture transaction aborted'),
        abort: () => {
          abortTransaction();
          if (settled) throw new DOMException('Already committed', 'InvalidStateError');
          settled = true;
          queueMicrotask(() => tx.onabort?.());
        },
        objectStore: (name: string) => {
          const backing = snapshot.get(name)!;
          const req = <T>(op: () => T) => {
            pending++;
            const r = {
              result: undefined as T | undefined,
              error: new Error('fixture read failed'),
              onsuccess: null as (() => void) | null,
              onerror: null as (() => void) | null,
            };
            queueMicrotask(() => {
              if (failRead && mode === 'readonly') r.onerror?.();
              else {
                r.result = op();
                r.onsuccess?.();
              }
              pending--;
              queueMicrotask(() => {
                if (pending !== 0 || settled) return;
                if (mode === 'readwrite') beforeCommit?.();
                if (settled) return;
                settled = true;
                if (abortNext) {
                  abortNext = false;
                  tx.onabort?.();
                } else if (failCommit) {
                  failCommit = false;
                  tx.error = new Error('fixture commit failed');
                  tx.onerror?.();
                } else {
                  if (mode === 'readwrite')
                    for (const [key, value] of snapshot) stores.set(key, value);
                  if (mode === 'readwrite') afterCommit?.();
                  tx.oncomplete?.();
                }
              });
            });
            return r;
          };
          return {
            get: (key: IDBValidKey) => req(() => structuredClone(backing.get(key))),
            getAll: () => req(() => structuredClone([...backing.values()])),
            index(indexName: string) {
              const path = indexes.get(name)?.get(indexName);
              if (!path) throw new Error(`Unknown index: ${indexName}`);
              const rows = (key: IDBValidKey) =>
                [...backing].filter(
                  ([, value]) => (value as Record<string, unknown>)[path] === key,
                );
              return {
                getAll: (key: IDBValidKey) =>
                  req(() => structuredClone(rows(key).map(([, value]) => value))),
                getAllKeys: (key: IDBValidKey) => req(() => rows(key).map(([k]) => k)),
              };
            },
            delete: (key: IDBValidKey) => req(() => backing.delete(key)),
            put: (value: unknown, key?: IDBValidKey) =>
              req(() => {
                const primary = key ?? (value as Record<string, IDBValidKey>)[keyPaths.get(name)!];
                backing.set(primary, structuredClone(value));
                return primary;
              }),
            clear: () => req(() => backing.clear()),
          };
        },
      };
      return tx;
    },
  };
  const factory = {
    open: () => {
      const req = {
        result: db,
        error: new Error('fixture open failure'),
        onsuccess: null as (() => void) | null,
        onerror: null as (() => void) | null,
        onupgradeneeded: null as (() => void) | null,
      };
      queueMicrotask(() => {
        if (failOpen) {
          req.onerror?.();
          return;
        }
        if (!created) {
          created = true;
          req.onupgradeneeded?.();
        }
        req.onsuccess?.();
      });
      return req;
    },
  } as unknown as IDBFactory;
  return {
    factory,
    stores,
    abortTransaction,
    onBeforeCommit: (hook: () => void) => {
      beforeCommit = hook;
    },
    onAfterCommit: (hook: () => void) => {
      afterCommit = hook;
    },
    abort: () => {
      abortNext = true;
    },
    openError: () => {
      failOpen = true;
    },
    commitError: () => {
      failCommit = true;
    },
    readError: () => {
      failRead = true;
    },
    closed: () => closed,
  };
}
