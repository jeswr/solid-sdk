// AUTHORED-BY Claude Opus 5.6
import type { ICellData, IWorkbookData, Workbook } from "@univerjs/core";
import { afterEach, expect, it, vi } from "vitest";

const headless = await vi.hoisted(async () => {
  const { createRequire } = await import("node:module");
  const require = createRequire(import.meta.url);
  // One copy of the engine for its plugins and the app, as in sheets-rules-headless.test.ts.
  const fromPreset = createRequire(require.resolve("@univerjs/preset-sheets-core"));
  return {
    core: require("@univerjs/core") as typeof import("@univerjs/core"),
    sheets: require("@univerjs/sheets") as typeof import("@univerjs/sheets"),
    formula: fromPreset("@univerjs/engine-formula"),
    validation: fromPreset("@univerjs/data-validation"),
    sheetsValidation: fromPreset("@univerjs/sheets-data-validation"),
    formatting: fromPreset("@univerjs/sheets-conditional-formatting"),
  };
});
vi.mock("@univerjs/core", () => headless.core);
vi.mock("@univerjs/preset-sheets-core", () => ({
  FormulaDataModel: headless.formula.FormulaDataModel,
}));
vi.mock("@univerjs/preset-sheets-data-validation", () => ({
  SheetDataValidationModel: headless.sheetsValidation.SheetDataValidationModel,
}));
vi.mock("@univerjs/preset-sheets-conditional-formatting", () => ({
  iconMap: headless.formatting.iconMap,
}));

import { printBook } from "../e2e/sheets/print-book";
import { shownSheet } from "../src/apps/sheets/lib/engine/shown";

const hex = (digits: string) => `#${digits}`;
const open: { dispose(): void }[] = [];
afterEach(() => {
  for (const univer of open.splice(0)) univer.dispose();
});

function mount(change: (book: IWorkbookData) => void = () => undefined) {
  const { core, sheets, formula, validation, sheetsValidation } = headless;
  const univer = new core.Univer();
  open.push(univer);
  univer.registerPlugin(sheets.UniverSheetsPlugin);
  univer.registerPlugin(formula.UniverFormulaEnginePlugin);
  univer.registerPlugin(validation.UniverDataValidationPlugin);
  univer.registerPlugin(sheetsValidation.UniverSheetsDataValidationPlugin);
  const book = printBook() as unknown as IWorkbookData;
  change(book);
  const workbook = univer.createUnit<IWorkbookData, Workbook>(
    core.UniverInstanceType.UNIVER_SHEET,
    book,
  );
  const injector = univer.__getInjector();
  return { workbook, injector, shown: (id: string) => shownSheet(workbook, injector, id) };
}
const one = (book: IWorkbookData) =>
  book.sheets.one as NonNullable<IWorkbookData["sheets"][string]>;

it("gives sizes, frozen cells and what is used, without hidden rows and columns", () => {
  const { shown } = mount((book) => {
    one(book).freeze = { startRow: 1, startColumn: 2, ySplit: 1, xSplit: 1 };
  });
  const sheet = shown("one");
  expect(sheet).toMatchObject({
    id: "one",
    name: "Costs",
    frozenRows: { start: 0, end: 1 },
    frozenColumns: { start: 1, end: 2 },
    gridlines: true,
    used: { row: 12, column: 4 },
  });
  expect(sheet?.rows).toHaveLength(200);
  expect(sheet?.rows[0]).toBe(40);
  // Row 8 and column E are hidden.
  expect(sheet?.rows[7]).toBe(sheet?.rows[6]);
  expect(sheet?.columns[4]).toBe(sheet?.columns[3]);
  expect(sheet?.merges).toHaveLength(2);
  expect(sheet?.lastText.get(3)).toBe(0);
  // The last cell of these rows is a number, which never runs over others.
  expect(sheet?.lastText.has(2)).toBe(false);
  expect(shown("nowhere")).toBeUndefined();
  const empty = shown("empty");
  expect(empty).not.toHaveProperty("used");
  expect(empty).not.toHaveProperty("frozenRows");
});

it("counts a cell with only a fill, a border or a spilled value as used", () => {
  const styled = (style: ICellData["s"]) =>
    mount((book) => {
      book.styles.wide = { bg: { rgb: hex("ff0000") } };
      book.styles.bold = { bl: 1 };
      const cells = one(book).cellData as Record<number, Record<number, ICellData>>;
      cells[30] = { 9: { s: style }, 10: { s: style } };
    }).shown("one")?.used;
  expect(styled("wide")).toEqual({ row: 30, column: 10 });
  expect(styled({ bd: { t: { s: 1, cl: { rgb: hex("000000") } } } })).toEqual({
    row: 30,
    column: 10,
  });
  expect(styled({ bd: { t: { s: 0, cl: { rgb: hex("000000") } } } })).toEqual({
    row: 12,
    column: 4,
  });
  expect(styled("bold")).toEqual({ row: 12, column: 4 });

  const { shown, injector } = mount();
  vi.spyOn(
    injector.get(headless.formula.FormulaDataModel) as { getArrayFormulaRange(): unknown },
    "getArrayFormulaRange",
  ).mockReturnValue({
    "print-book": {
      one: {
        2: { 5: { startRow: 2, endRow: 40, startColumn: 5, endColumn: 7 }, 6: null },
        3: null,
      },
    },
  });
  expect(shown("one")?.used).toEqual({ row: 40, column: 7 });
});

it("reads a cell with its composed style, its link and its rich text", () => {
  const { shown } = mount((book) => {
    one(book).gridlinesColor = "";
    one(book).showGridlines = 0;
  });
  const sheet = shown("one");
  expect(sheet?.gridlines).toBe(false);
  expect(sheet?.cell(0, 0)).toMatchObject({
    data: { v: "Costs for the year" },
    style: { bl: 1, ff: "Georgia", fs: 14 },
  });
  expect(sheet?.cell(10, 0)?.data.p?.body?.dataStream).toBe("See the guide\r\n");
  expect(sheet?.cell(100, 10)).toBeUndefined();
});

it("shows a cell that has only its row's look", () => {
  const { shown } = mount((book) => {
    (one(book).rowData as Record<number, object>)[50] = { s: { bg: { rgb: hex("00ff00") } } };
  });
  expect(shown("one")?.cell(50, 3)).toEqual({ data: {}, style: { bg: { rgb: hex("00ff00") } } });
});

it("draws checkboxes that hold one of their two values, and leaves out the value", () => {
  const { shown } = mount((book) => {
    const cells = one(book).cellData as Record<number, Record<number, ICellData>>;
    (cells[9] as Record<number, ICellData>)[3] = { v: "Maybe" };
  });
  const sheet = shown("one");
  expect(sheet?.cell(8, 3)).toMatchObject({ checkbox: true, hideValue: true });
  expect(sheet?.cell(9, 3)).not.toHaveProperty("checkbox");
  // One on a cell that nobody has ticked or cleared yet.
  const { workbook, shown: fresh } = mount((book) => {
    delete (one(book).cellData as Record<number, Record<number, ICellData>>)[8]?.[3];
  });
  Object.assign(workbook.getSheetBySheetId("one") ?? {}, { getCell: () => ({}) });
  expect(fresh("one")?.cell(8, 3)).toMatchObject({ checkbox: false });
  expect(mount().shown("one")?.cell(9, 3)).toMatchObject({ checkbox: false });
});

it("puts a colour behind a value chosen from a list, unless the list is plain", () => {
  const listed = (rule: object, v: string | null = "Ready") => {
    const { shown } = mount((book) => {
      const cells = one(book).cellData as Record<number, Record<number, ICellData>>;
      (cells[10] as Record<number, ICellData>)[1] = v === null ? { s: "head" } : { v };
      const resource = book.resources?.[1] as { data: string };
      resource.data = JSON.stringify({
        one: [
          {
            uid: "state",
            type: "list",
            ranges: [{ startRow: 10, endRow: 10, startColumn: 1, endColumn: 1 }],
            formula1: "Ready,Waiting",
            ...rule,
          },
        ],
      });
    });
    const { chip, blocks } = shown("one")?.cell(10, 1) ?? {};
    return { chip, blocks };
  };
  expect(listed({})).toEqual({ chip: "var(--surface-2)", blocks: true });
  expect(listed({ formula2: `${hex("00ff00")},${hex("ff0000")}` })).toEqual({
    chip: hex("00ff00"),
    blocks: true,
  });
  // The rule can hold any text, and only colours are drawn as colours.
  for (const formula2 of ["url(https://example.org/p.png)", "red;x", "var(--ink)"])
    expect(listed({ formula2 }).chip).toBe("var(--surface-2)");
  const blue = `${"rgb"}(1 2 3)`;
  expect(listed({ formula2: blue }).chip).toBe(blue);
  expect(listed({ renderMode: 0 })).toEqual({ chip: undefined, blocks: true });
  expect(listed({ renderMode: 1 })).toEqual({ chip: undefined, blocks: true });
  expect(listed({}, "none")).toEqual({ chip: "var(--surface-2)", blocks: true });
  expect(listed({}, null)).toEqual({ chip: undefined, blocks: true });
  expect(listed({}, "")).toEqual({ chip: undefined, blocks: true });
  expect(listed({ type: "whole" })).toEqual({ chip: undefined, blocks: undefined });
});

it("passes on what a conditional format and a link add to a cell", () => {
  const { workbook, shown } = mount();
  const sheet = workbook.getSheetBySheetId("one");
  const bar = { color: hex("00ff00"), value: 40, startPoint: 0, isGradient: false };
  const dressed = (cell: object) => {
    Object.assign(sheet ?? {}, { getCell: () => cell });
    return shown("one")?.cell(20, 5);
  };
  expect(dressed({ v: 40, t: 2, dataBar: bar })).toMatchObject({ data: { v: 40, t: 2 }, bar });
  expect(dressed({ v: 40, dataBar: bar, fontRenderExtension: { isSkip: true } })).toMatchObject({
    bar,
    hideValue: true,
  });
  expect(dressed({ v: 1, iconSet: { iconType: "3Arrows", iconId: "0" } })?.icon).toMatch(/^data:/);
  expect(dressed({ v: 1, iconSet: { iconType: "nothing", iconId: "0" } })).not.toHaveProperty(
    "icon",
  );
  expect(dressed({ v: "x", linkUrl: "https://example.org", coverable: false })).toMatchObject({
    data: { linkUrl: "https://example.org" },
    blocks: true,
  });
});
