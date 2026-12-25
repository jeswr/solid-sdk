// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
import { expect, it } from "vitest";
import type { Snapshot } from "../src/apps/sheets/lib/contract";
import {
  changedCells,
  compareWithNow,
  describeChange,
} from "../src/apps/sheets/lib/versions/compare";

type Cells = Record<number, Record<number, unknown>>;
const book = (sheets: Record<string, Cells | undefined>, names: Record<string, string> = {}) =>
  ({
    sheets: Object.fromEntries(
      Object.entries(sheets).map(([id, cellData]) => [
        id,
        { ...(names[id] !== "" && { name: names[id] ?? id }), ...(cellData && { cellData }) },
      ]),
    ),
  }) as unknown as Snapshot;

it("counts the cells that say something else now, and names their sheets", () => {
  const now = book({
    Budget: { 0: { 0: { v: "Rent" }, 1: { v: 950 } }, 1: { 1: { f: "=B1", v: 950 } } },
  });
  expect(compareWithNow(now, now)).toBe("Every cell says the same as now.");
  expect(compareWithNow({}, {})).toBe("Every cell says the same as now.");
  // A result that follows another cell, a format and an emptied cell are not changes of their own.
  const before = book({
    Budget: {
      0: { 0: { v: "Rent", s: "bold" }, 1: { v: 900 }, 2: { v: "" }, 3: null },
      1: { 1: { f: "=B1", v: 900 } },
    },
  });
  expect(compareWithNow(before, now)).toBe("1 cell is different now, in Budget.");
  // A sheet that is only in one of them.
  expect(compareWithNow(book({}), now)).toBe("3 cells are different now, in Budget.");
  expect(compareWithNow(now, book({ Budget: undefined }))).toBe(
    "3 cells are different now, in Budget.",
  );
  const one = { 0: { 0: { v: 1 } } };
  expect(compareWithNow(book({}), book({ A: one, B: one }))).toBe(
    "2 cells are different now, in A and B.",
  );
  expect(compareWithNow(book({ A: one, B: one, C: one, D: one, E: one }, { A: "" }), {})).toBe(
    "5 cells are different now, in Sheet, B, C and 2 more.",
  );
});

it("lists each changed cell in order, with what it says then and now", () => {
  const before = {
    ...book({
      B: { 9: { 1: { v: 5 }, 0: { v: 0.5, s: "pc" } }, 2: { 3: { v: "x" } } },
      A: { 0: { 0: { v: 1, t: 3 }, 1: { v: 0, t: 3 } } },
      Hidden: { 0: { 0: { v: 1 } } },
    }),
    styles: { pc: { n: { pattern: "0%" } } },
    sheetOrder: ["Hidden"],
  } as unknown as Snapshot;
  const sheets = before.sheets as unknown as Record<string, Record<string, unknown>>;
  Object.assign(sheets.B as object, { rowCount: 10, columnCount: 4 });
  Object.assign(sheets.Hidden as object, { hidden: 1 });
  const now = {
    ...book({
      B: {
        9: { 1: { f: "=1+5", v: 6 }, 0: { v: 0.7, s: { n: { pattern: "0.0%" } } } },
        10: { 0: { v: 2, s: null } },
        0: { 4: { p: { body: { dataStream: "Rich\r\n" } } } },
      },
      New: { 0: { 0: { v: 3, s: { n: { pattern: "[" } } } } },
    }),
    sheetOrder: ["B", "A"],
  } as unknown as Snapshot;
  const changes = changedCells(before, now);
  expect(
    changes.map((change) => [
      `${change.sheet} ${change.cell}`,
      describeChange(change),
      change.visible,
    ]),
  ).toEqual([
    ["B E1", "empty, now Rich", false],
    ["B D3", "x, now empty", true],
    ["B A10", "50%, now 70.0%", true],
    ["B B10", "5, now =1+5", true],
    ["B A11", "empty, now 2", false],
    ["A A1", "TRUE, now empty", true],
    ["A B1", "FALSE, now empty", true],
    ["Hidden A1", "1, now empty", false],
    ["New A1", "empty, now 3", false],
  ]);
});

it("does not count the results of a dragged formula as changes of their own", () => {
  const dragged = (f: string, v: number) =>
    book({ A: { 0: { 0: { f, si: "x", v } }, 1: { 0: { si: "x", v }, 1: { si: "lost", v } } } });
  expect(changedCells(dragged("=B1*2", 2), dragged("=B1*2", 4)).map(describeChange)).toEqual([
    // Without its formula only the value is left to go by.
    "2, now 4",
  ]);
  expect(changedCells(dragged("=B1*2", 2), dragged("=B1*3", 3)).map(({ cell }) => cell)).toEqual([
    "A1",
    "A2",
    "B2",
  ]);
});

it("distinguishes values that look alike, including literal formula text", () => {
  const row = (...values: unknown[]) => book({ A: { 0: { ...values } } });
  const decimal = (v: number) => ({ v, s: { n: { pattern: "0" } } });
  const before = row({ v: 1 }, { v: 1 }, { v: "=A1" }, decimal(1.1), { v: "1" });
  const after = row({ t: 3, v: 1 }, { v: "1" }, { f: "=A1" }, decimal(1.2), { v: "1", t: 1 });
  expect(changedCells(before, after).map(describeChange)).toEqual([
    "1, now TRUE",
    "1, now 1 (text)",
    "=A1 (text), now =A1",
    "1.1, now 1.2",
  ]);
});

it("keeps readable cells beside malformed row and column entries", () => {
  const broken = {
    sheets: {
      A: {
        cellData: {
          bad: { 0: { v: 8 } },
          1: null,
          2: {
            "-1": { v: 3 },
            0: { p: { body: { dataStream: 7 } }, v: "kept" },
            1: { v: { toString: true } },
            2: { f: 5, v: 4 },
          },
        },
      },
    },
  } as unknown as Snapshot;
  expect(changedCells(broken, {}).map(({ cell, before }) => [cell, before])).toEqual([
    ["A3", "kept"],
    ["C3", "4"],
  ]);
});

it("offers navigation only to visible rows and columns of the earlier version", () => {
  const version = {
    sheets: {
      s: {
        name: "Sheet",
        rowData: { 0: { hd: 1 } },
        columnData: { 1: { hd: 1 } },
        cellData: { 0: { 0: { v: 1 } }, 1: { 0: { v: 2 }, 1: { v: 3 } } },
      },
    },
  };
  expect(changedCells(version, {}).map(({ cell, visible }) => [cell, visible])).toEqual([
    ["A1", false],
    ["A2", true],
    ["B2", false],
  ]);
});

it("reads only the workbook’s own sheets and well-formed entries in their order", () => {
  const now = {
    sheetOrder: [{ toString: 0 }, 4, "constructor"],
    sheets: { constructor: { cellData: { 0: { 0: { v: 1 } } } } },
  };
  expect(changedCells({}, now)).toMatchObject([{ sheetId: "constructor", visible: false }]);
});

it("labels rich text that has the same letters as a formula, number or tick", () => {
  const rich = (s: string) => ({ p: { body: { dataStream: `${s}\r\n` } } });
  const row = (...values: unknown[]) => book({ A: { 0: { ...values } } });
  const before = row(rich("1"), rich("=A2"), rich("TRUE"), rich("1"));
  const after = row({ v: 1 }, { f: "=A2" }, { v: 1, t: 3 }, { v: "1" });
  expect(changedCells(before, after).map(describeChange)).toEqual([
    "1 (text), now 1",
    "=A2 (text), now =A2",
    "TRUE (text), now TRUE",
  ]);
});
