// AUTHORED-BY Claude Fable 5.2
import { describe, expect, it } from "vitest";
import {
  CSV_LIMITS,
  CSV_TOO_LARGE,
  fileDelimiter,
  importTitle,
  readDelimited,
  tableCells,
} from "../src/apps/sheets/lib/csv";
import {
  CsvLimitError,
  CsvSyntaxError,
  csvImportFailure,
  parseCsv,
} from "../src/apps/sheets/lib/univer-spike/csv";
import { harness } from "./sheets-workbook-helpers";

describe("delimited import", () => {
  it("recognises tab separated files by name or media type", () => {
    expect(fileDelimiter("data.TSV")).toBe("\t");
    expect(fileDelimiter("data.tab")).toBe("\t");
    expect(fileDelimiter("data", "Text/Tab-Separated-Values; charset=utf-8")).toBe("\t");
    expect(fileDelimiter("data.csv", "text/csv")).toBeUndefined();
    expect(importTitle("Budget.tsv")).toBe("Budget");
    expect(importTitle("Budget.CSV")).toBe("Budget");
    expect(importTitle("Budget.tab")).toBe("Budget");
    expect(importTitle("notes.txt")).toBe("notes.txt");
  });

  it.each([
    ["a,b\n1,2", ","],
    ["a;b\n1,5;2,5", ";"],
    ["a\tb\n1\t2", "\t"],
    ["single\ncolumn", ","],
    ["", ","],
  ])("sniffs the delimiter of %j", (text, delimiter) => {
    expect(readDelimited(text).delimiter).toBe(delimiter);
  });

  it("reads semicolon and tab files into separate columns", () => {
    expect(readDelimited("Name;Amount\r\nRent;1200\r\n").rows).toEqual([
      ["Name", "Amount"],
      ["Rent", "1200"],
    ]);
    expect(readDelimited("a,b\tc\n", { delimiter: "\t" }).rows).toEqual([["a,b", "c"]]);
  });

  it("types canonical number and boolean columns below a text header", () => {
    const table = readDelimited(
      "Item,Count,Paid,Code,Price,Day,Formula\nPen,3,true,001,1.50,2026-10-25,=1+1\nInk,-2.5,false,002,2,2026-10-26,\n",
    );
    expect(table.first).toEqual(["text", "text", "text", "text", "text", "text", "text"]);
    expect(table.body).toEqual(["text", "number", "boolean", "text", "text", "text", "text"]);
    const cells = tableCells(table);
    expect(cells[0]?.[1]).toEqual({ v: "Count", t: 1 });
    expect(cells[1]).toEqual({
      0: { v: "Pen", t: 1 },
      1: { v: 3, t: 2 },
      2: { v: 1, t: 3 },
      3: { v: "001", t: 1 },
      4: { v: "1.50", t: 1 },
      5: { v: "2026-10-25", t: 1 },
      6: { v: "=1+1", t: 1 },
    });
    expect(cells[2]?.[1]).toEqual({ v: -2.5, t: 2 });
    expect(cells[2]?.[2]).toEqual({ v: 0, t: 3 });
    expect(cells[2]?.[6]).toEqual({ v: "", t: 1 });
  });

  it("types a first row that agrees with the rows below it and keeps blanks as text", () => {
    const table = readDelimited("1,x\n,y\n3,z");
    expect(table.first).toEqual(["number", "text"]);
    expect(tableCells(table)).toEqual({
      0: { 0: { v: 1, t: 2 }, 1: { v: "x", t: 1 } },
      1: { 0: { v: "", t: 1 }, 1: { v: "y", t: 1 } },
      2: { 0: { v: 3, t: 2 }, 1: { v: "z", t: 1 } },
    });
    expect(tableCells(readDelimited(""))).toEqual({});
  });

  it("falls back to the tolerant reader for ragged, ambiguous and bare CR files", () => {
    expect(readDelimited("a;b;c\n1;2\n\n4;5;6;7\n")).toMatchObject({
      delimiter: ";",
      rows: [
        ["a", "b", "c", ""],
        ["1", "2", "", ""],
        ["", "", "", ""],
        ["4", "5", "6", "7"],
      ],
    });
    // Both comma and semicolon split every record evenly: the commoner one wins.
    expect(readDelimited("a;b;c,d\n1;2;3,4").rows[0]).toEqual(["a", "b", "c,d"]);
    expect(readDelimited("a,b;c\n1,2;3").rows[0]).toEqual(["a", "b;c"]);
    expect(readDelimited('"x;y;z"\ta\tb\n1\t2\n').rows).toEqual([
      ["x;y;z", "a", "b"],
      ["1", "2", ""],
    ]);
    expect(readDelimited("﻿a,b\rc\r").rows).toEqual([
      ["a", "b"],
      ["c", ""],
    ]);
    expect(readDelimited("a\tb\n1\n", { delimiter: "\t" }).rows).toEqual([
      ["a", "b"],
      ["1", ""],
    ]);
    const ragged = readDelimited("n,m\n1\n2,3\n");
    expect(tableCells(ragged)[2]).toEqual({ 0: { v: 2, t: 2 }, 1: { v: 3, t: 2 } });
  });

  it("keeps files with control characters as text", () => {
    const table = readDelimited("a,b\n1,\u0000\n");
    expect(table.body).toEqual([]);
    expect(tableCells(table)[1]).toEqual({ 0: { v: "1", t: 1 }, 1: { v: "\u0000", t: 1 } });
  });

  it("reports files over the cell or text limit with a clear message", () => {
    const tooMany = `${"x,".repeat(9)}x\n`.repeat(CSV_LIMITS.maxCells / 10 + 1);
    for (const action of [
      () => readDelimited(tooMany),
      () => readDelimited("x".repeat(CSV_LIMITS.maxCodeUnits + 1)),
      // Padding a ragged file to a rectangle must not exceed the limit either.
      () => readDelimited(`${",".repeat(999)}\n${"x\n".repeat(200)}`),
      () => readDelimited(`a,b\n1\n${"x,y\n".repeat(CSV_LIMITS.maxCells / 2)}`),
    ]) {
      expect(action).toThrow(CsvLimitError);
    }
    expect(CSV_TOO_LARGE).toBe(
      "This file is too large to import. Sheets can import up to 100,000 cells and 10,000,000 characters.",
    );
    try {
      readDelimited(tooMany);
    } catch (error) {
      expect(csvImportFailure(error)).toBe(CSV_TOO_LARGE);
    }
    expect(() => readDelimited('a,b\n"open')).toThrow(CsvSyntaxError);
  });

  it("lets the tolerant reader split on semicolons and tabs", () => {
    expect(parseCsv('a;"b;c"\n1;2', undefined, ";")).toEqual([
      ["a", "b;c"],
      ["1", "2"],
    ]);
    expect(parseCsv("a\tb,c", undefined, "\t")).toEqual([["a", "b,c"]]);
  });
});

describe("workbook creation from delimited files", () => {
  it("creates typed cells from semicolon and tab separated files", async () => {
    const h = await harness();
    const semi = await h.service.createFromCsv({ title: "Semi", csv: "Name;Total\nRent;1200\n" });
    const sheet = (semi.snapshot.sheets as Record<string, Record<string, unknown>>).sheet1;
    expect(sheet).toMatchObject({
      cellData: {
        0: { 0: { v: "Name", t: 1 }, 1: { v: "Total", t: 1 } },
        1: { 0: { v: "Rent", t: 1 }, 1: { v: 1200, t: 2 } },
      },
    });
    const tsv = await h.service.createFromCsv({
      title: "Tabs",
      csv: "a,b\tc\n",
      delimiter: "\t",
    });
    expect((tsv.snapshot.sheets as Record<string, Record<string, unknown>>).sheet1).toMatchObject({
      cellData: { 0: { 0: { v: "a,b", t: 1 }, 1: { v: "c", t: 1 } } },
    });
    const empty = await h.service.createFromCsv({ title: "Empty", csv: "" });
    expect((empty.snapshot.sheets as Record<string, Record<string, unknown>>).sheet1).toMatchObject(
      { cellData: {} },
    );
    await expect(
      h.service.createFromCsv({ title: "Big", csv: "x".repeat(CSV_LIMITS.maxCodeUnits + 1) }),
    ).rejects.toThrow(CSV_TOO_LARGE);
  });
});
