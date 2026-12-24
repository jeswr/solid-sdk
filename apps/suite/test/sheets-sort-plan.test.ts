// AUTHORED-BY Claude Opus 5.6
import { describe, expect, it } from "vitest";
import {
  movedFormula,
  type SortFormula,
  totalRows,
  unsettledFormulas,
} from "../src/apps/sheets/lib/engine/sort-plan";

/** A formula by its A1 address, on the sheet "Costs" unless it says otherwise. */
const at = (address: string, formula: string, sheet = "Costs"): SortFormula => {
  const [, column = "", row = ""] = /^([A-Z])(\d+)$/.exec(address) ?? [];
  return { sheet, row: Number(row) - 1, column: column.charCodeAt(0) - 65, formula };
};
/** Rows 2 to `last` of columns A to C. */
const rows = (last: number, startColumn = 0) => ({
  startRow: 1,
  endRow: last - 1,
  startColumn,
  endColumn: 2,
});

describe("rows of totals", () => {
  it.each([
    ["a sum of the rows above", 10, [at("C10", "=SUM(C2:C9)")], 1],
    ["one that misses rows added at the top", 10, [at("C10", "=SUM(C4:C9)")], 1],
    ["a sum written out", 5, [at("C5", "=C2+C3+C4")], 1],
    ["whatever sheet name it repeats", 10, [at("C10", "=SUM(costs!C2:C9)")], 1],
    [
      "a total, an average and a share of them",
      12,
      [at("C10", "=SUM(C2:C9)"), at("C11", "=AVERAGE(C2:C9)"), at("C12", "=C10*20%")],
      3,
    ],
    ["other cells of the total's row", 10, [at("B10", "=C10*2"), at("C10", "=SUM(C2:C9)")], 1],
    ["no formulas", 10, [], 0],
    ["a formula of its own row", 10, [at("C10", "=A10*B10")], 0],
    ["a few rows only", 20, [at("C20", "=SUM(C18:C19)")], 0],
    ["a look-up in the rows above", 10, [at("C10", "=VLOOKUP(A10,A2:B9,2)")], 0],
    ["a share of everything, itself included", 10, [at("C10", "=B10/SUM(B$2:B$10)")], 0],
    ["a total of another sheet", 10, [at("C10", "=SUM(Hours!C2:C9)")], 0],
    ["whole columns", 10, [at("C10", "=SUM(D:D)")], 0],
    ["columns beside the table", 10, [at("C10", "=SUM(F2:F9)")], 0],
    ["a total outside the table", 10, [at("E10", "=SUM(C2:C9)")], 0],
    ["a total left of the cells sorted", 10, [at("A10", "=SUM(C2:C9)")], 0, 1],
    ["a total under the table", 10, [at("C11", "=SUM(C2:C10)")], 0],
    ["a total on another sheet", 10, [at("C10", "=SUM(C2:C9)", "Hours")], 0],
    ["a total with a plain row under it", 11, [at("C10", "=SUM(C2:C9)")], 0],
    [
      "a column that adds up as it goes",
      12,
      Array.from({ length: 9 }, (_, i) => at(`D${i + 4}`, `=SUM(C2:C${i + 3})`)).map((cell) => ({
        ...cell,
        column: 2,
      })),
      0,
    ],
  ])("%s", (_name, last, formulas, expected, start = 0) => {
    expect(totalRows(rows(last as number, start as number), "Costs", formulas)).toBe(expected);
  });

  it("looks no higher than the rows sorted", () => {
    expect(totalRows({ ...rows(4), startRow: 2 }, "Costs", [at("C2", "=SUM(A1:B1)")])).toBe(0);
  });
});

describe("formulas that a new order unsettles", () => {
  it.each([
    ["its own row", at("C3", "=A3*B3"), 0],
    ["the row above it", at("C3", "=C2+B3"), 1],
    ["its own row by a fixed address", at("C3", "=A$3"), 1],
    ["a total that grows down the column", at("C3", "=SUM(B$2:B3)"), 1],
    ["every row that moves", at("C3", "=B3/SUM(B$2:B$9)"), 0],
    ["a cell beside the table", at("C3", "=B3*F1"), 0],
    ["a whole column", at("C3", "=SUM(B:B)"), 0],
    ["another sheet", at("C3", "=Hours!B3"), 0],
    ["a cell beside those sorted, in its own row", at("C3", "=E3"), 1],
    ["its own whole row", at("C3", "=SUM(3:3)"), 0],
    ["the total, from below", at("C10", "=SUM(C2:C9)"), 0],
    ["one row, from elsewhere", at("F1", "=C3"), 1],
    ["one row, from another sheet", at("A1", "=Costs!C3", "Hours"), 1],
    ["the header, from elsewhere", at("F1", "=C1"), 0],
  ])("reading %s", (_name, cell, expected) => {
    expect(unsettledFormulas(rows(9), "Costs", [cell])).toBe(expected);
  });

  it("notices cells left behind when only some columns are sorted", () => {
    const area = { ...rows(9), startColumn: 2 };
    expect(unsettledFormulas(area, "Costs", [at("C3", "=A3*2")])).toBe(1);
  });
});

describe("a formula that moves", () => {
  const moved = (formula: string, offset = 3, address = "C3") =>
    movedFormula(at(address, formula), offset, rows(9), "Costs");
  it("leaves it to the engine when all it reads moves along or is fixed", () => {
    expect(moved("=A3*B3+$F$1+SUM(B:B)")).toBeUndefined();
  });
  it("keeps cells that stay in place, whatever sheet they are on", () => {
    expect(moved("=B3*F1")).toBe("=B6*F1");
    expect(moved('=SUMIF(Bills!B2:B5,A3,Bills!C2:C5)&"F1"')).toBe(
      '=SUMIF(Bills!B2:B5,A6,Bills!C2:C5)&"F1"',
    );
    expect(moved("=B3/$F$1+F2")).toBe("=B6/$F$1+F2");
  });
  it("carries on with the row above, and with ranges that grow", () => {
    expect(moved("=C2+F1")).toBe("=C5+F1");
    expect(moved("=SUM(B$2:B3)*F1")).toBe("=SUM(B$2:B6)*F1");
    expect(moved("=SUM(B3:B$5)*F1", 4)).toBe("=SUM(B$5:B7)*F1");
  });
  it("says so when that row does not exist", () => {
    expect(moved("=C2+F1", -2, "C4")).toBe("=#REF!+F1");
    expect(moved("=SUM(A2:B4)+F1", -2)).toBe("=SUM(#REF!)+F1");
  });
});
