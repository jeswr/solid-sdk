// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-37)
type KeyRange = { lower: string; upper: string; lowerOpen: boolean; upperOpen: boolean };

export const idbKeyRange = {
  bound(lower: string, upper: string, lowerOpen: boolean, upperOpen: boolean): KeyRange {
    return { lower, upper, lowerOpen, upperOpen };
  },
};

// Stage writes until the whole transaction succeeds, including across connections.
export function stagedIndexedDb<Row>(
  hooks: {
    beforePut?: (writes: ReadonlyMap<IDBValidKey, Row | undefined>) => void;
    beforeFinish?: (
      writes: ReadonlyMap<IDBValidKey, Row | undefined>,
    ) => false | Promise<false | undefined> | undefined;
    onWrite?: (row: Row) => void;
  } = {},
) {
  const databases = new Map<string, Map<IDBValidKey, Row>>();
  const transactions = new Map<string, Promise<void>>();
  const open = (name: string) => {
    const rows = databases.get(name) ?? new Map();
    databases.set(name, rows);
    const request = {
      onsuccess: () => {},
      result: {
        transaction: () => {
          const writes = new Map<IDBValidKey, Row | undefined>();
          const reads: (() => void)[] = [];
          let aborted = false;
          const read = <T>(get: () => T) => {
            const request = { result: undefined as T | undefined, onsuccess: () => {} };
            reads.push(() => {
              request.result = structuredClone(get());
              request.onsuccess();
            });
            return request;
          };
          const keysIn = ({ lower, upper, lowerOpen, upperOpen }: KeyRange) =>
            [...rows.keys()]
              .filter(
                (key) =>
                  typeof key === "string" &&
                  (key > lower || (!lowerOpen && key === lower)) &&
                  (key < upper || (!upperOpen && key === upper)),
              )
              .sort();
          const tx = {
            onabort: () => {},
            oncomplete: () => {},
            error: new Error("write aborted"),
            abort() {
              aborted = true;
              tx.onabort();
            },
            objectStore: () => ({
              get: (key: IDBValidKey) => read(() => rows.get(key)),
              getAllKeys: (range: KeyRange) => read(() => keysIn(range)),
              getAll: (range: KeyRange) => read(() => keysIn(range).map((key) => rows.get(key))),
              add(value: Row, key: IDBValidKey) {
                if (rows.has(key) || writes.has(key)) {
                  tx.abort();
                  return;
                }
                writes.set(key, structuredClone(value));
              },
              put(value: Row, key: IDBValidKey) {
                hooks.beforePut?.(writes);
                writes.set(key, structuredClone(value));
              },
              delete(query: string | KeyRange) {
                for (const key of typeof query === "string" ? [query] : keysIn(query)) {
                  writes.set(key, undefined);
                }
              },
            }),
          };
          const finished = (transactions.get(name) ?? Promise.resolve()).then(async () => {
            for (const read of reads) read();
            if (aborted) return;
            const finish = hooks.beforeFinish?.(writes);
            if (finish !== undefined && (await finish) === false) {
              tx.abort();
              return;
            }
            for (const [key, value] of writes) {
              if (value === undefined) rows.delete(key);
              else {
                rows.set(key, value);
                hooks.onWrite?.(value);
              }
            }
          });
          transactions.set(name, finished);
          void finished.then(() => {
            if (!aborted) tx.oncomplete();
          });
          return tx;
        },
      },
    };
    queueMicrotask(() => request.onsuccess());
    return request as unknown as IDBOpenDBRequest;
  };
  return { databases, open };
}
