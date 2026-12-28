// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
import type { IWorkbookData } from "@univerjs/core";
import { describe, expect, it } from "vitest";
import { numberCells } from "../src/apps/sheets/lib/csv";
import { CHOICE_COLOURS } from "../src/apps/sheets/lib/data/choice-colours";
import {
  choicesFrom,
  nextColour,
  runs,
  takesTick,
  tidyChoices,
} from "../src/apps/sheets/lib/data/choices";
import { duplicateRows, trimmed } from "../src/apps/sheets/lib/data/duplicates";
import { nameProblem, nameRange, plainRange } from "../src/apps/sheets/lib/data/names";
import {
  filledRanges,
  forgetSpillResults,
  lacksFilled,
  mayFill,
  withSpills,
} from "../src/apps/sheets/lib/data/spills";
import { findSeparator, splitText } from "../src/apps/sheets/lib/data/split";
import { columnStats } from "../src/apps/sheets/lib/data/stats";
import type { Snapshot } from "../src/apps/sheets/lib/model/snapshot";

describe("choices", () => {
  it("offers each value once, in order and with a colour of its own", () => {
    expect(choicesFrom([" a ", "", "b", "a"])).toEqual([
      { value: "a", color: nextColour(0) },
      { value: "b", color: nextColour(1) },
    ]);
    expect(choicesFrom(Array.from({ length: 90 }, (_, at) => `${at}`))).toHaveLength(50);
    expect(Object.values(CHOICE_COLOURS)).toContain(nextColour(1000));
  });
  it("keeps no empty or repeated lines", () => {
    expect(
      tidyChoices([
        { value: " a", color: "x" },
        { value: "", color: "" },
        { value: "a", color: "y" },
      ]),
    ).toEqual([{ value: "a", color: "x" }]);
  });
  it("joins rows into runs, and knows which cells a tick box loses nothing of", () => {
    expect(runs([1, 2, 3, 6, 8, 9])).toEqual([
      { start: 1, end: 3 },
      { start: 6, end: 6 },
      { start: 8, end: 9 },
    ]);
    expect([null, undefined, "", true, "FALSE", 1, "0"].every(takesTick)).toBe(true);
    expect([2, "yes", "10"].some(takesTick)).toBe(false);
  });
});

describe("repeats and spaces", () => {
  it("finds later copies only, telling text from numbers and passing over empty rows", () => {
    expect(
      duplicateRows([
        ["a", 1],
        ["a", "1"],
        ["", null],
        ["a", 1],
        [undefined, ""],
        ["A", 1],
        ["b", null],
        ["b", ""],
      ]),
    ).toEqual([3, 5, 7]);
  });
  it("trims like a person would, keeping line breaks", () => {
    expect(trimmed("  a \u00a0 b  \n  c  ")).toBe("a b\nc");
  });
});

describe("splitting", () => {
  it.each([
    ["a,b", ","],
    ["a; b, c; d", ";"],
    ["a\tb, c", "\t"],
    ["a|b c", "|"],
    ["Ann Lee", " "],
    ["single", " "],
  ])("finds the separator of %j", (text, separator) => {
    expect(findSeparator([text, text, ""])).toBe(separator);
  });
  it("splits, and keeps quoted text together", () => {
    expect(splitText('"Lee, Ann" , 3,', ",")).toEqual(["Lee, Ann", "3", ""]);
    expect(splitText('"a ""b"" c" d', " ")).toEqual(['a "b" c', "d"]);
    expect(splitText('say "hi, you", now', ",")).toEqual(['say "hi', 'you"', "now"]);
    expect(splitText('"half" open, b', ",")).toEqual(['"half" open', "b"]);
    expect(splitText("  Ann   Lee ", " ")).toEqual(["Ann", "Lee"]);
    expect(splitText(" a - b", " - ")).toEqual(["a", "b"]);
    expect(splitText(" a ", "")).toEqual(["a"]);
  });
  // 1.50 used to stay text between numbers, so a total passed over it without a word.
  it("makes numbers of a whole column or of none of it", () => {
    const values = (...column: string[]) => numberCells(column, ",").map(({ v }) => v);
    expect(values("1.50", "2.25", "3.10")).toEqual([1.5, 2.25, 3.1]);
    expect(numberCells(["1.50"], ",")).toEqual([{ v: 1.5, t: 2, s: { n: { pattern: "0.00" } } }]);
    expect(values("Price", "1.50", "")).toEqual(["Price", 1.5, ""]);
    expect(values("12", "007", "1.50")).toEqual(["12", "007", "1.50"]);
    expect(values("true", "TRUE")).toEqual(["true", "TRUE"]);
    expect(values("2026-01-05", "2026-01-06")).toEqual(["2026-01-05", "2026-01-06"]);
    expect(numberCells([], ",")).toEqual([]);
  });
});

describe("column stats", () => {
  const cell = (value: string | number | boolean | null) => ({ value, shown: `${value ?? ""}` });
  it("counts, adds up and ranks", () => {
    const stats = columnStats([0.1, 0.2, 0.2, "x", "", null, true].map(cell), 2);
    expect(stats).toEqual({
      filled: 5,
      empty: 2,
      distinct: 4,
      numbers: { count: 3, sum: 0.5, average: 0.166666666666667, smallest: 0.1, largest: 0.2 },
      common: [
        { shown: "0.2", count: 2 },
        { shown: "0.1", count: 1 },
      ],
    });
  });
  it("has no figures for a column without numbers", () => {
    expect(columnStats([cell("a")]).numbers).toBeUndefined();
  });
});

describe("names", () => {
  it.each([
    ["", "Enter a name."],
    ["my costs", "can't have spaces"],
    ["1st", "start with a letter"],
    ["a".repeat(251), "too long"],
    ["AB12", "already means something"],
    ["R1C1", "already means something"],
    ["true", "already means something"],
    ["COSTS", "Another range has that name."],
  ])("refuses %j", (name, why) => {
    expect(nameProblem(name, ["costs"])).toContain(why);
  });
  it("takes other names", () => {
    for (const name of ["costs", "_x", "Café.2026", "my_costs"])
      expect(nameProblem(name, ["other"])).toBeUndefined();
  });
  it("fixes a range to its sheet and cells, and shows it plainly", () => {
    expect(nameRange("a2:$b9", "It's")).toBe("'It''s'!$A$2:$B$9");
    expect(nameRange("=Data!C:C", "Other")).toBe("'Data'!$C:$C");
    expect(nameRange("SUM(A1)", "Other")).toBeUndefined();
    expect(plainRange("'Data'!$A$2:$B$9")).toBe("Data!A2:B9");
    expect(plainRange("'My data'!$A$2")).toBe("'My data'!A2");
  });
});

describe("cells that one formula fills", () => {
  const range = (startRow: number, endRow: number, startColumn = 0, endColumn = 0) => ({
    startRow,
    endRow,
    startColumn,
    endColumn,
  });
  const book = (cellData: object) =>
    ({
      styles: { red: { cl: { rgb: "red" } } },
      sheets: { a: { cellData }, b: { cellData: {} } },
    }) as unknown as Snapshot;
  it("puts the results in a copy, with their formats and looks", () => {
    const before = book({ 0: { 0: { f: "=X()", v: "p", s: "red" } }, 1: { 1: { v: "mine" } } });
    const copy = structuredClone(before);
    const after = withSpills(
      before,
      {
        cells: {
          a: {
            0: { 0: { v: "p", t: 1 }, 1: { v: "q", t: 1 } },
            1: { 0: { v: 2, t: 2, s: { n: { pattern: "0.0" } } }, 1: null },
          },
        },
        ranges: {
          a: { 0: { 0: range(0, 1, 0, 1), 5: null } },
          b: null,
          gone: { 0: { 0: range(0, 1) } },
        },
      },
      (_, row) => (row === 0 ? { bl: 1 } : undefined),
    ) as unknown as IWorkbookData;
    expect(after.sheets.a?.cellData).toEqual({
      0: {
        0: { f: "=X()", v: "p", s: { cl: { rgb: "red" }, bl: 1 } },
        1: { v: "q", t: 1, s: { bl: 1 } },
      },
      1: { 0: { v: 2, t: 2, s: { n: { pattern: "0.0" } } }, 1: { v: "mine" } },
    });
    expect(filledRanges(after as unknown as Snapshot)).toEqual({ a: [range(0, 1, 0, 1)] });
    expect(before).toEqual(copy);
  });
  it("gives back the same workbook when nothing is filled", () => {
    const before = book({});
    expect(withSpills(before, { cells: {}, ranges: { a: { 0: { 0: range(0, 0) } } } })).toBe(
      before,
    );
    expect(filledRanges(before)).toEqual({});
    const noLook = withSpills(before, {
      cells: { a: { 1: { 0: { v: null } } } },
      ranges: { a: { 0: { 0: range(0, 1) } } },
    }) as unknown as IWorkbookData;
    expect(noLook.sheets.a?.cellData?.[1]?.[0]).toEqual({ v: null });
  });
  // The other cells of such a formula used to be empty when a workbook was opened again.
  it("forgets results that have to be worked out again as a workbook opens", () => {
    const cellData = {
      0: {
        0: { f: "=UNIQUE(A1:A9)", v: "x", t: 1 },
        1: { f: "=SUM(A1:A9)", v: 3, t: 2 },
        2: { v: 1 },
        3: null,
      },
      1: null,
    };
    forgetSpillResults({ sheets: { a: { cellData }, b: {} } } as never);
    expect(cellData[0]).toEqual({
      0: { f: "=UNIQUE(A1:A9)" },
      1: { f: "=SUM(A1:A9)", v: 3, t: 2 },
      2: { v: 1 },
      3: null,
    });
    expect(forgetSpillResults({})).toEqual({});
  });
  it.each([
    ["=PIVOTBY('S'!$A$1:$A$9,,'S'!$B$1:$B$9,SUM)", true],
    ["=UNIQUE(A1:A9)", true],
    ["=A1:A5*2", true],
    ["=XLOOKUP(A2:A9,B:B,C:C)", true],
    ["=XLOOKUP(A2,B:B,C:E)", true],
    ["=XLOOKUP(A2,B2:B9,C2:E9)", true],
    ["=INDEX(SORT(A1:A9),1)", true],
    ["=OFFSET(A1,1,1,3,1)", true],
    ["=A1+2", false],
    ["=ROUND(A1,2)", false],
    ["=SUM(FILTER(A1:A9,B1:B9>MAX(C1,2)))", false],
    ["=IF(A1:A5>0,1,0)", true],
    ["=ROUND(A1:A5*2,0)", true],
    ["=(A1:A5)", true],
    ["={1,2,3}", true],
    ["=SUM(A1:A5)*B1:B3", true],
    ["=COUNTIF(A1:A9,C1:C3)", true],
    ["=INDEX(A1:C9,2)", true],
    ["=INDEX(A1:C9,0,2)", true],
    ["=INDEX(A1:A9,B1:B3)", true],
    ["=INDEX(A1:C9)", true],
    ["=INDEX(A1:C9,2,3)", false],
    ["=IFERROR(INDEX(A1:C9,MATCH(E1,A1:A9,0),2),0)", false],
    ["=VLOOKUP(A2,'It''s (all), here'!A:C,2,FALSE)", false],
    ['=SUMIFS(C:C,A:A,A2,B:B,"a, (b) C1:C9")', false],
    ["=COUNTIFS(A:A,A2,B:B,B2)", false],
    ["=NOW()", false],
    ["=XLOOKUP(A2,B:B,C:C)", false],
    ["=IFERROR(INDEX(C2:C9,MATCH(A2,B2:B9,0)),0)", false],
  ])("knows that %s may fill cells: %s", (formula, fills) => {
    expect(mayFill(formula)).toBe(fills);
    expect(lacksFilled(book({ 0: { 0: { f: formula }, 1: null, 2: { v: 1 } }, 1: null }))).toBe(
      fills,
    );
  });
  it("recognises named ranges in array expressions and keeps scalar lookups", () => {
    const named = (f: string, data: string) => ({
      ...book({ 0: { 0: { f, v: 5, t: 2 } } }),
      resources: [{ name: "SHEET_DEFINED_NAME_PLUGIN", data }],
    });
    const data = JSON.stringify({
      list: { name: "Amounts", formulaOrRefString: "'My data'!$A$1:$A$3" },
      rate: { name: "Rate", formulaOrRefString: "=$C$1" },
      empty: null,
    });
    for (const formula of ["=ABS(AMOUNTS)", "=IF(amounts>0,1,0)", "=ROUND(Amounts*2,0)"]) {
      const saved = named(formula, data);
      expect(lacksFilled(saved)).toBe(true);
      const reopened = forgetSpillResults(saved as unknown as IWorkbookData);
      expect(reopened.sheets?.a?.cellData?.[0]?.[0]).toEqual({ f: formula });
    }
    for (const formula of [
      "=SUM(Amounts)",
      "=Rate*2",
      "=INDEX(Amounts,2)",
      "=LET(x,A1,x*2)",
      '="Amounts"',
      "=OtherAmounts",
    ]) {
      expect(lacksFilled(named(formula, data))).toBe(false);
    }
    const block = JSON.stringify({ list: { name: "Block", formulaOrRefString: "Data!A1:D10" } });
    expect(lacksFilled(named("=INDEX(Block,2)", block))).toBe(true);
    expect(lacksFilled(named("=INDEX(Block,2,1)", block))).toBe(false);
    for (const resources of [
      null,
      [null],
      42,
      {},
      [null, { name: "SHEET_DEFINED_NAME_PLUGIN", data: block }],
    ]) {
      expect(lacksFilled({ ...book({ 0: { 0: { f: "=ABS(A1:A4)" } } }), resources })).toBe(true);
    }
    for (const broken of ["{", "null", "[3]", "{}"])
      expect(lacksFilled(named("=A1", broken))).toBe(false);
  });
  it("finds nothing to fill in a workbook without sheets or cells", () => {
    expect(lacksFilled({})).toBe(false);
    expect(lacksFilled({ sheets: { a: {} } })).toBe(false);
  });
});
