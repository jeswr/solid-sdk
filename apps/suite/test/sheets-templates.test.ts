// AUTHORED-BY Claude Opus 5.6
// @vitest-environment jsdom
import { createRequire } from "node:module";
import { BUILTIN_TEMPLATES } from "@jeswr/suite-templates";
import type { ICellData, IWorkbookData } from "@univerjs/core";
import { describe, expect, it } from "vitest";
import { datePattern, firstWeekday, templateSnapshot } from "../src/apps/sheets/lib/templates";
import { project } from "../src/apps/sheets/lib/workbook/projection";
import { readXlsx, writeXlsx } from "../src/apps/sheets/lib/xlsx";

const require = createRequire(import.meta.url);
// Beside the preset, so that every part shares one engine core (see sheets-rules-headless).
const fromPreset = createRequire(require.resolve("@univerjs/preset-sheets-core"));
const core = require("@univerjs/core") as typeof import("@univerjs/core");
const sheets = require("@univerjs/sheets") as typeof import("@univerjs/sheets");
const { FUniver } = require("@univerjs/core/facade") as typeof import("@univerjs/core/facade");
require("@univerjs/sheets/facade");
const formula = fromPreset("@univerjs/engine-formula");
fromPreset("@univerjs/engine-formula/facade");
const sheetsFormula = fromPreset("@univerjs/sheets-formula");

const ids = BUILTIN_TEMPLATES.filter(({ app }) => app === "sheets").map(({ id }) => id);
const THURSDAY = new Date(2026, 11, 24);
const book = (id: string, locale = "en-GB") =>
  templateSnapshot(id, THURSDAY, locale) as unknown as IWorkbookData;
type Cells = Record<number, Record<number, ICellData>>;
const cellsOf = (data: IWorkbookData) => data.sheets.sheet1?.cellData as unknown as Cells;
const each = (data: IWorkbookData, visit: (cell: ICellData, at: string) => void) => {
  for (const [row, cells] of Object.entries(cellsOf(data)))
    for (const [column, cell] of Object.entries(cells)) visit(cell, `${row},${column}`);
};

/** Work everything out again, as the engine does after an edit. */
async function calculated(data: IWorkbookData): Promise<IWorkbookData> {
  const univer = new core.Univer({ locale: core.LocaleType.EN_US });
  univer.registerPlugin(sheets.UniverSheetsPlugin);
  univer.registerPlugin(formula.UniverFormulaEnginePlugin);
  univer.registerPlugin(sheetsFormula.UniverSheetsFormulaPlugin);
  const api = FUniver.newAPI(univer) as unknown as {
    createWorkbook(data: IWorkbookData): { save(): IWorkbookData };
    getFormula(): { executeCalculation(): void; calculationEnd(told: () => void): unknown };
  };
  const blank = structuredClone(data);
  each(blank, (cell) => {
    if (cell.f) delete cell.v;
  });
  const workbook = api.createWorkbook(blank);
  const done = new Promise<void>((resolve) => api.getFormula().calculationEnd(resolve));
  api.getFormula().executeCalculation();
  await done;
  const saved = structuredClone(workbook.save());
  univer.dispose();
  return saved;
}

describe.each(ids)("%s", (id) => {
  it("opens with the results its formulas give", async () => {
    const data = book(id);
    const again = cellsOf(await calculated(data));
    let formulas = 0;
    each(data, (cell, at) => {
      if (!cell.f) return;
      formulas++;
      const [row, column] = at.split(",").map(Number) as [number, number];
      const value = again[row]?.[column]?.v ?? "";
      if (typeof cell.v === "number") expect(value, `${at} ${cell.f}`).toBeCloseTo(cell.v, 6);
      else expect(value, `${at} ${cell.f}`).toBe(cell.v);
    });
    expect(formulas).toBeGreaterThan(0);
  });

  it("is a plain workbook that other formats take, with its rules", async () => {
    const data = book(id);
    // Every style a cell names is there.
    each(data, (cell) => cell.s && expect(data.styles).toHaveProperty(String(cell.s)));
    expect((await project(data as never))[0]?.csv).toBeTruthy();
    const read = readXlsx(writeXlsx(data as never), { title: "Copy" }) as unknown as IWorkbookData;
    const rules = (from: IWorkbookData) =>
      (from.resources ?? []).map(({ name, data }) => [
        name,
        (Object.values(JSON.parse(data))[0] as unknown[]).length,
      ]);
    expect(Object.fromEntries(rules(read))).toEqual(Object.fromEntries(rules(data)));
  });
});

it("writes dates in the reader's order and starts their week on their day", () => {
  expect(datePattern("en-GB")).toBe("dd/mm/yyyy");
  expect(datePattern("en-US")).toBe("mm/dd/yyyy");
  expect(datePattern("de-DE")).toBe("dd.mm.yyyy");
  expect(datePattern("sv-SE")).toBe("yyyy-mm-dd");
  expect(datePattern("ja-JP")).toBe("yyyy/mm/dd");
  // Letters that a format would read as something else.
  expect(datePattern("zh-TW-u-ca-roc")).toBe("yyyy/mm/dd");
  expect(datePattern("ar-EG")).toMatch(/^(dd.*mm.*yyyy|yyyy-mm-dd)$/);
  expect(firstWeekday("en-GB")).toBe(1);
  expect(firstWeekday("en-US")).toBe(0);
  const days = (locale: string) =>
    Object.values(cellsOf(book("sheets-weekly-schedule", locale))[4] ?? {}).map(({ v }) => v);
  expect(days("en-GB").slice(0, 3)).toEqual(["Time", "Monday", "Tuesday"]);
  expect(days("en-US").slice(0, 3)).toEqual(["Time", "Sunday", "Monday"]);
  // 21 December 2026 is the Monday of that week.
  expect(cellsOf(book("sheets-weekly-schedule"))[2]?.[1]?.v).toBe(46377);
  expect(cellsOf(book("sheets-invoice"))[3]?.[3]).toMatchObject({ v: 46380, s: "date" });
  expect(() => templateSnapshot("sheets-unknown")).toThrow("Unknown spreadsheet template");
});
