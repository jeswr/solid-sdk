// AUTHORED-BY Claude Opus 5.6
import { afterEach, beforeEach, expect, it, vi } from "vitest";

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
  const sheetsFormula = fromPreset("@univerjs/sheets-formula");
  fromPreset("@univerjs/sheets-formula/facade");
  /** The real formula engine, set up with the functions the app gives its preset. */
  const create = (functions: unknown) => {
    const univer = new core.Univer({
      locale: core.LocaleType.EN_US,
      locales: { [core.LocaleType.EN_US]: {} },
    });
    univer.registerPlugin(sheets.UniverSheetsPlugin);
    univer.registerPlugin(formula.UniverFormulaEnginePlugin, { function: functions });
    univer.registerPlugin(sheetsFormula.UniverSheetsFormulaPlugin);
    univer.__getInjector().add(["typed-style", { useValue: { getDefaultStyle: () => ({}) } }]);
    return { univer, univerAPI: FUniver.newAPI(univer) };
  };
  return { core, sheets, formula, sheetsFormula, create };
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

import type { ICellData, IWorkbookData } from "@univerjs/core";
import * as Y from "yjs";
import {
  LOCAL_ORIGIN,
  cells as logCells,
  seedSheets,
  sheetStates,
} from "../src/apps/sheets/lib/collaboration/model";
import type { WorkbookCollaboration } from "../src/apps/sheets/lib/collaboration/persistence";
import type { Snapshot } from "../src/apps/sheets/lib/contract";
import { mountUniver } from "../src/apps/sheets/lib/engine/univer";
import { sanitizeCellLinks, sanitizeWorkbookLinks } from "../src/apps/sheets/lib/hyperlinks";

const WEB = "https://pictures.example/seen.png";
const HELD = "data:image/png;base64,AAAA";
const requested: string[] = [];

beforeEach(() => {
  requested.length = 0;
  vi.stubGlobal(
    "Image",
    class {
      set src(value: string) {
        requested.push(value);
      }
    },
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
});

const book = (cells: Record<number, Record<number, unknown>>, more: object = {}): Snapshot =>
  ({
    id: "book",
    name: "Book",
    sheetOrder: ["data"],
    styles: {},
    sheets: {
      data: { id: "data", name: "Data", rowCount: 5, columnCount: 5, cellData: cells },
    },
    ...more,
  }) as unknown as Snapshot;
const pictureCell = (source: string, text = ""): ICellData =>
  ({
    p: {
      id: "d",
      documentStyle: {},
      drawings: { one: { drawingId: "one", source } },
      drawingsOrder: ["one"],
      body: { dataStream: `\b${text}\r\n`, customBlocks: [{ startIndex: 0, blockId: "one" }] },
    },
  }) as unknown as ICellData;
const cellAt = (snapshot: Snapshot, row: number, column: number) =>
  (snapshot as unknown as IWorkbookData).sheets.data?.cellData?.[row]?.[column];
const settle = () => new Promise((resolve) => setTimeout(resolve, 300));

it("shows the address an IMAGE formula names and loads nothing", async () => {
  const doc = new Y.Doc();
  const snapshot = book({ 0: { 0: { f: `=IMAGE("${WEB}")` } } });
  doc.transact(() => seedSheets(doc, snapshot), LOCAL_ORIGIN);
  const engine = await mountUniver({} as HTMLElement, {
    snapshot,
    dark: false,
    compact: true,
    collaboration: { doc, readOnly: false } as unknown as WorkbookCollaboration,
  });
  await vi.waitFor(() => expect(cellAt(engine.snapshot(), 0, 0)?.v).toBe(WEB));

  // From another person, through the edit log.
  const state = sheetStates(doc).get("data");
  if (!state) throw new Error("The sheet was not seeded");
  const [rows, columns] = [state.get("rowIds"), state.get("colIds")] as Y.Array<string>[];
  const at = (row: number, column: number) => `${rows?.get(row)}|${columns?.get(column)}`;
  doc.transact(() => {
    logCells(state).set(at(1, 0), { f: `=IMAGE("${WEB}?log", "a picture", 1)` });
    logCells(state).set(at(2, 0), pictureCell(`${WEB}?drawing`, "Total"));
  }, "elsewhere");
  await vi.waitFor(() => expect(cellAt(engine.snapshot(), 1, 0)?.v).toBe(`${WEB}?log`));
  expect(cellAt(engine.snapshot(), 2, 0)).toMatchObject({ v: "Total" });
  expect(cellAt(engine.snapshot(), 2, 0)?.p).toBeFalsy();

  // From an Excel file.
  expect(engine.importSheets?.(book({ 0: { 0: { f: `=IMAGE("${WEB}?file")` } } }))).toEqual({
    status: "imported",
    sheets: 1,
    leftOut: [],
  });
  await vi.waitFor(() => {
    const saved = engine.snapshot() as unknown as IWorkbookData;
    expect(saved.sheets[saved.sheetOrder[1] as string]?.cellData?.[0]?.[0]?.v).toBe(`${WEB}?file`);
  });
  await settle();
  expect(requested).toEqual([]);
  engine.dispose();
});

it("turns a cell with a web picture into plain text, and keeps a picture held in the file", () => {
  expect(sanitizeCellLinks(pictureCell(WEB, "Total"))).toEqual({ p: null, v: "Total", t: 1 });
  expect(sanitizeCellLinks(pictureCell(WEB))).toEqual({ p: null, v: WEB, t: 1 });
  expect(sanitizeCellLinks(pictureCell(HELD))).toEqual(pictureCell(HELD));
  const background = {
    p: { id: "d", documentStyle: { background: { source: WEB } } },
  } as unknown as ICellData;
  expect(sanitizeCellLinks(background)).toEqual({ p: null, v: WEB, t: 1 });
});

it("drops a web picture used to fill text from every style in a workbook", () => {
  const fill = { bl: 1, textFill: { type: "picture", picture: { source: WEB } } };
  const held = { textFill: { type: "picture", picture: { source: HELD } } };
  const rules = { data: [{ rule: { style: fill } }] };
  const safe = sanitizeWorkbookLinks(
    book(
      { 0: { 0: { v: 1, s: fill }, 1: { v: 2, s: "named" }, 2: { v: 3, s: held } } },
      {
        styles: { named: fill },
        defaultStyle: fill,
        resources: [
          { name: "SHEET_CONDITIONAL_FORMATTING_PLUGIN", data: JSON.stringify(rules) },
          { name: "BROKEN", data: "{" },
          { name: "EMPTY" },
          { name: "PLAIN", data: '{ "a": 1 }' },
        ],
      },
    ),
  );
  expect(JSON.stringify(safe)).not.toContain(WEB);
  expect(cellAt(safe, 0, 0)).toEqual({ v: 1, s: { bl: 1 } });
  expect(cellAt(safe, 0, 2)).toEqual({ v: 3, s: held });
  expect(safe.styles).toEqual({ named: { bl: 1 } });
  expect(safe.resources).toEqual([
    {
      name: "SHEET_CONDITIONAL_FORMATTING_PLUGIN",
      data: JSON.stringify({ data: [{ rule: { style: { bl: 1 } } }] }),
    },
    { name: "BROKEN", data: "{" },
    { name: "EMPTY" },
    { name: "PLAIN", data: '{ "a": 1 }' },
  ]);
  // A single cell, as the edit log and pasted cells deliver it, is never changed in place.
  const cell = { v: 1, s: fill } as unknown as ICellData;
  expect(sanitizeCellLinks(cell)).toEqual({ v: 1, s: { bl: 1 } });
  expect(fill.textFill).toBeDefined();
});
