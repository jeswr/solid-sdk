// AUTHORED-BY Claude Opus 5.6
import { describe, expect, it } from "vitest";
import {
  cellText,
  changeText,
  editingText,
  headingText,
  rangeText,
  respoken,
  type SpokenArea,
  type SpokenCell,
  type SpokenSelection,
  selectionText,
  valueText,
} from "../src/apps/sheets/lib/engine/speech";
import { parseA1 } from "../src/apps/sheets/lib/refs/notation";

const area = (ref: string): SpokenArea => {
  const { rows, columns } = parseA1(ref) as unknown as Record<
    "rows" | "columns",
    { start: { index: number }; end: { index: number } }
  >;
  return {
    startRow: rows.start.index - 1,
    endRow: rows.end.index - 1,
    startColumn: columns.start.index - 1,
    endColumn: columns.end.index - 1,
  };
};
const cell = (ref: string, value = "", more: Partial<SpokenCell> = {}): SpokenCell => ({
  area: area(ref),
  value,
  formula: false,
  comment: false,
  ...more,
});
const at = (
  active: SpokenCell,
  range?: string,
  more: Partial<SpokenSelection> = {},
): SpokenSelection => ({
  sheet: { id: "s1", name: "Sheet1", rows: 1000, columns: 26 },
  cell: active,
  range: range ? area(range) : active.area,
  others: 0,
  ...more,
});

describe("what is said about one cell", () => {
  it("says the value, then the address, then what else there is to know", () => {
    expect(cellText(cell("B4", "1,200"))).toBe("1,200, B4");
    expect(cellText(cell("C7"))).toBe("blank, C7");
    expect(cellText(cell("AA10", "12", { formula: true, comment: true }))).toBe(
      "12, AA10, has formula, has comment",
    );
    expect(cellText(cell("A1:C2", "Budget"))).toBe("Budget, A1 to C2, merged");
  });
  it("says long and many-lined text as one piece of bearable length", () => {
    expect(valueText(" one\r\n two ")).toBe("one two");
    expect(valueText("  ")).toBe("blank");
    expect(valueText("x".repeat(600))).toBe(`${"x".repeat(500)}, and more`);
  });
  it("says the content a cell opens with, and its headings", () => {
    expect(editingText("=SUM(A1:A3)")).toBe("Editing =SUM(A1:A3)");
    expect(headingText("column", cell("B1", "Price"), 1)).toBe("Price, B1");
    expect(headingText("column", undefined, 1)).toBe("Column B has no heading");
    expect(headingText("row", undefined, 4)).toBe("Row 5 has no heading");
  });
});

describe("what is said about a selection", () => {
  it("says its ends, its size and its sum", () => {
    expect(rangeText(at(cell("B2"), "B2:D9"))).toBe("B2 to D9 selected, 24 cells");
    expect(rangeText(at(cell("B2"), "B2:B3", { sum: 0.1 + 0.2 }))).toBe(
      "B2 to B3 selected, 2 cells, sum 0.3",
    );
    expect(rangeText(at(cell("A1"), "A1:C900", { sum: 12345.5 }))).toBe(
      "A1 to C900 selected, 2,700 cells, sum 12,345.5",
    );
    expect(rangeText(at(cell("B2"), "B2:D9", { others: 1 }))).toBe(
      "B2 to D9 selected, 24 cells, and 1 more selection",
    );
    expect(rangeText(at(cell("B2"), "B2:D9", { others: 2 }))).toBe(
      "B2 to D9 selected, 24 cells, and 2 more selections",
    );
  });
  it("names whole columns, rows and sheets as such", () => {
    expect(rangeText(at(cell("B1"), "B1:B1000", { sum: 3 }))).toBe("Column B selected, sum 3");
    expect(rangeText(at(cell("B1"), "B1:D1000"))).toBe("Columns B to D selected");
    expect(rangeText(at(cell("A3"), "A3:Z3"))).toBe("Row 3 selected");
    expect(rangeText(at(cell("A3"), "A3:Z5"))).toBe("Rows 3 to 5 selected");
    expect(rangeText(at(cell("A1"), "A1:Z1000"))).toBe("All cells selected");
  });
  it("tells someone who comes to the grid about both", () => {
    expect(selectionText(at(cell("A1", "x")))).toBe("x, A1");
    expect(selectionText(at(cell("A1:B1", "x")))).toBe("x, A1 to B1, merged");
    expect(selectionText(at(cell("A1", "x"), "A1:B2"))).toBe("A1 to B2 selected, 4 cells. x, A1");
  });
});

describe("what is said after a change", () => {
  const before = at(cell("B2", "5"));
  it("says the sheet when it is another one, or the first", () => {
    const other = at(cell("A1", "x"), undefined, {
      sheet: { id: "s2", name: "Costs", rows: 10, columns: 10 },
    });
    expect(changeText(before, other)).toBe("Costs. x, A1");
    expect(changeText(undefined, before)).toBe("Sheet1. 5, B2");
  });
  it("says the cell after a move, the range after a selection, and nothing otherwise", () => {
    expect(changeText(before, at(cell("B3", "6")))).toBe("6, B3");
    expect(changeText(before, at(cell("B2", "5"), "B2:B3"))).toBe("B2 to B3 selected, 2 cells");
    // Back to the one cell with Shift and an arrow key.
    expect(changeText(at(cell("B2", "5"), "B2:B3"), before)).toBe("5, B2");
    // Tab inside a selection.
    expect(changeText(at(cell("B2", "5"), "B2:B3"), at(cell("B3", "6"), "B2:B3"))).toBe("6, B3");
    expect(changeText(before, at(cell("B2", "5"), undefined, { others: 1 }))).toBe(
      "B2 selected, 1 cell, and 1 more selection",
    );
    expect(changeText(before, at(cell("B2", "5")))).toBeUndefined();
  });
  it("says the new value of a cell that stayed selected", () => {
    expect(changeText(before, at(cell("B2", "7")))).toBe("7");
    expect(changeText(before, at(cell("B2")))).toBe("blank");
    // The formula left, and the value it had stayed.
    expect(changeText(before, at(cell("B2", "5", { formula: true })))).toBeUndefined();
  });
  it("changes a repeated text just enough to be spoken again", () => {
    expect(respoken(null, "a")).toBe("a");
    expect(respoken("a", "a")).toBe("a\u00a0");
    expect(respoken("a\u00a0", "a")).toBe("a");
    expect(respoken("b", "a")).toBe("a");
    expect(respoken("", "")).toBe("");
  });
});
