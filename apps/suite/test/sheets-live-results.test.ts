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
  ILayoutService: "layout",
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

import { CELL_FILLS } from "@jeswr/solid-sheets";
import { strFromU8, unzipSync } from "fflate";
import { readCharts, withCharts } from "../src/apps/sheets/lib/charts/spec";
import type { Snapshot } from "../src/apps/sheets/lib/contract";
import { mountUniver } from "../src/apps/sheets/lib/engine/univer";
import { suggestSummary, summarySheet } from "../src/apps/sheets/lib/summary";
import { writeXlsx } from "../src/apps/sheets/lib/xlsx";
import { setDateLocale } from "../src/lib/dates";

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
    expect(engine.forFile?.()).not.toHaveProperty("spilled");
    await put("A1", { f: "=SEQUENCE(3)" });
    expect(lines(engine)).toEqual(["1,next", "2,", "3,"]);
    const cells = (snapshot?: Snapshot) =>
      (snapshot?.sheets as Record<string, { cellData: Cells }> | undefined)?.data?.cellData;
    expect(cells(engine.snapshot())?.[2]?.[0]).toBeUndefined();
    expect(cells(engine.forFile?.())?.[2]?.[0]).toMatchObject({ v: 3 });
    const { specValues } = await import("../src/apps/sheets/lib/charts/range");
    const spec = { id: "c", sheetId: "data", range: "A1:A3", type: "line", title: "" } as const;
    expect(
      specValues(engine.peek?.() as Snapshot, { ...spec, legend: true, series: "columns" }),
    ).toEqual([[1], [2], [3]]);
    // The file says how far the results reach, so Excel shows one formula and not three values.
    const files = unzipSync(writeXlsx(engine.forFile?.() as Snapshot));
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
    expect(await engine.setLook?.({ fill: CELL_FILLS.Yellow })).toBe(true);
    expect(await engine.run?.("borders")).toBe(true);
    const style = () => {
      const saved = engine?.snapshot() as unknown as {
        styles: Record<string, object>;
        sheets: Record<string, { cellData: Record<number, Record<number, { s: string }>> }>;
      };
      return saved.styles[saved.sheets.data?.cellData[1]?.[1]?.s ?? ""];
    };
    expect(style()).toMatchObject({
      bg: { rgb: CELL_FILLS.Yellow },
      bd: { t: { s: 1 }, b: { s: 1 }, l: { s: 1 }, r: { s: 1 } },
    });
    await engine.setLook?.({ fill: null });
    await engine.run?.("noBorders");
    expect(style()).not.toMatchObject({ bg: { rgb: CELL_FILLS.Yellow } });
    expect(style()).not.toMatchObject({ bd: { t: { s: 1 } } });
    engine.setReadOnly(true);
    expect(await engine.setLook?.({ size: 12 })).toBe(false);
  });

  it("puts today in a cell as the reader writes dates, and not while the sheet is locked", async () => {
    setDateLocale("en-GB");
    engine = await open(book({}));
    select(engine, "B2");
    expect(engine.insertToday?.()).toBe(true);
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
    expect(engine.insertToday?.()).toBe(false);
    engine.setReadOnly(false);
    setDateLocale("en-US");
    select(engine, "B3");
    engine.insertToday?.();
    expect(JSON.stringify(engine.snapshot().styles)).toContain("m/d/yyyy");
  });

  it.each([
    ["en-GB", "£"],
    ["fr-FR", "€"],
    ["en-US", "$"],
  ])("writes the money of %s when the currency button is pressed", async (locale, sign) => {
    setDateLocale(locale);
    engine = await open(book({ 0: { 0: { v: 5, t: 2 } } }));
    select(engine, "A1");
    commands().syncExecuteCommand("sheet.command.numfmt.set.currency");
    await settle();
    expect(JSON.stringify(engine.snapshot().styles)).toContain(`\\"${sign}\\"#,##0.00`);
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

describe("a summary of a table", () => {
  const sales: Cells = {
    1: { 1: { v: "Region" }, 2: { v: "When" }, 3: { v: "Sales" } },
    2: { 1: { v: "North" }, 2: { v: 46_034, t: 2, s: "day" }, 3: { v: 10, t: 2, s: "money" } },
    3: { 1: { v: "South" }, 2: { v: 46_035, t: 2, s: "day" }, 3: { v: 20, t: 2, s: "money" } },
    4: { 1: { v: "north" }, 2: { v: 46_035, t: 2, s: "day" }, 3: { v: 5, t: 2, s: "money" } },
    5: { 1: { v: "Total" }, 3: { f: "=SUM(D3:D5)", v: 35, t: 2 } },
  };

  it("reads the table around the cell without its heading and totals", async () => {
    engine = await open(book(sales));
    select(engine, "B3");
    const table = engine.table?.();
    expect(table).toMatchObject({
      sheet: "Data",
      range: "B2:D6",
      startRow: 2,
      startColumn: 1,
      headings: ["Region", "When", "Sales"],
    });
    expect(table?.rows).toHaveLength(3);
    expect(table?.rows[0]?.[1]).toEqual({ v: 46_034, pattern: "dd/mm/yyyy" });
    select(engine, "H20");
    expect(engine.table?.()).toBeUndefined();
  });

  it("reads one with no headings, and what a formula wrote beside itself", async () => {
    engine = await open(book({ 0: { 1: { v: 5, t: 2 } }, 1: { 1: { v: 6, t: 2 } } }));
    await put("A1", { f: "=SEQUENCE(2)" });
    select(engine, "B1");
    const table = engine.table?.();
    expect(table).toMatchObject({ startRow: 0, startColumn: 0, headings: ["", ""] });
    expect(table?.rows.map((row) => row.map(({ v }) => v))).toEqual([
      [1, 5],
      [2, 6],
    ]);
  });

  it("adds it as a sheet whose totals follow the cells, and one undo takes it away", async () => {
    engine = await open(book(sales));
    select(engine, "B3");
    const table = engine.table?.();
    if (!table) throw new Error("no table");
    const choice = suggestSummary(table);
    expect(choice).toEqual({ by: 0, kind: "sum", value: 2 });
    const { name, cells } = summarySheet(table, choice);
    expect(engine.addSheet?.(name, cells)).toBe(true);
    await settle();
    expect(engine.activeSheet().name).toBe("Region summary");
    // "Sum of Sales" used to be cut off by the column beside it.
    const added = Object.values(engine.snapshot().sheets as object).find(
      ({ name }) => name === "Region summary",
    );
    expect(added.columnData).toEqual({ 1: { w: 124 } });
    expect(lines(engine)).toEqual(["Region,Sum of Sales", "North,15", "South,20", "Total,35"]);
    engine.selectCell?.({ sheetId: "data", cell: "D3", deleted: false });
    await put("D3", { v: 100, t: 2 });
    engine.selectCell?.({
      sheetId: (engine.snapshot().sheetOrder as string[])[1] as string,
      cell: "A1",
      deleted: false,
    });
    expect(lines(engine)[1]).toBe("North,105");
    get<{ focusUnit(id: string): void }>(headless.core.IUniverInstanceService).focusUnit("book");
    await engine.run?.("undo");
    await settle();
    // The change to the cell first, then the sheet and all that is on it.
    expect(engine.snapshot().sheetOrder).toHaveLength(2);
    await engine.run?.("undo");
    await settle();
    expect(engine.snapshot().sheetOrder).toEqual(["data"]);
    engine.setReadOnly(true);
    expect(engine.addSheet?.(name, cells)).toBe(false);
  });

  it("works out every kind of total with the real functions", async () => {
    engine = await open(
      book({
        0: { 0: { v: "Item" }, 1: { v: "Shop" }, 2: { v: "Cost" } },
        1: { 0: { v: "Tea*" }, 1: { v: "A" }, 2: { v: 1, t: 2 } },
        2: { 0: { v: "Tea" }, 1: { v: "B" }, 2: { v: 2, t: 2 } },
        3: { 0: { v: "Tea*" }, 1: { v: "B" }, 2: { v: 5, t: 2 } },
      }),
    );
    select(engine, "A2");
    const table = engine.table?.();
    if (!table) throw new Error("no table");
    const made: string[][] = [];
    for (const kind of ["sum", "count", "average"] as const) {
      engine.addSheet?.(kind, summarySheet(table, { by: 0, across: 1, kind, value: 2 }).cells);
      await settle();
      made.push(lines(engine));
    }
    expect(made).toEqual([
      ["Item,A,B,Total", "Tea,0,2,2", "Tea*,1,5,6", "Total,1,7,8"],
      ["Item,A,B,Total", "Tea,0,1,1", "Tea*,1,1,2", "Total,1,2,3"],
      ["Item,A,B,Total", "Tea,,2,2", "Tea*,1,5,3", "Total,1,3.5,2.6666666666666665"],
    ]);
  });

  // SUMIF takes "01", "1" and 1 for the same, so these rows were counted twice.
  it("keeps codes that are text apart, and puts a 7 with a 7 that is text", async () => {
    const code = (v: string) => ({ v, t: 1 });
    const codes = [code("01"), code("1"), code("10%"), code("0.1"), code("x"), { v: 7, t: 2 }];
    codes.push(code("7"), code("1 Jan"), code("Jan 1"), code("true"), { v: 1, t: 3 });
    codes.push({ v: 0.1 + 0.2, t: 2 });
    const rows = codes.map((cell, i) => [i + 1, { 0: cell, 1: { v: 2 ** i, t: 2 } }]);
    engine = await open(
      book({ 0: { 0: { v: "Code" }, 1: { v: "Cost" } }, ...Object.fromEntries(rows) }),
    );
    select(engine, "A2");
    const table = engine.table?.();
    if (!table) throw new Error("no table");
    const made: string[][] = [];
    for (const kind of ["sum", "count", "average"] as const) {
      engine.addSheet?.(kind, summarySheet(table, { by: 0, kind, value: 1 }).cells);
      await settle();
      made.push(lines(engine));
    }
    expect(made[0]).toEqual([
      "Code,Sum of Cost",
      "0.1,8",
      "0.30000000000000004,2048",
      "01,1",
      "1,2",
      "1 Jan,128",
      "7,96",
      "10%,4",
      "Jan 1,256",
      "true,1536",
      "x,16",
      "Total,4095",
    ]);
    const counts = made[1]?.map((line) => line.split(",")[1]).slice(1);
    expect(counts).toEqual(["1", "1", "1", "1", "1", "2", "1", "1", "2", "1", "12"]);
    expect(made[2]?.slice(6, 7)).toEqual(["7,48"]);
  });

  // TRUE was looked for as the number 1, so its rows were in no total.
  it("counts the rows with TRUE and FALSE", async () => {
    const paid = [1, 0, 1].map((v, i) => [i + 1, { 0: { v, t: 3 }, 1: { v: i + 1, t: 2 } }]);
    engine = await open(
      book({ 0: { 0: { v: "Paid" }, 1: { v: "Cost" } }, ...Object.fromEntries(paid) }),
    );
    select(engine, "A2");
    const table = engine.table?.();
    if (!table) throw new Error("no table");
    engine.addSheet?.("paid", summarySheet(table, { by: 0, kind: "sum", value: 1 }).cells);
    await settle();
    expect(lines(engine)).toEqual(["Paid,Sum of Cost", "false,2", "true,4", "Total,6"]);
  });
});
