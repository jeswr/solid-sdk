// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Claude Opus 5.5
import { describe, expect, it, vi } from "vitest";
import {
  CSV_LIMITS,
  CSV_TOO_LARGE,
  DELIMITED_IMPORT_LIMITS,
  fileDelimiter,
  importTitle,
  readDelimited,
  readDelimitedText,
  tableCells,
} from "../src/apps/sheets/lib/csv";
import {
  CSV_IMPORT_LIMITS,
  CsvLimitError,
  CsvSyntaxError,
  csvImportFailure,
  parseCsv,
} from "../src/apps/sheets/lib/univer-spike/csv";
import { workbookToCsv } from "../src/apps/sheets/lib/univer-spike/workbook";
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
    expect(table.body).toEqual(["text", "number", "boolean", "text", "number", "date", "text"]);
    const cells = tableCells(table);
    expect(cells[0]?.[1]).toEqual({ v: "Count", t: 1 });
    expect(cells[1]).toEqual({
      0: { v: "Pen", t: 1 },
      1: { v: 3, t: 2 },
      2: { v: 1, t: 3 },
      3: { v: "001", t: 1 },
      4: { v: 1.5, t: 2, s: { n: { pattern: "0.00" } } },
      5: { v: 46320, t: 2, s: { n: { pattern: "yyyy-mm-dd" } } },
      6: { v: "=1+1", t: 1 },
    });
    expect(cells[2]?.[1]).toEqual({ v: -2.5, t: 2 });
    expect(cells[2]?.[2]).toEqual({ v: 0, t: 3 });
    expect(cells[2]?.[6]).toEqual({ v: "", t: 1 });
  });

  it("reads amounts with pennies as numbers that still show them", () => {
    // 4.50 used to be text, so a total of the column was 0.
    const cells = tableCells(
      readDelimited("Item,Price\nTea,4.50\nCake,12.25\nBread,-3.00\nMilk,\n"),
    );
    expect([1, 2, 3, 4].map((row) => cells[row]?.[1])).toEqual([
      { v: 4.5, t: 2, s: { n: { pattern: "0.00" } } },
      { v: 12.25, t: 2 },
      { v: -3, t: 2, s: { n: { pattern: "0.00" } } },
      { v: "", t: 1 },
    ]);
    // Versions, exponents and numbers too long to hold keep their text.
    for (const column of [
      "1.9\n1.10",
      "1e5\n2e5",
      "0.12345678901234567890\n0.10000000000000000000",
    ])
      expect(readDelimited(`Item\n${column}\n`).body).toEqual(["text"]);
  });

  const sum = (column: readonly string[], options?: Parameters<typeof readDelimited>[1]) =>
    Object.values(
      tableCells(readDelimited(`Item\n${column.map((each) => `"${each}"`).join("\n")}\n`, options)),
    )
      .slice(1)
      .map((row) => row[0]);
  const number = (v: number, pattern?: string) => ({
    v,
    t: 2,
    ...(pattern && { s: { n: { pattern } } }),
  });
  const words = (v: string) => ({ v, t: 1 });

  // One value like these used to make the whole column text, and its sum 0.
  it("reads the numbers of a column that is mostly numbers", () => {
    expect(sum(["12.5", "3", "4.50"])).toEqual([number(12.5), number(3), number(4.5, "0.00")]);
    expect(sum(["10", "N/A", "20", "-"])).toEqual([
      words("10"),
      words("N/A"),
      words("20"),
      words("-"),
    ]);
    expect(sum(["10", "N/A", "20"])).toEqual([number(10), words("N/A"), number(20)]);
    expect(sum(["1,200.50", "2,000.00", "900.00", "-1,000", "0.00"])).toEqual([
      number(1200.5, "#,##0.00"),
      number(2000, "#,##0.00"),
      number(900, "0.00"),
      number(-1000, "#,##0"),
      number(0, "0.00"),
    ]);
    expect(sum(["0.30000000000000004", "1"])).toEqual([number(0.30000000000000004), number(1)]);
  });
  it("keeps a column as text where a number would lose something, or could be another one", () => {
    for (const column of [
      ["12", "007", "15"],
      ["1", "2", "1234567890123456"],
      ["1", "2", "0.1234567890123456789"],
      ["1", "2", `0.${"0".repeat(31)}`],
      ["10", "20", "1,5"],
      ["10", "20", "(5.00)"],
      ["10", "20", "£5"],
      ["10", "20", "1e5"],
      ["1.1", "1.10", "2.5"],
    ])
      expect(sum(column)).toEqual(column.map(words));
    // A code in the first row says the same of the rows below it.
    const codes = tableCells(readDelimited("007\n12\n15\n"));
    expect([0, 1, 2].map((row) => codes[row]?.[0])).toEqual(["007", "12", "15"].map(words));
  });
  it("keeps ambiguous decimal commas as text in quoted cells and uses evidence from the whole column", () => {
    expect(sum(["1,250", "2,500"])).toEqual([words("1,250"), words("2,500")]);
    expect(sum(["1,250", "2,500", "No, thanks."], { delimiter: "\t" })).toEqual([
      words("1,250"),
      words("2,500"),
      words("No, thanks."),
    ]);
    for (const values of [
      ["1,250", "1,234,567"],
      ["1,234,567", "1,250"],
    ]) {
      const table = tableCells(readDelimited(values.map((value) => `"${value}"`).join("\n")));
      expect([table[0]?.[0]?.v, table[1]?.[0]?.v]).toEqual(
        values.map((value) => Number(value.replaceAll(",", ""))),
      );
    }
  });
  it("reads a comma beside semicolons as thousands only where it can't be a decimal comma", () => {
    const semicolons = { delimiter: ";" } as const;
    expect(sum(["1,200", "900"], semicolons)).toEqual([words("1,200"), words("900")]);
    expect(sum(["1,200", "900"], { delimiter: "\t" })).toEqual([words("1,200"), words("900")]);
    expect(sum(["1,200", "1,000.50"], semicolons)).toEqual([
      number(1200, "#,##0"),
      number(1000.5, "#,##0.00"),
    ]);
  });
  // Excel writes TRUE and FALSE, and an imported date could not be grouped by month.
  it("reads Excel's capitals and dates written year first", () => {
    expect(sum(["TRUE", "FALSE", "true"])).toEqual([
      { v: 1, t: 3 },
      { v: 0, t: 3 },
      { v: 1, t: 3 },
    ]);
    expect(
      sum(["2026-01-05", "", "2026-01-06", "soon", "1899-12-31", "2026-02-30", "1900-03-01"]),
    ).toEqual(
      ["2026-01-05", "", "2026-01-06", "soon", "1899-12-31", "2026-02-30", "1900-03-01"].map(words),
    );
    expect(sum(["2026-01-05", "", "soon", "1900-03-01"])).toEqual([
      number(46027, "yyyy-mm-dd"),
      words(""),
      words("soon"),
      number(61, "yyyy-mm-dd"),
    ]);
    // Day first or month first: the file doesn't say.
    expect(sum(["05/01/2026", "06/01/2026"])).toEqual([words("05/01/2026"), words("06/01/2026")]);
  });

  it("reads the encodings that Excel saves", async () => {
    // Accents and currency signs from Excel's plain CSV used to turn into question marks.
    const read = (...bytes: number[]) => readDelimitedText(new Blob([new Uint8Array(bytes)]));
    expect(await read(0x63, 0x61, 0x66, 0xe9, 0x2c, 0x80, 0x35)).toBe("café,€5");
    expect(await read(0xff, 0xfe, 0xe9, 0x00)).toBe("é");
    expect(await read(0xfe, 0xff, 0x00, 0xe9)).toBe("é");
    expect(await read(0xc3, 0xa9)).toBe("é");
  });

  // One bad byte used to turn every accent of the file into two wrong letters.
  it("reads a UTF-8 file with a bad byte in it as UTF-8", async () => {
    const utf8 = (text: string) => [...new TextEncoder().encode(text)];
    const read = (...bytes: number[]) => readDelimitedText(new Blob([new Uint8Array(bytes)]));
    expect(await read(...utf8("Zoë,Kraków\nBob"), 0xff, ...utf8(",Łódź"))).toBe(
      "Zoë,Kraków\nBob\ufffd,Łódź",
    );
    // Its first three bytes say that it is UTF-8.
    expect(await read(0xef, 0xbb, 0xbf, 0x61, 0xe9)).toBe("a\ufffd");
    expect(await read(...utf8("a\ufffdb"))).toBe("a\ufffdb");
  });

  it("refuses a file that is too large before it reads it", async () => {
    const file = { size: 4 * CSV_IMPORT_LIMITS.text + 1, arrayBuffer: vi.fn() };
    await expect(readDelimitedText(file as unknown as Blob)).rejects.toThrow(CSV_TOO_LARGE);
    expect(file.arrayBuffer).not.toHaveBeenCalled();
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
    const limits = DELIMITED_IMPORT_LIMITS;
    const tooMany = `${"x,".repeat(19)}x\n`.repeat(limits.maxCells / 20 + 1);
    for (const action of [
      () => readDelimited(tooMany),
      () => readDelimited("x".repeat(limits.maxCodeUnits + 1)),
      // Padding a ragged file to a rectangle must not exceed the limit either.
      () => readDelimited(`${",".repeat(9_999)}\n${"x\n".repeat(200)}`),
      () => readDelimited(`a,b\n1\n${"x,y\n".repeat(limits.maxRows)}`),
      // Rows the strict reader accepts are still bounded when typing the columns.
      () => readDelimited("x\n".repeat(limits.maxRows + 1)),
    ]) {
      expect(action).toThrow(CsvLimitError);
    }
    expect(CSV_TOO_LARGE).toBe(
      "This file is too large to import. Sheets can import up to 2,000,000 cells and 20,000,000 characters.",
    );
    try {
      readDelimited(tooMany);
    } catch (error) {
      expect(csvImportFailure(error)).toBe(CSV_TOO_LARGE);
    }
    expect(() => readDelimited('a,b\n"open')).toThrow(CsvSyntaxError);
  });

  it("imports what Excel import accepts, not only the csv library's own limits", () => {
    expect(DELIMITED_IMPORT_LIMITS).toEqual({
      maxCodeUnits: CSV_IMPORT_LIMITS.text,
      maxCells: CSV_IMPORT_LIMITS.cells,
      maxRows: CSV_IMPORT_LIMITS.rows,
      maxColumns: CSV_IMPORT_LIMITS.columns,
    });
    expect(CSV_LIMITS.maxCells).toBe(100_000);
    // 20,000 rows of 6 columns: 120,000 cells, over CSV_LIMITS but within the Excel limits.
    const big = readDelimited(`${"1,2,3,4,5,6\n".repeat(20_000)}`);
    expect(big.rows).toHaveLength(20_000);
    expect(big.body).toEqual(Array(6).fill("number"));
    // The same through the tolerant fallback (a ragged last row).
    expect(readDelimited(`${"1,2,3,4,5,6\n".repeat(20_000)}7\n`).rows).toHaveLength(20_001);
  });

  it("treats commas between digits as decimal commas when the record also has semicolons", () => {
    // Comma and semicolon both split every record evenly, so the strict sniffer can't choose.
    expect(readDelimited("1,5;2,5\n3,5;4,5")).toMatchObject({
      delimiter: ";",
      rows: [
        ["1,5", "2,5"],
        ["3,5", "4,5"],
      ],
    });
    // A comma that isn't between digits is a separator.
    expect(readDelimited("a,1;2\nb,3;4").delimiter).toBe(",");
    expect(readDelimited("1,;2\n3,;4").delimiter).toBe(",");
    expect(readDelimited(",1;2\n,3;4").delimiter).toBe(",");
    expect(readDelimited("1, 2;3\n4, 5;6").delimiter).toBe(",");
    // Without commas, the commoner of semicolon and tab still wins.
    expect(readDelimited("a;b\tc\td\n1;2\t3\t4\n").delimiter).toBe("\t");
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
      h.service.createFromCsv({
        title: "Big",
        csv: "x".repeat(DELIMITED_IMPORT_LIMITS.maxCodeUnits + 1),
      }),
    ).rejects.toThrow(CSV_TOO_LARGE);
  });
});

describe("downloaded CSV files", () => {
  const book = (cellData: Record<number, Record<number, unknown>>) =>
    ({
      id: "book",
      name: "Book",
      sheetOrder: ["s"],
      sheets: { s: { id: "s", name: "S", cellData } },
    }) as unknown as Parameters<typeof workbookToCsv>[0];

  it("prefixes text that a spreadsheet application would run as a formula", () => {
    const snapshot = book({
      0: {
        0: { v: '=HYPERLINK("http://evil","x")', t: 1 },
        1: { v: "+3", t: 1 },
        2: { v: "-4", t: 1 },
        3: { v: "@SUM(A1)", t: 1 },
        4: { v: "\tTab", t: 1 },
        5: { v: "\rCR", t: 1 },
        6: { v: "Safe = text", t: 1 },
      },
      1: {
        // Numbers and booleans are values, not text: a negative number stays a number.
        0: { v: -4, t: 2 },
        1: { v: "-5", t: 2 },
        2: { v: 1, t: 3 },
        // A formula's cached text result is text too.
        3: { v: "=1+2", t: 1, f: '="=1+2"' },
        4: { v: "", p: { id: "rich", documentStyle: {}, body: { dataStream: "=cmd\r\n" } } },
        5: { v: "-6" },
      },
    });
    expect(workbookToCsv(snapshot, "s", { download: true })).toBe(
      `"'=HYPERLINK(""http://evil"",""x"")",'+3,'-4,'@SUM(A1),'\tTab,"'\rCR",Safe = text\r\n` +
        `-4,-5,true,'=1+2,'=cmd,'-6,\r\n`,
    );
    // The pod's CSV projection must round-trip, so it keeps the text as it is.
    expect(workbookToCsv(snapshot, "s")).toBe(
      `"=HYPERLINK(""http://evil"",""x"")",+3,-4,@SUM(A1),\tTab,"\rCR",Safe = text\r\n` +
        `-4,-5,true,=1+2,=cmd,-6,\r\n`,
    );
  });

  // A date used to arrive as 46380.
  it("writes dates and times as their cells show them, and other numbers whole", () => {
    const snapshot = {
      sheetOrder: ["s"],
      styles: { day: { n: { pattern: "dd/mm/yyyy" } }, money: { n: { pattern: '"£"#,##0.00' } } },
      sheets: {
        s: {
          cellData: {
            0: {
              0: { v: 46380, t: 2, s: "day" },
              1: { v: 0.5, t: 2, s: { n: { pattern: "hh:mm" } } },
              2: { v: 1234.567, t: 2, s: "money" },
              3: { v: "soon", t: 1, s: "day" },
            },
          },
        },
      },
    } as unknown as Parameters<typeof workbookToCsv>[0];
    expect(workbookToCsv(snapshot, "s", { download: true })).toBe(
      "24/12/2026,12:00,1234.567,soon\r\n",
    );
    expect(workbookToCsv(snapshot, "s")).toBe("46380,0.5,1234.567,soon\r\n");
  });

  // A day or time before the first one used to be written as ######.
  it("writes times below 0 with a minus, and days that can't be shown as numbers", () => {
    const at = (v: number, pattern: string) => ({ v, t: 2, s: { n: { pattern } } });
    const snapshot = book({
      0: {
        0: at(-0.5, "[h]:mm"),
        1: at(-0.5, "dd/mm/yyyy"),
        2: at(-1.25, "[h]:mm:ss"),
        3: at(0.5, '"=1+"hh:mm'),
        4: at(1e9, "yyyy-mm-dd"),
      },
    });
    expect(workbookToCsv(snapshot, "s", { download: true })).toBe(
      "-12:00,-0.5,-30:00:00,'=1+12:00,1000000000\r\n",
    );
  });

  // Dates from a CSV file are day numbers in the sheet, but still dates to the pod's readers.
  it("keeps dates written year first in the pod's copy", () => {
    const at = (v: number) => ({ v, t: 2, s: { n: { pattern: "yyyy-mm-dd" } } });
    expect(workbookToCsv(book({ 0: { 0: at(46027), 1: at(46027.5), 2: at(5) } }), "s")).toBe(
      "2026-01-05,46027.5,5\r\n",
    );
  });

  it("writes linked text and text in number cells as text in a downloaded CSV", () => {
    const label = "=1+1 and ";
    const linked = {
      p: {
        id: "linked",
        documentStyle: {},
        body: {
          dataStream: `${label}site\r\n`,
          customRanges: [
            {
              rangeId: "link",
              rangeType: 0,
              startIndex: label.length,
              endIndex: label.length + 3,
              properties: { url: "https://example.org/" },
            },
          ],
        },
      },
    };
    const snapshot = book({ 0: { 0: linked, 1: { v: "=1+1", t: 2 }, 2: { v: "  =1+1" } } });
    expect(workbookToCsv(snapshot, "s", { download: true })).toBe(
      "'=1+1 and site (https://example.org/),'=1+1,'  =1+1\r\n",
    );
    expect(workbookToCsv(snapshot, "s")).toBe(
      "=1+1 and site (https://example.org/),=1+1,  =1+1\r\n",
    );
  });
});
