// AUTHORED-BY Claude Opus 5.6
import type { TestRealTransaction } from "../../src/engine/storage.js";

/** The test-mode payment store of one browser, in memory. */
export function memoryRecords(table = new Map<string, unknown>()): TestRealTransaction {
  return async (_mode, run) =>
    run({
      async get<T>(id: string) {
        return structuredClone(table.get(id)) as T | undefined;
      },
      async list<T>(prefix: string) {
        return [...table.entries()].flatMap(([id, row]) =>
          id.startsWith(prefix) ? [structuredClone(row) as T] : [],
        );
      },
      async put(id, value) {
        table.set(id, structuredClone(value));
      },
      async delete(id) {
        table.delete(id);
      },
      async deleteAll(prefix) {
        for (const id of [...table.keys()]) if (id.startsWith(prefix)) table.delete(id);
      },
    });
}
