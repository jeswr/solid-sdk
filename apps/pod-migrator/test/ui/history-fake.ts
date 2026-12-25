// AUTHORED-BY GPT-6.3 Astra
import { vi } from "vitest";

/** Two tabs share this database and lock manager. Transactions complete on a later microtask. */
export function browserHistory() {
  type Key = [string, string];
  type Range = { lower: [string, string?]; upper: [string, never[]] };
  const stores = new Map<string, Map<string, unknown>>();
  const writes: { store: string; size: number }[] = [];
  const held = new Set<string>();
  const locks = {
    request: async (
      name: string,
      options: LockOptions,
      callback: (lock: unknown) => Promise<unknown>,
    ) => {
      if (options.mode !== "exclusive" || !options.ifAvailable)
        throw new Error("Expected an immediate exclusive request");
      if (held.has(name)) return callback(null);
      held.add(name);
      try {
        return await callback({ name });
      } finally {
        held.delete(name);
      }
    },
  };
  let fail = false;
  const db = {
    close: vi.fn(),
    createObjectStore: (name: string) => stores.set(name, new Map()),
    transaction: (names: string[] | string, mode: string) => {
      const tx = {
        oncomplete: () => {},
        onabort: () => {},
        error: null as Error | null,
        objectStore: (name: string) => {
          if (![names].flat().includes(name)) throw new Error("Wrong transaction");
          const store = stores.get(name);
          if (!store) throw new Error("Missing store");
          const keys = ({ lower: [id, after], upper }: Range) => {
            if (upper[0] !== id) throw new Error("Unbounded scan");
            return [...store.keys()]
              .filter((key) => {
                const [prefix, url] = JSON.parse(key) as Key;
                return prefix === id && (after === undefined || url > after);
              })
              .sort((a, b) => {
                const x = JSON.parse(a)[1],
                  y = JSON.parse(b)[1];
                return x === y ? 0 : x < y ? -1 : 1;
              });
          };
          return {
            get: (key: Key) => ({ result: structuredClone(store.get(JSON.stringify(key))) }),
            getAll: (range: Range, limit?: number) => ({
              result: keys(range)
                .slice(0, limit)
                .map((key) => structuredClone(store.get(key))),
            }),
            put: (value: unknown, key: Key) => {
              if (mode !== "readwrite") throw new Error("Read-only transaction");
              if (fail) return;
              writes.push({ store: name, size: JSON.stringify(value).length });
              store.set(JSON.stringify(key), structuredClone(value));
            },
            delete: (key: Key | Range) => {
              if (Array.isArray(key)) store.delete(JSON.stringify(key));
              else for (const found of keys(key)) store.delete(found);
            },
          };
        },
      };
      queueMicrotask(() => {
        if (fail && mode === "readwrite") {
          fail = false;
          tx.error = new Error("Quota exceeded");
          tx.onabort();
        } else tx.oncomplete();
      });
      return tx;
    },
  };
  const factory = {
    open: vi.fn(() => {
      const req = { result: db, onupgradeneeded: () => {}, onsuccess: () => {} };
      queueMicrotask(() => {
        if (!stores.size) req.onupgradeneeded();
        req.onsuccess();
      });
      return req;
    }),
  };
  vi.stubGlobal("indexedDB", factory);
  vi.stubGlobal("IDBKeyRange", { bound: (lower: unknown, upper: unknown) => ({ lower, upper }) });
  Object.defineProperty(navigator, "locks", { configurable: true, value: locks });
  return {
    stores,
    writes,
    held,
    failWrite: () => {
      fail = true;
    },
  };
}
