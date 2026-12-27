// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
import type { ICellData, IWorkbookData, IWorksheetData } from "@univerjs/core";
import { strFromU8, unzipSync } from "fflate";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ChartSpec } from "../src/apps/sheets/lib/charts/spec";
import type { Snapshot } from "../src/apps/sheets/lib/model/snapshot";
import { readXlsx, writeXlsx } from "../src/apps/sheets/lib/xlsx";
import { drawingXml } from "../src/apps/sheets/lib/xlsx/charts";
import { MAIN, REL } from "../src/apps/sheets/lib/xlsx/common";
import { MAX_NAMES } from "../src/apps/sheets/lib/xlsx/extras";
import { validationsXml } from "../src/apps/sheets/lib/xlsx/rules";
import { isDatePattern } from "../src/apps/sheets/lib/xlsx/styles";
import { resolveTables, type Table } from "../src/apps/sheets/lib/xlsx/table-refs";
import "./drive-ui-dom";
import { bookXml, cellsXml, fixture, relationship, relsXml } from "./sheets-xlsx-fixtures";

const hex = (digits: string) => `#${digits}`;
beforeEach(() => vi.stubGlobal("DOMParser", window.DOMParser));

type Files = Parameters<typeof fixture>[0];
type Book = IWorkbookData & { charts?: { entries: (ChartSpec & { place?: unknown })[] } };
function open(files: Files | Uint8Array) {
  const leftOut: string[] = [];
  const data = files instanceof Uint8Array ? files : fixture(files);
  const book = readXlsx(data, { title: "Office", leftOut }) as unknown as Book;
  return { book, leftOut };
}
const sheetOf = (book: Book, id = "sheet1") => book.sheets[id] as IWorksheetData;
const cellAt = (book: Book, row = 0, column = 0) =>
  sheetOf(book).cellData?.[row]?.[column] as ICellData;
function resource<T>(book: Book, name: string): T | undefined {
  const data = book.resources?.find((item) => item.name.includes(name))?.data;
  return data ? JSON.parse(data) : undefined;
}
const sheetXml = (body: string) =>
  `<worksheet xmlns="${MAIN}" xmlns:r="${REL}">${body}</worksheet>`;
const range = (startRow: number, endRow: number, startColumn: number, endColumn: number) => ({
  startRow,
  endRow,
  startColumn,
  endColumn,
});
const rel = (id: string, kind: string, target: string, extra = "") =>
  `<Relationship Id="${id}" Type="${REL}/${kind}" Target="${target}" ${extra}/>`;
const sheetRels = (...rels: string[]) => ({
  "xl/worksheets/_rels/data.xml.rels": relsXml(rels.join("")),
});
const styles = (body: string) => ({
  "xl/styles.xml": `<styleSheet xmlns="${MAIN}">${body}</styleSheet>`,
});
const text = (ref: string, value: string) =>
  `<c r="${ref}" t="inlineStr"><is><t>${value}</t></is></c>`;
const number = (ref: string, value: number) => `<c r="${ref}"><v>${value}</v></c>`;

function workbook(sheet: Partial<IWorksheetData>, more: Record<string, unknown> = {}): Snapshot {
  return {
    id: "book",
    name: "Book",
    appVersion: "1.2.0",
    locale: "enUS",
    styles: {},
    sheetOrder: ["s"],
    sheets: {
      s: { id: "s", name: "Data", rowCount: 100, columnCount: 26, cellData: {}, ...sheet },
    },
    ...more,
  } as unknown as Snapshot;
}
const partsOf = (snapshot: Snapshot) =>
  Object.fromEntries(
    Object.entries(unzipSync(writeXlsx(snapshot))).map(([name, data]) => [name, strFromU8(data)]),
  );

describe("how cells look", () => {
  // These were all dropped, so every imported sheet lost its layout.
  it("keeps size, typeface, strikethrough, placement and wrapping in both directions", () => {
    const looks = [
      { fs: 18 },
      { ff: "Georgia" },
      { st: { s: 1 } },
      { ht: 1, vt: 1 },
      { ht: 2, vt: 2 },
      { ht: 3 },
      { ht: 4, tb: 3 },
    ] as ICellData["s"][];
    const cells = Object.fromEntries(looks.map((s, c) => [c, { v: c, t: 2, s }]));
    const { book } = open(writeXlsx(workbook({ cellData: { 0: cells } as never })));
    looks.forEach((s, c) => {
      expect(cellAt(book, 0, c).s).toEqual(s);
    });
  });

  // A turned heading came back flat, and an indented list lost its steps.
  it("keeps turned and indented text in both directions", () => {
    const looks = [
      { tr: { a: -45 } },
      { tr: { a: 90 } },
      { tr: { a: 0, v: 1 } },
      { ht: 1, pd: { l: 20 } },
      { ht: 3, pd: { r: 11 } },
    ] as ICellData["s"][];
    const cells = Object.fromEntries(looks.map((s, c) => [c, { v: c, t: 2, s }]));
    const files = writeXlsx(workbook({ cellData: { 0: cells } as never }));
    const written = strFromU8(unzipSync(files)["xl/styles.xml"] as Uint8Array);
    for (const turn of [45, 180, 255]) expect(written).toContain(`textRotation="${turn}"`);
    const { book } = open(files);
    looks.forEach((s, c) => {
      expect(cellAt(book, 0, c).s).toEqual(s);
    });
    // Excel indents only text that has a side to keep to.
    const plain = partsOf(
      workbook({ cellData: { 0: { 0: { v: 1, s: { pd: { l: 11 } } } } } as never }),
    );
    expect(plain["xl/styles.xml"]).toContain('horizontal="left" indent="1"');
    const { book: strange } = open({
      ...styles('<cellXfs><xf/><xf><alignment textRotation="181" indent="999"/></xf></cellXfs>'),
      "xl/worksheets/data.xml": cellsXml('<c r="A1" s="1"><v>1</v></c>'),
    });
    expect(cellAt(strange).s).toBeUndefined();
  });

  it("writes only sizes and typefaces Excel can open", () => {
    const s = [{ fs: 900 }, { ff: '"Open Sans", sans-serif' }, { ff: 5 }, { ht: 0, vt: 3, tb: 1 }];
    const files = partsOf(
      workbook({
        cellData: { 0: Object.fromEntries(s.map((look, c) => [c, { v: 1, s: look }])) } as never,
      }),
    );
    expect(files["xl/styles.xml"]).not.toContain("900");
    expect(files["xl/styles.xml"]).toContain('<name val="Open Sans"/>');
    expect(files["xl/styles.xml"]).not.toContain("<alignment");
  });

  it("leaves the workbook's usual font alone and uses its own theme's colours", () => {
    const { book } = open({
      ...styles(
        `<fonts><font><sz val="10"/><name val="Arial"/></font><font><sz val="10"/><color theme="4"/><name val="Arial"/></font><font><strike/><sz val="999"/></font><font><color theme="0"/></font></fonts><cellXfs><xf fontId="0"/><xf fontId="1"/><xf fontId="2"><alignment horizontal="general" vertical="bottom" wrapText="0"/></xf><xf fontId="3"/></cellXfs>`,
      ),
      "xl/_rels/workbook.xml.rels": relsXml(relationship() + rel("t", "theme", "theme/theme1.xml")),
      "xl/theme/theme1.xml":
        '<a:theme xmlns:a="a"><a:clrScheme><a:dk1/><a:lt1><a:sysClr val="window" lastClr="FAFAFA"/></a:lt1><a:accent1><a:srgbClr val="ABCDEF"/></a:accent1></a:clrScheme></a:theme>',
      "xl/worksheets/data.xml": cellsXml(
        '<c r="A1" s="0"><v>1</v></c><c r="B1" s="1"><v>1</v></c><c r="C1" s="2"><v>1</v></c><c r="D1" s="3"><v>1</v></c>',
      ),
    });
    expect(cellAt(book).s).toBeUndefined();
    expect(cellAt(book, 0, 1).s).toEqual({ cl: { rgb: hex("abcdef") } });
    expect(cellAt(book, 0, 2).s).toEqual({ st: { s: 1 } });
    expect(cellAt(book, 0, 3).s).toEqual({ cl: { rgb: hex("fafafa") } });
  });
});

describe("dates", () => {
  it("reads workbooks that count days from 1904", () => {
    // These files, common from older Macs, used to be refused.
    for (const on of ["1", "true"]) {
      const { book } = open({
        "xl/workbook.xml": bookXml(undefined, `<workbookPr date1904="${on}"/>`),
        ...styles('<cellXfs><xf numFmtId="0"/><xf numFmtId="14"/><xf numFmtId="20"/></cellXfs>'),
        "xl/worksheets/data.xml": cellsXml(
          '<c r="A1" s="1"><v>1000</v></c><c r="B1"><v>1000</v></c><c r="C1" s="2"><v>0.5</v></c>',
        ),
      });
      expect([0, 1, 2].map((c) => cellAt(book, 0, c).v)).toEqual([2462, 1000, 0.5]);
    }
  });

  it("reads ISO dates in cells that show a date, and leaves the rest as text", () => {
    const values = ["2024-02-29", "2024-02-29T12:00:00", "2024-02-29T12:00", "2024-13-45", "soon"];
    const { book } = open({
      ...styles('<cellXfs><xf numFmtId="0"/><xf numFmtId="14"/></cellXfs>'),
      "xl/worksheets/data.xml": cellsXml(
        values.map((value) => `<c t="d" s="1"><v>${value}</v></c>`).join(""),
      ),
    });
    expect(values.map((_, c) => cellAt(book, 0, c).v)).toEqual([
      45351,
      45351.5,
      45351.5,
      "2024-13-45",
      "soon",
    ]);
    expect(cellAt(book).t).toBe(2);
  });

  it("tells a date format from a time, a number and a colour", () => {
    for (const date of ["m/d/yyyy", "mmm-yy", "dddd", 'yyyy"年"'])
      expect(isDatePattern(date)).toBe(true);
    for (const other of ["h:mm", "0.00", "[Red]0", '0" days"', "_y0", "0\\d", "[h]:mm:ss"])
      expect(isDatePattern(other)).toBe(false);
  });
});

describe("hidden parts and sheet settings", () => {
  it("keeps hidden rows, columns and sheets hidden in both directions", () => {
    // Everything hidden used to be shown to whoever opened the import.
    const files = {
      "xl/workbook.xml": bookXml(
        '<sheet name="Away" state="hidden" r:id="r2"/><sheet name="Data" r:id="r1"/>',
      ),
      "xl/_rels/workbook.xml.rels": relsXml(
        relationship() + rel("r2", "worksheet", "worksheets/b.xml"),
      ),
      "xl/worksheets/b.xml": cellsXml(number("A1", 1)),
      "xl/worksheets/data.xml": sheetXml(
        '<sheetPr><tabColor rgb="FF00AA00"/></sheetPr><sheetViews><sheetView showGridLines="0"/></sheetViews><sheetFormatPr defaultColWidth="20"/><cols><col min="1" max="1" width="0" hidden="1"/><col min="2" max="2" width="10" hidden="1"/><col min="3" max="3"/></cols><sheetData><row r="1" hidden="1"><c r="A1"><v>1</v></c></row><row r="2" ht="30" hidden="true"/></sheetData>',
      ),
    };
    const { book } = open(files);
    const check = (read: Book) => {
      const sheet = sheetOf(read, "sheet2");
      expect(sheetOf(read).hidden).toBe(1);
      expect(sheet.hidden).toBeUndefined();
      expect([sheet.tabColor, sheet.showGridlines, sheet.defaultColumnWidth]).toEqual([
        hex("00aa00"),
        0,
        145,
      ]);
      expect([sheet.rowData[0]?.hd, sheet.rowData[1]?.hd, sheet.rowData[1]?.h]).toEqual([1, 1, 40]);
      expect([sheet.columnData[0]?.hd, sheet.columnData[1]?.hd, sheet.columnData[1]?.w]).toEqual([
        1, 1, 75,
      ]);
    };
    check(book);
    check(open(writeXlsx(book as unknown as Snapshot)).book);
  });

  it("always leaves one sheet on show", () => {
    const { book } = open({
      "xl/workbook.xml": bookXml('<sheet name="Data" state="veryHidden" r:id="r1"/>'),
    });
    expect(sheetOf(book).hidden).toBeUndefined();
    const files = partsOf(workbook({ hidden: 1 }));
    expect(files["xl/workbook.xml"]).not.toContain("hidden");
  });
});

describe("names and tables", () => {
  const table = `<table xmlns="${MAIN}" name="Sales" displayName="Sales" ref="A1:C4" totalsRowCount="1"><autoFilter ref="A1:C3"/><tableColumns><tableColumn name="Item"/><tableColumn name="Unit_x000a_Price"/><tableColumn name="Total"/></tableColumns></table>`;

  it("keeps names people gave to cells, in both directions", () => {
    // Formulas that use a name turned into #NAME? at the next change.
    const { book } = open({
      "xl/workbook.xml": bookXml().replace(
        "</workbook>",
        `<definedNames>${[
          '<definedName name="Rate">Data!$A$1</definedName>',
          '<definedName name="Area" localSheetId="0">\'Data\'!$A$1:$B$2</definedName>',
          '<definedName name="Vat">0.2</definedName>',
          '<definedName name="_xlnm.Print_Area">Data!$A$1</definedName>',
          '<definedName name="Secret" hidden="1">Data!$A$1</definedName>',
          '<definedName name="Lost">Data!#REF!</definedName>',
          '<definedName name="Other">[1]Data!$A$1</definedName>',
          '<definedName name="Stray" localSheetId="9">Data!$A$1</definedName>',
          "<definedName>Data!$A$1</definedName>",
          '<definedName name="Empty"/>',
        ].join("")}</definedNames></workbook>`,
      ),
      "xl/worksheets/data.xml": cellsXml(number("A1", 1)),
    });
    const names = (read: Book) =>
      Object.values(
        resource<Record<string, Record<string, string>>>(read, "DEFINED_NAME") ?? {},
      ).map((name) => [name.name, name.formulaOrRefString, name.localSheetId]);
    const expected = [
      ["Rate", "Data!$A$1", "AllDefaultWorkbook"],
      ["Area", "'Data'!$A$1:$B$2", "sheet1"],
      ["Vat", "=0.2", "AllDefaultWorkbook"],
    ];
    expect(names(book)).toEqual(expected);
    expect(names(open(writeXlsx(book as unknown as Snapshot)).book)).toEqual(expected);
  });

  // Every name used to be counted afresh for the next, which froze the page for minutes.
  it("reads a workbook with many names at once, and says how many it left out", () => {
    const names = Array.from(
      { length: MAX_NAMES + 7 },
      (_, i) => `<definedName name="n_${i}">Data!$A$1</definedName>`,
    );
    const { book, leftOut } = open({
      "xl/workbook.xml": bookXml('<sheet name="Data" r:id="r1"/>').replace(
        "</workbook>",
        `<definedNames>${names.join("")}</definedNames></workbook>`,
      ),
    });
    expect(Object.keys(resource<object>(book, "NAME") ?? {})).toHaveLength(MAX_NAMES);
    expect(leftOut).toEqual(["Defined names (7)"]);
  });

  it("writes no name that would stop Excel from opening the file", () => {
    const entry = (name: string, formulaOrRefString: unknown, localSheetId?: string) => ({
      name,
      formulaOrRefString,
      localSheetId,
    });
    const names = [
      entry("Fine", "=SUM(Data!$A$1:$A$2)"),
      entry("fine", "=2"),
      entry("Gone", "=1", "deleted"),
      entry("A1", "=1"),
      entry("R1C1", "=1"),
      entry("two words", "=1"),
      entry("Nothing", "="),
      entry("Broken", 5),
    ];
    const files = partsOf(
      workbook(
        {},
        {
          resources: [{ name: "SHEET_DEFINED_NAME_PLUGIN", data: JSON.stringify({ ...names }) }],
        },
      ),
    );
    expect(files["xl/workbook.xml"]?.match(/<definedName /g)).toHaveLength(1);
    expect(files["xl/workbook.xml"]).toContain(
      '<definedName name="Fine">SUM(Data!$A$1:$A$2)</definedName>',
    );
    const broken = workbook({}, { resources: [{ name: "SHEET_DEFINED_NAME_PLUGIN", data: "{" }] });
    expect(partsOf(broken)["xl/workbook.xml"]).not.toContain("definedName");
  });

  it("turns references to a table into cells and keeps its filter buttons", () => {
    // The engine has no tables: these formulas became errors at the next change.
    const formula = (ref: string, value: string) => `<c r="${ref}"><f>${value}</f><v>1</v></c>`;
    const { book } = open({
      "xl/worksheets/data.xml": sheetXml(
        `<sheetData><row r="1">${text("A1", "Item")}</row><row r="2">${formula("C2", "Sales[[#This Row],[Unit_x000a_Price]]*2")}</row><row r="4">${formula("C4", "SUBTOTAL(109,Sales[Total])")}</row></sheetData>`,
      ),
      ...sheetRels(rel("t", "table", "../tables/table1.xml")),
      "xl/tables/table1.xml": table,
    });
    expect(cellAt(book, 3, 2).f).toBe("=SUBTOTAL(109,$C$2:$C$3)");
    expect(resource(book, "FILTER")).toMatchObject({ sheet1: { ref: range(0, 2, 0, 2) } });
  });

  it("resolves every form of table reference", () => {
    const sales: Table = {
      name: "Sales",
      sheet: "It's",
      startRow: 0,
      endRow: 4,
      startColumn: 0,
      endColumn: 2,
      headerRows: 1,
      totalsRows: 1,
      columns: ["item", "unit price", "a]b"],
    };
    const bare: Table = { ...sales, name: "Bare", headerRows: 0, totalsRows: 0 };
    const tables = new Map([
      ["sales", sales],
      ["bare", bare],
    ]);
    const convert = (formula: string, sheet = "It's") => resolveTables(formula, tables, sheet, 2);
    for (const [from, to] of [
      ["SUM(Sales)", "SUM($A$2:$C$4)"],
      ["SUM(Sales[])", "SUM($A$2:$C$4)"],
      ["Sales[Unit Price]", "$B$2:$B$4"],
      ["sales[[#All],[Item]]", "$A$1:$A$5"],
      ["Sales[#Headers]", "$A$1:$C$1"],
      ["Sales[[#Totals],[Item]]", "$A$5"],
      ["Sales[[#Headers],[#Data],[Item]]", "$A$1:$A$4"],
      ["Sales[[Unit Price]:[Item]]", "$A$2:$B$4"],
      ["Sales[@Item]", "$A3"],
      ["Sales[@[Unit Price]]", "$B3"],
      ["Sales[@]", "$A3:$C3"],
      ["Sales[a']b]", "$C$2:$C$4"],
      // Anything that can't be placed stays as it was written.
      ["Sales[Missing]", "Sales[Missing]"],
      ["Sales[[Item],[Item],[Item]]", "Sales[[Item],[Item],[Item]]"],
      ["Sales[[Item]?]", "Sales[[Item]?]"],
      ["Sales[[Item]", "Sales[[Item]"],
      ["Sales[Item", "Sales[Item"],
      ["Bare[#Headers]", "Bare[#Headers]"],
      ["Bare[#Totals]", "Bare[#Totals]"],
      ["Sales(1)", "Sales(1)"],
      ["Other[Item]+1", "Other[Item]+1"],
      ["\"Sales\"&'Sales'!A1", "\"Sales\"&'Sales'!A1"],
      ["1+2", "1+2"],
    ])
      expect(convert(from as string), from).toBe(to);
    expect(convert("Sales[Item]", "Other")).toBe("'It''s'!$A$2:$A$4");
    expect(resolveTables("Sales[Item]", new Map(), "x", 0)).toBe("Sales[Item]");
  });

  it("ignores a table or a filter it can't read", () => {
    const { book } = open({
      "xl/worksheets/data.xml": sheetXml('<sheetData/><autoFilter ref="A1:B1"/>'),
      ...sheetRels(
        rel("a", "table", "../tables/a.xml"),
        rel("e", "table", "../tables/e.xml"),
        rel("b", "table", "../tables/b.xml"),
        rel("c", "table", "../tables/missing.xml"),
        rel("d", "table", "https://example.org/", 'TargetMode="External"'),
      ),
      "xl/tables/a.xml": `<table xmlns="${MAIN}" ref="nonsense" name="A"/>`,
      "xl/tables/b.xml": "<table",
      "xl/tables/e.xml": `<table xmlns="${MAIN}" name="E"><tableColumns/></table>`,
    });
    expect(book.resources).toBeUndefined();
  });

  it("reads a table that says only what Excel needs", () => {
    const { book } = open({
      "xl/worksheets/data.xml": cellsXml(`<c r="A1"><f>SUM(T)</f></c>`),
      ...sheetRels(rel("a", "table", "../tables/a.xml")),
      "xl/tables/a.xml": `<table xmlns="${MAIN}" ref="C1:C3" name="T" headerRowCount="0"><tableColumns><tableColumn/></tableColumns></table>`,
    });
    expect(cellAt(book).f).toBe("=SUM($C$1:$C$3)");
    // Without a row of headings there is nowhere for filter buttons.
    expect(book.resources).toBeUndefined();
  });

  it("shows rows that a filter hid and says so", () => {
    const { book, leftOut } = open({
      "xl/worksheets/data.xml": sheetXml(
        '<sheetData><row r="1"><c r="A1"><v>1</v></c></row><row r="2" hidden="1"><c r="A2"><v>2</v></c></row></sheetData><autoFilter ref="A1:A2"><filterColumn colId="0"/></autoFilter>',
      ),
    });
    expect(sheetOf(book).rowData).toEqual({});
    expect(resource(book, "FILTER")).toMatchObject({ sheet1: { ref: range(0, 1, 0, 0) } });
    expect(leftOut).toEqual(["Choices made in filters: all rows are shown"]);
    expect(partsOf(book as unknown as Snapshot)["xl/worksheets/sheet1.xml"]).toContain(
      '</sheetData><autoFilter ref="A1:A2"/>',
    );
  });
});

describe("links", () => {
  const linked = (hyperlinks: string, cells: string, target = "https://example.org/a") =>
    open({
      "xl/worksheets/data.xml": sheetXml(
        `<sheetData><row r="1">${cells}</row></sheetData><hyperlinks>${hyperlinks}</hyperlinks>`,
      ),
      ...sheetRels(rel("h", "hyperlink", target, 'TargetMode="External"')),
    });

  it("links every text cell of a range, with the place on the page", () => {
    const { book, leftOut } = linked(
      '<hyperlink ref="A1:C2" r:id="h" location="part"/>',
      `${text("A1", "One")}${text("B1", "Two")}${number("C1", 3)}${text("D1", "Not this")}`,
    );
    const links = [0, 1, 2, 3].map(
      (c) => cellAt(book, 0, c).p?.body?.customRanges?.[0]?.properties?.url,
    );
    expect(links).toEqual([
      "https://example.org/a#part",
      "https://example.org/a#part",
      undefined,
      undefined,
    ]);
    expect(leftOut).toEqual([]);
  });

  it("says which links were left out", () => {
    const { leftOut } = linked(
      '<hyperlink ref="A1" r:id="h"/><hyperlink ref="B1" location="Data!A1"/><hyperlink r:id="h"/>',
      number("A1", 3),
    );
    expect(leftOut).toEqual([
      "Links on numbers, or to addresses that can't be opened here (2)",
      "Links to other places in the workbook (1)",
    ]);
  });

  // The lines of a linked address used to run together.
  it("keeps the lines of a linked cell, each with the link, in both directions", () => {
    const { book, leftOut } = linked(
      '<hyperlink ref="A1" r:id="h"/>',
      text("A1", "Line 1&#10;&#10;Line 2"),
    );
    const body = cellAt(book).p?.body;
    expect(body?.dataStream).toBe("\u001fLine 1\u001e\r\r\u001fLine 2\u001e\r\n");
    expect(body?.paragraphs?.map(({ startIndex }) => startIndex)).toEqual([8, 9, 18]);
    expect(
      body?.customRanges?.map(({ startIndex, endIndex, properties }) => [
        body.dataStream.slice(startIndex, endIndex + 1),
        properties?.url,
      ]),
    ).toEqual([
      ["\u001fLine 1\u001e", "https://example.org/a"],
      ["\u001fLine 2\u001e", "https://example.org/a"],
    ]);
    expect(leftOut).toEqual([]);
    const files = partsOf(book as unknown as Snapshot);
    expect(Object.values(files).join("")).toContain("Line 1&#10;&#10;Line 2");
  });

  it("writes a linked cell as a link that looks like one, unless it has its own colour", () => {
    const link = (url: string, s?: ICellData["s"]): ICellData =>
      ({
        v: "Site",
        t: 1,
        linkUrl: url,
        ...(s ? { s } : {}),
        p: { id: "p", documentStyle: {}, body: { dataStream: "Site\r\n" } },
      }) as ICellData;
    const files = partsOf(
      workbook({
        cellData: {
          0: {
            0: link("https://example.org/?a=1&b=2"),
            1: link("https://example.org/", { cl: { rgb: hex("ff0000") } }),
            2: link(`https://example.org/${"a".repeat(2100)}`),
          },
        },
      }),
    );
    expect(files["xl/worksheets/sheet1.xml"]?.match(/<hyperlink /g)).toHaveLength(2);
    expect(files["xl/worksheets/_rels/sheet1.xml.rels"]).toContain(
      'Target="https://example.org/?a=1&amp;b=2" TargetMode="External"',
    );
    expect(files["xl/styles.xml"]).toContain('<u/><sz val="11"/><color rgb="FF0563C1"/>');
    expect(files["xl/styles.xml"]).toContain('<sz val="11"/><color rgb="FFFF0000"/>');
  });
});

describe("rules", () => {
  const conditional = "CONDITIONAL_FORMATTING";
  const rule = (attributes: string, body = "") =>
    `<conditionalFormatting sqref="A1:B3 D1"><cfRule ${attributes}>${body}</cfRule></conditionalFormatting>`;
  const f = (value: string) => `<formula>${value}</formula>`;
  const Dxf = styles(
    '<dxfs><dxf><font><b/><color rgb="FF9C0006"/></font><fill><patternFill><bgColor rgb="FFFFC7CE"/></patternFill></fill><border><left style="thin"><color rgb="FF000000"/></left></border></dxf><dxf><fill><patternFill patternType="solid"><fgColor rgb="FF00FF00"/></patternFill></fill></dxf><dxf><fill><patternFill patternType="gray125"/></fill></dxf></dxfs>',
  );

  it("keeps conditional formatting in both directions", () => {
    // It was dropped without a word, so warning colours vanished.
    const rules = [
      rule('type="cellIs" operator="between" dxfId="0" priority="2"', f("1") + f("5")),
      rule('type="cellIs" operator="greaterThan" dxfId="1" priority="1" stopIfTrue="1"', f("7")),
      rule('type="cellIs" operator="equal" dxfId="2" priority="3"', f('"a ""b"""')),
      rule('type="expression" dxfId="0" priority="4"', f("$A1&gt;5")),
      rule('type="containsText" operator="containsText" text="x" dxfId="0" priority="5"', f("x")),
      rule('type="notContainsText" text="x" dxfId="0" priority="6"'),
      rule('type="beginsWith" text="x" dxfId="0" priority="7"'),
      rule('type="endsWith" text="x" dxfId="0" priority="8"'),
      rule('type="containsBlanks" dxfId="0" priority="9"'),
      rule('type="notContainsBlanks" dxfId="0" priority="10"'),
      rule('type="containsErrors" dxfId="0" priority="11"'),
      rule('type="notContainsErrors" dxfId="0" priority="12"'),
      rule('type="duplicateValues" dxfId="0" priority="13"'),
      rule('type="uniqueValues" dxfId="0" priority="14"'),
      rule('type="top10" bottom="1" percent="1" rank="3" dxfId="0" priority="15"'),
      rule('type="top10" dxfId="0" priority="16"'),
      rule('type="aboveAverage" dxfId="0" priority="17"'),
      rule('type="aboveAverage" aboveAverage="0" equalAverage="1" dxfId="0" priority="18"'),
      rule('type="timePeriod" timePeriod="lastWeek" dxfId="0" priority="19"'),
      rule(
        'type="colorScale" priority="20"',
        '<colorScale><cfvo type="min"/><cfvo type="percentile" val="50"/><cfvo type="formula" val="$A$1"/><color rgb="FFFF0000"/><color rgb="FFFFFF00"/><color rgb="FF00FF00"/></colorScale>',
      ),
      rule(
        'type="dataBar" priority="21"',
        '<dataBar showValue="0"><cfvo type="min"/><cfvo type="max"/><color rgb="FF638EC6"/></dataBar>',
      ),
    ];
    const { book, leftOut } = open({
      ...Dxf,
      "xl/worksheets/data.xml": sheetXml(`<sheetData/>${rules.join("")}`),
    });
    expect(leftOut).toEqual([]);
    const formats = (read: Book) =>
      resource<
        Record<string, { ranges: unknown; stopIfTrue: boolean; rule: Record<string, unknown> }[]>
      >(read, conditional)?.sheet1 ?? [];
    const first = formats(book);
    expect(first).toHaveLength(rules.length);
    expect(first[0]).toMatchObject({
      ranges: [range(0, 2, 0, 1), range(0, 0, 3, 3)],
      stopIfTrue: true,
      rule: {
        subType: "number",
        operator: "greaterThan",
        value: 7,
        style: { bg: { rgb: hex("00ff00") } },
      },
    });
    expect(first[1]?.rule).toMatchObject({
      value: [1, 5],
      style: {
        bl: 1,
        cl: { rgb: hex("9c0006") },
        bg: { rgb: hex("ffc7ce") },
        bd: { l: { s: 1, cl: { rgb: hex("000000") } } },
      },
    });
    expect(first[2]?.rule).toEqual({
      type: "highlightCell",
      subType: "text",
      operator: "equal",
      value: 'a "b"',
      style: {},
    });
    expect(formats(open(writeXlsx(book as unknown as Snapshot)).book)).toEqual(first);
  });

  it("counts the conditional formats it can't show", () => {
    const { book, leftOut } = open({
      "xl/worksheets/data.xml": sheetXml(
        `<sheetData/>${[
          rule('type="iconSet"', "<iconSet/>"),
          rule('type="cellIs" operator="lessThan"', f("$B$1")),
          rule('type="cellIs" operator="lessThan"', f('"text"')),
          rule('type="cellIs"', f("1")),
          rule('type="cellIs" operator="equal"'),
          rule('type="duplicateValues"').replace("A1:B3 D1", "B2:A1"),
          rule('type="expression"'),
          rule('type="timePeriod" timePeriod="someday"'),
          rule('type="colorScale"', '<colorScale><cfvo type="min"/></colorScale>'),
          rule('type="dataBar"', "<dataBar/>"),
          rule('type="duplicateValues"').replace("A1:B3 D1", "nonsense"),
          '<conditionalFormatting><cfRule type="duplicateValues"/></conditionalFormatting>',
        ].join("")}`,
      ),
    });
    expect(book.resources).toBeUndefined();
    expect(leftOut).toEqual(["Conditional formatting of a kind Sheets doesn't have (12)"]);
  });

  // A limit taken from a cell used to become a rule with no limit, and a broken file.
  it("keeps a colour scale whose limit is in a cell, and counts one it can't read", () => {
    const scale = (value: string) =>
      rule(
        'type="colorScale"',
        `<colorScale><cfvo type="num" val="${value}"/><cfvo type="max"/><color rgb="FFFF0000"/><color rgb="FF00FF00"/></colorScale>`,
      );
    const { book, leftOut } = open({
      "xl/worksheets/data.xml": sheetXml(
        `<sheetData/>${scale("$A$1")}${scale("7")}${scale(" ")}${rule(
          'type="colorScale"',
          '<colorScale><cfvo type="percent" val="x"/><cfvo type="max"/><color rgb="FFFF0000"/><color rgb="FF00FF00"/></colorScale>',
        )}`,
      ),
    });
    const rules = resource<Record<string, { rule: { config: { value: object }[] } }[]>>(
      book,
      conditional,
    )?.sheet1;
    expect(rules?.map((item) => item.rule.config[0]?.value)).toEqual([
      { type: "formula", value: "=$A$1" },
      { type: "num", value: 7 },
    ]);
    expect(leftOut).toEqual(["Conditional formatting of a kind Sheets doesn't have (2)"]);
    expect(partsOf(book as unknown as Snapshot)["xl/worksheets/sheet1.xml"]).toContain(
      '<cfvo type="formula" val="$A$1"/>',
    );
  });

  it("puts a format with no place in the order first", () => {
    const { book } = open({
      "xl/worksheets/data.xml": sheetXml(
        `<sheetData/>${rule('type="uniqueValues" priority="1"')}${rule('type="duplicateValues"')}`,
      ),
    });
    expect(
      resource<Record<string, { rule: { subType: string } }[]>>(book, conditional)?.sheet1?.map(
        (item) => item.rule.subType,
      ),
    ).toEqual(["duplicateValues", "uniqueValues"]);
  });

  it("writes only conditional formats that Excel has", () => {
    const format = (rule: Record<string, unknown>, ranges = [range(0, 1, 0, 0)]) => ({
      cfId: "x",
      ranges,
      rule: { type: "highlightCell", ...rule },
    });
    const periods =
      "today yesterday tomorrow last7Days thisMonth lastMonth nextMonth thisWeek nextWeek".split(
        " ",
      );
    const formats = [
      format({ type: "iconSet" }),
      format({ subType: "text", operator: "somehow" }),
      format({ subType: "timePeriod", operator: "someday" }),
      format({ subType: "duplicateValues" }, []),
      format({ subType: "rank", value: "?" }),
      format({ subType: "text", operator: "containsText" }),
      format({ subType: "number" }),
      format({
        type: "colorScale",
        config: [
          { color: "red", value: { type: "num", value: 1 } },
          { color: "red", value: { type: "num", value: "" } },
        ],
      }),
      format({
        type: "dataBar",
        config: { min: { type: "min" }, max: { type: "max" }, positiveColor: "" },
      }),
      ...periods.map((operator) => format({ subType: "timePeriod", operator, style: { fs: 9 } })),
    ];
    const files = partsOf(
      workbook(
        {},
        {
          resources: [
            { name: "SHEET_CONDITIONAL_FORMATTING_PLUGIN", data: JSON.stringify({ s: formats }) },
          ],
        },
      ),
    );
    expect(files["xl/worksheets/sheet1.xml"]?.match(/<cfRule /g)).toHaveLength(5 + periods.length);
    expect(files["xl/worksheets/sheet1.xml"]).toContain('rank="10"');
    expect(files["xl/styles.xml"]).toContain('<dxfs count="1"><dxf></dxf></dxfs>');
  });

  it("keeps drop-down lists and other checks on what is typed, in both directions", () => {
    const checks = [
      '<dataValidation type="list" allowBlank="1" sqref="A1:A9 C1"><formula1>"Yes,No"</formula1></dataValidation>',
      '<dataValidation type="list" showDropDown="1" sqref="B1"><formula1>$D$1:$D$3</formula1></dataValidation>',
      '<dataValidation type="whole" errorStyle="warning" showErrorMessage="1" error="1 to 5" prompt="A number" showInputMessage="1" sqref="A2"><formula1>1</formula1><formula2>5</formula2></dataValidation>',
      '<dataValidation type="decimal" operator="greaterThan" sqref="A3"><formula1>A1*2</formula1></dataValidation>',
      '<dataValidation type="custom" sqref="A4"><formula1>ISTEXT(A4)</formula1></dataValidation>',
      '<dataValidation type="textLength" errorStyle="odd" sqref="A5"/>',
    ];
    const { book, leftOut } = open({
      "xl/worksheets/data.xml": sheetXml(
        `<sheetData/><dataValidations>${checks.join("")}<dataValidation sqref="A6"/><dataValidation type="list"/></dataValidations>`,
      ),
    });
    expect(leftOut).toEqual(["Data validation of a kind Sheets doesn't have (2)"]);
    const rules = (read: Book) =>
      resource<Record<string, Record<string, unknown>[]>>(read, "DATA_VALIDATION")?.sheet1 ?? [];
    const first = rules(book);
    expect(first).toHaveLength(checks.length);
    expect(first[0]).toMatchObject({
      type: "list",
      formula1: "Yes,No",
      showDropDown: true,
      allowBlank: true,
      ranges: [range(0, 8, 0, 0), range(0, 0, 2, 2)],
    });
    expect(first[1]).toMatchObject({ formula1: "=$D$1:$D$3", showDropDown: false });
    expect(first[2]).toMatchObject({
      operator: "between",
      formula1: "1",
      formula2: "5",
      errorStyle: 2,
      error: "1 to 5",
      prompt: "A number",
    });
    expect(rules(open(writeXlsx(book as unknown as Snapshot)).book)).toEqual(
      // An unknown way to show an error is written as Excel's first.
      first,
    );
  });

  // Excel offered the choices of a list made here as ["Paid" and "Owed"].
  it("writes the choices of a list as Excel reads them", () => {
    const list = (formula1: string) =>
      validationsXml([
        { uid: "a", type: "list", formula1, formula2: "", ranges: [range(0, 0, 0, 0)] },
      ] as never);
    expect(list('["Paid","Owed"]')).toContain("<formula1>&quot;Paid,Owed&quot;</formula1>");
    expect(list("Yes,No")).toContain("<formula1>&quot;Yes,No&quot;</formula1>");
    expect(list("5")).toContain("<formula1>&quot;5&quot;</formula1>");
  });

  it("writes only checks that Excel can open", () => {
    const check = (rest: Record<string, unknown>) => ({
      uid: "x",
      ranges: [range(0, 0, 0, 0)],
      ...rest,
    });
    const rules = [
      check({ type: "checkbox", formula1: "yes", formula2: "no" }),
      check({ type: "list", formula1: "a", ranges: [] }),
      check({ type: "list", formula1: "a,".repeat(200) }),
      check({ type: "listMultiple", formula1: "a,b", errorStyle: 1 }),
      check({ type: "whole", operator: "equal", formula1: "", formula2: "=A1" }),
    ];
    const write = (list: unknown[]) =>
      partsOf(
        workbook(
          {},
          {
            resources: [
              { name: "SHEET_DATA_VALIDATION_PLUGIN", data: JSON.stringify({ s: list }) },
            ],
          },
        ),
      )["xl/worksheets/sheet1.xml"];
    expect(write(rules)).toContain(
      '<dataValidations count="2"><dataValidation type="list" showErrorMessage="1" sqref="A1"><formula1>&quot;a,b&quot;</formula1></dataValidation><dataValidation type="whole" operator="equal" sqref="A1"><formula2>A1</formula2></dataValidation></dataValidations>',
    );
    expect(write(rules.slice(0, 1))).not.toContain("dataValidation");
  });
});

describe("charts", () => {
  const cellData = {
    0: { 0: { v: "Month" }, 1: { v: "Apples" }, 2: { v: "Pears" } },
    1: { 0: { v: "Jan" }, 1: { v: 10 }, 2: { v: 20 } },
    2: { 0: { v: "Feb" }, 1: { v: 15 }, 2: { v: 12 } },
  } as never;
  const spec = (type: string, more: Partial<ChartSpec> = {}) =>
    ({
      id: type,
      sheetId: "s",
      type,
      range: "A1:C3",
      title: `My ${type}`,
      legend: true,
      series: "columns",
      ...more,
    }) as ChartSpec;
  const withCharts = (...entries: unknown[]) =>
    workbook({ cellData }, { charts: { version: 1, entries } });

  it("keeps every kind of chart in both directions", () => {
    // Charts were dropped from downloads and imports.
    const specs = [
      spec("column"),
      spec("bar", { title: "", legend: false }),
      spec("line", { series: "rows" }),
      spec("pie", { range: "A1:B3" }),
      spec("scatter", { range: "B1:C3" }),
      spec("column", { id: "bare", range: "B2:C3" }),
      spec("area"),
      spec("area", { id: "piled", stacked: true }),
      spec("combo"),
      spec("combo", { id: "across", series: "rows" }),
      spec("line", { id: "straight", trend: true }),
      spec("scatter", { id: "cloud", range: "B1:C3", trend: true }),
    ];
    const { book, leftOut } = open(writeXlsx(withCharts(...specs)));
    expect(leftOut).toEqual([]);
    expect(
      book.charts?.entries.map(({ place: _, ...chart }) => ({ ...chart, id: "", sheetId: "" })),
    ).toEqual(specs.map((chart) => ({ ...chart, id: "", sheetId: "" })));
    // Each lies beside its data, under the one before.
    expect(book.charts?.entries[1]?.place).toEqual({
      row: 18,
      column: 3,
      dx: 24,
      dy: 0,
      width: 480,
      height: 300,
    });
  });

  // These changed without a word.
  it("keeps stacked columns stacked, and says what else is drawn another way", () => {
    const stacked = spec("column", { stacked: true });
    const files = partsOf(withCharts(stacked));
    expect(Object.values(files).join("")).toContain('<c:grouping val="stacked"/>');
    const again = open(writeXlsx(withCharts(stacked)));
    expect(again.book.charts?.entries[0]?.stacked).toBe(true);
    expect(again.leftOut).toEqual([]);
    const plot = (kind: string, grouping: string) =>
      chart(`<c:${kind}><c:grouping val="${grouping}"/>${series("Data!$B$2:$B$3")}</c:${kind}>`);
    const { book, leftOut } = drawn([
      plot("barChart", "percentStacked"),
      plot("lineChart", "stacked"),
      plot("doughnutChart", ""),
    ]);
    expect(book.charts?.entries.map(({ type, stacked }) => [type, stacked])).toEqual([
      ["column", true],
      ["line", undefined],
      ["pie", undefined],
    ]);
    expect(leftOut).toEqual([
      "Charts stacked to 100% now show the amounts themselves",
      "Stacked line charts now show each line from zero",
      "Doughnut charts are now pie charts",
    ]);
  });

  it("writes areas, a line with columns, and trend lines the way Excel has them", () => {
    const xml = (...specs: ChartSpec[]) => Object.values(partsOf(withCharts(...specs))).join("");
    const area = xml(spec("area", { trend: true }));
    expect(area).toContain('<c:areaChart><c:grouping val="standard"/>');
    expect(area).toContain('<a:alpha val="30000"/>');
    expect(area).not.toContain("trendline");
    expect(xml(spec("area", { stacked: true }))).toContain('<c:grouping val="stacked"/>');
    const both = xml(spec("combo", { stacked: true }));
    expect(both).toMatch(
      /<c:barChart>.*val="clustered".*!\$B\$2:\$B\$3.*<\/c:barChart><c:lineChart>.*!\$C\$2:\$C\$3.*<\/c:lineChart><c:catAx>/,
    );
    const alone = xml(spec("combo", { range: "A1:B3" }));
    expect(alone).toContain("<c:barChart>");
    expect(alone).not.toContain("<c:lineChart>");
    // Excel refuses a file with these in any other order.
    expect(xml(spec("line", { trend: true }))).toMatch(
      /<\/c:marker><c:trendline>.*<c:trendlineType val="linear"\/>.*<\/c:trendline><c:cat>/,
    );
  });

  it("reads columns with a line, and says what it draws another way", () => {
    const labels = "Data!$A$2:$A$3";
    const apples = series("Data!$B$2:$B$3", "Data!$B$1", labels);
    const pears = series("Data!$C$2:$C$3", "Data!$C$1", labels);
    const axes = (id: number) => `<c:axId val="${id}"/>`;
    const bars = (inside: string, axis = 1, extra = "") =>
      `<c:barChart>${extra}${inside}${axes(axis)}</c:barChart>`;
    const line = (inside: string, axis = 1) => `<c:lineChart>${inside}${axes(axis)}</c:lineChart>`;
    const kinds = (...plots: string[]) => {
      const { book, leftOut } = drawn(plots.map(chart));
      return { kinds: book.charts?.entries.map(({ type }) => type), leftOut };
    };
    expect(kinds(bars(apples) + line(pears), line(pears) + bars(apples))).toEqual({
      kinds: ["combo", "combo"],
      leftOut: [],
    });
    expect(
      kinds(
        bars(apples) + line(pears, 2),
        bars(apples, 1, '<c:grouping val="percentStacked"/>') + line(pears),
      ),
    ).toEqual({
      kinds: ["combo", "combo"],
      leftOut: [
        "Charts with two scales now use one",
        "Stacked columns with a line now stand side by side",
      ],
    });
    // A line that is not last in the cells, more lines than one, or a line across bars.
    expect(
      kinds(
        bars(pears) + line(apples),
        bars("") + line(apples + pears),
        bars("") + line(apples),
        bars(apples) + line("<c:ser/>"),
        bars(apples, 1, '<c:barDir val="bar"/>') + line(pears),
        `<c:areaChart>${apples}</c:areaChart>${line(pears)}`,
      ),
    ).toEqual({ kinds: undefined, leftOut: ["Charts of a kind Sheets can't draw (6)"] });
  });

  it("reads straight trend lines, and says when it leaves others out", () => {
    const withTrend = (...trends: string[]) =>
      series("Data!$B$2:$B$3").replace("</c:ser>", `${trends.join("")}</c:ser>`);
    const trend = (type: string, more = "") =>
      `<c:trendline><c:trendlineType val="${type}"/>${more}</c:trendline>`;
    const read = (kind: string, inside: string) => {
      const { book, leftOut } = drawn([chart(`<c:${kind}>${inside}</c:${kind}>`)]);
      return [book.charts?.entries[0]?.trend, leftOut];
    };
    const lost = [undefined, ["Some charts lost their trend lines"]];
    expect(read("lineChart", withTrend(trend("linear")))).toEqual([true, []]);
    expect(read("lineChart", withTrend(trend("exp")))).toEqual(lost);
    expect(read("lineChart", withTrend(trend("linear"), trend("exp")))).toEqual(lost);
    expect(read("lineChart", withTrend(trend("linear", '<c:intercept val="0"/>')))).toEqual(lost);
    expect(read("lineChart", withTrend(trend("linear")) + series("Data!$C$2:$C$3"))).toEqual(lost);
    expect(read("areaChart", withTrend(trend("linear")))).toEqual(lost);
  });

  it("puts a placed chart where it was", () => {
    const place = { row: 4, column: 2, dx: 10, dy: 5, width: 300, height: 200 };
    expect(drawingXml([{ ...spec("column"), place }])).toContain(
      '<xdr:col>2</xdr:col><xdr:colOff>95250</xdr:colOff><xdr:row>4</xdr:row><xdr:rowOff>47625</xdr:rowOff></xdr:from><xdr:ext cx="2857500" cy="1905000"/>',
    );
  });

  it("exports only charts whose settings this reader can draw", () => {
    const source = withCharts({ ...spec("line"), trend: "curve" }, spec("column"));
    const { book } = open(writeXlsx(source));
    expect(book.charts?.entries.map((chart) => chart.type)).toEqual(["column"]);
  });

  it("leaves out a chart with nothing to draw", () => {
    const files = partsOf(
      withCharts(
        spec("column", { range: null }),
        spec("line", { range: "A1:A3" }),
        spec("scatter", { range: "A1:B3" }),
        spec("column", { id: "elsewhere", sheetId: "deleted" }),
      ),
    );
    expect(Object.keys(files).filter((name) => name.includes("chart"))).toEqual([]);
  });

  const ref = (name: string, formula: string) =>
    `<c:${name}><c:numRef><c:f>${formula}</c:f></c:numRef></c:${name}>`;
  const series = (value: string, name = "", labels = "") =>
    `<c:ser>${name && ref("tx", name)}${labels && ref("cat", labels)}${ref("val", value)}</c:ser>`;
  const chart = (plot: string) =>
    `<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><c:chart><c:plotArea>${plot}</c:plotArea></c:chart></c:chartSpace>`;
  const frame = (id: string) =>
    `<x:graphicFrame><a:graphic><a:graphicData><c:chart r:id="${id}"/></a:graphicData></a:graphic></x:graphicFrame>`;
  const Drawing = `<x:wsDr xmlns:x="x" xmlns:a="a" xmlns:c="c" xmlns:r="${REL}">`;
  const drawn = (plots: string[], anchors?: string) =>
    open({
      "xl/worksheets/data.xml": sheetXml(
        `<cols><col min="1" max="1" width="10"/></cols><sheetData><row r="1" ht="30">${text("A1", "Month")}${text("B1", "Apples")}${text("C1", "Pears")}</row><row r="2">${text("A2", "Jan")}${number("B2", 1)}${number("C2", 2)}</row><row r="3">${text("A3", "Feb")}${number("B3", 3)}${number("C3", 4)}</row></sheetData>`,
      ),
      ...sheetRels(rel("d", "drawing", "../drawings/drawing1.xml")),
      "xl/drawings/drawing1.xml": `${Drawing}${
        anchors ??
        plots.map((_, i) => `<x:twoCellAnchor>${frame(`c${i}`)}</x:twoCellAnchor>`).join("")
      }</x:wsDr>`,
      "xl/drawings/_rels/drawing1.xml.rels": relsXml(
        plots.map((_, i) => rel(`c${i}`, "chart", `../charts/chart${i}.xml`)).join(""),
      ),
      ...Object.fromEntries(plots.map((plot, i) => [`xl/charts/chart${i}.xml`, plot])),
    });

  it("measures a chart between its corners, and counts pictures", () => {
    const corner = (name: string, column: number, row: number) =>
      `<x:${name}><x:col>${column}</x:col><x:colOff>95250</x:colOff><x:row>${row}</x:row><x:rowOff>0</x:rowOff></x:${name}>`;
    const { book, leftOut } = drawn(
      [
        chart(
          `<c:barChart>${series("Data!$B$2:$B$3", "Data!$B$1", "Data!$A$2:$A$3")}</c:barChart>`,
        ),
      ],
      `<x:twoCellAnchor>${corner("from", 0, 0)}${corner("to", 5, 10)}${frame("c0")}</x:twoCellAnchor><x:twoCellAnchor>${frame("missing")}</x:twoCellAnchor><x:oneCellAnchor><x:pic/></x:oneCellAnchor>`,
    );
    expect(book.charts?.entries).toEqual([
      {
        id: "chart1",
        sheetId: "sheet1",
        type: "column",
        range: "A1:B3",
        title: "",
        legend: false,
        series: "columns",
        place: { row: 0, column: 0, dx: 10, dy: 0, width: 75 + 4 * 64, height: 40 + 9 * 20 },
      },
    ]);
    expect(leftOut).toEqual(["Pictures and shapes (1)"]);
  });

  it("plots only values in the original series, including the line in a combined chart", () => {
    const column = series("Data!$B$2:$B$3");
    const top = series("Data!$C$2");
    const bottom = series("Data!$C$3");
    const { book, leftOut } = drawn([
      chart(`<c:barChart>${column}</c:barChart><c:lineChart>${top}</c:lineChart>`),
      chart(`<c:areaChart>${column}${bottom}</c:areaChart>`),
      chart(`<c:lineChart>${series("Data!$B$2:$C$2")}${series("Data!$B$3")}</c:lineChart>`),
      // The second row is a series name in Excel, not another point.
      chart(`<c:areaChart>${series("Data!$B$3", "Data!$B$2")}</c:areaChart>`),
    ]);
    expect(book.charts).toBeUndefined();
    expect(leftOut).toEqual(["Charts of a kind Sheets can't draw (4)"]);
  });

  it("leaves out a chart it would draw wrongly, and says so", () => {
    const { book, leftOut } = drawn([
      chart(`<c:radarChart>${series("Data!$B$2:$B$3")}</c:radarChart>`),
      chart(`<c:barChart>${series("Data!$B$2:$B$3")}</c:barChart><c:lineChart/>`),
      chart(`<c:barChart>${series("Data!$B$2")}${series("Data!$C$3")}</c:barChart>`),
      chart(`<c:barChart>${series("Data!$B$2:$B$3", "Gone!$A$1")}</c:barChart>`),
      chart(`<c:barChart>${series("Gone!$B$2:$B$3")}</c:barChart>`),
      chart(`<c:barChart>${series("Data!$B$1:$B$3")}${series("Data!$A$1:$A$3")}</c:barChart>`),
      chart(`<c:barChart>${series("SUM(A1)")}</c:barChart>`),
      chart("<c:barChart/>"),
      chart(""),
      "<broken",
      "<chartSpace/>",
    ]);
    expect(book.charts).toBeUndefined();
    expect(leftOut).toEqual(["Charts of a kind Sheets can't draw (11)"]);
  });

  // One part drawn many times made more charts than a workbook holds, and then none was shown.
  it("keeps as many charts as a workbook holds, and counts the rest", () => {
    const { book, leftOut } = drawn(
      [chart(`<c:barChart>${series("Data!$B$2:$B$3")}</c:barChart>`)],
      `<x:twoCellAnchor>${frame("c0")}</x:twoCellAnchor>`.repeat(103),
    );
    expect(book.charts?.entries).toHaveLength(100);
    expect(leftOut).toEqual(["Charts beyond the first 100 (3)"]);
  });

  it("draws a chart from another sheet beside its data", () => {
    const files: Files = {
      "xl/workbook.xml": bookXml('<sheet name="Data" r:id="r1"/><sheet name="Board" r:id="r2"/>'),
      "xl/_rels/workbook.xml.rels": relsXml(
        relationship() + rel("r2", "worksheet", "worksheets/b.xml"),
      ),
      "xl/worksheets/data.xml": cellsXml(number("A1", 1) + number("B1", 2)),
      "xl/worksheets/b.xml": sheetXml("<sheetData/>"),
      "xl/worksheets/_rels/b.xml.rels": relsXml(rel("d", "drawing", "../drawings/d.xml")),
      "xl/drawings/d.xml": `${Drawing}<x:oneCellAnchor><x:ext cx="9525000" cy="95"/>${frame("c0")}</x:oneCellAnchor></x:wsDr>`,
      "xl/drawings/_rels/d.xml.rels": relsXml(rel("c0", "chart", "../charts/c.xml")),
      "xl/charts/c.xml": chart(`<c:lineChart>${series("Data!$A$1:$B$1")}</c:lineChart>`),
    };
    expect(open(files).book.charts?.entries).toEqual([
      expect.objectContaining({ sheetId: "sheet1", series: "rows", range: "A1:B1" }),
    ]);
    expect(open(files).book.charts?.entries[0]).not.toHaveProperty("place");
  });
});

describe("what is said", () => {
  it("lists what an import leaves out in plain words", () => {
    const { leftOut } = open({
      "xl/workbook.xml": bookXml('<sheet name="Data" r:id="r1"/><sheet name="Chart" r:id="c1"/>'),
      "xl/_rels/workbook.xml.rels": relsXml(
        relationship() +
          rel("c1", "chartsheet", "chartsheets/sheet1.xml") +
          rel("e1", "externalLink", "externalLinks/e1.xml") +
          rel("s", "sharedStrings", "sharedStrings.xml"),
      ),
      "xl/externalLinks/e1.xml": "<externalLink/>",
      "xl/sharedStrings.xml": `<sst xmlns="${MAIN}"><si><r><t>a </t></r><r><rPr><b/></rPr><t>b</t></r></si></sst>`,
      "xl/worksheets/data.xml": sheetXml('<sheetData/><sheetProtection sheet="1"/>'),
      ...sheetRels(
        rel("c", "comments", "../comments1.xml"),
        rel("p", "pivotTable", "../pivotTables/p.xml"),
      ),
      "xl/comments1.xml": `<comments xmlns="${MAIN}"><commentList><comment ref="A1"/><comment ref="A2"/></commentList></comments>`,
      "xl/pivotTables/p.xml": "<pivotTableDefinition/>",
    });
    expect(leftOut).toEqual([
      "Sheet protection: anyone who can edit can change every cell",
      "Pivot tables: their results stay as plain values (1)",
      "Comments (2)",
      "Chart sheets (1)",
      "Links to other workbooks: their last values are kept until the next change",
      "Bold, colours and fonts on part of a cell's text",
    ]);
  });

  it("explains a file with a password or from an old Excel", () => {
    const old = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
    expect(() => open(old)).toThrow("has a password or is in the old .xls format");
  });

  it("opens a workbook whose extra parts are damaged", () => {
    const { book } = open({
      "xl/worksheets/data.xml": cellsXml(number("A1", 1)),
      "xl/worksheets/_rels/data.xml.rels": "<broken",
    });
    expect(cellAt(book).v).toBe(1);
  });
});
