// AUTHORED-BY Claude Opus 5.6
import { afterEach, describe, expect, it, vi } from "vitest";

const headless = await vi.hoisted(async () => {
  const { createRequire } = await import("node:module");
  const require = createRequire(import.meta.url);
  const fromPreset = createRequire(require.resolve("@univerjs/preset-sheets-core"));
  const core = require("@univerjs/core") as typeof import("@univerjs/core");
  const sheets = require("@univerjs/sheets") as typeof import("@univerjs/sheets");
  const { FUniver } = require("@univerjs/core/facade") as typeof import("@univerjs/core/facade");
  require("@univerjs/sheets/facade");
  const formula = fromPreset("@univerjs/engine-formula");
  fromPreset("@univerjs/engine-formula/facade");
  const numberFormats = fromPreset("@univerjs/sheets-numfmt");
  const sheetsFormula = fromPreset("@univerjs/sheets-formula");
  fromPreset("@univerjs/sheets-formula/facade");
  const current: { univer?: import("@univerjs/core").Univer } = {};
  /** The real formula engine, set up with the functions the app gives its preset. */
  const create = (functions: unknown) => {
    const univer = new core.Univer({
      locale: core.LocaleType.EN_US,
      locales: { [core.LocaleType.EN_US]: {} },
    });
    univer.registerPlugin(sheets.UniverSheetsPlugin);
    univer.registerPlugin(formula.UniverFormulaEnginePlugin, { function: functions });
    univer.registerPlugin(sheetsFormula.UniverSheetsFormulaPlugin);
    univer.registerPlugin(numberFormats.UniverSheetsNumfmtPlugin);
    univer.__getInjector().add(["typed-style", { useValue: { getDefaultStyle: () => ({}) } }]);
    current.univer = univer;
    return { univer, univerAPI: FUniver.newAPI(univer) };
  };
  return { core, sheets, formula, sheetsFormula, create, current };
});
vi.mock("@univerjs/core", () => headless.core);
vi.mock("@univerjs/sheets", () => headless.sheets);
vi.mock("@univerjs/presets", () => ({
  defaultTheme: { gray: {} },
  CommandType: headless.core.CommandType,
  LocaleType: headless.core.LocaleType,
  mergeLocales: headless.core.mergeLocales,
  createUniver: ({ presets }: { presets: { formula?: { function: unknown } }[] }) =>
    headless.create(presets[0]?.formula?.function),
}));
vi.mock("@univerjs/preset-sheets-core", () => ({
  UniverSheetsCorePreset: (config: object) => config,
  SetDocInputStyleCommand: {
    handler: (accessor: { get(token: string): unknown }) => accessor.get("typed-style"),
  },
  ILayoutService: "layout",
  IShortcutService: "shortcuts",
  IEditorService: "editors",
  BaseFunction: headless.formula.BaseFunction,
  FormulaDataModel: headless.formula.FormulaDataModel,
  NumberValueObject: headless.formula.NumberValueObject,
  functionDate: headless.formula.functionDate,
  IDescriptionService: headless.formula.IDescriptionService,
}));
vi.mock("@univerjs/preset-sheets-data-validation", () => ({
  UniverSheetsDataValidationPreset: () => ({}),
}));
vi.mock("@univerjs/preset-sheets-conditional-formatting", () => ({
  UniverSheetsConditionalFormattingPreset: () => ({}),
}));
vi.mock("@univerjs/preset-sheets-sort", () => ({
  UniverSheetsSortPreset: () => ({}),
  SortRangeCommand: { id: "sheet.command.sort-range" },
  SortType: { ASC: "asc", DESC: "desc" },
}));
vi.mock("@univerjs/preset-sheets-filter", () => ({
  UniverSheetsFilterPreset: () => ({}),
  SHEET_FILTER_SNAPSHOT_ID: "SHEET_FILTER_PLUGIN",
  FILTER_MUTATIONS: new Set(),
}));
vi.mock("@univerjs/preset-sheets-find-replace", () => ({
  UniverSheetsFindReplacePreset: () => ({}),
  OpenReplaceDialogOperation: { id: "ui.operation.open-replace-dialog" },
}));
vi.mock("@univerjs/preset-sheets-hyper-link", () => ({
  UniverSheetsHyperLinkPreset: () => ({}),
  InsertHyperLinkOperation: { id: "insert" },
  OpenHyperLinkEditPanelOperation: { id: "open" },
}));
vi.mock("@univerjs/preset-sheets-sort/locales/en-US", () => ({ default: {} }));
vi.mock("@univerjs/preset-sheets-filter/locales/en-US", () => ({ default: {} }));
vi.mock("@univerjs/preset-sheets-find-replace/locales/en-US", () => ({ default: {} }));
vi.mock("@univerjs/preset-sheets-hyper-link/locales/en-US", () => ({ default: {} }));
vi.mock("@univerjs/preset-sheets-core/locales/en-US", () => ({ default: {} }));
vi.mock("@univerjs/preset-sheets-data-validation/locales/en-US", () => ({ default: {} }));
vi.mock("@univerjs/preset-sheets-conditional-formatting/locales/en-US", () => ({ default: {} }));

import { strFromU8, unzipSync } from "fflate";
import { readCharts, withCharts } from "../src/apps/sheets/lib/charts/spec";
import type { Snapshot } from "../src/apps/sheets/lib/contract";
import { mountUniver } from "../src/apps/sheets/lib/engine/univer";
import { writeXlsx } from "../src/apps/sheets/lib/xlsx";
import { setDateLocale } from "../src/lib/dates";

const YELLOW = `#${"ffff00"}`;
const BLACK = `#${"000000"}`;
type Cells = Record<number, Record<number, object>>;
const book = (cells: Cells, more: object = {}): Snapshot =>
  ({
    id: "book",
    name: "Book",
    sheetOrder: ["data"],
    styles: { day: { n: { pattern: "dd/mm/yyyy" } }, money: { n: { pattern: '"£"#,##0.00' } } },
    sheets: {
      data: { id: "data", name: "Data", rowCount: 40, columnCount: 10, cellData: cells },
    },
    ...more,
  }) as unknown as Snapshot;
const open = (snapshot: Snapshot, options: object = {}) =>
  mountUniver({} as HTMLElement, { snapshot, dark: false, compact: false, ...options });
type Engine = Awaited<ReturnType<typeof open>>;
const settle = () => new Promise((resolve) => setTimeout(resolve, 300));
const get = <T>(token: unknown) =>
  headless.current.univer?.__getInjector().get(token as never) as T;
const commands = () =>
  get<{
    syncExecuteCommand(id: string, params?: object): boolean;
    executeCommand(id: string, params?: object): Promise<boolean>;
  }>(headless.core.ICommandService);
const put = async (cell: string, value: object) => {
  const [, letter = "", row = ""] = /([A-Z])(\d+)/.exec(cell) ?? [];
  commands().syncExecuteCommand("sheet.command.set-range-values", {
    range: {
      startRow: Number(row) - 1,
      endRow: Number(row) - 1,
      startColumn: letter.charCodeAt(0) - 65,
      endColumn: letter.charCodeAt(0) - 65,
    },
    value,
  });
  await settle();
};
const lines = (engine: Engine) => engine.exportCsv().trimEnd().split("\r\n");
const select = (engine: Engine, cell: string) =>
  engine.selectCell?.({ sheetId: engine.activeSheet().id, cell, deleted: false });

let engine: Engine | undefined;
afterEach(() => {
  engine?.dispose();
  engine = undefined;
  setDateLocale(undefined);
});

describe("results a formula writes beside its own cell", () => {
  it("are in a CSV, in a file for Excel and in a chart, but never in the saved workbook", async () => {
    engine = await open(book({ 0: { 1: { v: "next" } } }));
    expect(engine.exportSnapshot?.()).not.toHaveProperty("filledRanges");
    await put("A1", { f: "=SEQUENCE(3)" });
    expect(lines(engine)).toEqual(["1,next", "2,", "3,"]);
    const cells = (snapshot?: Snapshot) =>
      (snapshot?.sheets as Record<string, { cellData: Cells }> | undefined)?.data?.cellData;
    expect(cells(engine.snapshot())?.[2]?.[0]).toBeUndefined();
    expect(cells(engine.exportSnapshot?.())?.[2]?.[0]).toMatchObject({ v: 3 });
    const { specValues } = await import("../src/apps/sheets/lib/charts/range");
    const spec = { id: "c", sheetId: "data", range: "A1:A3", type: "line", title: "" } as const;
    expect(
      specValues(engine.peek?.() as Snapshot, { ...spec, legend: true, series: "columns" }),
    ).toEqual([[1], [2], [3]]);
    // The file says how far the results reach, so Excel shows one formula and not three values.
    const files = unzipSync(writeXlsx(engine.exportSnapshot?.() as Snapshot));
    expect(strFromU8(files["xl/worksheets/sheet1.xml"] as Uint8Array)).toContain(
      'cm="1"><f t="array" ref="A1:A3">',
    );
  });
});

describe("DATEVALUE", () => {
  it.each([
    ["en-GB", 46_034],
    ["en-US", 46_357],
  ])("reads a date the way %s writes one, as a date typed into a cell", async (locale, day) => {
    setDateLocale(locale);
    engine = await open(book({ 1: { 1: { v: "12/01/2026", t: 1 } } }));
    await put("A1", { f: '=DATEVALUE("12/01/2026")' });
    await put("A2", { f: "=SUM(DATEVALUE(B2:B2))" });
    await put("A3", { f: '=DATEVALUE("nonsense")' });
    await put("A4", { f: "=DATEVALUE(5)" });
    expect(lines(engine).map((line) => line.split(",")[0])).toEqual([
      String(day),
      String(day),
      "#VALUE!",
      expect.any(String),
    ]);
  });
});

describe("everyday typing", () => {
  it("offers SUM before SUBTOTAL", async () => {
    engine = await open(book({}));
    const search = get<{ getSearchListByNameFirstLetter(text: string): { name: string }[] }>(
      headless.formula.IDescriptionService,
    );
    expect(search.getSearchListByNameFirstLetter("su")[0]?.name).toBe("SUM");
    engine.dispose();
    const names = { n: { id: "n", name: "Rate", formulaOrRefString: "=0.2" } };
    engine = await open(
      book({}, { resources: [{ name: "SHEET_DEFINED_NAME_PLUGIN", data: JSON.stringify(names) }] }),
    );
    const named = get<typeof search>(headless.formula.IDescriptionService);
    expect(named.getSearchListByNameFirstLetter("rate")).toEqual([]);
    expect(named.getSearchListByNameFirstLetter("rat")[0]?.name).toBe("RATE");
  });

  it("colours, sizes and frames the selected cells", async () => {
    engine = await open(book({ 1: { 1: { v: "x" } } }));
    select(engine, "B2");
    expect(await engine.change?.({ kind: "fillColour", colour: YELLOW })).toBe(true);
    expect(
      await engine.change?.({ kind: "borders", place: "all", line: "Thin", colour: BLACK }),
    ).toBe(true);
    const style = () => {
      const saved = engine?.snapshot() as unknown as {
        styles: Record<string, object>;
        sheets: Record<string, { cellData: Record<number, Record<number, { s: string }>> }>;
      };
      return saved.styles[saved.sheets.data?.cellData[1]?.[1]?.s ?? ""];
    };
    expect(style()).toMatchObject({
      bg: { rgb: YELLOW },
      bd: { t: { s: 1 }, b: { s: 1 }, l: { s: 1 }, r: { s: 1 } },
    });
    await engine.run?.("noFillColour");
    await engine.change?.({ kind: "borders", place: "none", line: "Thin", colour: BLACK });
    expect(style()).not.toMatchObject({ bg: { rgb: YELLOW } });
    expect(style()).not.toMatchObject({ bd: { t: { s: 1 } } });
    engine.setReadOnly(true);
    expect(await engine.change?.({ kind: "fontSize", size: 12 })).toBe(false);
  });

  it("puts today in a cell as the reader writes dates, and not while the sheet is locked", async () => {
    setDateLocale("en-GB");
    engine = await open(book({}));
    select(engine, "B2");
    expect(await engine.insertNow?.("date")).toBe(true);
    const now = new Date();
    const day = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / 86_400_000 + 25_569;
    const saved = engine.snapshot() as unknown as {
      styles: Record<string, object>;
      sheets: Record<
        string,
        { cellData: Record<number, Record<number, { v: number; s: string }>> }
      >;
    };
    const cell = saved.sheets.data?.cellData[1]?.[1];
    expect(cell?.v).toBe(day);
    expect(saved.styles[cell?.s ?? ""]).toMatchObject({ n: { pattern: "dd/mm/yyyy" } });
    engine.setReadOnly(true);
    expect(await engine.insertNow?.("date")).toBe(false);
    engine.setReadOnly(false);
    setDateLocale("en-US");
    select(engine, "B3");
    await engine.insertNow?.("date");
    expect(JSON.stringify(engine.snapshot().styles)).toContain("mm/dd/yyyy");
  });
});

describe("a chart beside deleted rows", () => {
  const place = { row: 3, column: 1, dx: 5, dy: 7, width: 300, height: 200 };
  const chart = { id: "c", sheetId: "data", range: "A1:A9", type: "line", title: "", legend: true };
  const withChart = () =>
    book(
      { 0: { 0: { v: 1, t: 2 } } },
      {
        charts: { version: 1, entries: [{ ...chart, series: "columns", place }] },
      },
    );
  const placeOf = (engine: Engine) => readCharts(engine.snapshot()).charts[0]?.place;
  const remove = async (engine: Engine) => {
    get<{ focusUnit(id: string): void }>(headless.core.IUniverInstanceService).focusUnit("book");
    const range = { startRow: 2, endRow: 4, startColumn: 0, endColumn: 9 };
    await commands().executeCommand("sheet.command.remove-row", { range });
    await settle();
    expect(placeOf(engine)).toMatchObject({ row: 2, dy: 0 });
  };

  // Each undo used to leave it lower than it was, without its offset.
  it("is back where it was when the deletion is undone, however often", async () => {
    engine = await open(withChart());
    await remove(engine);
    await engine.run?.("undo");
    await settle();
    expect(placeOf(engine)).toEqual(place);
    await engine.run?.("redo");
    await settle();
    await engine.run?.("undo");
    await settle();
    expect(placeOf(engine)).toEqual(place);
  });

  it("stays where somebody has put it since", async () => {
    engine = await open(withChart());
    await remove(engine);
    const [moved] = readCharts(engine.snapshot()).charts;
    if (!moved) throw new Error("no chart");
    const elsewhere = { ...place, row: 20 };
    engine.setCharts?.(withCharts({}, [{ ...moved, place: elsewhere }]).charts);
    await engine.run?.("undo");
    await settle();
    expect(placeOf(engine)).toEqual({ ...elsewhere, row: 23 });
  });
});

describe("the table around a cell", () => {
  it("is where a chart starts from, and there is none away from it", async () => {
    engine = await open(
      book({
        1: { 1: { v: "Region" }, 2: { v: "Sales" } },
        2: { 1: { v: "North" }, 2: { v: 10, t: 2 } },
        3: { 1: { v: "South" }, 2: { v: 20, t: 2 } },
      }),
    );
    select(engine, "B3");
    expect(engine.table?.()).toEqual({ range: "B2:C4" });
    select(engine, "H20");
    expect(engine.table?.()).toBeUndefined();
  });
});
