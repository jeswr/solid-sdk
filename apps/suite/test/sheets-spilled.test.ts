// AUTHORED-BY Claude Opus 5.6
// @vitest-environment node
import { describe, expect, it } from "vitest";
import { type SpillSource, spilledCells, withSpilled } from "../src/apps/sheets/lib/engine/spilled";

const area = (startRow: number, endRow: number, startColumn: number, endColumn: number) => ({
  startRow,
  endRow,
  startColumn,
  endColumn,
});
const source = (ranges: object, cells: object): SpillSource =>
  ({ getArrayFormulaRange: () => ranges, getArrayFormulaCellData: () => cells }) as SpillSource;

describe("results written beside a formula", () => {
  it("are none for a formula that fills only its own cell, or no formula at all", () => {
    expect(spilledCells(source({}, {}), "book")).toBeUndefined();
    const own = { book: { a: { 0: { 0: area(0, 0, 0, 0), 1: null } }, b: null, c: { 0: null } } };
    expect(spilledCells(source(own, {}), "book")).toBeUndefined();
  });

  it("are found for several formulas of one row, across and down", () => {
    const ranges = { a: { 0: { 0: area(0, 1, 0, 0), 2: area(0, 0, 2, 3) } } };
    const cells = { a: { 1: { 0: { v: 2 } }, 0: { 3: { v: "x", t: 1 } } } };
    const spilled = spilledCells(source({ book: ranges }, { book: cells }), "book");
    expect(spilled).toEqual({ cells, ranges });
    const data = {
      sheets: { a: { cellData: { 0: { 0: { f: "=X()", v: 1 }, 2: { v: "own" } } } }, b: {} },
    };
    const filled = withSpilled(data as never, spilled) as typeof data;
    expect(filled.sheets).toEqual({
      a: {
        cellData: {
          0: { 0: { f: "=X()", v: 1 }, 2: { v: "own" }, 3: { v: "x", t: 1 } },
          1: { 0: { v: 2 } },
        },
      },
      b: {},
    });
    // The workbook that is open stays as it was.
    expect(data.sheets.a.cellData).not.toHaveProperty("1");
  });

  it("copes when the values, or the sheet, are gone", () => {
    const ranges = { a: { 0: { 0: area(0, 1, 0, 0) } }, gone: { 0: { 0: area(0, 1, 0, 0) } } };
    const spilled = spilledCells(source({ book: ranges }, {}), "book");
    expect(spilled?.cells).toEqual({ a: {}, gone: {} });
    const data = { sheets: { a: { cellData: { 0: { 0: { v: 1 } } } } } };
    expect(withSpilled(data as never, spilled)).toEqual({
      sheets: { a: { cellData: { 0: { 0: { v: 1 } }, 1: {} } } },
    });
    expect(withSpilled(data as never, undefined)).toBe(data);
  });
});
