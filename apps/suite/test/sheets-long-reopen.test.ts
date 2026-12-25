// AUTHORED-BY Claude Opus 5.6
// @vitest-environment jsdom
import { createRequire } from "node:module";
import { afterEach, expect, it, vi } from "vitest";
import * as Y from "yjs";
import { cells, LOCAL_ORIGIN, sheetStates } from "../src/apps/sheets/lib/collaboration/model";
import type { WorkbookCollaboration } from "../src/apps/sheets/lib/collaboration/persistence";
import type { Snapshot } from "../src/apps/sheets/lib/contract";
import { harness } from "./sheets-workbook-helpers";

vi.mock("yjs", async (original) => {
  const actual = await original<typeof import("yjs")>();
  return {
    ...actual,
    applyUpdate: vi.fn(actual.applyUpdate),
    encodeStateAsUpdate: vi.fn(actual.encodeStateAsUpdate),
  };
});
afterEach(() => vi.unstubAllGlobals());

const ROWS = 500;
const snapshot: Snapshot = {
  id: "long",
  sheetOrder: ["data"],
  styles: {},
  sheets: {
    data: {
      id: "data",
      name: "Data",
      rowCount: ROWS,
      columnCount: 4,
      cellData: Object.fromEntries(
        Array.from({ length: ROWS }, (_, row) => [
          row,
          { 0: { v: row }, 1: { v: `Person ${row}` } },
        ]),
      ),
    },
  },
};

// Opening 20,000 rows again after filling a column took seconds, most of them spent reading the
// same rows: six times over, however often it had been opened, and written out twice.
it("reads the whole log of a sheet a few times when it opens again, not a dozen", async () => {
  const { IDBFactory, IDBKeyRange } = createRequire(
    `${process.cwd()}/../../packages/solid-offline/package.json`,
  )("fake-indexeddb") as {
    IDBFactory: new () => IDBFactory;
    IDBKeyRange: typeof globalThis.IDBKeyRange;
  };
  vi.stubGlobal("indexedDB", new IDBFactory());
  vi.stubGlobal("IDBKeyRange", IDBKeyRange);
  const h = await harness();
  const book = await h.service.create({ title: "Long", snapshot });
  const open = async () =>
    (await h.service.collaborate?.(book.container, book.snapshot, false)) as WorkbookCollaboration;
  const stored = (runtime: WorkbookCollaboration) =>
    cells(sheetStates(runtime.doc).get("data") as never);
  const first = await open();
  // Fill a column, take it back, and fill it again.
  const names = [...stored(first).keys()].filter((_, index) => index % 2);
  for (const value of ["same", undefined, "again"]) {
    first.doc.transact(() => {
      for (const name of names) {
        if (value) stored(first).set(name, { v: value });
        else stored(first).delete(name);
      }
    }, LOCAL_ORIGIN);
    await first.flush();
  }
  const wanted = stored(first).toJSON();
  await first.destroy();

  /** Whole documents read and written while it opens. */
  const passes = async () => {
    vi.mocked(Y.applyUpdate).mockClear();
    vi.mocked(Y.encodeStateAsUpdate).mockClear();
    const runtime = await open();
    expect(stored(runtime).toJSON()).toEqual(wanted);
    const whole = Y.encodeStateAsUpdate(runtime.doc).length / 2;
    const counts = {
      read: vi.mocked(Y.applyUpdate).mock.calls.filter(([, update]) => update.length > whole)
        .length,
      // Leaving out the one just made to compare with.
      written: vi
        .mocked(Y.encodeStateAsUpdate)
        .mock.results.slice(0, -1)
        .filter(({ value }) => value.length > whole).length,
    };
    await runtime.destroy();
    return counts;
  };
  const [after, settled] = [await passes(), await passes()];
  expect({ after, settled }).toEqual({
    after: { read: 4, written: 1 },
    settled: { read: 2, written: 1 },
  });
});
