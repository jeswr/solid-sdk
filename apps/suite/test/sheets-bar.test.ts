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
  const window = fromCore("@univerjs/ui");
  const { BehaviorSubject } = fromCore("rxjs") as {
    BehaviorSubject: new (value: string) => { value: string; next(value: string): void };
  };
  return { core, sheets, FUniver, formula, ui, window, BehaviorSubject };
});
vi.mock("@univerjs/core", () => real.core);
vi.mock("@univerjs/sheets", () => real.sheets);
vi.mock("@univerjs/preset-sheets-core", () => ({
  FormatPainterSessionService: real.window.FormatPainterSessionService,
}));

import type { FWorkbook } from "@univerjs/sheets/facade";
import { type CellLook, engineBar, hideFromAnyCell } from "../src/apps/sheets/lib/engine/bar";
import { BORDERS, changeCommand, READING } from "../src/apps/sheets/lib/engine/commands";
import { freeKeys } from "../src/apps/sheets/lib/engine/free-keys";
import { withoutProtection } from "../src/apps/sheets/lib/engine/messages";
import { keepNumbersAsText, markNumbersAsText } from "../src/apps/sheets/lib/engine/text-numbers";

const written = (digits: string) => `#${digits}`;

const { core, sheets, ui, BehaviorSubject } = real;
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
  const painting = new BehaviorSubject("off");
  let settled = true;
  const univer = new core.Univer({
    locale: core.LocaleType.EN_US,
    locales: { [core.LocaleType.EN_US]: {} },
  });
  univer.registerPlugin(sheets.UniverSheetsPlugin);
  univer.registerPlugin(real.formula.UniverFormulaEnginePlugin);
  const injector = univer.__getInjector();
  injector.add([
    real.window.FormatPainterSessionService,
    {
      useValue: {
        get mode() {
          return painting.value;
        },
        canStart: () => settled,
        // biome-ignore lint/style/useNamingConvention: Univer observable
        state$: painting,
      },
    },
  ]);
  const commands = injector.get(core.ICommandService);
  for (const command of [
    ui.SetRangeBoldCommand,
    ui.HideRowConfirmCommand,
    ui.HideColConfirmCommand,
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
  let filtered = false;
  const bar = engineBar({
    injector,
    commands,
    workbook: () => workbook,
    open: () => open,
    filtered: () => filtered,
  });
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
    paint: (next: "off" | "once" | "continuous") => painting.next(next),
    settle: (next: boolean) => {
      settled = next;
    },
    filter: () => {
      filtered = true;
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
  groups: 1,
  whole: undefined,
  hiddenRows: false,
  hiddenColumns: false,
  rowHeight: 24,
  columnWidth: 88,
  painting: "off",
  canPaint: true,
  canUndo: false,
  canRedo: false,
  zoom: 100,
  gridlines: true,
  frozen: false,
  hiddenSheets: [{ id: "two", name: "Two" }],
  filtered: false,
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
              cl: { rgb: written("d92d20") },
              bg: { rgb: written("ffffff") },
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
      textColour: written("d92d20"),
      fillColour: written("ffffff"),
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
    f.paint("continuous");
    expect(f.bar.look()).toMatchObject({ frozen: true, gridlines: false, painting: "on" });
    sheet.setFreeze({ xSplit: 1, ySplit: 0, startRow: -1, startColumn: 1 });
    f.settle(false);
    f.paint("once");
    f.filter();
    expect(f.bar.look()).toMatchObject({
      frozen: true,
      filtered: true,
      painting: "once",
      canPaint: true,
    });
    // The engine takes no look from a cell until it has settled.
    f.paint("off");
    expect(f.bar.look()).toMatchObject({ painting: "off", canPaint: false });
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
    f.settle(false);
    f.paint("once");
    await Promise.resolve();
    expect(told).toHaveBeenCalledTimes(3);
    f.select("A1");
    stop();
    await Promise.resolve();
    f.select("B1");
    await Promise.resolve();
    expect(told).toHaveBeenCalledTimes(3);
  });
});

describe("changes that take a value", () => {
  it("changes every selected cell in one step that Undo takes back", async () => {
    const f = start();
    f.select("A1:B2");
    await f.bar.change({ kind: "font", name: "Georgia" });
    await f.bar.change({ kind: "fontSize", size: 9999 });
    await f.bar.change({ kind: "fillColour", colour: written("f2c511") });
    await f.bar.change({ kind: "rotate", degrees: 45 });
    const cell = () => f.workbook.getActiveSheet().getSheet().getComposedCellStyle(1, 1);
    expect(cell()).toMatchObject({
      ff: "Georgia",
      fs: 400,
      bg: { rgb: written("f2c511") },
      tr: { a: -45 },
    });
    expect(f.bar.look()).toMatchObject({ degrees: 45, canUndo: true, canRedo: false });
    await f.commands.executeCommand("univer.command.undo");
    expect(cell().tr?.a ?? 0).toBe(0);
    expect(cell().bg?.rgb).toBe(written("f2c511"));
    expect(f.bar.look()).toMatchObject({ degrees: 0, canRedo: true });
  });

  it("draws borders, shows a hidden sheet and sets sizes", async () => {
    const f = start();
    f.select("B2:C3");
    await f.bar.change({
      kind: "borders",
      place: "outside",
      line: "Thick",
      colour: written("2563eb"),
    });
    const raw = f.workbook.getActiveSheet().getSheet();
    expect(raw.getComposedCellStyle(1, 1).bd).toMatchObject({
      l: { s: 13, cl: { rgb: written("2563eb") } },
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
    expect(changeCommand({ kind: "textColour", colour: written("000000") }, here)).toEqual([
      "sheet.command.set-range-text-color",
      { value: written("000000") },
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
    const at = (row: number) => ({
      startRow: row,
      endRow: row,
      startColumn: 0,
      endColumn: 0,
    });
    f.injector
      .get(sheets.SheetsSelectionsService)
      .setSelections([1, 3].map((row) => ({ range: at(row), primary: null, style: null })));
    expect(f.bar.look()).toMatchObject({ groups: 2, rows: 1 });
    f.select("B2");
    await f.bar.selectWhole("columns");
    expect(f.bar.look()).toMatchObject({ whole: "columns", rows: 20, columns: 1 });
  });

  // The engine hid nothing unless a whole row or column was selected.
  it("hides and shows the rows and columns of any selected cell", async () => {
    const f = start();
    const run = (id: string) => f.commands.executeCommand(`sheet.command.${id}`);
    const raw = f.workbook.getActiveSheet().getSheet();
    const stop = hideFromAnyCell(f.injector, f.commands, () => f.workbook);
    await run("hide-row-confirm");
    expect(raw.getHiddenRows()).toEqual([]);
    f.select("B2:B3");
    await run("hide-row-confirm");
    expect(raw.getHiddenRows()).toMatchObject([{ startRow: 1, endRow: 2 }]);
    f.select("B1:B4");
    await run("set-selected-rows-visible");
    expect(raw.getHiddenRows()).toEqual([]);
    // Ctrl+Shift+0 asks for this one.
    f.select("C2");
    await run("set-col-hidden");
    expect(raw.getHiddenCols()).toMatchObject([{ startColumn: 2, endColumn: 2 }]);
    stop.dispose();
    f.select("E2");
    await run("hide-col-confirm");
    expect(raw.getHiddenCols()).toHaveLength(1);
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

// Making a phone number bold turned it into a number and dropped its first 0.
it("keeps a number that is text as text when only its look changes", async () => {
  const f = start(
    book({ 0: { 0: { v: "07700", t: 1 }, 1: { v: 5, t: 2 }, 2: { v: "Name", t: 1 } } }),
  );
  const cell = (column: number) => f.workbook.getActiveSheet().getSheet().getCellRaw(0, column);
  const set = (value: object, options?: { fromCollab: boolean }) =>
    f.commands.executeCommand(
      "sheet.mutation.set-range-values",
      { unitId: "book", subUnitId: "one", cellValue: { 0: { 0: value, 1: value, 2: value } } },
      options,
    );
  const kept = keepNumbersAsText(f.injector, f.commands);
  await set({ s: { bl: 1 } });
  expect(cell(0)).toMatchObject({ v: "07700", t: 1 });
  expect(cell(1)).toMatchObject({ v: 5, t: 2 });
  expect(cell(2)).toMatchObject({ v: "Name", t: 1 });
  // Someone else's edit arrives as they made it, and a new format may make it a number.
  await set({ s: { it: 1 } }, { fromCollab: true });
  expect(cell(0)).toMatchObject({ t: 2 });
  await set({ v: "07700", t: 1 });
  await set({ s: { n: { pattern: "0.00" } } });
  expect(cell(0)).toMatchObject({ v: 7700, t: 2 });
  await f.commands.executeCommand("sheet.mutation.set-range-values", {
    unitId: "book",
    subUnitId: "gone",
    cellValue: { 0: { 0: { s: { bl: 1 } }, 1: null } },
  });
  await f.commands.executeCommand("sheet.mutation.set-range-values", {
    unitId: "book",
    subUnitId: "one",
  });
  expect(cell(0)).toMatchObject({ v: 7700 });
  kept.dispose();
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

// Ctrl+\\ opened the engine's own list of keys as it cleared the formatting, and Ctrl+Shift+L put a
// filter over the data as it aligned the cells left.
it("gives the engine's keys that this app uses or has no window for nothing to do", async () => {
  const f = start();
  const taken: { id: string; binding: number; priority: number }[] = [];
  const dispose = vi.fn();
  const keys = freeKeys(f.commands, {
    registerShortcut: (shortcut) => {
      taken.push(shortcut);
      return { dispose };
    },
  });
  expect(taken.map(({ binding }) => binding)).toEqual([
    4096 + 220,
    4096 + 1024 + 80,
    4096 + 1024 + 76,
  ]);
  // More than the engine's own, which have none.
  for (const { id, priority } of taken) {
    expect(priority).toBeGreaterThan(0);
    expect(await f.commands.executeCommand(id)).toBe(true);
  }
  keys.dispose();
  expect(dispose).toHaveBeenCalledTimes(3);
  expect(f.commands.hasCommand(taken[0]?.id as string)).toBe(false);
  expect(() => freeKeys(f.commands, null).dispose()).not.toThrow();
});

it("stops queued toolbar reads when an access change replaces the grid", async () => {
  const f = start();
  const read = vi.fn();
  const first = f.bar.onLook(read);
  const second = f.bar.onLook(read);
  f.select("B3");
  f.bar.dispose();
  await Promise.resolve();
  expect(read).not.toHaveBeenCalled();
  // Components can detach after the grid has already finished.
  first();
  second();
  f.select("C4");
  await Promise.resolve();
  expect(read).not.toHaveBeenCalled();
});
