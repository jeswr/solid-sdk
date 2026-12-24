// @vitest-environment jsdom
// AUTHORED-BY Claude Opus 5.6
import { afterEach, describe, expect, it, vi } from "vitest";

const headless = await vi.hoisted(async () => {
  const { createRequire } = await import("node:module");
  const require = createRequire(import.meta.url);
  const fromPreset = createRequire(require.resolve("@univerjs/preset-sheets-core"));
  const core = require("@univerjs/core") as typeof import("@univerjs/core");
  const sheets = require("@univerjs/sheets") as typeof import("@univerjs/sheets");
  const { FUniver } = require("@univerjs/core/facade") as typeof import("@univerjs/core/facade");
  const { FWorkbook, FWorksheet } = require("@univerjs/sheets/facade");
  const formula = fromPreset("@univerjs/engine-formula");
  fromPreset("@univerjs/engine-formula/facade");
  const sheetsFormula = fromPreset("@univerjs/sheets-formula");
  fromPreset("@univerjs/sheets-formula/facade");
  const validation = fromPreset("@univerjs/data-validation");
  const sheetsValidation = fromPreset("@univerjs/sheets-data-validation");
  const numberFormats = fromPreset("@univerjs/sheets-numfmt");
  fromPreset("@univerjs/sheets-numfmt/facade");
  const made: { current?: import("@univerjs/core").Univer } = {};
  // The preset for the browser adds these.
  Object.assign(FWorkbook.prototype, { isCellEditing: () => false });
  Object.assign(FWorksheet.prototype, { scrollToCell: () => undefined });
  /** The real formula engine, set up with the functions the app gives its preset. */
  const create = (functions: unknown) => {
    const univer = new core.Univer({
      locale: core.LocaleType.EN_US,
      locales: {
        [core.LocaleType.EN_US]: fromPreset("@univerjs/sheets-data-validation/locale/en-US"),
      },
    });
    univer.registerPlugin(sheets.UniverSheetsPlugin);
    univer.registerPlugin(formula.UniverFormulaEnginePlugin, { function: functions });
    univer.registerPlugin(sheetsFormula.UniverSheetsFormulaPlugin);
    univer.registerPlugin(validation.UniverDataValidationPlugin);
    univer.registerPlugin(sheetsValidation.UniverSheetsDataValidationPlugin);
    univer.registerPlugin(numberFormats.UniverSheetsNumfmtPlugin);
    const univerAPI = FUniver.newAPI(univer);
    made.current = univer;
    return { univer, univerAPI };
  };
  return { core, sheets, formula, sheetsValidation, create, made };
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
  ...headless.formula,
  UniverSheetsCorePreset: (config: object) => config,
  ILayoutService: "layout",
}));
vi.mock("@univerjs/preset-sheets-data-validation", () => ({
  ...headless.sheetsValidation,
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

import type { ICellData, IWorkbookData } from "@univerjs/core";
import * as Y from "yjs";
import {
  LOCAL_ORIGIN,
  cells as logCells,
  seedSheets,
  sheetStates,
} from "../src/apps/sheets/lib/collaboration/model";
import type { WorkbookCollaboration } from "../src/apps/sheets/lib/collaboration/persistence";
import type { SheetEngine, Snapshot } from "../src/apps/sheets/lib/contract";
import type { DataTools } from "../src/apps/sheets/lib/data/contract";
import { mountUniver } from "../src/apps/sheets/lib/engine/univer";
import type { PivotSettings } from "../src/apps/sheets/lib/pivot/model";
import { suggestPivot } from "../src/apps/sheets/lib/pivot/suggest";

type Value = string | number | boolean | null | ICellData;
const book = (rows: Value[][], more: object = {}): Snapshot =>
  ({
    id: "book",
    name: "Book",
    sheetOrder: ["data"],
    styles: {},
    sheets: {
      data: {
        id: "data",
        name: "Data",
        rowCount: 40,
        columnCount: 8,
        cellData: Object.fromEntries(
          rows.map((row, r) => [
            r,
            Object.fromEntries(
              row.flatMap((cell, c) =>
                cell === null
                  ? []
                  : [
                      [
                        c,
                        typeof cell === "object"
                          ? cell
                          : { v: cell, t: typeof cell === "number" ? 2 : 1 },
                      ],
                    ],
              ),
            ),
          ]),
        ),
      },
    },
    ...more,
  }) as unknown as Snapshot;
const engines: SheetEngine[] = [];
afterEach(() => {
  for (const engine of engines.splice(0)) engine.dispose();
  document.body.replaceChildren();
});
const settle = (ms = 250) => new Promise((resolve) => setTimeout(resolve, ms));

/** The app's engine on a real edit log, with its tools. */
async function open(snapshot: Snapshot, options: { readOnly?: boolean; doc?: Y.Doc } = {}) {
  const doc = options.doc ?? new Y.Doc();
  if (!options.doc) doc.transact(() => seedSheets(doc, snapshot), LOCAL_ORIGIN);
  const container = document.createElement("div");
  container.append(document.createElement("p"));
  document.body.append(container);
  const engine = await mountUniver(container, {
    snapshot,
    dark: false,
    compact: false,
    readOnly: options.readOnly ?? false,
    collaboration: { doc } as WorkbookCollaboration,
  });
  engines.push(engine);
  const univer = headless.made.current;
  const focus = () =>
    univer
      ?.__getInjector()
      .get(headless.core.IUniverInstanceService)
      .focusUnit(snapshot.id as string);
  focus();
  const changes = vi.fn();
  engine.onChange(changes);
  await settle();
  const tools = engine.data as DataTools;
  const at = (row: number, column: number, sheet?: string, of = engine.snapshot()) => {
    const sheets = (of as unknown as IWorkbookData).sheets;
    return sheets[sheet ?? "data"]?.cellData?.[row]?.[column];
  };
  const select = (cell: string) => engine.selectCell?.({ sheetId: "data", cell, deleted: false });
  const undo = async () => {
    await engine.run?.("undo");
    await settle(50);
  };
  /** The column's values, down to the last filled row. */
  const down = (column: number) => {
    const values = Array.from({ length: 40 }, (_, row) => at(row, column)?.v ?? null);
    return values.slice(0, values.findLastIndex((value) => value !== null) + 1);
  };
  /** What another person, or this one after a reload, finds in the edit log. */
  const reopen = () => open(engine.snapshot(), { doc });
  return { engine, tools, at, select, undo, down, doc, changes, container, reopen, focus };
}
const done = { status: "done" };
const TABLE: Value[][] = [
  ["Region", "Kind", "Cost"],
  ["North", "a", 10],
  ["South", "a", 20],
  ["North", "b", 5],
  ["North", "a", 10],
  ["South", "b", 1],
];

describe("tick boxes", () => {
  it("puts boxes in empty and yes/no cells, undone and kept as one step", async () => {
    const { tools, select, undo, engine, at, reopen } = await open(
      book([["Done"], [null, "x"], ["TRUE"], ["words"], [1]]),
    );
    select("A1:A5");
    expect(tools.addCheckboxes()).toEqual({ ...done, cells: 3 });
    expect(JSON.stringify(engine.snapshot().resources)).toContain("checkbox");
    expect(at(3, 0)?.v).toBe("words");
    const again = await reopen();
    expect(JSON.stringify(again.engine.snapshot().resources)).toContain("checkbox");
    await undo();
    expect(JSON.stringify(engine.snapshot().resources)).not.toContain("checkbox");
    expect(at(1, 0)?.v ?? null).toBeNull();
  });
  it("says so where every cell holds something else", async () => {
    const { tools, select } = await open(book([["words"]]));
    select("A1");
    expect(tools.addCheckboxes()).toMatchObject({ status: "blocked" });
  });
  it("covers a whole column's rows under its heading", async () => {
    const { tools, select } = await open(book([["Task", "Done"], ["a"], ["b"], ["c"]]));
    select("B1:B40");
    expect(tools.addCheckboxes()).toEqual({ ...done, cells: 3 });
  });
  it("ticks and clears every selected box with Space, as true and false", async () => {
    const { tools, select, container, at, undo, reopen } = await open(
      book([["Task"], ["a"], ["b"]]),
    );
    select("B2:B3");
    tools.addCheckboxes();
    const space = () =>
      container.firstElementChild?.dispatchEvent(
        new KeyboardEvent("keydown", { key: " ", bubbles: true, cancelable: true }),
      );
    expect(space()).toBe(false);
    expect([at(1, 1), at(2, 1)]).toMatchObject([
      { v: 1, t: 3 },
      { v: 1, t: 3 },
    ]);
    const again = await reopen();
    expect(again.at(1, 1)).toMatchObject({ v: 1, t: 3 });
    space();
    expect(at(1, 1)?.v).toBe(0);
    await undo();
    expect(at(1, 1)?.v).toBe(1);
    // A cell with no box takes a space like any other.
    select("A2");
    expect(space()).toBe(true);
  });
});

describe("drop-downs", () => {
  it("offers what the column holds, sets the list, changes it and takes it away", async () => {
    const { tools, select, engine, undo, reopen } = await open(book(TABLE));
    select("A2:A6");
    const first = tools.choiceList();
    expect(first).toMatchObject({ range: "A2:A6", existing: false, strict: false });
    expect(first?.choices.map(({ value }) => value)).toEqual(["North", "South"]);
    const choices = [...(first?.choices ?? []), { value: "East, far", color: "" }];
    expect(tools.setChoiceList({ choices, strict: true })).toEqual(done);
    select("A3");
    expect(tools.choiceList()).toEqual({ range: "A2:A6", choices, strict: true, existing: true });
    const again = await reopen();
    again.select("A4");
    expect(again.tools.choiceList()?.choices).toEqual(choices);
    // Changing the list from one cell changes it for all of them, in one step.
    tools.setChoiceList({ choices: choices.slice(0, 1), strict: false });
    select("A6");
    expect(tools.choiceList()).toMatchObject({ range: "A2:A6", choices: choices.slice(0, 1) });
    await undo();
    expect(tools.choiceList()?.choices).toEqual(choices);
    expect(tools.removeChoiceList()).toEqual(done);
    expect(tools.choiceList()?.existing).toBe(false);
    expect(JSON.stringify(engine.snapshot().resources)).not.toContain("East");
  });
  it("goes on under the heading of a whole column", async () => {
    const { tools, select } = await open(book(TABLE));
    select("B1:B40");
    expect(tools.choiceList()).toMatchObject({ range: "B2:B40" });
  });
});

const ALL = { scope: "table", header: true, columns: [0, 1, 2] } as const;
describe("removing duplicates", () => {
  it("takes whole rows out and undoes them all at once", async () => {
    const { tools, select, down, undo, reopen } = await open(
      book([...TABLE, ["South", "b", 1], ["West", "c", 2]]),
    );
    select("B3");
    const request = { ...ALL, columns: [0, 1, 2] };
    expect(tools.countDuplicates(request)).toEqual({ removed: 2, remaining: 5 });
    const before = [0, 1, 2].map(down);
    expect(tools.removeDuplicates(request)).toEqual({ ...done, removed: 2, remaining: 5 });
    expect(down(0)).toEqual(["Region", "North", "South", "North", "South", "West"]);
    expect(down(2)).toEqual(["Cost", 10, 20, 5, 1, 2]);
    const again = await reopen();
    expect(again.down(2)).toEqual(["Cost", 10, 20, 5, 1, 2]);
    await undo();
    expect([0, 1, 2].map(down)).toEqual(before);
    expect((await reopen()).down(0)).toEqual(before[0]);
  });
  it("leaves the cells beside the table where they are", async () => {
    const rows = TABLE.map((row, at) => [...row, null, `note ${at}`]);
    const { tools, select, down, undo, reopen } = await open(book(rows));
    select("A2");
    const before = [0, 1, 2, 4].map(down);
    expect(tools.removeDuplicates({ ...ALL, columns: [0] })).toMatchObject({
      removed: 3,
      remaining: 2,
    });
    expect(down(0)).toEqual(["Region", "North", "South"]);
    expect(down(2)).toEqual(["Cost", 10, 20]);
    expect(down(4)).toEqual(before[3]);
    expect((await reopen()).down(0)).toEqual(["Region", "North", "South"]);
    await undo();
    expect([0, 1, 2, 4].map(down)).toEqual(before);
    expect((await reopen()).down(2)).toEqual(before[2]);
  });
  it("keeps the totals under the table and their formulas right", async () => {
    const { tools, select, at } = await open(
      book([...TABLE, ["Total", null, { f: "=SUM(C2:C6)", v: 46, t: 2 }]]),
    );
    select("A2");
    expect(tools.removeDuplicates({ ...ALL, columns: [0, 1, 2] })).toMatchObject({ removed: 1 });
    expect(at(5, 2)?.f).toBe("=SUM(C2:C5)");
  });
  it("says why it can't, and changes nothing when nothing repeats", async () => {
    const { tools, select, changes } = await open(book(TABLE));
    select("A2");
    expect(tools.removeDuplicates({ ...ALL, columns: [] })).toMatchObject({ status: "blocked" });
    changes.mockClear();
    select("G20");
    expect(tools.countDuplicates({ ...ALL, columns: [0] })).toEqual({ removed: 0, remaining: 0 });
    expect(changes).not.toHaveBeenCalled();
  });
});

describe("spaces and separators", () => {
  it("trims text, and leaves numbers, formulas and text like 007 alone", async () => {
    const { tools, select, down, undo, at } = await open(
      book([
        ["Name "],
        ["  Ann   Lee "],
        [" 007 "],
        [5],
        [{ f: '=" x "', v: " x ", t: 1 }],
        ["ok"],
      ]),
    );
    select("A2");
    expect(tools.trimSpaces()).toEqual({ ...done, cells: 3 });
    expect(down(0)).toEqual(["Name", "Ann Lee", "007", 5, " x ", "ok"]);
    expect(at(2, 0)?.t).toBe(1);
    expect(tools.trimSpaces()).toEqual({ ...done, cells: 0 });
    await undo();
    expect(down(0)[1]).toBe("  Ann   Lee ");
  });
  it("splits a column, says what it would replace, and undoes it at once", async () => {
    const { tools, select, down, undo, at, reopen } = await open(
      book([["Lee, Ann, 3", "kept"], ["Roe, Bo"], ["single"], [7]]),
    );
    select("A1:A4");
    expect(tools.splitSource()).toEqual({
      range: "A1:A4",
      texts: ["Lee, Ann, 3", "Roe, Bo", "single"],
    });
    expect(tools.splitReplaces("auto")).toBe(1);
    expect(tools.splitText("auto")).toEqual({ ...done, rows: 2 });
    expect([0, 1, 2].map(down)).toEqual([["Lee", "Roe", "single", 7], ["Ann", "Bo"], [3]]);
    expect(at(0, 2)?.t).toBe(2);
    expect((await reopen()).down(1)).toEqual(["Ann", "Bo"]);
    await undo();
    expect([0, 1].map(down)).toEqual([["Lee, Ann, 3", "Roe, Bo", "single", 7], ["kept"]]);
    expect(tools.splitText("|")).toMatchObject({ status: "blocked" });
  });
  it("adds the columns that the sheet lacks, and one undo takes them away", async () => {
    const { tools, select, at, engine, undo } = await open(
      book([[null, null, null, null, null, null, null, "a;b;c"]]),
    );
    select("H1");
    expect(tools.splitText("auto")).toEqual({ ...done, rows: 1 });
    expect([at(0, 7)?.v, at(0, 8)?.v, at(0, 9)?.v]).toEqual(["a", "b", "c"]);
    await undo();
    const sheet = (engine.snapshot() as unknown as IWorkbookData).sheets.data;
    expect(sheet?.columnCount).toBe(8);
    expect(at(0, 7)?.v).toBe("a;b;c");
  });
});

describe("a column's cells", () => {
  it("reads the table's column under its heading for one selected cell", async () => {
    const { tools, select } = await open(book(TABLE));
    select("C3");
    const column = tools.column();
    expect(column).toMatchObject({ range: "C2:C6", heading: "Cost", dates: false });
    expect(column?.cells.map(({ value }) => value)).toEqual([10, 20, 5, 10, 1]);
    expect(column?.format(1234.5)).toBe("1,234.5");
    select("G30");
    expect(tools.column()).toBeUndefined();
  });
});

describe("names", () => {
  it("adds, uses, goes to, renames and deletes a name", async () => {
    const { tools, select, engine, at, reopen } = await open(
      book([...TABLE, [], [{ f: "=SUM(costs)" }]]),
    );
    select("C2:C6");
    expect(tools.selectedRange()).toBe("'Data'!$C$2:$C$6");
    expect(tools.saveName({ name: "costs", range: "C2:C6" })).toEqual(done);
    await settle();
    expect(at(7, 0)?.v).toBe(46);
    const [name] = tools.names();
    expect(name).toMatchObject({ name: "costs", range: "'Data'!$C$2:$C$6", place: true });
    expect(tools.saveName({ name: "Costs", range: "A1" })).toMatchObject({ status: "blocked" });
    expect(tools.saveName({ name: "x_y", range: "Gone!A1" })).toMatchObject({ status: "blocked" });
    select("A1");
    tools.goToName(name?.id ?? "");
    expect(engine.selection?.().range).toBe("C2:C6");
    expect(tools.saveName({ id: name?.id, name: "spend", range: "C2:C6" })).toEqual(done);
    await settle();
    expect(at(7, 0)?.f).toBe("=SUM(spend)");
    expect((await reopen()).tools.names()).toMatchObject([{ name: "spend" }]);
    expect(tools.removeName(name?.id ?? "")).toEqual(done);
    expect(tools.names()).toEqual([]);
  });
});

const pivotOf = (tools: DataTools, more: Partial<PivotSettings> = {}): PivotSettings => {
  const found = tools.pivotData();
  if (!found) throw new Error("No table");
  return { ...suggestPivot(found.source, found.header, found.columns), ...more };
};
describe("pivot tables", () => {
  const grid = (engine: SheetEngine) => engine.exportCsv(undefined).trim().split("\r\n");
  it("is a formula on a new sheet that follows its data, and one undo takes it away", async () => {
    const { engine, tools, select, undo, doc, reopen } = await open(book(TABLE));
    select("A2");
    expect(tools.addPivot(pivotOf(tools))).toEqual(done);
    await settle();
    expect(engine.activeSheet().name).toBe("Pivot table");
    expect(grid(engine)).toEqual(["Region,Sum of Cost", "North,25", "South,21", "Grand total,46"]);
    const id = engine.activeSheet().id;
    expect(tools.chosenPivot()).toMatchObject({ sheetId: id, row: 0, column: 0, error: undefined });
    // Any of its cells will do, and the settings come back as they were.
    engine.selectCell?.({ sheetId: id, cell: "B3", deleted: false });
    const chosen = tools.chosenPivot();
    expect(chosen?.settings).toEqual({ ...pivotSettings, source: chosen?.settings?.source });
    // The log holds the formula only, not the cells it fills.
    const state = sheetStates(doc).get(id);
    expect(state && logCells(state).size).toBe(1);
    // Someone opening the saved workbook sees the whole table, and nothing is written for it.
    const again = await reopen();
    again.engine.selectCell?.({ sheetId: id, cell: "A1", deleted: false });
    await settle();
    expect(grid(again.engine)).toHaveLength(4);
    expect(again.changes).not.toHaveBeenCalled();
    await undo();
    expect((engine.snapshot() as unknown as IWorkbookData).sheetOrder).toEqual(["data"]);
  });
  const pivotSettings = {
    header: true,
    rows: [{ column: 0 }],
    columns: [],
    values: [{ column: 2, summary: "sum" }],
    filters: [],
    totals: "grand",
    rowOrder: { by: "label", descending: false },
    columnOrder: { by: "label", descending: false },
  };
  it("changes with the panel's settings, one undo for each", async () => {
    const { engine, tools, select, undo } = await open(book(TABLE));
    select("A2");
    tools.addPivot(pivotOf(tools));
    await settle();
    const change = async (more: Partial<PivotSettings>) => {
      const chosen = tools.chosenPivot();
      if (!chosen?.settings) throw new Error("Not a pivot table");
      expect(tools.changePivot(chosen, { ...chosen.settings, ...more })).toEqual(done);
      await settle();
      expect(tools.chosenPivot()?.settings).toMatchObject(more);
      return grid(engine);
    };
    expect(
      await change({ columns: [{ column: 1 }], values: [{ column: 2, summary: "average" }] }),
    ).toHaveLength(5);
    expect(await change({ values: [{ column: 0, summary: "distinct" }] })).toHaveLength(5);
    expect(
      await change({
        columns: [],
        filters: [{ column: 0, values: ["North"] }],
        values: [{ column: 2, summary: "max" }],
      }),
    ).toEqual(["Region,Largest Cost", "North,10", "Grand total,10"]);
    await undo();
    await settle();
    expect(tools.chosenPivot()?.settings).toMatchObject({ values: [{ summary: "distinct" }] });
  });
  it("draws amounts and months as the source writes them, and leaves an empty match empty", async () => {
    const amount = (v: number) => ({ v, t: 2, s: { n: { pattern: '"£"#,##0.00' } } });
    const day = (v: number) => ({ v, t: 2, s: { n: { pattern: "yyyy-mm-dd" } } });
    const { engine, tools, select } = await open(
      book([
        ["Region", "When", "Cost"],
        ["North", day(46023), amount(10.5)],
        ["South", day(46055), amount(4)],
        ["South", day(46056), amount(1)],
      ]),
    );
    select("A2");
    // Used to take £10.50 and 2026-01-01 for text, since the drawn cell holds text.
    expect(pivotOf(tools)).toMatchObject({
      rows: [{ column: 0 }],
      values: [{ column: 2, summary: "sum" }],
    });
    tools.addPivot(
      pivotOf(tools, {
        rows: [{ column: 0 }],
        columns: [{ column: 1, group: "month" }],
        values: [{ column: 2, summary: "sum" }],
      }),
    );
    await settle();
    const id = engine.activeSheet().id;
    const univer = headless.made.current as import("@univerjs/core").Univer;
    const drawn = univer
      .__getInjector()
      .get(headless.core.IUniverInstanceService)
      .getCurrentUnitOfType<import("@univerjs/core").Workbook>(
        headless.core.UniverInstanceType.UNIVER_SHEET,
      )
      ?.getSheetBySheetId(id);
    const row = (at: number) => [0, 1, 2, 3].map((column) => drawn?.getCell(at, column)?.v ?? "");
    // It used to be the plain numbers 46023 and 10.5, then a Chinese month, and 0 for no match.
    expect([1, 2, 3, 4].map(row)).toEqual([
      ["Region", "Jan 2026", "Feb 2026", "Grand total"],
      ["North", "£10.50", "", "£10.50"],
      ["South", "", "£5.00", "£5.00"],
      ["Grand total", "£10.50", "£5.00", "£15.50"],
    ]);
    expect(drawn?.getCell(1, 0)?.interceptorStyle?.bl).toBe(1);
    expect(drawn?.getCell(2, 0)?.interceptorStyle?.bl).toBeUndefined();
  });
  it.each(["month", "quarter", "year"] as const)("groups dates by %s", async (group) => {
    const day = (serial: number) => ({ v: serial, t: 2, s: { n: { pattern: "yyyy-mm-dd" } } });
    const { engine, tools, select } = await open(
      // 1 and 9 January, 2 February and 1 July 2026, and 1 January 2027
      book([
        ["When", "Cost"],
        [day(46023), 1],
        [day(46031), 2],
        [day(46055), 4],
        [day(46204), 8],
        [day(46388), 16],
      ]),
    );
    select("A2");
    tools.addPivot(pivotOf(tools, { rows: [{ column: 0, group }] }));
    await settle();
    // As the sheet shows them: a month is a date with a pattern of its own.
    const pivot = (engine.exportSnapshot?.() as unknown as IWorkbookData | undefined)?.sheets[
      engine.activeSheet().id
    ];
    const shown = grid(engine)
      .slice(1)
      .map((line, row) => {
        const cell = pivot?.cellData?.[row + 1]?.[0];
        const { pattern } = (cell?.s as { n?: { pattern: string } } | undefined)?.n ?? {};
        const [first, ...rest] = line.split(",");
        return [
          pattern ? headless.core.numfmt.format(pattern, Number(first)) : first,
          ...rest,
        ].join();
      });
    expect(shown).toEqual(
      {
        month: ["Jan 2026,3", "Feb 2026,4", "Jul 2026,8", "Jan 2027,16", "Grand total,31"],
        quarter: ["2026 Q1,7", "2026 Q3,8", "2027 Q1,16", "Grand total,31"],
        year: ["2026,15", "2027,16", "Grand total,31"],
      }[group],
    );
    expect(tools.chosenPivot()?.settings?.rows).toEqual([{ column: 0, group }]);
  });
  it("reads the data under a range, or says there is none", async () => {
    const { tools } = await open(book(TABLE));
    expect(tools.pivotData("A1:B6")?.columns.map(({ heading }) => heading)).toEqual([
      "Region",
      "Kind",
    ]);
    expect(tools.pivotData("rubbish")).toBeUndefined();
    expect(tools.pivotData("Gone!A1:B6")).toBeUndefined();
    const source = { sheet: "Data", startRow: 1, endRow: 5, startColumn: 0, endColumn: 2 };
    expect(tools.pivotValues(source, 0)).toEqual([
      { value: "North", shown: "North" },
      { value: "South", shown: "South" },
    ]);
  });
});

describe("a workbook that can't be changed", () => {
  it("lets a viewer look and writes nothing", async () => {
    const { tools, select, changes, engine } = await open(
      book([...TABLE, [{ f: "=UNIQUE(A2:A6)", v: "North", t: 1 }]]),
      { readOnly: true },
    );
    select("A2:A6");
    const before = JSON.stringify(engine.snapshot());
    const settings = pivotOf(tools);
    for (const result of [
      tools.addCheckboxes(),
      tools.setChoiceList({ choices: [{ value: "a", color: "" }], strict: false }),
      tools.removeChoiceList(),
      tools.removeDuplicates({ ...ALL, columns: [0] }),
      tools.trimSpaces(),
      tools.splitText(","),
      tools.addPivot(settings),
      tools.saveName({ name: "costs", range: "C2:C6" }),
      tools.removeName("x"),
    ])
      expect(result).toEqual({ status: "blocked", reason: "This spreadsheet is view only." });
    expect(tools.column()?.range).toBe("A2:A6");
    expect(tools.names()).toEqual([]);
    await settle();
    expect(changes).not.toHaveBeenCalled();
    expect(JSON.stringify(engine.snapshot())).toBe(before);
  });
});

// Several commands that share one undo step used to put only the first back in the shared log.
it("undoes a tool's change for everyone, and leaves what someone else typed meanwhile", async () => {
  const rows = TABLE.map((row, at) => [...row, null, `note ${at}`]);
  const mine = await open(book(rows));
  const theirDoc = new Y.Doc();
  Y.applyUpdate(theirDoc, Y.encodeStateAsUpdate(mine.doc));
  const theirs = await open(mine.engine.snapshot(), { doc: theirDoc });
  mine.doc.on("update", (update: Uint8Array) => Y.applyUpdate(theirDoc, update));
  theirDoc.on("update", (update: Uint8Array) => Y.applyUpdate(mine.doc, update));
  mine.select("A2");
  const before = [0, 1, 2].map(mine.down);
  mine.tools.removeDuplicates({ ...ALL, columns: [0] });
  await settle();
  expect(theirs.down(0)).toEqual(["Region", "North", "South"]);
  theirs.select("E2");
  expect(theirs.tools.splitText(" ")).toEqual({ ...done, rows: 6 });
  await settle();
  expect(mine.at(1, 5)?.v).toBe(1);
  mine.focus();
  await mine.undo();
  await settle();
  expect([0, 1, 2].map(mine.down)).toEqual(before);
  expect([0, 1, 2].map(theirs.down)).toEqual(before);
  expect(theirs.at(1, 5)?.v).toBe(1);
});
