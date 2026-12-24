// AUTHORED-BY Claude Opus 5.6
import type { IWorkbookData } from "@univerjs/core";
import { strFromU8, unzipSync } from "fflate";
import { beforeEach, expect, it, vi } from "vitest";
import type { Snapshot } from "../src/apps/sheets/lib/model/snapshot";
import { writePivot } from "../src/apps/sheets/lib/pivot/formula";
import { readXlsx, writeXlsx } from "../src/apps/sheets/lib/xlsx";
import { fromExcelFormula, toExcelFormula } from "../src/apps/sheets/lib/xlsx/common";
import "./drive-ui-dom";

beforeEach(() => vi.stubGlobal("DOMParser", window.DOMParser));

const book = (cellData: object, more: object = {}) =>
  ({
    id: "b",
    name: "Book",
    sheetOrder: ["s"],
    styles: {},
    sheets: { s: { id: "s", name: "Data", rowCount: 9, columnCount: 9, cellData } },
    ...more,
  }) as unknown as Snapshot;
const partsOf = (file: Uint8Array) =>
  Object.fromEntries(
    Object.entries(unzipSync(file)).map(([name, data]) => [name, strFromU8(data)]),
  );
const reread = (file: Uint8Array) => readXlsx(file, { title: "x" }) as unknown as IWorkbookData;
const rules = (list: object[]) => ({
  resources: [{ name: "SHEET_DATA_VALIDATION_PLUGIN", data: JSON.stringify({ s: list }) }],
});
const rulesIn = (workbook: IWorkbookData) => {
  const found = workbook.resources?.find(({ name }) => name === "SHEET_DATA_VALIDATION_PLUGIN");
  const data = found?.data ?? "{}";
  return Object.values(JSON.parse(data) as Record<string, object[]>).flat();
};
const ranges = [{ startRow: 1, endRow: 3, startColumn: 0, endColumn: 0 }];

it("writes a formula that fills cells as Excel's own growing formulas, with its results", () => {
  const filled = book(
    {
      0: { 0: { f: "=UNIQUE(C1:C9)", v: "a", t: 1 } },
      1: { 0: { v: "b", t: 1 } },
      2: { 0: { f: "=A1", v: "a", t: 1 } },
    },
    { filledRanges: { s: [{ startRow: 0, endRow: 1, startColumn: 0, endColumn: 0 }] } },
  );
  const parts = partsOf(writeXlsx(filled));
  expect(parts["xl/worksheets/sheet1.xml"]).toContain(
    '<c r="A1" s="0" t="str" cm="1"><f t="array" ref="A1:A2">_xlfn.UNIQUE(C1:C9)</f><v>a</v></c>',
  );
  expect(parts["xl/worksheets/sheet1.xml"]).toContain('<c r="A3" s="0" t="str"><f>A1</f>');
  expect(parts["xl/metadata.xml"]).toContain("dynamicArrayProperties");
  expect(parts["xl/_rels/workbook.xml.rels"]).toContain('Target="metadata.xml"');
  expect(parts["[Content_Types].xml"]).toContain('PartName="/xl/metadata.xml"');
  // Read back, the formula fills its cells again: their old results would be in its way.
  const cells = reread(writeXlsx(filled)).sheets.sheet1?.cellData;
  expect(cells?.[0]?.[0]?.f).toBe("=UNIQUE(C1:C9)");
  expect(cells?.[1]?.[0]?.v).toBeUndefined();
  // Nothing is added to a workbook without such formulas.
  expect(partsOf(writeXlsx(book({ 0: { 0: { v: 1 } } })))["xl/metadata.xml"]).toBeUndefined();
});

it("writes a pivot table's function names and LAMBDA the way Excel stores them", () => {
  const formula = writePivot({
    source: { sheet: "Data", startRow: 0, endRow: 8, startColumn: 0, endColumn: 2 },
    header: true,
    rows: [{ column: 0 }],
    columns: [],
    values: [
      { column: 2, summary: "sum" },
      { column: 1, summary: "distinct" },
    ],
    filters: [],
    totals: "grand",
    rowOrder: { by: "label", descending: false },
    columnOrder: { by: "label", descending: false },
  });
  const stored = toExcelFormula(formula);
  expect(stored).toContain(
    "_xlfn.HSTACK(_xleta.SUM,_xlfn.LAMBDA(_xlpm.x,IFERROR(ROWS(_xlfn.UNIQUE(_xlfn.TOCOL(_xlpm.x,1))),0)))",
  );
  expect(stored).toMatch(/^_xlfn\.PIVOTBY\(/);
  expect(`=${fromExcelFormula(stored)}`).toBe(formula);
  // Calls, names and text that look alike stay.
  expect(toExcelFormula('=IF(A1,SUM(x,1),"(SUM,")')).toBe('IF(A1,SUM(x,1),"(SUM,")');
});

it("keeps drop-downs and tick boxes in a download", () => {
  const file = writeXlsx(
    book(
      {},
      rules([
        { uid: "a", type: "checkbox", ranges },
        {
          uid: "b",
          type: "list",
          ranges,
          formula1: '["To do","Done"]',
          formula2: "#c8ecd6,#fbe9b0",
        },
        { uid: "c", type: "list", ranges, formula1: '["one, two"]' },
        { uid: "d", type: "list", ranges, formula1: "[broken" },
      ]),
    ),
  );
  const sheet = partsOf(file)["xl/worksheets/sheet1.xml"];
  expect(sheet).toContain('<dataValidations count="3">');
  expect(sheet).toContain("<formula1>&quot;To do,Done&quot;</formula1></dataValidation>");
  expect(sheet).not.toContain("formula2");
  expect(rulesIn(reread(file))).toMatchObject([
    { type: "checkbox", ranges },
    { type: "list", formula1: "To do,Done" },
    { type: "list", formula1: "[broken" },
  ]);
});

it("keeps named ranges and the formulas that use them", () => {
  const names = {
    n: {
      id: "n",
      name: "costs",
      formulaOrRefString: "'Data'!$C$1:$C$9",
      localSheetId: "AllDefaultWorkbook",
    },
  };
  const back = reread(
    writeXlsx(
      book(
        { 0: { 0: { f: "=SUM(costs)", v: 3, t: 2 } } },
        { resources: [{ name: "SHEET_DEFINED_NAME_PLUGIN", data: JSON.stringify(names) }] },
      ),
    ),
  );
  expect(back.sheets.sheet1?.cellData?.[0]?.[0]?.f).toBe("=SUM(costs)");
  const kept = back.resources?.find(({ name }) => name === "SHEET_DEFINED_NAME_PLUGIN")?.data;
  expect(Object.values(JSON.parse(kept as string))).toMatchObject([
    { name: "costs", formulaOrRefString: "'Data'!$C$1:$C$9" },
  ]);
});
