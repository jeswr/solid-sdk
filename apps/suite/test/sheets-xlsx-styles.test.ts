// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Claude Opus 5.5
import type { ICellData, IStyleData, IWorkbookData } from "@univerjs/core";
import { strFromU8, unzipSync } from "fflate";
import { beforeEach, expect, it, vi } from "vitest";
import type { Snapshot } from "../src/apps/sheets/lib/model/snapshot";
import { readXlsx, writeXlsx } from "../src/apps/sheets/lib/xlsx";
import { LIMITS, MAIN } from "../src/apps/sheets/lib/xlsx/common";
import "./drive-ui-dom";
import { cellsXml, fixture } from "./sheets-xlsx-fixtures";

/** Engine colour values in tests; these are file-format colours, not UI tokens. */
const hex = (digits: string) => `#${digits}`;
/** A CSS colour function as text, e.g. `css("rgb", "255, 0, 0")`. */
const css = (name: string, args: string) => `${name}(${args})`;

beforeEach(() => vi.stubGlobal("DOMParser", window.DOMParser));

const read = (data: Uint8Array) => readXlsx(data, { title: "Styles" }) as unknown as IWorkbookData;
const row = (book: IWorkbookData, r = 0) =>
  book.sheets.sheet1?.cellData?.[r] as Record<number, ICellData>;

function workbook(cells: Record<number, ICellData>, styles: IWorkbookData["styles"] = {}) {
  return {
    id: "styles",
    name: "Styles",
    appVersion: "1.2.0",
    locale: "enUS",
    styles,
    sheetOrder: ["s"],
    sheets: { s: { id: "s", name: "Styled", cellData: { 0: cells } } },
  } as unknown as Snapshot;
}

it("round trips bold, italic, underline, colours, fills and borders through styles.xml", () => {
  const thin = { s: 1, cl: { rgb: hex("000000") } };
  const looks: IStyleData[] = [
    { bl: 1 },
    { it: 1 },
    { ul: { s: 1 } },
    { cl: { rgb: hex("ff0000") } },
    { bg: { rgb: hex("ffeb9c") } },
    { bd: { t: thin, r: thin, b: thin, l: thin } },
    { bd: { b: { s: 13, cl: { rgb: hex("4472c4") } } } },
    { bd: { l: { s: 7, cl: { rgb: hex("00ff00") } }, t: { s: 4, cl: { rgb: hex("123456") } } } },
    {
      n: { pattern: "0.00" },
      bl: 1,
      it: 1,
      ul: { s: 1 },
      cl: { rgb: hex("ffffff") },
      bg: { rgb: hex("1f4e78") },
      bd: { r: { s: 8, cl: { rgb: hex("abcdef") } } },
    },
  ];
  const cells: Record<number, ICellData> = Object.fromEntries(
    looks.map((s, c) => [c, { v: c, t: 2, s }]),
  );
  // An empty cell keeps its formatting, and a registered style id resolves.
  cells[looks.length] = { s: "shared" };
  const bytes = writeXlsx(workbook(cells, { shared: { bl: 1, bg: { rgb: hex("ffeb9c") } } }));
  const imported = row(read(bytes));
  looks.forEach((s, c) => {
    expect(imported[c]).toEqual({ v: c, t: 2, s });
  });
  expect(imported[looks.length]).toEqual({ s: { bl: 1, bg: { rgb: hex("ffeb9c") } } });
  // A second pass writes the same styles, so nothing drifts.
  const again = writeXlsx(read(bytes) as unknown as Snapshot);
  expect(strFromU8(unzipSync(again)["xl/styles.xml"] as Uint8Array)).toBe(
    strFromU8(unzipSync(bytes)["xl/styles.xml"] as Uint8Array),
  );
});

it("writes each distinct font, fill, border and format once, in schema order", () => {
  const bold = { bl: 1 } as IStyleData;
  const bytes = writeXlsx(
    workbook({
      0: { v: 1, s: bold },
      1: { v: 2, s: bold },
      2: { v: 3, s: { bl: 1 } },
      3: { v: 4, s: { bl: 1, bg: { rgb: hex("FF0") } } },
      4: {
        v: 5,
        s: { bg: { rgb: css("rgb", "255, 255, 0") }, cl: { rgb: css("rgba", "0,0,255,0.5") } },
      },
      5: { v: 6, s: { bd: { t: { s: 1, cl: { rgb: "" } } } } },
      6: { v: 7 },
    }),
  );
  const files = unzipSync(bytes);
  const styles = strFromU8(files["xl/styles.xml"] as Uint8Array);
  expect(styles).toContain(
    '<fonts count="3"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font><font><sz val="11"/><color rgb="FF0000FF"/><name val="Calibri"/></font></fonts>',
  );
  expect(styles).toContain(
    '<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFFFFF00"/><bgColor indexed="64"/></patternFill></fill></fills>',
  );
  expect(styles).toContain(
    '<borders count="2"><border/><border><left/><right/><top style="thin"><color rgb="FF000000"/></top><bottom/><diagonal/></border></borders>',
  );
  expect(styles).toContain(
    '<cellXfs count="5"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/><xf numFmtId="0" fontId="2" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/><xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1"/></cellXfs>',
  );
  const sheet = strFromU8(files["xl/worksheets/sheet1.xml"] as Uint8Array);
  expect([...sheet.matchAll(/ s="(\d+)"/g)].map((match) => match[1])).toEqual([
    "1",
    "1",
    "1",
    "2",
    "3",
    "4",
    "0",
  ]);
  expect(
    new DOMParser().parseFromString(styles, "application/xml").getElementsByTagName("parsererror"),
  ).toHaveLength(0);
});

it("leaves out styling the engine stores in forms Excel can't take", () => {
  const bytes = writeXlsx(
    workbook({
      0: { v: 1, s: { cl: { rgb: "red" }, bg: { rgb: css("rgb", "300,0,0") } } },
      1: { v: 2, s: { bl: 0, it: 0, ul: { s: 0 }, cl: { rgb: null }, bg: {} } },
      2: { v: 3, s: { bd: { t: { s: 0, cl: { rgb: hex("000000") } }, b: null } } },
      3: {
        v: 4,
        s: { bd: { t: { s: 99 as never, cl: {} } }, cl: { rgb: 7 as unknown as string } },
      },
      4: { v: 5, s: null },
      5: { v: 6, s: "missing" },
      6: { v: 7, s: 5 as unknown as string },
    }),
  );
  const files = unzipSync(bytes);
  expect(strFromU8(files["xl/styles.xml"] as Uint8Array)).toContain('<cellXfs count="1">');
  expect(strFromU8(files["xl/worksheets/sheet1.xml"] as Uint8Array)).not.toMatch(/ s="[1-9]/);
  expect(row(read(bytes))[0]).toEqual({ v: 1, t: 2 });
});

/** A styles part in the shape Excel writes: theme and indexed colours, dxfs, extLst. */
const EXCEL_STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="${MAIN}" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" mc:Ignorable="x14ac x16r2" xmlns:x14ac="http://schemas.microsoft.com/office/spreadsheetml/2009/9/ac" xmlns:x16r2="http://schemas.microsoft.com/office/spreadsheetml/2015/02/main">
<numFmts count="1"><numFmt numFmtId="164" formatCode="0.0"/></numFmts>
<fonts count="8" x14ac:knownFonts="1">
<font><sz val="11"/><color theme="1"/><name val="Calibri"/><family val="2"/><scheme val="minor"/></font>
<font><b/><sz val="11"/><color theme="1"/><name val="Calibri"/><family val="2"/><scheme val="minor"/></font>
<font><i/><u val="double"/><sz val="11"/><color rgb="FFFF0000"/><name val="Calibri"/></font>
<font><b val="0"/><i val="false"/><u val="none"/><sz val="11"/><color indexed="10"/><name val="Calibri"/></font>
<font><b val="1"/><sz val="11"/><color theme="4" tint="-0.249977111117893"/><name val="Calibri"/></font>
<font><sz val="11"/><color theme="0"/><name val="Calibri"/></font>
<font><sz val="11"/><color indexed="64"/><name val="Calibri"/></font>
<font><sz val="11"/><color auto="1"/><name val="Calibri"/></font>
</fonts>
<fills count="9">
<fill><patternFill patternType="none"/></fill>
<fill><patternFill patternType="gray125"/></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FFFFFF00"/><bgColor indexed="64"/></patternFill></fill>
<fill><patternFill patternType="solid"><fgColor theme="9" tint="0.59999389629810485"/><bgColor indexed="64"/></patternFill></fill>
<fill><patternFill patternType="solid"><fgColor indexed="22"/><bgColor indexed="64"/></patternFill></fill>
<fill><patternFill patternType="lightGray"><fgColor rgb="FF00FF00"/></patternFill></fill>
<fill><gradientFill degree="90"><stop position="0"><color theme="0"/></stop><stop position="1"><color theme="4"/></stop></gradientFill></fill>
<fill><patternFill patternType="solid"><fgColor theme="99"/></patternFill></fill>
<fill><patternFill patternType="solid"><fgColor rgb="not-a-colour" tint="oops"/></patternFill></fill>
</fills>
<borders count="4">
<border><left/><right/><top/><bottom/><diagonal/></border>
<border><left style="thin"><color indexed="64"/></left><right style="thin"><color auto="1"/></right><top style="medium"><color rgb="FF0000FF"/></top><bottom style="double"><color theme="5"/></bottom><diagonal/></border>
<border diagonalUp="1"><left style="none"/><right style="futureStyle"/><top/><bottom style="thick"/><diagonal style="thin"><color auto="1"/></diagonal></border>
<border><start style="thin"/><end style="thin"/></border>
</borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="12">
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
<xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1"/>
<xf numFmtId="164" fontId="2" fillId="3" borderId="2" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" wrapText="1"/></xf>
<xf numFmtId="0" fontId="3" fillId="4" borderId="0" xfId="0"/>
<xf numFmtId="0" fontId="4" fillId="5" borderId="3" xfId="0"/>
<xf numFmtId="0" fontId="5" fillId="6" borderId="0" xfId="0"/>
<xf numFmtId="0" fontId="6" fillId="7" borderId="0" xfId="0"/>
<xf numFmtId="0" fontId="7" fillId="8" borderId="0" xfId="0"/>
<xf numFmtId="0" fontId="99" fillId="99" borderId="99" xfId="0"/>
<xf numFmtId="0" fontId="-1" fillId="1.5" borderId="x" xfId="0"/>
<xf numFmtId="2"/>
<xf numFmtId="0" fontId="1" fillId="1" borderId="0" xfId="0"/>
</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
<dxfs count="1"><dxf><font><b/><color rgb="FF9C0006"/></font><fill><patternFill><bgColor rgb="FFFFC7CE"/></patternFill></fill></dxf></dxfs>
<tableStyles count="0" defaultTableStyle="TableStyleMedium2" defaultPivotStyle="PivotStyleLight16"/>
<colors><indexedColors><rgbColor rgb="00123456"/></indexedColors></colors>
<extLst><ext uri="{EB79DEF2-80B8-43e5-95BD-54CBDDF9020C}"/></extLst>
</styleSheet>`;

it("reads a styles part written by Excel, degrading theme and indexed colours", () => {
  const cells = Array.from({ length: 13 }, (_, i) => `<c s="${i}"><v>${i}</v></c>`).join("");
  const imported = row(
    read(fixture({ "xl/styles.xml": EXCEL_STYLES, "xl/worksheets/data.xml": cellsXml(cells) })),
  );
  const styles = Array.from({ length: 13 }, (_, i) => imported[i]?.s);
  expect(styles).toEqual([
    undefined,
    {
      bl: 1,
      bg: { rgb: hex("ffff00") },
      bd: {
        l: { s: 1, cl: { rgb: hex("000000") } },
        r: { s: 1, cl: { rgb: hex("000000") } },
        t: { s: 8, cl: { rgb: hex("0000ff") } },
        b: { s: 7, cl: { rgb: hex("ed7d31") } },
      },
    },
    {
      n: { pattern: "0.0" },
      it: 1,
      ul: { s: 1 },
      cl: { rgb: hex("ff0000") },
      // Accent 6 lightened by 60%.
      bg: { rgb: hex("c6deb5") },
      bd: { b: { s: 13, cl: { rgb: hex("000000") } } },
      ht: 2,
      tb: 3,
    },
    { cl: { rgb: hex("ff0000") }, bg: { rgb: hex("c0c0c0") } },
    // Accent 1 darkened by 25%; pattern fills and logical start/end borders are dropped.
    { bl: 1, cl: { rgb: hex("335693") } },
    { cl: { rgb: hex("ffffff") } },
    undefined,
    undefined,
    undefined,
    undefined,
    { n: { pattern: "0.00" } },
    { bl: 1 },
    undefined,
  ]);
});

it("gives every cell its own style object and counts styles against the text limit", () => {
  const files = {
    "xl/styles.xml": EXCEL_STYLES,
    "xl/worksheets/data.xml": cellsXml('<c s="1"><v>1</v></c><c s="1"><v>2</v></c>'),
  };
  const cells = row(read(fixture(files)));
  expect(cells[0]?.s).toEqual(cells[1]?.s);
  expect(cells[0]?.s).not.toBe(cells[1]?.s);
  const [first, second] = [cells[0]?.s as IStyleData, cells[1]?.s as IStyleData];
  expect(first.bd?.l).toEqual(second.bd?.l);
  expect(first.bd?.l).not.toBe(second.bd?.l);
  const { text } = LIMITS;
  LIMITS.text = 100;
  try {
    expect(() => read(fixture(files))).toThrow("text exceeds");
  } finally {
    LIMITS.text = text;
  }
});

it("never expands entities or accepts a DOCTYPE in a styles part", () => {
  expect(() =>
    read(
      fixture({
        "xl/styles.xml": `<!DOCTYPE s [<!ENTITY c "FFFF0000">]><styleSheet xmlns="${MAIN}"><fonts><font><color rgb="&c;"/></font></fonts></styleSheet>`,
      }),
    ),
  ).toThrow("DOCTYPE");
});
