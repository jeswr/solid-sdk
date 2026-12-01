// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-37)
// AUTHORED-BY Claude Opus 5.5 (Brief 60-37)
import { vi } from "vitest";
import { EngineHost } from "../../src/engine/host/host.js";
import type { EngineSnapshot } from "../../src/engine/host/persist.js";
import { indexedDbEngineStorage, type SavedChat } from "../../src/engine/storage.js";

type Range = { lower: string; upper: string; lowerOpen: boolean; upperOpen: boolean };
type Query = string | Range;

export const START = "2026-11-29T10:00:00Z";

export function trustStorage() {
  vi.stubGlobal("IDBKeyRange", {
    bound: (lower: string, upper: string, lowerOpen: boolean, upperOpen: boolean): Range => ({
      lower,
      upper,
      lowerOpen,
      upperOpen,
    }),
  });
  const rows = new Map<string, unknown>();
  const keys = (range: Range) =>
    [...rows.keys()]
      .filter(
        (key) =>
          (range.lowerOpen ? key > range.lower : key >= range.lower) &&
          (range.upperOpen ? key < range.upper : key <= range.upper),
      )
      .sort();
  let ledgerReads = 0;
  let ledgerKeys = 0;
  const readRow = (key: string) => {
    if (key.startsWith("engine-ledger:")) ledgerReads++;
    return rows.get(key);
  };
  // A range read or count walks every key in its range, even when it returns no values.
  const walk = (range: Range) => {
    const found = keys(range);
    ledgerKeys += found.filter((key) => key.startsWith("engine-ledger:")).length;
    return found;
  };
  const storage = indexedDbEngineStorage(false, {
    open: () => {
      const request = {
        onsuccess: () => {},
        result: {
          transaction: () => {
            const pending: (() => void)[] = [];
            const writes: (() => void)[] = [];
            function read<T>(get: () => T) {
              const request = { onsuccess: () => {}, result: undefined as T | undefined };
              pending.push(() => {
                request.result = structuredClone(get());
                request.onsuccess();
              });
              return request;
            }
            let aborted = false;
            const tx = {
              onabort: () => {},
              oncomplete: () => {},
              abort: () => {
                aborted = true;
                tx.onabort();
              },
              objectStore: () => ({
                get: (key: string) => read(() => readRow(key)),
                getAll: (range: Range) => read(() => walk(range).map(readRow)),
                getAllKeys: (range: Range) => read(() => walk(range)),
                count: (range: Range) => read(() => walk(range).length),
                add: (value: unknown, key: string) =>
                  writes.push(() => {
                    if (rows.has(key)) throw new Error("Duplicate ledger key");
                    rows.set(key, structuredClone(value));
                  }),
                put: (value: unknown, key: string) =>
                  writes.push(() => rows.set(key, structuredClone(value))),
                delete: (query: Query) =>
                  writes.push(() => {
                    for (const key of typeof query === "string" ? [query] : keys(query))
                      rows.delete(key);
                  }),
              }),
            };
            queueMicrotask(() => {
              for (const complete of pending) complete();
              if (aborted) return;
              for (const write of writes) write();
              tx.oncomplete();
            });
            return tx;
          },
        },
      };
      queueMicrotask(() => request.onsuccess());
      return request as unknown as IDBOpenDBRequest;
    },
  });
  const options = {
    storage,
    peers: { acquire: async () => true, listen() {}, publish() {} },
    commit: "test",
    demoMode: true,
    now: () => new Date(START),
  };
  return {
    storage,
    options,
    rows,
    open: () => EngineHost.open(options),
    async seedChat(kid: string, chat: SavedChat) {
      if (!storage.saveChat) throw new Error("Missing chat storage");
      await storage.saveChat(kid, chat, undefined, await storage.acquireOwnership());
    },
    checkpoint: () => (rows.get("engine") as { snapshot: EngineSnapshot }).snapshot,
    control: () => rows.get("engine-control") as { stopped: boolean },
    countLedgerReads: () => ledgerReads,
    countLedgerKeys: () => ledgerKeys,
  };
}
