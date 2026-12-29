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
    univer.__getInjector().add(["typed-style", { useValue: { getDefaultStyle: () => ({}) } }]);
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
  SetDocInputStyleCommand: {
    handler: (accessor: { get(token: string): unknown }) => accessor.get("typed-style"),
  },
  ILayoutService: "layout",
  IShortcutService: "shortcuts",
  IEditorService: "editors",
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
import type { DataTools, DuplicateRequest } from "../src/apps/sheets/lib/data/contract";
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
        rowCount: Math.max(40, rows.length),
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
async function open(
  snapshot: Snapshot,
  options: { readOnly?: boolean; commentsLoading?: boolean; doc?: Y.Doc } = {},
) {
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
    commentsLoading: options.commentsLoading ?? false,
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

const ALL: DuplicateRequest = { scope: "table", header: true, columns: [0, 1, 2] };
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
  // The sum used to be 2.25: 1.50 and 3.10 stayed text because they end in 0.
  it("makes amounts that add up, and shows them as they were written", async () => {
    const { engine, tools, select, down, at } = await open(
      book([["Milk, 1.50"], ["Bread, 2.25"], ["Eggs, 3.10"], [null, null, { f: "=SUM(B1:B3)" }]]),
    );
    select("A1:A3");
    expect(tools.splitText("auto")).toEqual({ ...done, rows: 3 });
    await settle();
    expect(down(1)).toEqual([1.5, 2.25, 3.1]);
    expect(at(3, 2)?.v).toBeCloseTo(6.85);
    const { sheets, styles } = engine.snapshot() as unknown as IWorkbookData;
    const style = sheets.data?.cellData?.[0]?.[1]?.s;
    expect(typeof style === "string" ? styles[style] : style).toMatchObject({
      n: { pattern: "0.00" },
    });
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
    expect(tools.removeName(name?.id ?? "")).toMatchObject({ ...done, used: 1 });
    expect(tools.names()).toEqual([]);
  });
  const named = async () => {
    const opened = await open(
      book([
        ["a"],
        [1],
        [2],
        [],
        [{ f: "=SUM(costs)" }],
        [{ f: "=SUM(costs)*2" }],
        [{ f: "=1+1" }],
      ]),
    );
    opened.select("A2:A3");
    opened.tools.saveName({ name: "costs", range: "A2:A3" });
    await settle();
    const removed = opened.tools.removeName(opened.tools.names()[0]?.id ?? "");
    if (removed.status !== "done") throw new Error(removed.reason);
    await settle();
    expect(removed.used).toBe(2);
    expect(opened.at(4, 0)?.f).toBe("=SUM(#REF!)");
    const shown = () => [4, 5, 6].map((row) => [opened.at(row, 0)?.f, opened.at(row, 0)?.v]);
    return { ...opened, restore: removed.restore, shown };
  };
  // The message's Undo used to bring back the name only, and every sum with it stayed #REF!.
  it("puts a deleted name back with the formulas that used it", async () => {
    const { restore, shown, reopen, tools } = await named();
    expect(restore()).toEqual({ ...done, lost: 0 });
    await settle();
    const right = [
      ["=SUM(costs)", 3],
      ["=SUM(costs)*2", 6],
      ["=1+1", 2],
    ];
    expect(shown()).toEqual(right);
    expect(tools.names()).toMatchObject([{ name: "costs", range: "'Data'!$A$2:$A$3" }]);
    expect((await reopen()).at(4, 0)?.f).toBe("=SUM(costs)");
  });
  it("puts it back after another change too, and says which formulas it left alone", async () => {
    const { restore, shown, at, select, tools, undo } = await named();
    select("A5");
    tools.setChoiceList({ choices: [{ value: "x", color: "" }], strict: false });
    const sheet = headless.made.current?.__getInjector().get(headless.core.ICommandService);
    sheet?.syncExecuteCommand("sheet.command.set-range-values", {
      unitId: "book",
      subUnitId: "data",
      value: { 5: { 0: { f: "=SUM(A2:A2)", v: null } } },
    });
    expect(restore()).toEqual({ ...done, lost: 1 });
    await settle();
    expect(shown().slice(0, 2)).toEqual([
      ["=SUM(costs)", 3],
      ["=SUM(A2:A2)", 1],
    ]);
    expect(restore()).toMatchObject({ status: "blocked" });
    await undo();
    expect(tools.names()).toEqual([]);
    expect(at(4, 0)?.f).toBe("=SUM(#REF!)");
  });
  it("leaves it to Ctrl+Z once rows have moved the name's cells", async () => {
    const { restore, tools } = await named();
    await headless.made.current
      ?.__getInjector()
      .get(headless.core.ICommandService)
      .executeCommand("sheet.command.insert-row", {
        unitId: "book",
        subUnitId: "data",
        range: { startRow: 0, endRow: 0, startColumn: 0, endColumn: 7 },
        direction: 0,
      });
    expect(restore()).toMatchObject({
      status: "blocked",
      reason: expect.stringContaining("Ctrl+Z"),
    });
    expect(tools.names()).toEqual([]);
  });
});

const pivotOf = (tools: DataTools, more: Partial<PivotSettings> = {}): PivotSettings => {
  const found = tools.pivotData();
  if (!found) throw new Error("No table");
  return { ...suggestPivot(found.source, found.header, found.columns), ...more };
};
describe("what the tools refuse, and what they say", () => {
  it("keeps to cells it can change safely", async () => {
    const snapshot = book([...TABLE, [null, null, null, "note"]]) as unknown as IWorkbookData;
    Object.assign(snapshot.sheets.data as object, {
      mergeData: [{ startRow: 1, endRow: 1, startColumn: 4, endColumn: 5 }],
    });
    const { tools, select, changes } = await open(snapshot as unknown as Snapshot);
    select("A2");
    expect(tools.removeDuplicates(ALL)).toEqual({
      status: "blocked",
      reason: "Unmerge the merged cells in these rows first.",
    });
    expect(tools.setChoiceList({ choices: [{ value: " ", color: "" }], strict: false })).toEqual({
      status: "blocked",
      reason: "Add at least one choice.",
    });
    expect(tools.removeChoiceList()).toMatchObject({ status: "blocked" });
    expect(tools.saveName({ name: "costs", range: "nowhere" })).toEqual({
      status: "blocked",
      reason: "Enter a range, such as A2:A20.",
    });
    expect(tools.saveName({ name: "costs", range: "Missing!A1:A2" })).toMatchObject({
      status: "blocked",
    });
    expect(tools.pivotData("nowhere")).toBeUndefined();
    expect(tools.pivotData("Missing!A1:B4")).toBeUndefined();
    expect(tools.pivotData("A1:C1")).toBeUndefined();
    expect(changes).not.toHaveBeenCalled();
  });
  it("says how it went when no row repeats another, and changes nothing", async () => {
    const { tools, select, changes } = await open(book([["Name"], ["x"], ["y"]]));
    select("A2");
    expect(tools.removeDuplicates(ALL)).toEqual({ ...done, removed: 0, remaining: 2 });
    expect(changes).not.toHaveBeenCalled();
  });
  it("waits for the comments, which hold on to their cells", async () => {
    const { tools, select, changes } = await open(book(TABLE), { commentsLoading: true });
    select("A2");
    expect(tools.trimSpaces()).toEqual({
      status: "blocked",
      reason: "Wait for comments to finish loading.",
    });
    expect(changes).not.toHaveBeenCalled();
  });
  it("has nothing to do in an empty sheet", async () => {
    const { tools, select, changes } = await open(book([]));
    select("C3");
    expect(tools.pivotData()).toBeUndefined();
    expect(tools.splitSource()).toBeUndefined();
    for (const refused of [
      tools.removeDuplicates(ALL),
      tools.trimSpaces(),
      tools.splitText("auto"),
    ])
      expect(refused).toMatchObject({ status: "blocked" });
    expect(changes).not.toHaveBeenCalled();
  });
  it("offers the whole table again when only some of its columns are in the formula", async () => {
    const { tools, select } = await open(book(TABLE));
    select("A2");
    const { source } = tools.pivotData() as NonNullable<ReturnType<DataTools["pivotData"]>>;
    const used = { ...source, startColumn: 1, endColumn: 1 };
    expect(tools.pivotData(used)?.source).toEqual(source);
    expect(tools.pivotData("B1:B6")?.columns.map(({ heading }) => heading)).toEqual(["Kind"]);
  });
  it("leaves Space alone in a field, with other keys, and on a box that a formula ticks", async () => {
    const { tools, select, container, at, changes } = await open(
      book([["Done"], [{ v: 0, t: 3 }], [{ f: "=1=1" }]]),
    );
    select("A2:A3");
    tools.addCheckboxes();
    await settle();
    changes.mockClear();
    const press = (target: Element, more: KeyboardEventInit = {}) =>
      target.dispatchEvent(
        new KeyboardEvent("keydown", { key: " ", bubbles: true, cancelable: true, ...more }),
      );
    const field = document.createElement("input");
    container.append(field);
    expect(press(field)).toBe(true);
    expect(press(container.firstElementChild as Element, { ctrlKey: true })).toBe(true);
    expect(press(document.body)).toBe(true);
    select("A3");
    press(container.firstElementChild as Element);
    expect(at(2, 0)?.f).toBe("=1=1");
    expect(changes).not.toHaveBeenCalled();
  });
});

/** Formulas as a person would type them, or as they come from Excel. */
describe("the PIVOTBY function", () => {
  it.each<[string, string, string[]]>([
    ["no columns or headers", "A2:A6,,C2:C6,SUM", ["North,25", "South,21", "Grand total,46"]],
    ["only columns", ",B1:B6,C1:C6,SUM,3,,,0", ["Sum of Cost,Kind,", ",a,b", "Total,40,6"]],
    [
      "several functions of one column",
      "A1:A6,,C1:C6,HSTACK(SUM,COUNTA),3,0",
      ["Region,Sum of Cost,Count of Cost", "North,25,3", "South,21,2"],
    ],
    [
      "several columns with one function",
      "A2:A6,,HSTACK(C2:C6,C2:C6),MAX,0,0",
      [",Largest,Largest", "North,10,10", "South,20,20"],
    ],
    [
      "columns ordered by size, the largest first",
      ",B1:B6,C1:C6,SUM,1,,,0,-2",
      [",a,b", "Total,40,6"],
    ],
    [
      "truth and errors as groups",
      "D2:D6,,C2:C6,SUM,0,0",
      ["false,20", "true,15", "#DIV/0!,10", "(blank),1"],
    ],
    ["an error among the values", "A2:A6,,D2:D6,SUM,0,0", ["North,#DIV/0!", "South,0"]],
    ["its order when that is empty", "A2:A6,,C2:C6,SUM,0,0,H1", ["North,25", "South,21"]],
    [
      "months beside another field",
      'HSTACK(A2:A6,IF(ISNUMBER(C2:C6),INT(C2:C6)-DAY(C2:C6)+1,C2:C6&"")),,C2:C6,SUM,0,0',
      ["North,1,25", "South,1,21"],
    ],
    ["one cell", "A2,,C2,SUM,0,0", ["North,10"]],
    ["a filter", "A2:A6,,C2:C6,SUM,0,0,,,,C2:C6>5", ["North,20", "South,20"]],
    ["a condition that fails", "A2:A6,,C2:C6,SUM,0,0,,,,1/0", ["#DIV/0!"]],
    ["a column that is wrong as a whole", "1/0,,C2:C6,SUM", ["#DIV/0!"]],
    ["nothing to group by", ",,C2:C6,SUM", ["#VALUE!"]],
    ["a function it doesn't know", "A2:A6,,C2:C6,MEDIAN", ["#VALUE!"]],
    ["a list with a function it doesn't know", "A2:A6,,C2:C6,HSTACK(SUM,MEDIAN)", ["#VALUE!"]],
    ["more functions than values", "A2:A6,,B2:C6,HSTACK(SUM,MAX,MIN)", ["#VALUE!"]],
    ["columns of different lengths", "A2:A5,,C2:C6,SUM", ["#VALUE!"]],
  ])("works out %s", async (_, args, shown) => {
    const errors: Value[] = [
      "Flag",
      { v: 1, t: 3 },
      { v: 0, t: 3 },
      { v: 1, t: 3 },
      { f: "=1/0" },
      null,
    ];
    const rows = TABLE.map((row, at) => [...row, errors[at] as Value]);
    rows[0]?.push(null, { f: `=PIVOTBY(${args})` } as Value);
    const { engine } = await open(book(rows));
    await settle();
    const lines = engine
      .exportCsv()
      .trimEnd()
      .split("\r\n")
      .map((line) => line.split(",").slice(5).join(",").replace(/,+$/, ""))
      .filter(Boolean);
    expect(lines).toEqual(shown.map((line) => line.replace(/,+$/, "")));
  });
});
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

describe("what a pivot table's filter counts", () => {
  /** The grand total with these values unticked, or with only these ticked. */
  const totalOf = async (rows: Value[][], values: string[], except = true) => {
    const { engine, tools, select } = await open(book([["Who", "Cost"], ...rows]));
    select("A2");
    await settle();
    const settings = pivotOf(tools, {
      rows: [{ column: 0 }],
      values: [{ column: 1, summary: "sum" }],
    });
    const listed = tools.pivotValues({ ...settings.source, startRow: 1 }, 0);
    const filters = [{ column: 0, values, ...(except && { except: true as const }) }];
    expect(tools.addPivot({ ...settings, filters })).toEqual(done);
    await settle();
    expect(tools.chosenPivot()?.settings?.filters).toEqual(filters);
    return { listed, total: engine.exportCsv().trim().split(",").at(-1) };
  };
  // Only the first 1,000 used to be listed, and the others were left out: the total was 999.
  it("counts all but the one unticked of 1,500", async () => {
    const rows = Array.from({ length: 1500 }, (_, at): Value[] => [`customer ${at}`, 1]);
    const { listed, total } = await totalOf(rows, ["customer 7"]);
    expect(listed).toHaveLength(1500);
    expect(total).toBe("1499");
  });
  // The engine took a cell with `*` or `?` for a pattern that matched every ticked value.
  it.each([
    [["A", "B"], false, "3"],
    [["?", "~*"], false, "36"],
    [["*"], true, "47"],
  ])("takes marks for marks: %j, all but these: %s", async (values, except, total) => {
    const rows: Value[][] = [
      ["A", 1],
      ["B", 2],
      ["?", 4],
      ["C", 8],
      ["*", 16],
      ["~*", 32],
    ];
    expect((await totalOf(rows, values, except)).total).toBe(total);
  });
  it("counts worked-out numbers, errors, empty cells and either case under their one box", async () => {
    const rows: Value[][] = [
      [{ f: "=0.1+0.2", v: 0.30000000000000004, t: 2 }, 1],
      ["Apple", 2],
      ["apple", 4],
      [{ f: "=1/0" }, 8],
      [{ f: "=NA()" }, 16],
      [null, 32],
      ["other", 64],
    ];
    const { listed, total } = await totalOf(rows, ["0.3", "Apple"], false);
    expect(listed.map(({ value }) => value)).toEqual(["0.3", "Apple", "#ERROR!", "", "other"]);
    expect(total).toBe("7");
    expect((await totalOf(rows, ["#ERROR!", ""])).total).toBe("71");
  });
  it("adds hours up past a day", async () => {
    const hours = (v: number) => ({ v: v / 24, t: 2, s: { n: { pattern: "hh:mm" } } });
    const { engine, tools, select } = await open(
      book([["Who", "Hours"], ...[8, 8, 8, 8.5].map((each): Value[] => ["Al", hours(each)])]),
    );
    select("B2");
    const column = tools.column();
    expect([column?.format(32.5 / 24, true), column?.format(8 / 24)]).toEqual(["32:30", "08:00"]);
    select("A2");
    tools.addPivot(pivotOf(tools));
    await settle();
    const pivot = (engine.exportSnapshot?.() as unknown as IWorkbookData | undefined)?.sheets[
      engine.activeSheet().id
    ];
    expect(pivot?.cellData?.[1]?.[1]?.s).toMatchObject({ n: { pattern: "[h]:mm" } });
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
it("undoes every part of a tool's change where its rows are now", async () => {
  const mine = await open(book([["Name"], ["x"], ["x"], ["y"], ["x"], ["z"], ["y"]]));
  const theirDoc = new Y.Doc();
  Y.applyUpdate(theirDoc, Y.encodeStateAsUpdate(mine.doc));
  const theirs = await open(mine.engine.snapshot(), { doc: theirDoc });
  const commands = (headless.made.current as import("@univerjs/core").Univer)
    .__getInjector()
    .get(headless.core.ICommandService);
  mine.doc.on("update", (update: Uint8Array) => Y.applyUpdate(theirDoc, update));
  theirDoc.on("update", (update: Uint8Array) => Y.applyUpdate(mine.doc, update));
  mine.select("A2");
  const before = [0].map(mine.down);
  mine.tools.removeDuplicates({ ...ALL, columns: [0] });
  await settle();
  // Only the first of the tool's commands used to be undone by cell, and the rest by row number.
  await commands.executeCommand("sheet.command.insert-row", {
    unitId: theirs.engine.snapshot().id,
    subUnitId: theirs.engine.activeSheet().id,
    range: { startRow: 0, endRow: 0, startColumn: 0, endColumn: 9 },
    direction: 0,
  });
  await settle();
  mine.focus();
  await mine.undo();
  await settle();
  const after = before.map((column) => [null, ...column]);
  expect([0].map(mine.down)).toEqual(after);
  expect([0].map(theirs.down)).toEqual(after);
});
