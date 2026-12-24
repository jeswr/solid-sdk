// AUTHORED-BY Claude Opus 5.6
/** The toolbar's side of the engine, on the real one: only its canvas is absent. */
import type { ICellData, IWorkbookData } from "@univerjs/core";
import { afterEach, describe, expect, it, vi } from "vitest";

const real = await vi.hoisted(async () => {
  const { createRequire } = await import("node:module");
  const require = createRequire(import.meta.url);
  const fromCore = createRequire(require.resolve("@univerjs/preset-sheets-core"));
  const core = require("@univerjs/core") as typeof import("@univerjs/core");
  const sheets = require("@univerjs/sheets") as typeof import("@univerjs/sheets");
  const { FUniver } = require("@univerjs/core/facade") as typeof import("@univerjs/core/facade");
  require("@univerjs/sheets/facade");
  const formula = fromCore("@univerjs/engine-formula");
  const ui = fromCore("@univerjs/sheets-ui");
  return { core, sheets, FUniver, formula, ui };
});
vi.mock("@univerjs/core", () => real.core);
vi.mock("@univerjs/sheets", () => real.sheets);
vi.mock("@univerjs/preset-sheets-core", () => ({
  IFormatPainterService: real.ui.IFormatPainterService,
}));

import type { FWorkbook } from "@univerjs/sheets/facade";
import { type CellLook, engineBar } from "../src/apps/sheets/lib/engine/bar";
import { BORDERS, changeCommand, READING } from "../src/apps/sheets/lib/engine/commands";
import { withoutProtection } from "../src/apps/sheets/lib/engine/messages";
import { markNumbersAsText } from "../src/apps/sheets/lib/engine/text-numbers";

const { core, sheets, ui } = real;
const ends: (() => void)[] = [];
afterEach(() => {
  for (const end of ends.splice(0)) end();
});

function book(cells: Record<number, Record<number, ICellData>> = {}): Partial<IWorkbookData> {
  const sheet = (id: string, name: string, hidden = 0) => ({
    id,
    name,
    hidden,
    rowCount: 20,
    columnCount: 8,
    cellData: id === "one" ? cells : {},
  });
  return {
    id: "book",
    sheetOrder: ["one", "two", "three"],
    sheets: {
      one: sheet("one", "One"),
      two: sheet("two", "Two", 1),
      three: sheet("three", "Three"),
    },
  };
}

function start(data = book()) {
  let painting = 0;
  const univer = new core.Univer({
    locale: core.LocaleType.EN_US,
    locales: { [core.LocaleType.EN_US]: {} },
  });
  univer.registerPlugin(sheets.UniverSheetsPlugin);
  univer.registerPlugin(real.formula.UniverFormulaEnginePlugin);
  const injector = univer.__getInjector();
  injector.add([ui.IFormatPainterService, { useValue: { getStatus: () => painting } }]);
  const commands = injector.get(core.ICommandService);
  for (const command of [
    ui.SetRangeBoldCommand,
    ui.SetRangeFontSizeCommand,
    ui.SetRangeFontFamilyCommand,
    ui.SetRangeTextColorCommand,
    sheets.SetFontSizeCommand,
    sheets.SetFontFamilyCommand,
  ])
    if (!commands.hasCommand(command.id)) commands.registerCommand(command);
  const api = real.FUniver.newAPI(univer);
  const workbook = api.createWorkbook(data) as unknown as FWorkbook;
  injector.get(core.IUniverInstanceService).focusUnit("book");
  let open = true;
  const bar = engineBar({ injector, commands, workbook: () => workbook, open: () => open });
  ends.push(() => univer.dispose());
  const select = (range: string) => {
    const sheet = workbook.getActiveSheet();
    sheet.setActiveRange(sheet.getRange(range));
  };
  return {
    bar,
    commands,
    injector,
    workbook,
    select,
    paint: (next: number) => {
      painting = next;
    },
    lock: () => {
      open = false;
    },
  };
}

const PLAIN: CellLook = {
  bold: false,
  italic: false,
  underline: false,
  strikethrough: false,
  font: "Arial",
  size: 11,
  textColour: undefined,
  fillColour: undefined,
  align: undefined,
  vertical: "bottom",
  wrap: "overflow",
  degrees: 0,
  pattern: "",
  merged: false,
  rows: 1,
  columns: 1,
  whole: undefined,
  hiddenRows: false,
  hiddenColumns: false,
  rowHeight: 24,
  columnWidth: 88,
  painting: "off",
  canUndo: false,
  canRedo: false,
  zoom: 100,
  gridlines: true,
  frozen: false,
  hiddenSheets: [{ id: "two", name: "Two" }],
};

describe("how the selected cells look", () => {
  it("reads a plain cell, and one where everything was changed", () => {
    const f = start(
      book({
        1: {
          1: {
            v: 1,
            s: {
              bl: 1,
              it: 1,
              ul: { s: 1 },
              st: { s: 1 },
              ff: "Georgia",
              fs: 18,
              cl: { rgb: "#d92d20" },
              bg: { rgb: "#ffffff" },
              ht: 2,
              vt: 2,
              tb: 3,
              tr: { a: -45 },
              n: { pattern: "0.00%" },
            },
          },
          2: { s: { ht: 3, vt: 1, tb: 2, tr: { a: 0, v: 1 } } },
          3: { s: { ht: 1, vt: 3, tb: 1, ht2: 9 } as never },
        },
      }),
    );
    // Nothing is selected as the grid opens.
    expect(f.bar.look()).toMatchObject({ rows: 1, columns: 1, bold: false });
    f.select("A1");
    expect(f.bar.look()).toEqual({ ...PLAIN, columnWidth: expect.any(Number), rowHeight: 24 });
    f.select("B2");
    expect(f.bar.look()).toMatchObject({
      bold: true,
      italic: true,
      underline: true,
      strikethrough: true,
      font: "Georgia",
      size: 18,
      textColour: "#d92d20",
      fillColour: "#ffffff",
      align: "centre",
      vertical: "middle",
      wrap: "wrap",
      degrees: 45,
      pattern: "0.00%",
    });
    f.select("C2");
    expect(f.bar.look()).toMatchObject({
      align: "right",
      vertical: "top",
      wrap: "clip",
      degrees: "stacked",
    });
    f.select("D2");
    expect(f.bar.look()).toMatchObject({ align: "left", vertical: "bottom", wrap: "overflow" });
  });

  it("knows merges, hidden rows and columns, whole rows, freezing and the format painter", async () => {
    const f = start();
    const sheet = f.workbook.getActiveSheet();
    sheet.getRange("B2:C3").merge();
    sheet.hideRows(5, 1);
    sheet.hideColumns(5, 1);
    f.select("C3");
    expect(f.bar.look()).toMatchObject({ merged: true, hiddenRows: false, hiddenColumns: false });
    f.select("D4:G7");
    expect(f.bar.look()).toMatchObject({
      merged: false,
      rows: 4,
      columns: 4,
      hiddenRows: true,
      hiddenColumns: true,
    });
    sheet.setFreeze({ xSplit: 0, ySplit: 1, startRow: 1, startColumn: -1 });
    sheet.setHiddenGridlines(true);
    f.paint(2);
    expect(f.bar.look()).toMatchObject({ frozen: true, gridlines: false, painting: "on" });
    sheet.setFreeze({ xSplit: 1, ySplit: 0, startRow: -1, startColumn: 1 });
    f.paint(1);
    expect(f.bar.look()).toMatchObject({ frozen: true, painting: "once" });
  });

  it("tells the toolbar once for many changes, and stops when it goes", async () => {
    const f = start();
    const told = vi.fn();
    const stop = f.bar.onLook(told);
    f.select("B2");
    f.select("C3");
    await Promise.resolve();
    expect(told).toHaveBeenCalledOnce();
    await f.bar.change({ kind: "fontSize", size: 14 });
    expect(told).toHaveBeenCalledTimes(2);
    // What only moves the view of the sheet does not.
    f.commands.registerCommand({
      id: "sheet.operation.look-around",
      type: core.CommandType.OPERATION,
      handler: () => true,
    });
    await f.commands.executeCommand("sheet.operation.look-around");
    expect(told).toHaveBeenCalledTimes(2);
    f.select("A1");
    stop();
    await Promise.resolve();
    f.select("B1");
    await Promise.resolve();
    expect(told).toHaveBeenCalledTimes(2);
  });
});

describe("changes that take a value", () => {
  it("changes every selected cell in one step that Undo takes back", async () => {
    const f = start();
    f.select("A1:B2");
    await f.bar.change({ kind: "font", name: "Georgia" });
    await f.bar.change({ kind: "fontSize", size: 9999 });
    await f.bar.change({ kind: "fillColour", colour: "#f2c511" });
    await f.bar.change({ kind: "rotate", degrees: 45 });
    const cell = () => f.workbook.getActiveSheet().getSheet().getComposedCellStyle(1, 1);
    expect(cell()).toMatchObject({
      ff: "Georgia",
      fs: 400,
      bg: { rgb: "#f2c511" },
      tr: { a: -45 },
    });
    expect(f.bar.look()).toMatchObject({ degrees: 45, canUndo: true, canRedo: false });
    await f.commands.executeCommand("univer.command.undo");
    expect(cell().tr?.a ?? 0).toBe(0);
    expect(cell().bg?.rgb).toBe("#f2c511");
    expect(f.bar.look()).toMatchObject({ degrees: 0, canRedo: true });
  });

  it("draws borders, shows a hidden sheet and sets sizes", async () => {
    const f = start();
    f.select("B2:C3");
    await f.bar.change({ kind: "borders", place: "outside", line: "Thick", colour: "#2563eb" });
    const raw = f.workbook.getActiveSheet().getSheet();
    expect(raw.getComposedCellStyle(1, 1).bd).toMatchObject({
      l: { s: 13, cl: { rgb: "#2563eb" } },
      t: { s: 13 },
    });
    expect(raw.getComposedCellStyle(1, 1).bd?.r ?? null).toBeNull();
    await f.bar.change({ kind: "rowHeight", pixels: 50.4 });
    await f.bar.change({ kind: "columnWidth", pixels: 1 });
    expect(raw.getRowHeight(1)).toBe(50);
    expect(raw.getColumnWidth(2)).toBe(2);
    await f.bar.change({ kind: "showSheet", id: "two" });
    expect(f.bar.look().hiddenSheets).toEqual([]);
  });

  it("names the engine's command for each side a row or column can go", () => {
    const here = { unitId: "book", subUnitId: "one" };
    expect(changeCommand({ kind: "insertRows", side: "above", count: 3 }, here)).toEqual([
      "sheet.command.insert-multi-rows-above",
      { value: 3 },
    ]);
    expect(changeCommand({ kind: "insertRows", side: "below", count: 1 }, here)[0]).toBe(
      "sheet.command.insert-multi-rows-after",
    );
    expect(changeCommand({ kind: "insertColumns", side: "left", count: 1 }, here)[0]).toBe(
      "sheet.command.insert-multi-cols-before",
    );
    expect(changeCommand({ kind: "insertColumns", side: "right", count: 2 }, here)).toEqual([
      "sheet.command.insert-multi-cols-right",
      { value: 2 },
    ]);
    expect(changeCommand({ kind: "textColour", colour: "#000000" }, here)).toEqual([
      "sheet.command.set-range-text-color",
      { value: "#000000" },
    ]);
    expect(Object.keys(BORDERS)).toHaveLength(10);
    expect([...READING]).toEqual(["copy", "selectAll"]);
  });

  it("changes nothing in a view-only spreadsheet", async () => {
    const f = start();
    f.select("A1");
    f.lock();
    expect(await f.bar.change({ kind: "fontSize", size: 20 })).toBe(false);
    expect(await f.bar.insertNow("date")).toBe(false);
    expect(f.bar.look()).toMatchObject({ size: 11, canUndo: false });
  });
});

describe("today, the time, whole rows and the next sheet", () => {
  it("puts a real date and time in the cell and keeps how the cell looks", async () => {
    const f = start(book({ 0: { 0: { v: "old", s: { bl: 1 } } } }));
    expect(await start().bar.insertNow("date")).toBe(false);
    f.select("A1");
    const now = new Date(2026, 0, 2, 18, 0, 0);
    await f.bar.insertNow("date", now);
    const cell = () => f.workbook.getActiveSheet().getSheet().getCellRaw(0, 0);
    expect(cell()).toMatchObject({ v: 46024, t: 2 });
    expect(f.bar.look()).toMatchObject({ bold: true, pattern: expect.stringMatching(/yyyy/) });
    await f.bar.insertNow("time", now);
    expect(cell()?.v).toBe(0.75);
    await f.bar.insertNow("date");
    expect(cell()?.v).toBeGreaterThan(46000);
    await f.commands.executeCommand("univer.command.undo");
    expect(cell()?.v).toBe(0.75);
  });

  it("selects whole rows and columns from any of their cells", async () => {
    const f = start();
    expect(await f.bar.selectWhole("rows")).toBe(false);
    f.select("B2:C3");
    await f.bar.selectWhole("rows");
    expect(f.bar.look()).toMatchObject({ whole: "rows", rows: 2, columns: 8 });
    f.select("B2");
    await f.bar.selectWhole("columns");
    expect(f.bar.look()).toMatchObject({ whole: "columns", rows: 20, columns: 1 });
  });

  it("steps over hidden sheets and stops at the ends", () => {
    const f = start();
    const name = () => f.workbook.getActiveSheet().getSheetName();
    f.bar.stepSheet(-1);
    expect(name()).toBe("One");
    f.bar.stepSheet(1);
    expect(name()).toBe("Three");
    f.bar.stepSheet(1);
    expect(name()).toBe("Three");
    f.bar.stepSheet(-1);
    expect(name()).toBe("One");
  });
});

// Every time of day in a plain rota had a green corner, as if it were a mistake.
it("marks a number kept as text, and leaves times, dates and cells made to hold text alone", () => {
  const text = (v: string, s?: ICellData["s"]): ICellData => ({ v, t: 1, ...(s && { s }) });
  const f = start(
    book({
      0: {
        0: text("09:00"),
        1: text("12"),
        2: text("2/1/2026"),
        3: text("Seven"),
        4: text("007", { n: { pattern: "@" } }),
        5: { v: "3.5", t: 4 },
        6: { v: 12, t: 2 },
      },
    }),
  );
  const raw = f.workbook.getActiveSheet().getSheet();
  let at = 0;
  const marks = markNumbersAsText(
    f.injector,
    f.injector.get(sheets.SheetInterceptorService),
    () => ({ book: f.workbook.getWorkbook(), cell: raw.getCellRaw(0, at) }),
  );
  const marked = () =>
    [0, 1, 2, 3, 4, 5, 6, 7].filter((column) => raw.getCell(0, column)?.markers?.tl);
  expect(marked()).toEqual([1, 5]);
  const settings = () =>
    f.injector.get(core.IConfigService).getConfig("sheets-ui.config") as Record<string, boolean>;
  expect(settings().disableForceStringMark).toBe(true);
  // The offer to turn it into a number comes with the mark.
  expect(settings().disableForceStringAlert).toBe(true);
  at = 1;
  expect(settings().disableForceStringAlert).toBe(false);
  marks.dispose();
  expect(marked()).toEqual([]);
});

it("drops protections from an earlier version, which held nobody back and can't be undone now", () => {
  const plain = { id: "book", resources: [{ name: "SHEET_FILTER_PLUGIN", data: "{}" }, null] };
  expect(withoutProtection(plain)).toBe(plain);
  const bare: { id: string; resources?: unknown } = { id: "book" };
  expect(withoutProtection(bare)).toBe(bare);
  expect(
    withoutProtection({
      ...plain,
      resources: [...plain.resources, { name: "SHEET_RANGE_PROTECTION_PLUGIN", data: "{}" }],
    }),
  ).toEqual(plain);
});
