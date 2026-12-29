// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6

import type { ICellData, IWorkbookData } from "@univerjs/core";
import type { FormulaDataModel } from "@univerjs/preset-sheets-core";
import type { IFindQuery, IFindReplaceService } from "@univerjs/preset-sheets-find-replace";
import { describe, expect, it, vi } from "vitest";
import * as Y from "yjs";

const headless = await vi.hoisted(async () => {
  const { createRequire } = await import("node:module");
  const require = createRequire(import.meta.url);
  const fromCore = createRequire(require.resolve("@univerjs/preset-sheets-core"));
  const fromFilter = createRequire(require.resolve("@univerjs/preset-sheets-filter"));
  const fromSort = createRequire(require.resolve("@univerjs/preset-sheets-sort"));
  const fromFind = createRequire(require.resolve("@univerjs/preset-sheets-find-replace"));
  const fromLink = createRequire(require.resolve("@univerjs/preset-sheets-hyper-link"));
  const core = require("@univerjs/core") as typeof import("@univerjs/core");
  const sheets = require("@univerjs/sheets") as typeof import("@univerjs/sheets");
  const { FUniver } = require("@univerjs/core/facade") as typeof import("@univerjs/core/facade");
  require("@univerjs/sheets/facade");
  const formula = fromCore("@univerjs/engine-formula");
  fromCore("@univerjs/engine-formula/facade");
  const sheetsFormula = fromCore("@univerjs/sheets-formula");
  const sheetsUI = fromCore("@univerjs/sheets-ui");
  const docs = fromCore("@univerjs/docs");
  const validation = fromCore("@univerjs/data-validation");
  const sheetsValidation = fromCore("@univerjs/sheets-data-validation");
  const sort = fromSort("@univerjs/sheets-sort");
  const filter = fromFilter("@univerjs/sheets-filter");
  fromFilter("@univerjs/sheets-filter/facade");
  const find = fromFind("@univerjs/find-replace");
  const sheetsFind = fromFind("@univerjs/sheets-find-replace");
  const hyperlinks = fromLink("@univerjs/sheets-hyper-link");
  fromLink("@univerjs/sheets-hyper-link/facade");
  fromFind("@univerjs/sheets-find-replace/facade");
  const render = fromFind("@univerjs/engine-render");
  const { BehaviorSubject } = fromFind("rxjs");
  const create = () => {
    const scrollToRange = vi.fn(() => true);
    const univer = new core.Univer({
      locale: core.LocaleType.EN_US,
      locales: { [core.LocaleType.EN_US]: {} },
    });
    univer.registerPlugin(sheets.UniverSheetsPlugin);
    univer.registerPlugin(docs.UniverDocsPlugin);
    univer.registerPlugin(formula.UniverFormulaEnginePlugin);
    univer.registerPlugin(sheetsFormula.UniverSheetsFormulaPlugin);
    univer.registerPlugin(validation.UniverDataValidationPlugin);
    univer.registerPlugin(sheetsValidation.UniverSheetsDataValidationPlugin);
    univer.registerPlugin(sort.UniverSheetsSortPlugin);
    univer.registerPlugin(filter.UniverSheetsFilterPlugin);
    univer.registerPlugin(hyperlinks.UniverSheetsHyperLinkPlugin);
    const injector = univer.__getInjector();
    injector.add([find.IFindReplaceService, { useClass: find.FindReplaceService }]);
    // Only the canvas is absent: real provider, search model, replace commands and DI.
    injector.add([
      render.IRenderManagerService,
      {
        useValue: {
          getRenderUnitById: () => ({
            with: () => ({
              // biome-ignore lint/style/useNamingConvention: Univer observable
              currentSkeleton$: new BehaviorSubject(null),
              getCurrentSkeleton: () => null,
              makeDirty: vi.fn(),
              scrollToRange,
            }),
          }),
        },
      },
    ]);
    const controller = injector.createInstance(sheetsFind.SheetsFindReplaceController) as {
      dispose(): void;
    };
    const commands = injector.get(core.ICommandService);
    commands.registerCommand(filter.SmartToggleSheetsFilterCommand);
    commands.registerCommand(sheetsUI.ScrollToCellCommand);
    for (const command of [find.OpenReplaceDialogOperation, find.ReplaceCurrentMatchCommand])
      commands.registerCommand(command);
    const editLink = vi.fn(() => true);
    for (const id of [
      "sheet.operation.insert-hyper-link",
      "sheet.operation.open-hyper-link-edit-panel",
    ])
      commands.registerCommand({ id, type: core.CommandType.OPERATION, handler: editLink });
    univer.__getInjector().add(["typed-style", { useValue: { getDefaultStyle: () => ({}) } }]);
    const api = FUniver.newAPI(univer);
    const dispose = univer.dispose.bind(univer);
    univer.dispose = () => {
      const service = injector.get(find.IFindReplaceService) as IFindReplaceService;
      for (const provider of service.getProviders()) provider.terminate();
      controller.dispose();
      dispose();
    };
    return { univer, univerAPI: api, scrollToRange, editLink };
  };
  return {
    core,
    sheets,
    formula,
    sheetsValidation,
    render,
    sheetsUI,
    sort,
    filter,
    find,
    create,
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
    return headless.current;
  },
}));
vi.mock("@univerjs/preset-sheets-core", () => ({
  ...headless.formula,
  IRenderManagerService: headless.render.IRenderManagerService,
  SheetSkeletonManagerService: headless.sheetsUI.SheetSkeletonManagerService,
  UniverSheetsCorePreset: () => ({}),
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
  ...headless.sheetsValidation,
  UniverSheetsDataValidationPreset: () => ({}),
}));
vi.mock("@univerjs/preset-sheets-conditional-formatting", () => ({
  UniverSheetsConditionalFormattingPreset: () => ({}),
}));
vi.mock("@univerjs/preset-sheets-sort", () => ({
  ...headless.sort,
  UniverSheetsSortPreset: () => ({}),
}));
vi.mock("@univerjs/preset-sheets-filter", () => ({
  ...headless.filter,
  UniverSheetsFilterPreset: () => ({}),
}));
vi.mock("@univerjs/preset-sheets-find-replace", () => ({
  ...headless.find,
  UniverSheetsFindReplacePreset: () => ({}),
}));
vi.mock("@univerjs/preset-sheets-hyper-link", () => ({
  UniverSheetsHyperLinkPreset: () => ({}),
  InsertHyperLinkOperation: { id: "sheet.operation.insert-hyper-link" },
  OpenHyperLinkEditPanelOperation: { id: "sheet.operation.open-hyper-link-edit-panel" },
}));

import { readCharts, withCharts } from "../src/apps/sheets/lib/charts/spec";
import {
  axes,
  LOCAL_ORIGIN,
  seedSheets,
  sheetStates,
} from "../src/apps/sheets/lib/collaboration/model";
import type { WorkbookCollaboration } from "../src/apps/sheets/lib/collaboration/persistence";
import { currentCommentAnchor } from "../src/apps/sheets/lib/comments/anchors";
import type { MountEngineOptions } from "../src/apps/sheets/lib/contract";
import { mountUniver } from "../src/apps/sheets/lib/engine/univer";
import { csvToGrid, inferDescriptor, parseDescriptor } from "../src/apps/sheets/lib/model";
import { harness, snapshot } from "./sheets-workbook-helpers";

async function mount(
  data = snapshot("Name,Score\nZoe,3\nAmy,1\nBob,2", true),
  options: Partial<MountEngineOptions> = {},
) {
  const engine = await mountUniver({} as HTMLElement, {
    snapshot: data,
    dark: false,
    compact: true,
    ...options,
  });
  const current = headless.current as ReturnType<typeof headless.create>;
  current.univer
    .__getInjector()
    .get(headless.core.IUniverInstanceService)
    .focusUnit(data.id as string);
  const sheet = () => {
    const sheet = current.univerAPI.getActiveWorkbook()?.getActiveSheet();
    if (!sheet) throw new Error("Missing active sheet");
    return sheet;
  };
  sheet().setActiveRange(sheet().getDataRange());
  const commands = current.univer.__getInjector().get(headless.core.ICommandService);
  return { engine, current, sheet, commands };
}

async function find(f: Awaited<ReturnType<typeof mount>>, query: Partial<IFindQuery>) {
  const service = f.current.univer
    .__getInjector()
    .get(headless.find.IFindReplaceService) as IFindReplaceService;
  const provider = [...service.getProviders()][0];
  if (!provider) throw new Error("Missing find provider");
  const models = await provider.find({
    findString: "cat",
    caseSensitive: false,
    matchesTheWholeCell: false,
    matchesTheWholeWord: false,
    findBy: headless.find.FindBy.VALUE,
    findDirection: headless.find.FindDirection.ROW,
    findScope: headless.find.FindScope.SUBUNIT,
    replaceRevealed: true,
    ...query,
  });
  const model = models[0];
  if (!model) throw new Error("Missing find model");
  return model;
}

async function peers(data = snapshot("Name,Score\nZoe,3\nAmy,1\nBob,2", true), readOnly = false) {
  const a = new Y.Doc();
  seedSheets(a, data);
  const b = new Y.Doc();
  Y.applyUpdate(b, Y.encodeStateAsUpdate(a));
  const left = await mount(structuredClone(data), {
    collaboration: { doc: a, readOnly: false } as WorkbookCollaboration,
  });
  const right = await mount(structuredClone(data), {
    readOnly,
    collaboration: { doc: b, readOnly } as WorkbookCollaboration,
  });
  const sync = () => {
    Y.applyUpdate(b, Y.encodeStateAsUpdate(a));
    Y.applyUpdate(a, Y.encodeStateAsUpdate(b));
  };
  const dispose = () => {
    left.engine.dispose();
    right.engine.dispose();
    a.destroy();
    b.destroy();
  };
  return { left, right, a, b, sync, dispose };
}

function peerAxes(doc: Y.Doc) {
  const state = sheetStates(doc).get("data");
  if (!state) throw new Error("Missing peer sheet");
  return axes(state);
}

it.each([
  true,
  false,
])("keeps a personal view out of saves, downloads and the edit log (viewer: %s)", async (readOnly) => {
  const data = snapshot("Name,Score,Ready\nZoe,3,\nAmy,1,\nBob,2,", true);
  const cells = (
    data.sheets as unknown as Record<string, { cellData: Record<number, Record<number, unknown>> }>
  ).data?.cellData;
  if (!cells?.[1] || !cells[2] || !cells[3]) throw new Error("Missing test cells");
  cells[1][1] = { v: 3, t: 2 };
  cells[2][2] = { v: 0, t: 3 };
  cells[3][2] = { v: 1, t: 3 };
  const f = await mount(data, { readOnly });
  const { engine, sheet } = f;
  const id = engine.activeSheet().id;
  const base = engine.snapshot();
  const change = vi.fn();
  engine.onChange(change);
  try {
    const grid = engine.filterCells?.(id);
    const styled = vi.spyOn(sheet().getSheet(), "getCell");
    expect(grid?.cell(1, 0)).toBe("Zoe");
    expect(grid?.cell(1, 1)).toBe(3);
    expect(grid?.cell(1, 2)).toBe("");
    expect(grid?.cell(5, 2)).toBe("");
    expect(grid?.cell(2, 2)).toBe("FALSE");
    expect(grid?.cell(3, 2)).toBe("TRUE");
    // A long preview only needs values. Do not compute every cell's styling and markers.
    expect(styled).not.toHaveBeenCalled();
    styled.mockRestore();
    expect(engine.filterCells?.("missing")).toBeUndefined();
    engine.filterView?.(id, new Set([1, 3]));
    expect(sheet().getSheet().getRowVisible(1)).toBe(false);
    expect(sheet().getSheet().getRowVisible(2)).toBe(true);
    expect(sheet().getSheet().getRowVisible(3)).toBe(false);
    expect(engine.snapshot()).toEqual(base);
    expect(engine.exportCsv()).toContain("Zoe,3");
    expect(change).not.toHaveBeenCalled();
    engine.filterView?.(id, new Set());
    expect(sheet().getSheet().getRowVisible(1)).toBe(true);
    await engine.toggleFilter?.();
    sheet()
      .getFilter()
      ?.setColumnFilterCriteria(0, { colId: 0, filters: { filters: ["Amy", "Bob"] } });
    const shared = engine.snapshot();
    engine.filterView?.(id, new Set([2]));
    const underlying = engine.filterCells?.(id);
    expect(underlying?.visible?.(1)).toBe(false);
    expect(underlying?.visible?.(2)).toBe(true);
    expect(sheet().getSheet().getRowVisible(1)).toBe(false);
    expect(sheet().getSheet().getRowVisible(2)).toBe(false);
    expect(sheet().getSheet().getRowVisible(3)).toBe(true);
    expect(engine.snapshot()).toEqual(shared);
    engine.filterView?.(id, new Set());
    expect(sheet().getSheet().getRowVisible(1)).toBe(false);
    expect(sheet().getSheet().getRowVisible(2)).toBe(true);
    engine.filterView?.(id, new Set([3]));
    engine.load(base);
    expect(sheet().getSheet().getRowVisible(3)).toBe(true);
  } finally {
    engine.dispose();
  }
  expect(() => engine.filterView?.(id, new Set())).not.toThrow();
  expect(engine.filterCells?.(id)).toBeUndefined();
});

it("clears a viewer's saved filter in exported snapshots after a remote structural change", async () => {
  const saved = await mount();
  await saved.engine.toggleFilter?.();
  saved
    .sheet()
    .getFilter()
    ?.setColumnFilterCriteria(0, {
      colId: 0,
      filters: { filters: ["Amy"] },
    });
  saved.current.univerAPI
    .getActiveWorkbook()
    ?.getSheetBySheetId("other")
    ?.getRange("A1:A2")
    .createFilter()
    ?.setColumnFilterCriteria(0, {
      colId: 0,
      filters: { filters: ["Two"] },
    });
  const data = saved.engine.snapshot();
  saved.engine.dispose();
  const p = await peers(data, true);
  try {
    expect(p.right.sheet().getFilter()?.getFilteredOutRows()).toEqual([1, 3]);
    expect(
      await p.left.commands.executeCommand("sheet.command.remove-row", {
        unitId: "original",
        subUnitId: "data",
        range: { startRow: 2, endRow: 2, startColumn: 0, endColumn: 1 },
      }),
    ).toBe(true);
    p.sync();
    expect(p.right.sheet().getFilter()).toBeNull();
    const snapshot = p.right.engine.snapshot();
    expect(JSON.stringify(snapshot.resources)).not.toContain("Amy");
    expect(JSON.stringify(snapshot.resources)).toContain("Two");
    p.right.engine.load(snapshot);
    expect(p.right.sheet().getFilter()).toBeNull();
    p.right.engine.setReadOnly(false);
    expect(p.right.sheet().getFilter()).toBeNull();
  } finally {
    p.dispose();
  }
});

it.each([
  "range",
  "sheet",
] as const)("collaborates %s sorts without formulas and keeps no-op sorts off earlier undo steps", async (scope) => {
  const p = await peers(snapshot("Name,Note\nZoe,Keep\nAmy\nBob,Tail"));
  const original = p.left.engine.exportCsv();
  const remoteWrites = vi.fn();
  p.b.on("update", (_update, origin) => {
    if (origin === LOCAL_ORIGIN) remoteWrites();
  });
  try {
    const sort = () =>
      p.left.engine.sortRange?.({ scope, column: 0, ascending: true, header: true });
    expect(sort()).toEqual({ status: "sorted" });
    p.sync();
    const sorted = "Name,Note\r\nAmy,\r\nBob,Tail\r\nZoe,Keep\r\n";
    expect(p.right.engine.exportCsv()).toBe(sorted);
    expect(p.right.sheet().getRange("B2").getValue()).toBeNull();
    expect(sort()).toEqual({ status: "sorted" });
    expect(await p.left.current.univerAPI.undo()).toBe(true);
    p.sync();
    expect(p.right.engine.exportCsv()).toBe(sorted);
    expect(await p.left.current.univerAPI.undo()).toBe(true);
    p.sync();
    expect(p.right.engine.exportCsv()).toBe(original);
    expect(await p.left.current.univerAPI.redo()).toBe(true);
    p.sync();
    expect(p.right.engine.exportCsv()).toBe(sorted);
    expect(remoteWrites).not.toHaveBeenCalled();
    expect(
      p.right.current.univer
        .__getInjector()
        .get(headless.core.IUndoRedoService)
        .getUndoRedoStatus("original").undos,
    ).toBe(0);
  } finally {
    p.dispose();
  }
});

it("collaborates a sort as one stable-ID history step, including blanks, styles and formulas", async () => {
  const data = snapshot("Name,Score,Note,Outside\nZoe,3,Note,Z\nAmy,1,,A\nBob,2,Tail,B");
  const sheet = (data as unknown as IWorkbookData).sheets.data;
  if (!sheet?.cellData?.[1]) throw new Error("Missing test cells");
  sheet.cellData[1][2] = { f: "=B2*10", s: { bl: 1 } };
  const p = await peers(data);
  const transactions = vi.fn();
  p.a.on("afterTransaction", (transaction) => {
    if (transaction.origin === LOCAL_ORIGIN) transactions();
  });
  const before = peerAxes(p.a);
  const original = p.left.engine.exportCsv();
  try {
    p.left.sheet().setActiveRange(p.left.sheet().getRange("A1:C4"));
    expect(
      p.left.engine.sortRange?.({ scope: "range", column: 0, ascending: true, header: true }),
    ).toEqual({ status: "sorted" });
    expect(transactions).toHaveBeenCalledTimes(1);
    p.sync();
    expect(p.right.engine.exportCsv()).toBe(p.left.engine.exportCsv());
    expect(p.right.sheet().getRange("A2").getValue()).toBe("Amy");
    expect(p.right.sheet().getRange("C2").getFormula()).toBe("");
    expect(p.right.sheet().getRange("C4").getFormula()).toBe("=B4*10");
    expect(p.right.sheet().getRange("C4").getCellStyleData()).toEqual(
      p.left.sheet().getRange("C4").getCellStyleData(),
    );
    expect(p.right.sheet().getRange("D2").getValue()).toBe("Z");
    expect(peerAxes(p.a)).toEqual(before);

    // Undo on the author reaches the peer, even after its remote insertion.
    expect(
      await p.right.commands.executeCommand("sheet.command.insert-row", {
        unitId: data.id,
        subUnitId: "data",
        direction: headless.core.Direction.UP,
        range: { startRow: 0, endRow: 0, startColumn: 0, endColumn: 3 },
      }),
    ).toBe(true);
    p.sync();
    expect(await p.left.current.univerAPI.undo()).toBe(true);
    p.sync();
    expect(p.right.sheet().getRange("A3").getValue()).toBe("Zoe");
    expect(p.right.sheet().getRange("C3").getFormula()).toBe("=B3*10");
    expect(p.right.engine.exportCsv()).toBe(p.left.engine.exportCsv());
    expect(p.right.engine.exportCsv()).toBe(`,,,\r\n${original}`);
    expect(await p.left.current.univerAPI.redo()).toBe(true);
    p.sync();
    expect(p.right.sheet().getRange("A3").getValue()).toBe("Amy");
    expect(
      await p.right.commands.executeCommand("sheet.command.set-range-values", {
        unitId: data.id,
        subUnitId: "data",
        range: { startRow: 2, endRow: 2, startColumn: 1, endColumn: 1 },
        value: { v: 11 },
      }),
    ).toBe(true);
    p.sync();
    expect(p.left.sheet().getRange("A3:B3").getValues()).toEqual([["Amy", 11]]);
    expect(p.right.engine.exportCsv()).toBe(p.left.engine.exportCsv());
  } finally {
    p.dispose();
  }
});

it("collaborates native single and bulk replacements of values and formulas across sheets", async () => {
  const data = snapshot("Word,Formula\ncat,0\ncatfish,0", true);
  const sheets = (data as unknown as IWorkbookData).sheets;
  if (!sheets.data?.cellData?.[1] || !sheets.other) throw new Error("Missing test cells");
  sheets.data.cellData[1][1] = { f: '=CONCAT("cat","fish")', v: "catfish", t: 1 };
  sheets.other.cellData = { 1: { 0: { v: "cat", t: 1 } } };
  const p = await peers(data);
  const mutations = new Set<string>();
  const listener = p.left.commands.onCommandExecuted((command, options) => {
    if (command.type === headless.core.CommandType.MUTATION && !options?.fromFormula)
      mutations.add(command.id);
  });
  try {
    const single = await find(p.left, { matchesTheWholeCell: true });
    single.moveToNextMatch({ noFocus: true });
    expect(await single.replace("dog")).toBe(true);
    p.sync();
    expect(p.right.sheet().getRange("A2").getValue()).toBe("dog");
    expect(await p.left.current.univerAPI.undo()).toBe(true);
    p.sync();
    expect(p.right.sheet().getRange("A2").getValue()).toBe("cat");

    const all = await find(p.left, { findScope: headless.find.FindScope.UNIT });
    expect(await all.replaceAll("dog")).toEqual({ success: 3, failure: 0 });
    p.sync();
    expect(p.right.sheet().getRange("A2:A3").getValues()).toEqual([["dog"], ["dogfish"]]);
    expect(
      p.right.current.univerAPI
        .getActiveWorkbook()
        ?.getSheetBySheetId("other")
        ?.getRange("A2")
        .getValue(),
    ).toBe("dog");
    expect(await p.left.current.univerAPI.undo()).toBe(true);
    p.sync();
    expect(p.right.sheet().getRange("A2:A3").getValues()).toEqual([["cat"], ["catfish"]]);
    expect(
      p.right.current.univerAPI
        .getActiveWorkbook()
        ?.getSheetBySheetId("other")
        ?.getRange("A2")
        .getValue(),
    ).toBe("cat");
    const formulas = await find(p.left, {
      findString: "CONCAT",
      findBy: headless.find.FindBy.FORMULA,
      findScope: headless.find.FindScope.UNIT,
    });
    expect(await formulas.replaceAll("CONCATENATE")).toEqual({ success: 1, failure: 0 });
    p.sync();
    expect(p.right.sheet().getRange("B2").getFormula()).toBe('=CONCATENATE("cat","fish")');
    expect([...mutations].filter((id) => !id.startsWith("formula."))).toEqual(
      expect.arrayContaining(["sheet.mutation.set-range-values"]),
    );
    expect([...mutations].some((id) => /reorder|insert|remove|move/.test(id))).toBe(false);
  } finally {
    listener.dispose();
    p.dispose();
  }
});

it.each([
  ["row", "insert", false],
  ["row", "remove", false],
  ["row", "move", false],
  ["col", "insert", false],
  ["col", "remove", false],
  ["col", "move", false],
  ["row", "insert", true],
] as const)("keeps filters snapshot-only and clears them after remote %s %s (viewer: %s)", async (axis, kind, readOnly) => {
  const p = await peers(undefined, readOnly);
  const updates = vi.fn();
  p.a.on("update", updates);
  p.b.on("update", updates);
  const before = peerAxes(p.a);
  try {
    expect(await p.left.engine.toggleFilter?.()).toBe(true);
    p.left
      .sheet()
      .getFilter()
      ?.setColumnFilterCriteria(0, {
        colId: 0,
        filters: { filters: ["Amy"] },
      });
    expect(await p.right.engine.toggleFilter?.()).toBe(true);
    p.right
      .sheet()
      .getFilter()
      ?.setColumnFilterCriteria(0, {
        colId: 0,
        filters: { filters: ["Zoe"] },
      });
    expect(p.left.sheet().getFilter()?.getFilteredOutRows()).toEqual([1, 3]);
    expect(p.right.sheet().getFilter()?.getFilteredOutRows()).toEqual([2, 3]);
    expect(JSON.stringify(p.left.engine.snapshot().resources)).toContain("Amy");
    expect(await p.left.engine.clearFilter?.()).toBe(true);
    expect(
      await p.left.commands.executeCommand("sheet.command.re-calc-filter", {
        unitId: "original",
        subUnitId: "data",
      }),
    ).toBe(true);
    expect(await p.left.engine.toggleFilter?.()).toBe(true);
    expect(updates).not.toHaveBeenCalled();
    expect(peerAxes(p.a)).toEqual(before);
    expect(peerAxes(p.b)).toEqual(before);
    const range = {
      startRow: axis === "row" ? 1 : 0,
      endRow: axis === "row" ? 1 : 3,
      startColumn: axis === "col" && kind === "move" ? 1 : 0,
      endColumn: axis === "col" ? (kind === "move" ? 1 : 0) : 1,
      rangeType: axis === "row" ? headless.core.RANGE_TYPE.ROW : headless.core.RANGE_TYPE.COLUMN,
    };
    const target =
      kind === "move" ? (axis === "row" ? "move-rows" : "move-cols") : `${kind}-${axis}`;
    expect(
      await p.left.commands.executeCommand(`sheet.command.${target}`, {
        unitId: "original",
        subUnitId: "data",
        direction: axis === "row" ? headless.core.Direction.UP : headless.core.Direction.LEFT,
        range,
        fromRange: range,
        toRange: {
          ...range,
          ...(axis === "row" ? { startRow: 0, endRow: 0 } : { startColumn: 0, endColumn: 0 }),
        },
      }),
    ).toBe(true);
    p.sync();
    expect(p.right.sheet().getFilter()).toBeNull();
    expect(p.right.engine.exportCsv()).toBe(p.left.engine.exportCsv());
    expect(peerAxes(p.b)).toEqual(peerAxes(p.a));
    expect(await p.left.current.univerAPI.undo()).toBe(true);
    p.sync();
    expect(p.right.engine.exportCsv()).toBe(p.left.engine.exportCsv());
    expect(peerAxes(p.b)).toEqual(before);
  } finally {
    p.dispose();
  }
});

describe("real Univer data tools", () => {
  it.each([
    "range",
    "sheet",
  ] as const)("sorts %s data below a merged header and preserves the merge through undo/redo", async (scope) => {
    const data = snapshot("Names,\nZoe,3\nAmy,1\nBob,2");
    const merge = { startRow: 0, endRow: 0, startColumn: 0, endColumn: 1 };
    const sheet = (data as unknown as IWorkbookData).sheets.data;
    if (!sheet) throw new Error("Missing data sheet");
    sheet.mergeData = [merge];
    const f = await mount(data);
    try {
      expect(f.engine.sortRange?.({ scope, column: 0, ascending: true, header: true })).toEqual({
        status: "sorted",
      });
      const sorted = "Names,\r\nAmy,1\r\nBob,2\r\nZoe,3\r\n";
      expect(f.engine.exportCsv()).toBe(sorted);
      expect(f.sheet().getRange("A1:B1").isMerged()).toBe(true);
      expect(await f.current.univerAPI.undo()).toBe(true);
      expect(f.engine.exportCsv()).toBe("Names,\r\nZoe,3\r\nAmy,1\r\nBob,2\r\n");
      expect(await f.current.univerAPI.redo()).toBe(true);
      expect(f.engine.exportCsv()).toBe(sorted);
      expect(f.sheet().getRange("A1:B1").isMerged()).toBe(true);
    } finally {
      f.engine.dispose();
    }
  });

  it.each([
    {
      boundary: "header into data",
      selection: "A1:B4",
      merge: { startRow: 0, endRow: 1, startColumn: 0, endColumn: 0 },
      scope: "range",
      header: true,
    },
    {
      boundary: "whole-sheet header into data",
      selection: "A1:B4",
      merge: { startRow: 0, endRow: 1, startColumn: 0, endColumn: 0 },
      scope: "sheet",
      header: true,
    },
    {
      boundary: "top of selection",
      selection: "B2:C4",
      merge: { startRow: 0, endRow: 1, startColumn: 1, endColumn: 1 },
      scope: "range",
      header: false,
    },
    {
      boundary: "bottom of selection",
      selection: "B2:C4",
      merge: { startRow: 3, endRow: 4, startColumn: 1, endColumn: 1 },
      scope: "range",
      header: false,
    },
    {
      boundary: "left of selection",
      selection: "B2:C4",
      merge: { startRow: 1, endRow: 1, startColumn: 0, endColumn: 1 },
      scope: "range",
      header: false,
    },
    {
      boundary: "right of selection",
      selection: "B2:C4",
      merge: { startRow: 1, endRow: 1, startColumn: 2, endColumn: 3 },
      scope: "range",
      header: false,
    },
  ] as const)("rejects a merge crossing $boundary without changing the snapshot", async ({
    selection,
    merge,
    scope,
    header,
  }) => {
    const data = snapshot("Name,Score\nZoe,3\nAmy,1\nBob,2");
    const sheet = (data as unknown as IWorkbookData).sheets.data;
    if (!sheet) throw new Error("Missing data sheet");
    sheet.mergeData = [merge];
    sheet.rowCount = 5;
    sheet.columnCount = 4;
    const f = await mount(data);
    const dispatched = vi.fn();
    const subscription = f.commands.onCommandExecuted(dispatched);
    try {
      f.sheet().setActiveRange(f.sheet().getRange(selection));
      dispatched.mockClear();
      const before = f.engine.snapshot();
      expect(f.engine.sortRange?.({ scope, column: 1, ascending: true, header })).toEqual({
        status: "blocked",
        reason: "Merged cells must be the same size to sort this range.",
      });
      expect(dispatched).not.toHaveBeenCalled();
      expect(f.engine.snapshot()).toEqual(before);
    } finally {
      subscription.dispose();
      f.engine.dispose();
    }
  });

  it.each([
    { startRow: 0, header: false },
    { startRow: 1, header: true },
    { startRow: 1, header: false },
  ])("refuses nonuniform merged cells in the data (%j) before dispatching sort", async ({
    startRow,
    header,
  }) => {
    const data = snapshot("Name,Score\nZoe,3\nAmy,1\nBob,2");
    const sheet = (data as unknown as IWorkbookData).sheets.data;
    if (!sheet) throw new Error("Missing data sheet");
    sheet.mergeData = [{ startRow, endRow: startRow, startColumn: 0, endColumn: 1 }];
    const f = await mount(data);
    const dispatched = vi.fn();
    const subscription = f.commands.onCommandExecuted(dispatched);
    try {
      const before = f.engine.snapshot();
      expect(f.engine.sortRange?.({ scope: "range", column: 0, ascending: true, header })).toEqual({
        status: "blocked",
        reason: "Merged cells must be the same size to sort this range.",
      });
      expect(dispatched).not.toHaveBeenCalled();
      expect(f.engine.snapshot()).toEqual(before);
    } finally {
      subscription.dispose();
      f.engine.dispose();
    }
  });

  it("sorts ranges and sheets with headers without shifting comments, drafts or charts, including undo/redo", async () => {
    const chart = {
      id: "chart",
      sheetId: "data",
      range: "A1:B4",
      type: "column" as const,
      title: "Scores",
      series: "columns" as const,
      legend: true,
    };
    const f = await mount(withCharts(snapshot("Name,Score\nZoe,3\nAmy,1\nBob,2"), [chart]));
    const anchor = { sheetId: "data", cell: "A2", deleted: false };
    f.engine.registerCommentAnchors?.({ root: anchor });
    const draft = f.engine.trackCommentDraft?.(anchor);
    const changes = vi.fn();
    const structures = vi.fn();
    f.engine.onChange(changes);
    f.engine.onStructure?.(structures);
    const assertAnchors = () => {
      expect(currentCommentAnchor(f.engine.snapshot(), "root", anchor)).toEqual(anchor);
      expect(draft?.current()).toEqual(anchor);
      expect(readCharts(f.engine.snapshot()).charts).toEqual([chart]);
      expect(structures).not.toHaveBeenCalled();
    };
    try {
      expect(
        f.engine.sortRange?.({ scope: "range", column: 0, ascending: true, header: true }),
      ).toEqual({ status: "sorted" });
      expect(f.engine.exportCsv()).toBe("Name,Score\r\nAmy,1\r\nBob,2\r\nZoe,3\r\n");
      assertAnchors();
      await Promise.resolve();
      expect(changes).toHaveBeenCalled();
      expect(await f.current.univerAPI.undo()).toBe(true);
      assertAnchors();
      expect(await f.current.univerAPI.redo()).toBe(true);
      assertAnchors();
      expect(
        f.engine.sortRange?.({ scope: "sheet", column: 1, ascending: false, header: true }),
      ).toEqual({ status: "sorted" });
      expect(f.engine.exportCsv()).toBe("Name,Score\r\nZoe,3\r\nBob,2\r\nAmy,1\r\n");
      assertAnchors();
      expect(
        f.engine.sortRange?.({ scope: "sheet", column: 0, ascending: true, header: false }),
      ).toEqual({ status: "sorted" });
      expect(f.sheet().getRange("A1").getValue()).toBe("Amy");
    } finally {
      draft?.dispose();
      f.engine.dispose();
    }
  });

  it("round trips filter ranges and value/condition criteria through workbook.json and exports every row", async () => {
    const pod = await harness();
    const f = await mount();
    const anchor = { sheetId: "data", cell: "A2", deleted: false };
    f.engine.registerCommentAnchors?.({ root: anchor });
    const structures = vi.fn();
    f.engine.onStructure?.(structures);
    try {
      f.sheet()
        .getRange("B2:B4")
        .setValues([[3], [1], [2]]);
      expect(await f.engine.toggleFilter?.()).toBe(true);
      expect(f.engine.hasFilter?.()).toBe(true);
      const filter = f.sheet().getFilter();
      if (!filter) throw new Error("Missing filter");
      filter.setColumnFilterCriteria(0, { colId: 0, filters: { filters: ["Amy", "Bob"] } });
      filter.setColumnFilterCriteria(1, {
        colId: 1,
        customFilters: {
          customFilters: [
            { operator: headless.filter.CustomFilterOperator.GREATER_THAN, val: "1" },
          ],
        },
      });
      expect(filter.getFilteredOutRows()).toEqual([1, 2]);
      expect(currentCommentAnchor(f.engine.snapshot(), "root", anchor)).toEqual(anchor);
      expect(structures).not.toHaveBeenCalled();
      f.sheet().getRange("B2").setValue("hidden text");
      const criteria = filter.getColumnFilterCriteria(0);
      const data = f.engine.snapshot();
      const book = await pod.service.create({ title: "Filters", snapshot: data });
      await pod.service.save(book.container, book.snapshot, book.version);
      const opened = await pod.service.open(book.container);
      expect(opened.snapshot).toEqual(book.snapshot);
      expect(opened.snapshot.resources).toEqual(data.resources);
      f.engine.load(opened.snapshot);
      expect(f.sheet().getFilter()?.getFilteredOutRows()).toEqual([1, 2]);
      expect(f.sheet().getFilter()?.getColumnFilterCriteria(0)).toEqual(criteria);
      const csv = "Name,Score\r\nZoe,hidden text\r\nAmy,1\r\nBob,2\r\n";
      expect(f.engine.exportCsv()).toBe(csv);
      expect(await (await pod.fetch(`${book.container}sheets/1.csv`)).text()).toBe(csv);
      const descriptor = await (await pod.fetch(`${book.container}sheets/1.jsonld`)).text();
      const parsed = await parseDescriptor(book.container, 1, descriptor);
      expect(parsed).toEqual(inferDescriptor("Data", csvToGrid(csv)));
      expect(parsed.columns[1]?.type).toBe("text");
      expect(await f.engine.clearFilter?.()).toBe(true);
      expect(f.sheet().getFilter()?.getFilteredOutRows()).toEqual([]);
      expect(await f.engine.toggleFilter?.()).toBe(true);
      expect(f.engine.hasFilter?.()).toBe(false);
    } finally {
      f.engine.dispose();
    }
  });

  it.each([
    false,
    true,
  ])("finds and replaces with match-case and whole-cell (case sensitive: %s)", async (matchCase) => {
    const f = await mount(snapshot("Word\nCat\ncat\ncatfish", true));
    try {
      f.sheet().setActiveRange(f.sheet().getRange("A1"));
      const finder = await find(f, {
        findString: "cat",
        caseSensitive: matchCase,
        matchesTheWholeCell: true,
      });
      expect(finder.getMatches().map((match) => match.range)).toEqual(
        (matchCase ? [2] : [1, 2]).map((row) => ({
          subUnitId: "data",
          range: { startRow: row, endRow: row, startColumn: 0, endColumn: 0 },
        })),
      );
      expect(await finder.replaceAll("Dog")).toEqual({ success: matchCase ? 1 : 2, failure: 0 });
      expect(f.engine.exportCsv()).toBe(
        `Word\r\n${matchCase ? "Cat" : "Dog"}\r\nDog\r\ncatfish\r\n`,
      );
    } finally {
      f.engine.dispose();
    }
  });
});

it.each([
  "view-only",
  "comments-loading",
  "view-only and comments-loading",
] as const)("allows finding and local filtering but blocks sorting and replacement while %s", async (lock) => {
  const f = await mount(snapshot("Word\nCat\ncat\ncatfish", true), {
    readOnly: lock.startsWith("view-only"),
    commentsLoading: lock.endsWith("comments-loading"),
  });
  const changed = vi.fn();
  const values = vi.fn();
  f.engine.onChange(changed);
  f.engine.onValuesChange?.(values);
  try {
    const before = f.engine.exportCsv();
    const finder = await find(f, { matchesTheWholeCell: true });
    expect(finder.getMatches()).toHaveLength(2);
    expect(await finder.replaceAll("Dog")).toBe(false);
    // The native single-replacement path uses set-range-values directly.
    finder.moveToNextMatch({ noFocus: true });
    expect(await finder.replace("Dog")).toBe(false);
    expect(
      f.engine.sortRange?.({ scope: "sheet", column: 0, ascending: true, header: true }),
    ).toEqual({
      status: "blocked",
      reason: lock.startsWith("view-only")
        ? "This spreadsheet is view only."
        : "Wait for comments to finish loading before sorting.",
    });
    expect(
      await f.commands.executeCommand(headless.sort.SortRangeCommand.id, {
        unitId: "original",
        subUnitId: "data",
        range: { startRow: 0, endRow: 3, startColumn: 0, endColumn: 0 },
        hasTitle: true,
        orderRules: [{ colIndex: 0, type: headless.sort.SortType.ASC }],
      }),
    ).toBe(false);
    expect(await f.engine.toggleFilter?.()).toBe(true);
    f.sheet()
      .getFilter()
      ?.setColumnFilterCriteria(0, { colId: 0, filters: { filters: ["cat"] } });
    expect(f.sheet().getFilter()?.getFilteredOutRows()).toEqual([1, 3]);
    expect(f.engine.exportCsv()).toBe(before);
    if (lock.startsWith("view-only")) {
      await Promise.resolve();
      expect(changed).not.toHaveBeenCalled();
      expect(values).toHaveBeenCalled();
      const data = f.engine.snapshot();
      expect(JSON.stringify(data.resources)).not.toContain('"colId":0');
      // Restoring Write discards local filter state and its undo entries.
      f.engine.setReadOnly(false);
      expect(f.engine.hasFilter?.()).toBe(false);
      expect(await f.current.univerAPI.undo()).toBe(false);
    } else {
      f.engine.setCommentsLoading?.(false);
      expect(await f.engine.clearFilter?.()).toBe(true);
      const unlocked = await find(f, { matchesTheWholeCell: true });
      expect(await unlocked.replaceAll("Dog")).toEqual({ success: 2, failure: 0 });
    }
  } finally {
    f.engine.dispose();
  }
});

it("navigates Find matches across worksheets and changes selection while comments load, but blocks edits and history", async () => {
  const data = snapshot("Word\nCat\ncat", true);
  const other = (data as unknown as IWorkbookData).sheets.other;
  if (!other) throw new Error("Missing other sheet");
  other.cellData = { 1: { 0: { v: "cat", t: headless.core.CellValueType.STRING } } };
  const f = await mount(data, { commentsLoading: true });
  try {
    const before = f.engine.exportCsv();
    const finder = await find(f, {
      findScope: headless.find.FindScope.UNIT,
      matchesTheWholeCell: true,
    });
    expect(finder.getMatches()).toHaveLength(3);
    const range = { startRow: 1, endRow: 1, startColumn: 0, endColumn: 0 };
    finder.moveToNextMatch({ ignoreSelection: true });
    expect(f.current.scrollToRange).toHaveBeenLastCalledWith(range, undefined, undefined);
    finder.moveToNextMatch();
    expect(f.current.scrollToRange).toHaveBeenLastCalledWith(
      { ...range, startRow: 2, endRow: 2 },
      undefined,
      undefined,
    );
    finder.moveToNextMatch();
    await vi.waitFor(() => expect(f.engine.activeSheet().id).toBe("other"));
    expect(f.current.scrollToRange).toHaveBeenLastCalledWith(range, undefined, undefined);
    expect(f.current.scrollToRange).toHaveBeenCalledTimes(3);
    expect(
      await f.commands.executeCommand(headless.sheets.SelectRangeCommand.id, {
        unitId: "original",
        subUnit: "other",
        range,
      }),
    ).toBe(true);
    expect(f.engine.selection?.()).toEqual({ sheetId: "other", range: "A2" });
    expect(
      await f.commands.executeCommand(headless.sheets.SetRangeValuesCommand.id, {
        unitId: "original",
        subUnitId: "data",
        range,
        value: { 1: { 0: { v: "Changed" } } },
      }),
    ).toBe(false);
    expect(await f.current.univerAPI.undo()).toBe(false);
    expect(await f.current.univerAPI.redo()).toBe(false);
    expect(f.engine.exportCsv("data")).toBe(before);
  } finally {
    f.engine.dispose();
  }
});

it("retains saved filters across permission loss and discards subsequent local changes on download, copy and unlock", async () => {
  const f = await mount();
  try {
    await f.engine.toggleFilter?.();
    f.sheet()
      .getFilter()
      ?.setColumnFilterCriteria(0, { colId: 0, filters: { filters: ["Amy"] } });
    const baseline = f.engine.snapshot().resources;
    f.engine.setReadOnly(true);
    expect(await f.engine.toggleFilter?.()).toBe(true);
    expect(f.engine.hasFilter?.()).toBe(false);
    expect(f.engine.snapshot().resources).toEqual(baseline);
    const saved = f.engine.snapshot();
    f.engine.load(saved);
    expect(f.sheet().getFilter()?.getFilteredOutRows()).toEqual([1, 3]);
    f.sheet()
      .getFilter()
      ?.setColumnFilterCriteria(0, { colId: 0, filters: { filters: ["Bob"] } });
    expect(f.sheet().getFilter()?.getFilteredOutRows()).toEqual([1, 2]);
    f.engine.setReadOnly(false);
    expect(f.sheet().getFilter()?.getFilteredOutRows()).toEqual([1, 3]);
  } finally {
    f.engine.dispose();
  }
});

it("searches formulas and all sheets and replaces through ordinary cell mutations", async () => {
  const data = snapshot("Word,Formula\ncat,0\ncatfish,0", true);
  const sheets = data.sheets as Record<
    string,
    { cellData: Record<string, Record<string, unknown>> }
  >;
  const dataRow = sheets.data?.cellData["1"];
  const otherRow = sheets.other?.cellData["1"];
  if (!dataRow || !otherRow) throw new Error("Missing test cells");
  dataRow["1"] = { f: '=CONCAT("cat","fish")', v: "catfish", t: 1 };
  otherRow["0"] = { v: "cat", t: 1 };
  const f = await mount(data);
  try {
    const withinSheet = await find(f, { matchesTheWholeCell: true });
    expect(withinSheet.getMatches()).toHaveLength(1);
    const all = await find(f, {
      findScope: headless.find.FindScope.UNIT,
      matchesTheWholeCell: true,
    });
    expect(all.getMatches()).toHaveLength(2);
    expect(await all.replaceAll("dog")).toEqual({ success: 2, failure: 0 });
    const formulas = await find(f, { findString: "CONCAT", findBy: headless.find.FindBy.FORMULA });
    expect(formulas.getMatches()).toHaveLength(1);
    expect(await formulas.replaceAll("CONCATENATE")).toEqual({ success: 1, failure: 0 });
    expect(f.sheet().getRange("B2").getFormula()).toBe('=CONCATENATE("cat","fish")');
    expect(
      f.current.univerAPI
        .getActiveWorkbook()
        ?.getSheetBySheetId("other")
        ?.getRange("A2")
        .getValue(),
    ).toBe("dog");
  } finally {
    f.engine.dispose();
  }
});

it("opens the native find dialog and rejects invalid sort columns and header-only ranges", async () => {
  const f = await mount();
  try {
    await f.engine.findReplace?.();
    const service = f.current.univer
      .__getInjector()
      .get(headless.find.IFindReplaceService) as IFindReplaceService;
    expect(service.revealed).toBe(true);
    expect(service.replaceRevealed).toBe(true);
    for (const column of [-1, 2, Number.NaN, 0.5]) {
      expect(
        f.engine.sortRange?.({ scope: "range", column, ascending: true, header: true }),
      ).toEqual({
        status: "blocked",
        reason: "Select a range with data and choose a column within it.",
      });
    }
    f.sheet().setActiveRange(f.sheet().getRange("A1:B1"));
    expect(
      f.engine.sortRange?.({ scope: "range", column: 0, ascending: true, header: true }),
    ).toEqual({
      status: "blocked",
      reason: "Select a range with data and choose a column within it.",
    });
  } finally {
    f.engine.dispose();
  }
});

it("applies Univer's native single-row, empty-range and array-formula sort validation", async () => {
  const data = snapshot("Name,Score\nZoe,3\nAmy,1\nBob,2");
  const sheet = (data as unknown as IWorkbookData).sheets.data;
  if (!sheet) throw new Error("Missing data sheet");
  sheet.rowCount = 12;
  const f = await mount(data);
  try {
    f.sheet().setActiveRange(f.sheet().getRange("A1:B2"));
    expect(
      f.engine.sortRange?.({ scope: "range", column: 0, ascending: true, header: true }),
    ).toEqual({
      status: "blocked",
      reason: "Select at least two data rows to sort.",
    });
    f.sheet().setActiveRange(f.sheet().getRange("A10:B12"));
    expect(
      f.engine.sortRange?.({ scope: "range", column: 0, ascending: true, header: false }),
    ).toEqual({
      status: "blocked",
      reason: "Select a range with data to sort.",
    });
    f.sheet().setActiveRange(f.sheet().getRange("A1:B4"));
    f.current.univer
      .__getInjector()
      .get<FormulaDataModel>(headless.formula.FormulaDataModel)
      .setArrayFormulaRange({
        original: { data: { 1: { 1: { startRow: 1, endRow: 3, startColumn: 1, endColumn: 1 } } } },
      });
    expect(
      f.engine.sortRange?.({ scope: "range", column: 0, ascending: true, header: true }),
    ).toEqual({
      status: "blocked",
      reason: "Ranges containing array formulas cannot be sorted.",
    });
  } finally {
    f.engine.dispose();
  }
});

it("reports missing selections and sort commands refused after validation", async () => {
  const f = await mount();
  const guard = f.commands.beforeCommandExecuted((command) => {
    if (command.id === headless.sort.SortRangeCommand.id) throw new headless.core.CanceledError();
  });
  try {
    expect(
      f.engine.sortRange?.({ scope: "range", column: 0, ascending: true, header: true }),
    ).toEqual({
      status: "blocked",
      reason: "Couldn't sort this range.",
    });
    f.current.univer.__getInjector().get(headless.sheets.SheetsSelectionsService).setSelections([]);
    expect(
      f.engine.sortRange?.({ scope: "range", column: 0, ascending: true, header: false }),
    ).toEqual({
      status: "blocked",
      reason: "Select a range with data to sort.",
    });
  } finally {
    guard.dispose();
    f.engine.dispose();
  }
});

it("persists native cell links in workbook.json, exports URL text and supports edit, remove and undo", async () => {
  const f = await mount(snapshot("Label"));
  const pod = await harness();
  const changed = vi.fn();
  f.engine.onChange(changed);
  const cell = () => f.sheet().getRange("A1");
  try {
    await f.engine.editLink?.();
    expect(f.current.editLink).toHaveBeenCalledOnce();
    expect(await cell().setHyperLink("https://example.org/", "Example")).toBe(true);
    expect(cell().getHyperLinks()).toEqual([
      expect.objectContaining({ url: "https://example.org/", label: "Example" }),
    ]);
    await Promise.resolve();
    expect(changed).toHaveBeenCalled();
    expect(f.engine.exportCsv()).toBe("https://example.org/\r\n");
    const book = await pod.service.create({ title: "Links", snapshot: f.engine.snapshot() });
    await pod.service.save(book.container, book.snapshot, book.version);
    const opened = await pod.service.open(book.container);
    expect(opened.snapshot).toEqual(book.snapshot);
    expect(await (await pod.fetch(`${book.container}sheets/1.csv`)).text()).toBe(
      "https://example.org/\r\n",
    );
    f.engine.load(opened.snapshot);
    f.current.univer
      .__getInjector()
      .get(headless.core.IUniverInstanceService)
      .focusUnit(opened.snapshot.id as string);
    expect(cell().getHyperLinks()[0]).toMatchObject({
      url: "https://example.org/",
      label: "Example",
    });
    expect(await cell().updateHyperLink("mailto:reader@example.org", "Email reader")).toBe(true);
    expect(f.engine.exportCsv()).toBe("mailto:reader@example.org\r\n");
    expect(cell().cancelHyperLink()).toBe(true);
    expect(cell().getHyperLinks()).toEqual([]);
    expect(f.engine.exportCsv()).toBe("Email reader\r\n");
    expect(await f.current.univerAPI.undo()).toBe(true);
    expect(cell().getHyperLinks()[0]?.url).toBe("mailto:reader@example.org");
    expect(await f.current.univerAPI.redo()).toBe(true);
    expect(cell().getHyperLinks()).toEqual([]);
    // The native form serializes a typed mailto address as http://mailto:… .
    expect(await cell().setHyperLink("http://mailto:reader@example.org", "Email reader")).toBe(
      true,
    );
    expect(cell().getHyperLinks()[0]?.url).toBe("mailto:reader@example.org");
    expect(
      f.commands.syncExecuteCommand("sheets.mutation.update-rich-hyper-link", {
        unitId: opened.snapshot.id,
        subUnitId: "data",
        row: 0,
        col: 0,
        id: cell().getHyperLinks()[0]?.id,
        url: "http://example.org/",
      }),
    ).toBe(true);
    expect(cell().getHyperLinks()[0]?.url).toBe("http://example.org/");
    // A clear-cell mutation uses null, rather than a partial cell update.
    expect(
      f.commands.syncExecuteCommand(headless.sheets.SetRangeValuesMutation.id, {
        unitId: opened.snapshot.id,
        subUnitId: "data",
        cellValue: { 0: { 0: null } },
      }),
    ).toBe(true);
    expect(cell().getHyperLinks()).toEqual([]);
  } finally {
    f.engine.dispose();
  }
});

it("renders an unsafe link from the initial stored snapshot as plain text", async () => {
  const data = snapshot("Label") as unknown as IWorkbookData;
  const sheet = data.sheets.data;
  if (!sheet) throw new Error("Missing sheet");
  sheet.cellData = {
    0: {
      0: {
        t: 1,
        p: {
          id: "unsafe",
          documentStyle: {},
          body: {
            dataStream: "\u001fLabel\u001e\r\n",
            customRanges: [
              {
                rangeType: headless.core.CustomRangeType.HYPERLINK,
                rangeId: "link",
                startIndex: 0,
                endIndex: 6,
                properties: { url: "javascript:alert(1)" },
              },
            ],
          },
        },
      },
    },
  };
  const f = await mount(data as unknown as Parameters<typeof mount>[0], { readOnly: true });
  try {
    expect(f.sheet().getRange("A1").getHyperLinks()).toEqual([]);
    expect(f.engine.exportCsv()).toBe("Label\r\n");
    expect(JSON.stringify(f.engine.snapshot())).not.toContain("javascript:");
    expect(JSON.stringify(data)).toContain("javascript:");
  } finally {
    f.engine.dispose();
  }
});

it.each([
  "javascript:alert(1)",
  "data:text/html,bad",
  "file:///etc/passwd",
  "ftp://example.org/",
  "java\nscript:alert(1)",
])("refuses %s on insert/update and strips it from pasted rich text and loaded snapshots", async (url) => {
  const onLinkRefused = vi.fn();
  const f = await mount(snapshot("Label"), { onLinkRefused });
  const cell = () => f.sheet().getRange("A1");
  try {
    expect(await cell().setHyperLink(url, "Unsafe")).toBe(false);
    expect(cell().getHyperLinks()).toEqual([]);
    // The user's own refused link is announced (pr554 F2); an accepted one is not.
    expect(onLinkRefused).toHaveBeenCalledTimes(1);
    await cell().setHyperLink("https://example.org/", "Safe");
    expect(onLinkRefused).toHaveBeenCalledTimes(1);
    expect(await cell().updateHyperLink(url, "Unsafe")).toBe(false);
    expect(cell().getHyperLinks()[0]?.url).toBe("https://example.org/");
    expect(onLinkRefused).toHaveBeenCalledTimes(2);
    onLinkRefused.mockClear();
    expect(
      f.commands.syncExecuteCommand("sheets.mutation.update-rich-hyper-link", {
        unitId: "original",
        subUnitId: "data",
        row: 0,
        col: 0,
        id: cell().getHyperLinks()[0]?.id,
        url,
      }),
    ).toBe(false);
    // Also check both in-cell editor commands before they can touch a document.
    for (const command of ["add", "update"]) {
      expect(
        await f.commands.executeCommand(`sheets.command.${command}-rich-hyper-link`, {
          documentId: "editor",
          link: { payload: url },
          payload: { payload: url },
        }),
      ).toBe(false);
    }
    // A refused mutation is a replay, not something this user typed: it is not announced.
    expect(onLinkRefused).toHaveBeenCalledTimes(2);
    const unsafe = structuredClone(cell().getCellData()) as ICellData;
    const range = unsafe.p?.body?.customRanges?.[0];
    if (!range) throw new Error("Missing hyperlink range");
    range.properties = { url };
    cell().setValue(unsafe);
    expect(cell().getHyperLinks()).toEqual([]);
    expect(f.engine.exportCsv()).toBe("Safe\r\n");
    const stored = f.engine.snapshot() as unknown as IWorkbookData;
    const sheet = stored.sheets.data;
    if (!sheet) throw new Error("Missing sheet");
    sheet.cellData = { 0: { 0: JSON.parse(JSON.stringify(unsafe)) } };
    f.engine.load(stored as unknown as Parameters<typeof f.engine.load>[0]);
    expect(cell().getHyperLinks()).toEqual([]);
    expect(f.engine.exportCsv()).toBe("Safe\r\n");
    // CSV values, including formula-looking text, never become executable links.
    expect(
      f.engine.importCsv(
        `"${url.replaceAll('"', '""')}"\n"=HYPERLINK(""javascript:bad"",""Label"")"`,
        {
          mode: "replace-active",
        },
      ),
    ).toEqual({ status: "imported" });
    expect(cell().getHyperLinks()).toEqual([]);
    expect(cell().getValue()).toBe(url);
    expect(f.sheet().getRange("A2").getFormula()).toBe("");
  } finally {
    f.engine.dispose();
  }
});

it.each([
  "view-only",
  "comments-loading",
] as const)("blocks native link editing, removal and app shortcuts while %s and preserves safe links", async (lock) => {
  const f = await mount(snapshot("Label"));
  const cell = () => f.sheet().getRange("A1");
  try {
    await cell().setHyperLink("https://example.org/", "Example");
    if (lock === "view-only") f.engine.setReadOnly(true);
    else f.engine.setCommentsLoading?.(true);
    const before = f.engine.snapshot();
    await f.engine.editLink?.();
    expect(f.current.editLink).not.toHaveBeenCalled();
    expect(await f.commands.executeCommand("sheet.operation.insert-hyper-link")).toBe(false);
    expect(await cell().setHyperLink("https://other.example/", "Other")).toBe(false);
    expect(await cell().updateHyperLink("https://other.example/", "Other")).toBe(false);
    expect(cell().cancelHyperLink()).toBe(false);
    expect(f.engine.snapshot()).toEqual(before);
    expect(cell().getHyperLinks()[0]?.url).toBe("https://example.org/");
    if (lock === "view-only") f.engine.setReadOnly(false);
    else f.engine.setCommentsLoading?.(false);
    await f.engine.editLink?.();
    expect(f.current.editLink).toHaveBeenCalledOnce();
    expect(cell().cancelHyperLink()).toBe(true);
  } finally {
    f.engine.dispose();
  }
});

describe("the app's own menus", () => {
  it("runs a menu command on the selection, and refuses while editing is locked", async () => {
    const f = await mount();
    f.sheet().setActiveRange(f.sheet().getRange("A2"));
    expect(await f.engine.change?.({ kind: "insertRows", side: "above", count: 1 })).toBe(true);
    expect(f.engine.exportCsv()).toBe("Name,Score\r\n,\r\nZoe,3\r\nAmy,1\r\nBob,2\r\n");
    // A new row is left selected, so the next command starts from a cell again.
    f.sheet().setActiveRange(f.sheet().getRange("A2"));
    expect(await f.engine.change?.({ kind: "insertColumns", side: "right", count: 1 })).toBe(true);
    expect(f.engine.exportCsv()).toBe("Name,,Score\r\n,,\r\nZoe,,3\r\nAmy,,1\r\nBob,,2\r\n");
    f.engine.setReadOnly(true);
    expect(await f.engine.change?.({ kind: "insertRows", side: "above", count: 1 })).toBe(false);
    expect(await f.engine.setNumberFormat?.("0.00%")).toBe(false);
    expect(await f.engine.run?.("newSheet")).toBe(false);
    // Copying is reading.
    const copy = vi.fn(() => true);
    f.commands.registerCommand({
      id: "univer.command.copy",
      type: headless.core.CommandType.COMMAND,
      handler: copy,
    });
    expect(await f.engine.run?.("copy")).toBe(true);
    expect(copy).toHaveBeenCalledOnce();
    f.engine.setReadOnly(false);
    expect(await f.engine.run?.("newSheet")).toBe(true);
    f.engine.load(f.engine.snapshot());
    f.engine.setCommentsLoading?.(true);
    expect(await f.engine.change?.({ kind: "insertRows", side: "above", count: 1 })).toBe(false);
    expect(f.engine.exportCsv()).toContain("Name,,Score\r\n,,\r\nZoe");
    f.engine.dispose();
  });

  it("formats every selected cell, clears the format, and zooms within limits", async () => {
    const f = await mount();
    const calls: [string, unknown][] = [];
    for (const id of ["sheet.command.numfmt.set.numfmt", "sheet.command.set-zoom-ratio"])
      f.commands.registerCommand({
        id,
        type: headless.core.CommandType.COMMAND,
        handler: (_accessor: unknown, params: unknown) => calls.push([id, params]) > 0,
      });
    f.sheet().setActiveRange(f.sheet().getRange("B2:B3"));
    expect(await f.engine.setNumberFormat?.("0.00%")).toBe(true);
    expect(await f.engine.setNumberFormat?.("")).toBe(true);
    expect(calls).toEqual([
      [
        "sheet.command.numfmt.set.numfmt",
        {
          values: [
            { row: 1, col: 1, pattern: "0.00%" },
            { row: 2, col: 1, pattern: "0.00%" },
          ],
        },
      ],
      [
        "sheet.command.numfmt.set.numfmt",
        {
          values: [
            { row: 1, col: 1, pattern: undefined },
            { row: 2, col: 1, pattern: undefined },
          ],
        },
      ],
    ]);
    // Only the last of several ranges used to change.
    calls.length = 0;
    const range = (row: number, column: number) => ({
      range: { startRow: row, endRow: row, startColumn: column, endColumn: column },
      primary: null,
      style: null,
    });
    f.current.univer
      .__getInjector()
      .get(headless.sheets.SheetsSelectionsService)
      .setSelections([range(1, 0), range(3, 1)]);
    await f.engine.setNumberFormat?.("0");
    expect(calls[0]?.[1]).toEqual({
      values: [
        { row: 1, col: 0, pattern: "0" },
        { row: 3, col: 1, pattern: "0" },
      ],
    });
    // A view-only reader can still zoom: it changes nothing but their own screen.
    f.engine.setReadOnly(true);
    calls.length = 0;
    await f.engine.setZoom?.(0);
    await f.engine.setZoom?.(1.5);
    await f.engine.setZoom?.(99);
    expect(calls.map(([, params]) => (params as { zoomRatio: number }).zoomRatio)).toEqual([
      0.1, 1.5, 4,
    ]);
    f.engine.dispose();
  });

  it("offers to turn a number typed as text into one, and leaves a time as it is", async () => {
    const f = await mount(snapshot("09:00,12", true));
    const offered = () =>
      !(
        f.current.univer
          .__getInjector()
          .get(headless.core.IConfigService)
          .getConfig("sheets-ui.config") as { disableForceStringAlert: boolean }
      ).disableForceStringAlert;
    f.sheet().setActiveRange(f.sheet().getRange("A1"));
    expect(offered()).toBe(false);
    f.sheet().getRange("B1").setValue({ v: "12", t: 1 });
    f.sheet().setActiveRange(f.sheet().getRange("B1"));
    expect(offered()).toBe(true);
    f.engine.dispose();
  });

  it("hands the keyboard back to the cells", async () => {
    const f = await mount();
    const focus = vi.fn();
    const injector = f.current.univer.__getInjector();
    injector.add(["layout" as never, { useValue: { focus } } as never]);
    f.engine.focus?.();
    expect(focus).toHaveBeenCalledOnce();
    f.engine.dispose();
  });
});

describe("sorting without scrambling a table", () => {
  /** Costs with a total under them, a rate beside them and a second sheet that reads them. */
  function costs(rows: string, formulas: Record<string, string> = {}) {
    const data = snapshot(rows, true);
    const sheets = (data as unknown as IWorkbookData).sheets;
    for (const sheet of Object.values(sheets))
      Object.assign(sheet, { rowCount: 1000, columnCount: 26 });
    for (const [address, f] of Object.entries(formulas)) {
      const [, sheet = "data", column = "", row = ""] = /^(?:(\w+)!)?([A-Z])(\d+)$/.exec(
        address,
      ) as RegExpExecArray;
      const cells = (sheets[sheet] as { cellData: Record<number, Record<number, ICellData>> })
        .cellData;
      cells[Number(row) - 1] = {
        ...cells[Number(row) - 1],
        [column.charCodeAt(0) - 65]: { f },
      };
    }
    return data;
  }
  const Table = "What,Who,Amount\nFlights,Alice,408\nFlat,Alice,330\nTrain,Maya,13.5\nTotal,,";
  const select = (f: Awaited<ReturnType<typeof mount>>, range: string) =>
    f.sheet().setActiveRange(f.sheet().getRange(range));
  const formula = (f: Awaited<ReturnType<typeof mount>>, cell: string) =>
    f.sheet().getRange(cell).getFormula();
  const order = (f: Awaited<ReturnType<typeof mount>>) =>
    f.engine
      .exportCsv()
      .trim()
      .split("\r\n")
      .map((row) => row.split(",").slice(0, 2).join(" "));

  it("offers the table around one selected column first, and keeps its rows and total together", async () => {
    const f = await mount(costs(Table, { C5: "=SUM(C2:C4)" }));
    try {
      const before = f.engine.exportCsv();
      select(f, "C1:C1000");
      const choices = f.engine.sortChoices?.() ?? [];
      expect(choices.map(({ scope, range, narrow }) => [scope, range, narrow])).toEqual([
        ["table", "A1:C5", false],
        ["range", "C1:C5", true],
      ]);
      expect(choices[0]).toMatchObject({
        column: 2,
        header: true,
        withHeader: { totals: 1, unsettled: 0 },
        columns: [
          { index: 0, letter: "A", heading: "What" },
          { index: 1, letter: "B", heading: "Who" },
          { index: 2, letter: "C", heading: "Amount" },
        ],
      });
      expect(
        f.engine.sortRange?.({ scope: "table", column: 2, ascending: true, header: true }),
      ).toEqual({ status: "sorted" });
      expect(order(f)).toEqual(["What Who", "Train Maya", "Flat Alice", "Flights Alice", "Total "]);
      expect(formula(f, "C5")).toBe("=SUM(C2:C4)");
      expect(await f.current.univerAPI.undo()).toBe(true);
      expect(f.engine.exportCsv()).toBe(before);
    } finally {
      f.engine.dispose();
    }
  });

  it("sorts by several columns, keeping whole rows, the header and the total, in one undo step", async () => {
    const data = costs(
      "What,Who,Amount,Share\nFlights,Maya,408,\nFlat,Alice,330,\nTaxi,,20,\nTrain,Maya,13.5,\nLunch,Alice,330,\nCar,Alice,95,\nTotal,,,",
      { D2: "=C2*2", D7: "=C7*F1", C8: "=SUM(C2:C7)" },
    );
    // Numbers as a template saves them, without a type: 95 used to come after 330.
    const { cellData } = (data as unknown as IWorkbookData).sheets.data as {
      cellData: Record<number, Record<number, ICellData>>;
    };
    for (const row of Object.values(cellData))
      if (Number(row[2]?.v)) row[2] = { v: Number(row[2]?.v) };
    const f = await mount(data);
    try {
      const before = f.engine.exportCsv();
      select(f, "B2");
      expect(
        f.engine.sortRange?.({
          scope: "table",
          column: 1,
          ascending: true,
          header: true,
          thenBy: [
            { column: 2, ascending: false },
            { column: 0, ascending: false },
          ],
        }),
      ).toEqual({ status: "sorted" });
      expect(order(f)).toEqual([
        "What Who",
        "Lunch Alice",
        "Flat Alice",
        "Car Alice",
        "Flights Maya",
        "Train Maya",
        "Taxi ",
        "Total ",
      ]);
      expect(["D4", "D5", "C8"].map((cell) => formula(f, cell))).toEqual([
        "=C4*F1",
        "=C5*2",
        "=SUM(C2:C7)",
      ]);
      expect(await f.current.univerAPI.undo()).toBe(true);
      expect(f.engine.exportCsv()).toBe(before);
      // A further column outside the cells sorted moves nothing.
      expect(
        f.engine.sortRange?.({
          scope: "table",
          column: 1,
          ascending: true,
          header: true,
          thenBy: [{ column: 9, ascending: true }],
        }),
      ).toEqual({
        status: "blocked",
        reason: "Select a range with data and choose a column within it.",
      });
      expect(f.engine.exportCsv()).toBe(before);
    } finally {
      f.engine.dispose();
    }
  });

  it("sorts only the selected cells when asked to, and still leaves the total where it is", async () => {
    const f = await mount(costs(Table, { C5: "=SUM(C2:C4)" }));
    try {
      select(f, "C1:C5");
      f.engine.sortRange?.({ scope: "range", column: 2, ascending: true, header: true });
      expect(f.sheet().getRange("A2:A5").getValues().flat()).toEqual([
        "Flights",
        "Flat",
        "Train",
        "Total",
      ]);
      expect(f.sheet().getRange("C2:C4").getValues().flat()).toEqual(["13.5", "330", "408"]);
      expect(formula(f, "C5")).toBe("=SUM(C2:C4)");
    } finally {
      f.engine.dispose();
    }
  });

  it("keeps a rate beside the table and cells of another sheet in moved formulas, also after redo", async () => {
    const f = await mount(
      costs("What,Amount,In pounds,,3\nB,2,,,\nA,1,,,", {
        C2: "=B2*E1",
        C3: "=B3*$E$1+Other!A2",
      }),
    );
    try {
      select(f, "A2");
      const sort = () =>
        f.engine.sortRange?.({ scope: "table", column: 0, ascending: true, header: true });
      expect(sort()).toEqual({ status: "sorted" });
      expect([formula(f, "C2"), formula(f, "C3")]).toEqual(["=B2*$E$1+Other!A2", "=B3*E1"]);
      await f.current.univerAPI.undo();
      expect([formula(f, "C2"), formula(f, "C3")]).toEqual(["=B2*E1", "=B3*$E$1+Other!A2"]);
      await f.current.univerAPI.redo();
      expect([formula(f, "C2"), formula(f, "C3")]).toEqual(["=B2*$E$1+Other!A2", "=B3*E1"]);
    } finally {
      f.engine.dispose();
    }
  });

  it("counts formulas anywhere that read rows which move", async () => {
    const f = await mount(
      costs(`${Table}\n\nBest,,`, {
        C5: "=SUM(C2:C4)",
        C7: "=C2",
        "other!B1": "=Data!C3",
      }),
    );
    try {
      select(f, "B2");
      const choices = f.engine.sortChoices?.() ?? [];
      expect(choices.map(({ scope, range }) => `${scope} ${range}`)).toEqual([
        "table A1:C5",
        "sheet A1:C7",
      ]);
      expect(choices[0]?.withHeader).toEqual({ totals: 1, unsettled: 2 });
    } finally {
      f.engine.dispose();
    }
  });

  it("takes whole rows of a table at their word, without a header of their own", async () => {
    const f = await mount(costs(Table));
    try {
      select(f, "A2:C3");
      expect(
        f.engine.sortChoices?.().map(({ scope, narrow, header }) => [scope, narrow, header]),
      ).toEqual([
        ["range", false, false],
        ["table", false, true],
      ]);
      // An empty column taken along changes nothing.
      select(f, "A1:D5");
      expect(f.engine.sortChoices?.().map(({ scope }) => scope)).toEqual(["table"]);
    } finally {
      f.engine.dispose();
    }
  });

  it("leaves out a title above the header, and sees that numbers are not one", async () => {
    const titled = await mount(costs("Trip costs,,\nWhat,Who,Amount\nFlat,Alice,330\nBus,Bob,2"));
    try {
      select(titled, "A3");
      expect(titled.engine.sortChoices?.()[0]).toMatchObject({ range: "A2:C4", header: true });
      // Whole rows, to the end of the sheet.
      select(titled, "A3:Z4");
      expect(titled.engine.sortChoices?.()[0]).toMatchObject({ scope: "range", range: "A3:C4" });
    } finally {
      titled.engine.dispose();
    }
    const plain = await mount(costs("3,Flat\n2,Bus"));
    try {
      select(plain, "A1");
      expect(plain.engine.sortChoices?.()[0]).toMatchObject({ range: "A1:B2", header: false });
    } finally {
      plain.engine.dispose();
    }
  });

  it("leaves out empty rows around the selected cells", async () => {
    const f = await mount(costs(",,\n,,\nWhat,Who,\nFlat,Alice,\nBus,Bob,\n,,\n,,note"));
    try {
      select(f, "A1:A1000");
      expect(f.engine.sortChoices?.()[1]).toMatchObject({ scope: "range", range: "A3:A5" });
    } finally {
      f.engine.dispose();
    }
  });

  it("has nothing to sort between a header and its total", async () => {
    const data = costs("What,Amount\n,\n,\n,", { B4: "=SUM(B2:B3)" });
    const cells = (data as unknown as IWorkbookData).sheets.data?.cellData ?? {};
    delete cells[1];
    delete cells[2];
    const f = await mount(data);
    try {
      select(f, "A1:B4");
      expect(
        f.engine.sortRange?.({ scope: "range", column: 0, ascending: true, header: true }),
      ).toEqual({ status: "blocked", reason: "Select a range with data to sort." });
    } finally {
      f.engine.dispose();
    }
  });

  it("sees a formula that a cell shares with the one above it", async () => {
    const data = costs(`${Table}\n,,\nBest,,`);
    const cells = (data as unknown as IWorkbookData).sheets.data?.cellData as Record<
      number,
      Record<number, ICellData>
    >;
    Object.assign(cells[6] ?? {}, { 1: { f: "=C2", si: "one" }, 2: { si: "one" } });
    const f = await mount(data);
    try {
      select(f, "A2");
      expect(formula(f, "C7")).toBe("=D2");
      expect(f.engine.sortChoices?.()[0]?.withHeader.unsettled).toBe(1);
      select(f, "B7:C7");
      expect(f.engine.sortChoices?.()[0]?.range).toBe("A7:C7");
    } finally {
      f.engine.dispose();
    }
  });

  it("offers the whole sheet when the selected cell is in no table", async () => {
    const f = await mount(costs(Table));
    try {
      select(f, "H20");
      expect(f.engine.sortChoices?.()).toMatchObject([
        { scope: "sheet", range: "A1:C5", column: 0, header: true },
      ]);
      expect(
        f.engine.sortRange?.({ scope: "table", column: 0, ascending: true, header: true }),
      ).toEqual({ status: "blocked", reason: "Select a range with data to sort." });
    } finally {
      f.engine.dispose();
    }
  });

  it("says when the grid is on screen", async () => {
    const f = await mount();
    try {
      const life = f.current.univer.__getInjector().get(headless.core.LifecycleService);
      const drawn = vi.fn();
      const wait = f.engine.drawn?.().then(drawn);
      await Promise.resolve();
      expect(drawn).not.toHaveBeenCalled();
      life.stage = headless.core.LifecycleStages.Rendered;
      await wait;
      expect(drawn).toHaveBeenCalledOnce();
    } finally {
      f.engine.dispose();
    }
  });

  it("asks instead of sorting when a sort is chosen in the engine's own menus", async () => {
    const f = await mount(costs(Table));
    try {
      const before = f.engine.exportCsv();
      const asked = vi.fn();
      const stop = f.engine.onSortRequest?.(asked);
      const sorted = vi.fn(() => true);
      const ids = ["asc", "asc-ext", "desc", "desc-ext", "custom", "asc-ctx", "desc-ext-ctx"];
      for (const id of ids)
        f.commands.registerCommand({
          id: `sheet.command.sort-range-${id}`,
          type: headless.core.CommandType.COMMAND,
          handler: sorted,
        });
      for (const id of ids)
        expect(await f.commands.executeCommand(`sheet.command.sort-range-${id}`)).toBe(false);
      expect(asked.mock.calls.map(([request]) => request.ascending)).toEqual([
        true,
        true,
        false,
        false,
        undefined,
        true,
        false,
      ]);
      expect(sorted).not.toHaveBeenCalled();
      expect(f.engine.exportCsv()).toBe(before);
      stop?.();
      await f.commands.executeCommand("sheet.command.sort-range-asc");
      expect(asked).toHaveBeenCalledTimes(ids.length);
    } finally {
      f.engine.dispose();
    }
  });
});

it("uses each sort column once and registers the numeric order once per engine", async () => {
  const f = await mount();
  try {
    const options = { scope: "sheet", column: 1, ascending: true, header: true } as const;
    const before = f.engine.exportCsv();
    expect(
      f.engine.sortRange?.({ ...options, thenBy: [{ column: 1, ascending: false }] }),
    ).toMatchObject({ status: "blocked" });
    expect(f.engine.exportCsv()).toBe(before);
    const service = f.current.univer.__getInjector().get(headless.sort.SheetsSortService) as {
      getAllCompareFns(): unknown[];
    };
    const count = service.getAllCompareFns().length;
    expect(f.engine.sortRange?.(options)).toEqual({ status: "sorted" });
    expect(f.engine.sortRange?.({ ...options, ascending: false })).toEqual({ status: "sorted" });
    expect(service.getAllCompareFns()).toHaveLength(count + 1);
  } finally {
    f.engine.dispose();
  }
});

it("lets a dialog finish closing after the grid has closed", async () => {
  const { engine } = await mount();
  engine.dispose();
  expect(() => engine.focus?.()).not.toThrow();
});

it("reapplies a personal view after edit access restores the grid", async () => {
  const { engine, sheet } = await mount(undefined, { readOnly: true });
  const id = engine.activeSheet().id;
  const apply = () => engine.filterView?.(id, new Set([1]));
  const stop = engine.onValuesChange?.(apply);
  try {
    apply();
    expect(sheet().getSheet().getRowVisible(1)).toBe(false);
    engine.setReadOnly(false);
    expect(sheet().getSheet().getRowVisible(1)).toBe(false);
    engine.load(engine.snapshot());
    expect(sheet().getSheet().getRowVisible(1)).toBe(false);
  } finally {
    stop?.();
    engine.dispose();
  }
});

it("adds answers to a new tab and keeps text, links and earlier sheets across a reload", async () => {
  const { answerSnapshot, answerSource, matchingAnswers } = await import(
    "../src/apps/sheets/lib/form-answers"
  );
  const { buildForm } = await import("../src/apps/forms/lib/templates");
  const { asked } = await import("../src/apps/forms/lib/questions");
  const folder = "https://pod.example/forms/";
  const file = "survey.ttl";
  const model = buildForm(`${folder + file}#form`, { label: "Survey" }, [["text", "Reference"]]);
  const ref = asked(model)[0]?.key as string;
  const answer = { urls: ["one"], sent: undefined, sender: undefined, values: { [ref]: "=1+9" } };
  const preview = {
    file,
    count: 1,
    label: "Survey",
    skipped: 0,
    unmarked: false,
    snapshot: answerSnapshot(folder, model, [answer], "Answers"),
  };
  const { engine, sheet } = await mount();
  const first = engine.activeSheet().id;
  const before = engine.exportCsv();
  try {
    expect(engine.importSheets?.(preview.snapshot)).toMatchObject({
      status: "imported",
      sheets: 1,
    });
    const next = engine.activeSheet().id;
    expect(next).not.toBe(first);
    expect(sheet().getRange("C2").getFormula()).toBe("");
    expect(sheet().getRange("C2").getValue()).toBe("=1+9");
    expect(engine.exportCsv(first)).toBe(before);
    const live = engine.peek?.() ?? engine.snapshot();
    expect(matchingAnswers(live, preview)).toBe(next);
    engine.load(engine.snapshot());
    expect(answerSource(engine.snapshot(), first)).toBe(file);
    expect(matchingAnswers(engine.snapshot(), preview)).toBe(next);
    engine.selectCell?.({ sheetId: next, cell: "C2", deleted: false });
    sheet().getRange("C2").setValue("Reviewed");
    expect(matchingAnswers(engine.snapshot(), preview)).toBeUndefined();
    expect(engine.importSheets?.(preview.snapshot)).toMatchObject({
      status: "imported",
      sheets: 1,
    });
    expect(engine.exportCsv(next)).toContain("Reviewed");
    expect(engine.activeSheet().name).toBe("Answers (2)");
  } finally {
    engine.dispose();
  }
});

it("calculates shared subtotals with the workbook filter while a personal view is open", async () => {
  const data = snapshot("Item,Cost,Visible\nA,1,\nB,2,\nC,4,\nTotal,,");
  const sheet = (data as unknown as IWorkbookData).sheets.data;
  if (!sheet) throw new Error("Missing sheet");
  sheet.cellData = {
    ...sheet.cellData,
    1: { 0: { v: "A" }, 1: { v: 1, t: 2 } },
    2: { 0: { v: "B" }, 1: { v: 2, t: 2 } },
    3: { 0: { v: "C" }, 1: { v: 4, t: 2 } },
    4: { 1: { f: "=SUBTOTAL(9,B2:B4)" }, 2: { f: "=SUBTOTAL(109,B2:B4)" } },
  };
  sheet.rowData = { 2: { hd: 1 } };
  const f = await mount(data);
  const formula = f.current.univerAPI.getFormula();
  const calculate = async () => {
    const done = new Promise<void>((resolve) => formula.calculationEnd(() => resolve()));
    formula.executeCalculation();
    await done;
    return ["B5", "C5"].map((address) => f.sheet().getRange(address).getValue());
  };
  try {
    expect(await calculate()).toEqual([7, 5]);
    f.engine.filterView?.("data", new Set([1, 2]));
    expect(f.sheet().getSheet().getRowVisible(1)).toBe(false);
    expect(await calculate()).toEqual([7, 5]);
    await f.engine.toggleFilter?.();
    f.sheet()
      .getFilter()
      ?.setColumnFilterCriteria(0, { colId: 0, filters: { filters: ["B", "C"] } });
    expect(await calculate()).toEqual([6, 4]);
    expect(f.sheet().getSheet().getRowVisible(2)).toBe(false);
    // A remote deletion may have removed the sheet before its view is closed.
    f.engine.filterView?.("gone", new Set([1]));
    expect(await calculate()).toEqual([6, 4]);
  } finally {
    f.engine.dispose();
  }
});

it("recalculates filled rows on open for filter views and downloads", async () => {
  const data = snapshot("1,2\n2,\n3,");
  const sheet = (data as unknown as IWorkbookData).sheets.data;
  if (!sheet) throw new Error("Missing sheet");
  sheet.cellData = {
    0: { 0: { v: 1, t: 2 }, 1: { f: "=ROUND(A1:A3*2,0)", v: 2, t: 2 } },
    1: { 0: { v: 2, t: 2 } },
    2: { 0: { v: 3, t: 2 } },
  };
  const f = await mount(data);
  try {
    const formula = f.current.univerAPI.getFormula();
    const done = new Promise<void>((resolve) => formula.calculationEnd(() => resolve()));
    formula.executeCalculation();
    await done;
    const grid = f.engine.filterCells?.("data");
    expect(grid?.cell(1, 1)).toBe(4);
    expect(grid?.cell(2, 1)).toBe(6);
    const written = f.engine.exportSnapshot?.() as unknown as IWorkbookData;
    expect(written.sheets.data?.cellData?.[2]?.[1]?.v).toBe(6);
    expect(f.engine.exportCsv()).toContain("2,4\r\n3,6");
    // These cells have no separate inputs of their own.
    const saved = f.engine.snapshot() as unknown as IWorkbookData;
    expect(saved.sheets.data?.cellData?.[1]?.[1]?.v).toBeUndefined();
    expect(saved.sheets.data?.cellData?.[2]?.[1]?.v).toBeUndefined();
  } finally {
    f.engine.dispose();
  }
});

it("rechecks a filter view on reload even while all rows match", async () => {
  const { engine, sheet } = await mount();
  const id = engine.activeSheet().id;
  const stop = engine.onValuesChange?.(() => engine.filterView?.(id, new Set([2])));
  try {
    engine.filterView?.(id, new Set());
    expect(sheet().getSheet().getRowVisible(2)).toBe(true);
    engine.load(engine.snapshot());
    expect(sheet().getSheet().getRowVisible(2)).toBe(false);
  } finally {
    stop?.();
    engine.dispose();
  }
});
