// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
// The real engine without its canvas, and everything the grid tells a screen reader about it.
import "./drive-ui-dom";
import type { IWorkbookData } from "@univerjs/core";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import * as Y from "yjs";
import type { WorkbookCollaboration } from "../src/apps/sheets/lib/collaboration/persistence";
import type { SheetEngine, Snapshot } from "../src/apps/sheets/lib/contract";

const SHOW = "sheet.operation.set-cell-edit-visible";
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
  const numfmt = fromPreset("@univerjs/sheets-numfmt");
  const create = () => {
    const univer = new core.Univer({
      locale: core.LocaleType.EN_US,
      locales: { [core.LocaleType.EN_US]: {} },
    });
    univer.registerPlugin(sheets.UniverSheetsPlugin);
    univer.registerPlugin(formula.UniverFormulaEnginePlugin);
    univer.registerPlugin(numfmt.UniverSheetsNumfmtPlugin);
    univer
      .__getInjector()
      .get(core.ICommandService)
      .registerCommand({
        id: "sheet.operation.set-cell-edit-visible",
        type: core.CommandType.OPERATION,
        handler: () => true,
      });
    univer.__getInjector().add(["typed-style", { useValue: { getDefaultStyle: () => ({}) } }]);
    return { univer, univerAPI: FUniver.newAPI(univer) };
  };
  const bridge = core.createIdentifier<{
    getEditorDirty(): boolean;
    getEditLocation(): unknown;
  }>("test.bridge");
  const editors = core.createIdentifier<{ getFocusEditor(): unknown }>("test.editors");
  const getFocusEditor = vi.fn();
  const getEditLocation = vi.fn();
  return {
    core,
    sheets,
    formula,
    create,
    bridge,
    editors,
    getFocusEditor,
    getEditLocation,
    current: null as ReturnType<typeof create> | null,
  };
});
vi.mock("@univerjs/core", () => headless.core);
vi.mock("@univerjs/sheets", () => headless.sheets);
vi.mock("@univerjs/presets", () => ({
  defaultTheme: { gray: {} },
  CommandType: headless.core.CommandType,
  LocaleType: headless.core.LocaleType,
  mergeLocales: headless.core.mergeLocales,
  createUniver: () => {
    headless.current = headless.create();
    headless.current.univer
      .__getInjector()
      .add([
        headless.bridge,
        { useValue: { getEditorDirty: () => false, getEditLocation: headless.getEditLocation } },
      ]);
    headless.current.univer
      .__getInjector()
      .add([headless.editors, { useValue: { getFocusEditor: headless.getFocusEditor } }]);
    return headless.current;
  },
}));
vi.mock("@univerjs/preset-sheets-core", () => ({
  UniverSheetsCorePreset: () => ({}),
  SetDocInputStyleCommand: {
    handler: (accessor: { get(token: string): unknown }) => accessor.get("typed-style"),
  },
  IShortcutService: "shortcuts",
  IEditorBridgeService: headless.bridge,
  IEditorService: headless.editors,
  ILayoutService: "layout",
  KeyCode: { F2: 113, ESC: 27 },
  BaseFunction: headless.formula.BaseFunction,
  NumberValueObject: headless.formula.NumberValueObject,
  functionDate: headless.formula.functionDate,
  FormulaDataModel: headless.formula.FormulaDataModel,
  IDescriptionService: headless.formula.IDescriptionService,
  ISheetClipboardService: "clipboard",
}));
vi.mock("@univerjs/preset-sheets-data-validation", () => ({
  UniverSheetsDataValidationPreset: () => ({}),
}));
vi.mock("@univerjs/preset-sheets-conditional-formatting", () => ({
  UniverSheetsConditionalFormattingPreset: () => ({}),
}));
vi.mock("@univerjs/preset-sheets-sort", () => ({ UniverSheetsSortPreset: () => ({}) }));
vi.mock("@univerjs/preset-sheets-filter", () => ({
  UniverSheetsFilterPreset: () => ({}),
  FILTER_MUTATIONS: new Set(),
}));
vi.mock("@univerjs/preset-sheets-find-replace", () => ({
  UniverSheetsFindReplacePreset: () => ({}),
}));
vi.mock("@univerjs/preset-sheets-hyper-link", () => ({
  UniverSheetsHyperLinkPreset: () => ({}),
}));
for (const name of [
  "core",
  "data-validation",
  "conditional-formatting",
  "sort",
  "filter",
  "find-replace",
  "hyper-link",
])
  vi.doMock(`@univerjs/preset-sheets-${name}/locales/en-US`, () => ({ default: {} }));

const { seedSheets } = await import("../src/apps/sheets/lib/collaboration/model");
const { mountUniver } = await import("../src/apps/sheets/lib/engine/univer");
const { createSpeaker, sheetReader } = await import("../src/apps/sheets/lib/engine/speaker");
const { CELL_EDITOR } = await import("../src/apps/sheets/lib/engine/names");

const book = {
  id: "book",
  name: "Budget",
  sheetOrder: ["data", "other"],
  styles: { day: { n: { pattern: "yyyy-mm-dd" } } },
  sheets: {
    data: {
      id: "data",
      name: "Data",
      rowCount: 20,
      columnCount: 6,
      mergeData: [{ startRow: 5, endRow: 6, startColumn: 0, endColumn: 1 }],
      cellData: {
        0: { 1: { v: "Price" }, 2: { v: "Sold" } },
        1: { 0: { v: "Oslo" }, 1: { v: 1200 }, 2: { v: 46000, s: "day" } },
        2: { 0: { v: "Bergen" }, 1: { v: 300 }, 2: { v: 46001, s: "day" } },
        3: { 1: { v: 1500, f: "=SUM(B2:B3)" }, 3: { v: 1, t: 3 } },
        5: { 0: { v: "Notes" } },
      },
    },
    other: { id: "other", name: "Costs", rowCount: 5, columnCount: 5, cellData: {} },
  },
} as unknown as Snapshot & IWorkbookData;

let container: HTMLElement;
let engine: SheetEngine;
const say = vi.fn();
const here = vi.fn();
const facade = () => {
  const workbook = headless.current?.univerAPI.getActiveWorkbook();
  if (!workbook) throw new Error("No workbook");
  return workbook;
};
const select = (range: string) => {
  const sheet = facade().getActiveSheet();
  sheet.setActiveRange(sheet.getRange(range));
};
const settled = () => vi.advanceTimersByTimeAsync(200);
/** Everything said since the last time this was asked. */
const said = async () => {
  await settled();
  // Leaving the cells takes back what was said last.
  const texts = say.mock.calls.map(([text]) => text).filter((text) => text !== "");
  say.mockClear();
  return texts;
};
const edit = (visible: boolean, keycode?: number) =>
  headless.current?.univer
    .__getInjector()
    .get(headless.core.ICommandService)
    .syncExecuteCommand(SHOW, { visible, keycode });

beforeEach(async () => {
  vi.useFakeTimers();
  container = document.createElement("div");
  container.innerHTML = `<div id="${CELL_EDITOR}" tabindex="-1"></div><button>Tab</button>
    <div class="sht-chart-layer"><button id="chart">Chart</button></div>`;
  document.body.append(container);
  engine = await mountUniver(container, {
    snapshot: structuredClone(book),
    dark: false,
    compact: false,
    speech: { say, here },
  });
  select("A1");
  document.getElementById(CELL_EDITOR)?.focus();
  await settled();
  vi.clearAllMocks();
});
afterEach(() => {
  engine.dispose();
  container.remove();
  vi.useRealTimers();
});

it("says only the cell a held arrow key stops at", async () => {
  select("B1");
  await vi.advanceTimersByTimeAsync(30);
  select("B2");
  await vi.advanceTimersByTimeAsync(30);
  select("B4");
  expect(say).not.toHaveBeenCalled();
  expect(await said()).toEqual(["1500, B4, has formula"]);
  select("C2");
  expect(await said()).toEqual(["2025-12-09, C2"]);
  select("F9");
  expect(await said()).toEqual(["blank, F9"]);
  select("A6:B7");
  expect(await said()).toEqual(["Notes, A6 to B7, merged"]);
  // While the keyboard is there, the grid's own description stays as it was.
  expect(here).not.toHaveBeenCalled();
});

it("says a range with its sum, but adds up neither dates, nor text, nor too much", async () => {
  select("B2:B3");
  expect(await said()).toEqual(["B2 to B3 selected, 2 cells, sum 1,500"]);
  select("C2:C3");
  expect(await said()).toEqual(["C2 to C3 selected, 2 cells"]);
  // A number that is followed by a date.
  select("B2:C2");
  expect(await said()).toEqual(["B2 to C2 selected, 2 cells"]);
  select("A2:B3");
  expect(await said()).toEqual(["A2 to B3 selected, 4 cells"]);
  select("D4:E4");
  expect(await said()).toEqual(["D4 to E4 selected, 2 cells"]);
  select("E1:E3");
  expect(await said()).toEqual(["E1 to E3 selected, 3 cells"]);
  select("B1:B20");
  expect(await said()).toEqual(["Column B selected"]);
  facade().getActiveSheet().setRowCount(9000);
  select("E1:F9000");
  expect(await said()).toEqual(["Columns E to F selected"]);
});

it("understands whole columns and rows that come without their ends", async () => {
  const selections = headless.current?.univer
    .__getInjector()
    .get(headless.sheets.SheetsSelectionsService);
  const [selection] = selections?.getCurrentSelections() ?? [];
  if (!selection?.primary) throw new Error("Nothing selected");
  const range = {
    startRow: Number.NaN,
    endRow: Number.NaN,
    startColumn: Number.NaN,
    endColumn: Number.NaN,
  };
  selections?.setSelections([{ ...selection, range }]);
  expect(await said()).toEqual(["All cells selected"]);
  selections?.setSelections([selection, { ...selection, primary: null }]);
  expect(await said()).toEqual(["A1 selected, 1 cell, and 1 more selection"]);
  selections?.setSelections([]);
  expect(await said()).toEqual([]);
});

it("describes the grid from the start, when a cell is already selected", () => {
  const reader = sheetReader(
    facade,
    headless.current?.univer.__getInjector().get(headless.sheets.SheetsSelectionsService) as never,
    () => false,
  );
  createSpeaker({
    reader,
    listening: () => false,
    inCells: () => false,
    editing: () => false,
    speech: { say, here },
  }).dispose();
  expect(here).toHaveBeenCalledExactlyOnceWith("blank, A1");
});

it("says what a key changed in the active editor, including a cell picked for a formula", async () => {
  edit(true);
  const editor = document.getElementById(CELL_EDITOR) as HTMLElement;
  const press = (key: string, init: KeyboardEventInit = {}) =>
    editor.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, ...init }));
  let text = "New date";
  let from = text.length;
  let to = from;
  headless.getFocusEditor.mockReturnValue({
    getDocumentData: () => ({ body: { dataStream: `${text}\r\n` } }),
    getSelectionRanges: () => [{ startOffset: from, endOffset: to }],
  });
  press("ArrowLeft");
  from = to = 7;
  expect(await said()).toEqual(["e"]);
  press("ArrowLeft", { shiftKey: true });
  from = 6;
  expect(await said()).toEqual(["t selected"]);
  press("Backspace");
  text = "New dae";
  to = 6;
  expect(await said()).toEqual(["Deleted t"]);
  press("ArrowLeft", { ctrlKey: true });
  from = to = 4;
  expect(await said()).toEqual(["da"]);
  press("=");
  text = "=";
  from = to = 1;
  expect(await said()).toEqual([]);
  press("ArrowRight");
  text = "=B1";
  from = to = 3;
  expect(await said()).toEqual(["B1"]);
  press("ArrowRight");
  text = "=C1";
  expect(await said()).toEqual(["C1"]);
  press("ArrowLeft");
  edit(false);
  expect(await said()).toEqual(["blank, A1"]);
  headless.getFocusEditor.mockReset();
});

it("drops what it was about to say when typing starts", async () => {
  select("B2");
  edit(true, 53);
  expect(await said()).toEqual([]);
  edit(false);
  expect(await said()).toEqual(["1200, B2"]);
});

it("returns to the cell being edited when Escape cancels a formula reference", async () => {
  select("B2");
  await said();
  edit(true);
  // The first arrow in a formula moves the grid selection too. The edit stays at B2.
  headless.getEditLocation.mockReturnValueOnce({ sheetId: "data", row: 1, column: 1 });
  select("C2");
  expect(await said()).toEqual([]);
  edit(false, 27);
  expect(engine.selectedCell?.()?.cell).toBe("B2");
  expect(await said()).toEqual(["1200, B2"]);
});

it("leaves existing selections and other sheets alone when the editor closes", async () => {
  select("B2:B3");
  await said();
  edit(true);
  headless.getEditLocation.mockReturnValueOnce({ sheetId: "data", row: 1, column: 1 });
  edit(false, 27);
  expect(engine.selection?.()?.range).toBe("B2:B3");
  edit(true);
  headless.getEditLocation.mockReturnValueOnce({ sheetId: "other", row: 0, column: 1 });
  edit(false, 27);
  expect(engine.selection?.()?.range).toBe("B2:B3");
  edit(true);
  edit(false, 27);
  expect(engine.selection?.()?.range).toBe("B2:B3");
  edit(true);
  select("D4");
  edit(false, 13);
  expect(engine.selectedCell?.()?.cell).toBe("D4");
});

it("says the sheet first on another sheet, also from its tab", async () => {
  container.querySelector("button")?.focus();
  facade().setActiveSheet("other");
  select("A1");
  expect(await said()).toEqual(["Costs. blank, A1"]);
  // The keyboard is not in the cells, so their description can follow.
  expect(here).toHaveBeenLastCalledWith("blank, A1");
});

it("says a new value where the selection stays, and not what is being typed", async () => {
  select("B3");
  await said();
  edit(true, 53);
  expect(await said()).toEqual([]);
  facade().getActiveSheet().getRange("B3").setValue(5);
  edit(false);
  expect(await said()).toEqual(["5"]);
  // Committed with Enter: the cell below it.
  edit(true, 54);
  facade().getActiveSheet().getRange("B3").setValue(6);
  edit(false);
  select("B4");
  expect(await said()).toEqual([expect.stringMatching(/, B4, has formula$/)]);
  // Opened to look, and closed with Escape.
  edit(true, 113);
  expect(await said()).toEqual(["Editing =SUM(B2:B3)"]);
  edit(false);
  expect(await said()).toEqual([expect.stringMatching(/, B4, has formula$/)]);
  select("A2");
  await said();
  edit(true, 113);
  expect(await said()).toEqual(["Editing Oslo"]);
  // Closing one that was not open says nothing.
  edit(false);
  await said();
  edit(false);
  expect(await said()).toEqual([]);
});

// The edit log replays an undo as it does someone else's edit, and this one was silent too.
it.each(["alone", "with an edit log"])("says what undo brought back, %s", async (log) => {
  if (log !== "alone") {
    engine.dispose();
    const doc = new Y.Doc();
    seedSheets(doc, structuredClone(book));
    engine = await mountUniver(container, {
      snapshot: structuredClone(book),
      dark: false,
      compact: false,
      collaboration: { doc, readOnly: false } as WorkbookCollaboration,
      speech: { say, here },
    });
  }
  select("A2");
  await said();
  const injector = headless.current?.univer.__getInjector();
  injector?.get(headless.core.IUniverInstanceService).focusUnit("book");
  // Delete: unlike typing, its undo does not select the cell again.
  await injector
    ?.get(headless.core.ICommandService)
    .executeCommand("sheet.command.clear-selection-content");
  expect(await said()).toEqual(["blank"]);
  await headless.current?.univerAPI.undo();
  expect(await said()).toEqual(["Oslo"]);
});

it("keeps someone else's edit to itself, and does not mistake it for a change here", async () => {
  select("A2");
  await said();
  const commands = headless.current?.univer.__getInjector().get(headless.core.ICommandService);
  const theirs = (v: string) =>
    commands?.syncExecuteCommand(
      "sheet.mutation.set-range-values",
      { unitId: "book", subUnitId: "data", cellValue: { 1: { 0: { v } } } },
      { fromCollab: true },
    );
  theirs("Rome");
  expect(await said()).toEqual([]);
  select("A3");
  select("A2");
  expect(await said()).toEqual([]);
  // Theirs while a move of mine is still to be spoken.
  select("A3");
  theirs("Lima");
  expect(await said()).toEqual(["Bergen, A3"]);
  // Theirs while I am in the toolbar: coming back describes what is there now.
  select("A2");
  await said();
  (document.activeElement as HTMLElement).blur();
  theirs("Quito");
  expect(await said()).toEqual([]);
  expect(here).toHaveBeenLastCalledWith("Quito, A2");
  // The same once leaving the cells has long been dealt with.
  theirs("Cusco");
  expect(await said()).toEqual([]);
  expect(here).toHaveBeenLastCalledWith("Cusco, A2");
});

it("is silent for a chart or anything outside, and describes itself to who comes back", async () => {
  for (const place of [document.getElementById("chart"), document.body]) {
    (document.activeElement as HTMLElement).blur();
    place?.focus();
    select(place === document.body ? "B2" : "A2");
    expect(await said()).toEqual([]);
  }
  expect(here).toHaveBeenLastCalledWith("1200, B2");
});

it("marks cells with a comment", async () => {
  engine.registerCommentAnchors?.({ c1: { sheetId: "data", cell: "A3", deleted: false } });
  engine.markComments?.(["c1"]);
  select("A3");
  expect(await said()).toEqual(["Bergen, A3, has comment"]);
});

it("reads the headings of the active cell, frozen ones first", async () => {
  const held = { ctrlKey: true, altKey: true, shiftKey: true, bubbles: true };
  const ask = (code: string) =>
    document
      .getElementById(CELL_EDITOR)
      ?.dispatchEvent(new KeyboardEvent("keydown", { key: code, code, ...held }));
  select("B3");
  await said();
  ask("KeyC");
  ask("KeyR");
  expect(await said()).toEqual(["Price, B1", "Bergen, A3"]);
  select("F9");
  await said();
  ask("KeyC");
  ask("KeyR");
  expect(await said()).toEqual(["Column F has no heading", "Row 9 has no heading"]);
  const sheet = facade().getActiveSheet();
  sheet.setFrozenRows(2);
  sheet.setFrozenColumns(2);
  select("B3");
  await said();
  ask("KeyC");
  ask("KeyR");
  expect(await said()).toEqual(["1200, B2", "300, B3"]);
  headless.current?.univer
    .__getInjector()
    .get(headless.sheets.SheetsSelectionsService)
    .setSelections([]);
  await said();
  ask("KeyC");
  edit(true, 113);
  expect(await said()).toEqual(["Editing blank"]);
});

it("gives Tab back to the page after Escape", () => {
  const press = (key: string) =>
    document
      .getElementById(CELL_EDITOR)
      ?.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
  press("Escape");
  expect(say).toHaveBeenLastCalledWith("Press Tab to leave the grid");
  // The engine must know that its button has the keys, or Enter would move between cells.
  const button = container.querySelector("button") as HTMLElement;
  button.dataset.uComp = "button";
  button.focus();
  const contexts = headless.current?.univer.__getInjector().get(headless.core.IContextService);
  expect(contexts?.getContextValue(headless.core.FOCUSING_UNIVER_EDITOR)).toBe(false);
});
