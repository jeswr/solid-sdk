// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
import { beforeEach, describe, expect, it, vi } from "vitest";
import { type ChartSpec, withCharts } from "../src/apps/sheets/lib/charts/spec";
import type { Snapshot } from "../src/apps/sheets/lib/contract";
import { setDateLocale } from "../src/lib/dates";

const mock = vi.hoisted(() => {
  let data: Record<string, unknown>;
  let active = "data";
  const formats: object[] = [];
  let handler: (event: {
    type: number;
    id: string;
    params?: { unitId?: string };
    options?: { fromChangeset?: boolean; fromFormula?: boolean };
  }) => void;
  const events = new Map<string, () => void>();
  const selectionSubscription = { unsubscribe: vi.fn() };
  const sheetSubscription = { dispose: vi.fn() };
  const range = { getRow: () => 2, getColumn: () => 1, getHyperLinks: () => [] };
  const sheet = { getRange: vi.fn((cell: string) => cell), setActiveRange: vi.fn() };
  const subscription = { dispose: vi.fn() };
  let selection: string | null = "B2:C4";
  let calculated: () => void;
  const calculation = { dispose: vi.fn() };
  const workbook = {
    getId: () => "book",
    getScrollStateBySheetId: () => null,
    getActiveCell: vi.fn(() => range as typeof range | null),
    getSheetBySheetId: vi.fn((id: string) => (id === "data" ? sheet : null)),
    save: () => data,
    getWorkbook: () => ({ getSnapshot: () => data }),
    getActiveSheet: () => ({
      getSheet: () => ({ getColumnCount: () => 8 }),
      getSheetId: () => active,
      getSheetName: () => (data.sheets as Record<string, { name: string }>)[active]?.name,
      getActiveRange: () =>
        selection === null
          ? null
          : { getA1Notation: () => selection, getCellStyleData: () => null },
      getConditionalFormattingRules: () => formats,
    }),
    setEditable: vi.fn(),
    setActiveSheet: vi.fn((id: string) => {
      active = id;
    }),
  };
  const api = {
    Event: {
      CommandExecuted: "executed",
      SelectionChanged: "selection",
      ActiveSheetChanged: "sheet",
    },
    getFormula: () => ({
      calculationResultApplied: (callback: () => void) => {
        calculated = callback;
        return calculation;
      },
    }),
    createWorkbook: vi.fn((next: Record<string, unknown>) => {
      data = next;
      active = "data";
      return workbook;
    }),
    disposeUnit: vi.fn(),
    toggleDarkMode: vi.fn(),
    addEvent: vi.fn((_name: string, callback: typeof handler) => {
      if (_name === "executed") {
        handler = callback;
        return subscription;
      }
      events.set(_name, callback as unknown as () => void);
      return _name === "selection" ? selectionSubscription : sheetSubscription;
    }),
  };
  const interceptor = {
    interceptCommand: vi.fn(() => ({ dispose: vi.fn() })),
    interceptAfterCommand: vi.fn(() => ({ dispose: vi.fn() })),
    intercept: vi.fn(() => ({ dispose: vi.fn() })),
    getDefaultStyle: () => ({}),
    getResources: () => data.resources,
    getAllResourceHooks: () => [{ pluginName: "SHEET_DATA_VALIDATION_PLUGIN" }],
    getConfig: vi.fn(() => ({})),
    setConfig: vi.fn(),
    registerShortcut: vi.fn(() => ({ dispose: vi.fn() })),
    writeCellInterceptor: { intercept: vi.fn(() => vi.fn()) },
  };
  const commandService = {
    registerCommand: vi.fn(() => ({ dispose: vi.fn() })),
    onCommandExecuted: vi.fn(() => ({ dispose: vi.fn() })),
    beforeCommandExecuted: vi.fn(() => ({ dispose: vi.fn() })),
    syncExecuteCommand: vi.fn((_id: string, _params: object) => true),
    executeCommand: vi.fn(async (_id: string, _params?: object) => true),
  };
  const clipboard = {
    legacyPaste: vi.fn(async (_html?: string, _text?: string) => true),
    paste: vi.fn(async () => true),
  };
  const bridge = {
    dirty: false,
    sheetId: "data" as string | undefined,
    getEditorDirty: () => bridge.dirty,
    getEditLocation: () => (bridge.sheetId ? { sheetId: bridge.sheetId } : null),
    disableForceKeepVisible: vi.fn(),
  };
  const univer = {
    dispose: vi.fn(),
    // biome-ignore lint/style/useNamingConvention: Univer API
    __getInjector: () => ({
      get: (token: string) =>
        token === "command-service"
          ? commandService
          : token === "editor-bridge"
            ? bridge
            : token === "clipboard"
              ? clipboard
              : token === "selections"
                ? {
                    getCurrentSelections: () => [
                      {
                        range: { startRow: 1, endRow: 1, startColumn: 2, endColumn: 2 },
                        primary: null,
                      },
                    ],
                    // biome-ignore lint/style/useNamingConvention: Univer observable
                    selectionChanged$: {
                      subscribe: (callback: () => void) => {
                        events.set("selection", callback);
                        return selectionSubscription;
                      },
                    },
                  }
                : token === "functions"
                  ? { getSearchListByName: () => [], getSearchListByNameFirstLetter: () => [] }
                  : token === "formula-data"
                    ? { getArrayFormulaCellData: () => ({}), getArrayFormulaRange: () => ({}) }
                    : interceptor,
    }),
  };
  return {
    api,
    bridge,
    clipboard,
    formats,
    commandService,
    workbook,
    sheet,
    range,
    selectionSubscription,
    sheetSubscription,
    select: () => events.get("selection")?.(),
    activate: () => events.get("sheet")?.(),
    univer,
    subscription,
    calculation,
    calculated: () => calculated(),
    selectRange: (range: string | null) => {
      selection = range;
    },
    emit: (event: Parameters<typeof handler>[0]) => handler(event),
    create: vi.fn(() => ({ univer, univerAPI: api })),
    preset: vi.fn((_options: unknown) => ({ plugins: ["core"] })),
    dataValidationPreset: vi.fn(() => ({ plugins: ["data-validation"] })),
    conditionalFormattingPreset: vi.fn(() => ({ plugins: ["conditional-formatting"] })),
    hyperlinkPreset: vi.fn((_config: unknown) => ({ plugins: ["hyper-link"] })),
    mergeLocales: vi.fn((...values: object[]) => Object.assign({}, ...values)),
  };
});
vi.mock("@univerjs/preset-sheets-core", () => ({
  UniverSheetsCorePreset: mock.preset,
  SetDocInputStyleCommand: {
    handler: (accessor: { get(token: string): unknown }) => accessor.get("typed-style"),
  },
  ILayoutService: "layout",
  IShortcutService: "shortcuts",
  IEditorService: "editors",
  IEditorBridgeService: "editor-bridge",
  ISheetClipboardService: "clipboard",
  BaseFunction: class {},
  FormulaDataModel: "formula-data",
  NumberValueObject: class {},
  IDescriptionService: "functions",
  functionDate: [[class {}, "DATEVALUE"]],
}));
vi.mock("@univerjs/preset-sheets-core/locales/en-US", () => ({ default: { core: "Core" } }));
vi.mock("@univerjs/preset-sheets-data-validation", () => ({
  UniverSheetsDataValidationPreset: mock.dataValidationPreset,
}));
vi.mock("@univerjs/preset-sheets-data-validation/locales/en-US", () => ({
  default: { dataValidation: "Data validation" },
}));
vi.mock("@univerjs/preset-sheets-conditional-formatting", () => ({
  UniverSheetsConditionalFormattingPreset: mock.conditionalFormattingPreset,
}));
vi.mock("@univerjs/preset-sheets-conditional-formatting/locales/en-US", () => ({
  default: { conditionalFormatting: "Conditional formatting" },
}));
vi.mock("@univerjs/preset-sheets-sort", () => ({
  UniverSheetsSortPreset: () => ({ plugins: ["sort"] }),
  SortRangeCommand: { id: "sheet.command.sort-range" },
  SortType: { ASC: "asc", DESC: "desc" },
}));
vi.mock("@univerjs/preset-sheets-filter", () => ({
  UniverSheetsFilterPreset: () => ({ plugins: ["filter"] }),
  SHEET_FILTER_SNAPSHOT_ID: "SHEET_FILTER_PLUGIN",
  FILTER_MUTATIONS: new Set(),
}));
vi.mock("@univerjs/preset-sheets-find-replace", () => ({
  UniverSheetsFindReplacePreset: () => ({ plugins: ["find-replace"] }),
  OpenReplaceDialogOperation: { id: "ui.operation.open-replace-dialog" },
}));
vi.mock("@univerjs/preset-sheets-sort/locales/en-US", () => ({ default: { sort: "Sort" } }));
vi.mock("@univerjs/preset-sheets-filter/locales/en-US", () => ({ default: { filter: "Filter" } }));
vi.mock("@univerjs/preset-sheets-find-replace/locales/en-US", () => ({
  default: { find: "Find" },
}));
vi.mock("@univerjs/preset-sheets-hyper-link", () => ({
  UniverSheetsHyperLinkPreset: mock.hyperlinkPreset,
  InsertHyperLinkOperation: { id: "sheet.operation.insert-hyper-link" },
  OpenHyperLinkEditPanelOperation: { id: "sheet.operation.open-hyper-link-edit-panel" },
}));
vi.mock("@univerjs/preset-sheets-hyper-link/locales/en-US", () => ({
  default: { hyperlink: "Link" },
}));
vi.mock("@univerjs/core", async (original) => ({
  ...(await original<typeof import("@univerjs/core")>()),
  ICommandService: "command-service",
}));
vi.mock("@univerjs/sheets", () => ({
  AFTER_CELL_EDIT: "after-cell-edit",
  INTERCEPTOR_POINT: { CELL_CONTENT: "cell-content" },
  SheetInterceptorService: "sheet-interceptors",
  SheetsSelectionsService: "selections",
}));
vi.mock("@univerjs/presets", () => ({
  defaultTheme: { gray: {} },
  CommandType: { MUTATION: 1 },
  createUniver: mock.create,
  LocaleType: { EN_US: "en-US" },
  mergeLocales: mock.mergeLocales,
}));

const view = vi.hoisted(() => ({ dispose: vi.fn(), refresh: vi.fn() }));
vi.mock("../src/apps/sheets/lib/engine/view", () => ({
  gridView: vi.fn((_container, _api, _injector, current: () => unknown) => ({ ...view, current })),
}));
const completion = vi.hoisted(() => ({ dispose: vi.fn() }));
vi.mock("../src/apps/sheets/lib/engine/complete", () => ({ completeFunctions: () => completion }));

import { loadEngine } from "../src/apps/sheets/lib/engine";

function initial(): Snapshot {
  return {
    id: "book",
    name: "Book",
    sheetOrder: ["data"],
    sheets: {
      data: {
        id: "data",
        name: "Data",
        rowCount: 5,
        columnCount: 4,
        cellData: { 0: { 0: { v: "Header", t: 1 } }, 1: { 0: { v: "Value", t: 1 } } },
      },
    },
  };
}
const mutation = { type: 1, id: "sheet.set-cell", params: { unitId: "book" } };
async function mount(compact = false) {
  return (await loadEngine())({} as HTMLElement, { snapshot: initial(), dark: false, compact });
}

beforeEach(() => {
  vi.clearAllMocks();
  mock.api.disposeUnit.mockReset();
});

describe("Univer engine adapter", () => {
  it("registers data validation and conditional formatting after core with their locales", async () => {
    const engine = await mount();
    expect(mock.dataValidationPreset).toHaveBeenCalledExactlyOnceWith();
    expect(mock.conditionalFormattingPreset).toHaveBeenCalledExactlyOnceWith();
    expect(mock.mergeLocales).toHaveBeenCalledExactlyOnceWith(
      { core: "Core" },
      { dataValidation: "Data validation" },
      { conditionalFormatting: "Conditional formatting" },
      { sort: "Sort" },
      { filter: "Filter" },
      { find: "Find" },
      { hyperlink: "Link" },
      expect.objectContaining({ "sheets-ui": expect.anything() }),
      {},
    );
    expect(mock.create).toHaveBeenCalledWith(
      expect.objectContaining({
        presets: [
          { plugins: ["core"] },
          { plugins: ["data-validation"] },
          { plugins: ["conditional-formatting"] },
          { plugins: ["sort"] },
          { plugins: ["filter"] },
          { plugins: ["find-replace"] },
          { plugins: ["hyper-link"] },
        ],
        locales: {
          "en-US": expect.objectContaining({
            core: "Core",
            dataValidation: "Data validation",
            conditionalFormatting: "Conditional formatting",
            sort: "Sort",
            filter: "Filter",
            find: "Find",
            hyperlink: "Link",
          }),
        },
      }),
    );
    engine.dispose();
  });

  it("checks every navigation target, including view-only clicks, and isolates the new tab", async () => {
    const engine = await mount();
    const config = mock.hyperlinkPreset.mock.calls[0]?.[0] as {
      urlHandler: { navigateToOtherWebsite(url: string): void };
    };
    const open = vi.fn();
    const assign = vi.fn();
    vi.stubGlobal("window", { open, location: { assign } });
    try {
      engine.setReadOnly(true);
      for (const url of ["javascript:alert(1)", "data:text/html,test", "file:///tmp/a", "bad"])
        config.urlHandler.navigateToOtherWebsite(url);
      expect(open).not.toHaveBeenCalled();
      expect(assign).not.toHaveBeenCalled();
      for (const url of ["https://example.org/", "http://example.org/"]) {
        config.urlHandler.navigateToOtherWebsite(url);
        expect(open).toHaveBeenLastCalledWith(url, "_blank", "noopener,noreferrer");
      }
      // A mail link hands off in place: a new tab for it can be left behind empty.
      config.urlHandler.navigateToOtherWebsite("mailto:a@example.org");
      expect(assign).toHaveBeenCalledWith("mailto:a@example.org");
      expect(open).toHaveBeenCalledTimes(2);
    } finally {
      vi.unstubAllGlobals();
      engine.dispose();
    }
  });

  it.each([
    "data-validation.mutation.addRule",
    "data-validation.mutation.updateRule",
    "data-validation.mutation.removeRule",
    "sheet.mutation.add-conditional-rule",
    "sheet.mutation.set-conditional-rule",
    "sheet.mutation.move-conditional-rule",
    "sheet.mutation.delete-conditional-rule",
    "sheet.mutation.set-frozen",
    "sheet.mutation.add-worksheet-merge",
    "sheet.mutation.remove-worksheet-merge",
    "sheet.mutation.insert-row",
  ])("marks persisted user mutation %s dirty, including after reload", async (id) => {
    const engine = await mount();
    const change = vi.fn();
    engine.onChange(change);
    mock.emit({ ...mutation, id });
    await Promise.resolve();
    expect(change).toHaveBeenCalledTimes(1);
    engine.load(initial());
    mock.emit({ ...mutation, id });
    await Promise.resolve();
    expect(change).toHaveBeenCalledTimes(2);
    engine.dispose();
  });

  it.each([
    "sheet.mutation.data-validation-formula-mark-dirty",
    "formula.mutation.set-other-formula",
    "formula.mutation.remove-other-formula",
    "formula.mutation.set-formula-calculation-result",
  ])("ignores calculation-only mutation %s before and after a user edit", async (id) => {
    const engine = await mount();
    const change = vi.fn();
    engine.onChange(change);
    mock.emit({ ...mutation, id });
    await Promise.resolve();
    expect(change).not.toHaveBeenCalled();
    mock.emit(mutation);
    await Promise.resolve();
    change.mockClear();
    mock.emit({ ...mutation, id });
    await Promise.resolve();
    expect(change).not.toHaveBeenCalled();
    // Ignored traffic must not count as an edit after reloading either.
    engine.load(initial());
    mock.emit({ ...mutation, id });
    mock.emit({ ...mutation, options: { fromFormula: true } });
    await Promise.resolve();
    expect(change).not.toHaveBeenCalled();
    engine.dispose();
  });

  it("ignores the other-formula dirty signal in the shape Univer sends it", async () => {
    const engine = await mount();
    const change = vi.fn();
    engine.onChange(change);
    // Univer keys this mutation's params by unit, sheet and formula id.
    mock.emit({
      type: 1,
      id: "sheet.mutation.data-validation-formula-mark-dirty",
      params: { book: { data: { formula: true } } } as { unitId?: string },
    });
    await Promise.resolve();
    expect(change).not.toHaveBeenCalled();
    engine.dispose();
  });

  it("round-trips plugin resources, freeze and merge state through save and reload", async () => {
    const engine = await mount();
    const data = initial();
    data.resources = [
      { name: "SHEET_DATA_VALIDATION_PLUGIN", data: JSON.stringify({ data: [{ uid: "dv" }] }) },
      {
        name: "SHEET_CONDITIONAL_FORMATTING_PLUGIN",
        data: JSON.stringify({ data: [{ cfId: "cf" }] }),
      },
    ];
    const sheet = (data.sheets as Record<string, Snapshot>).data as Snapshot;
    sheet.freeze = { startRow: 1, startColumn: -1, ySplit: 1, xSplit: 0 };
    sheet.mergeData = [{ startRow: 2, endRow: 2, startColumn: 0, endColumn: 1 }];
    engine.load(data);
    const saved = engine.snapshot();
    expect(saved).toEqual(data);
    engine.dispose();
    const reloaded = await (await loadEngine())({} as HTMLElement, {
      snapshot: JSON.parse(JSON.stringify(saved)),
      dark: false,
      compact: false,
    });
    expect(mock.api.createWorkbook).toHaveBeenLastCalledWith(data);
    expect(reloaded.snapshot()).toEqual(data);
    reloaded.dispose();
  });

  it("mounts with the requested chrome, snapshots safely, exports and switches dark mode", async () => {
    const engine = await mount();
    expect(mock.preset.mock.calls[0]?.[0]).toMatchObject({
      header: true,
      toolbar: false,
      formulaBar: true,
      footer: { statisticBar: true },
    });
    const captured = engine.snapshot();
    expect(captured).toEqual(initial());
    captured.name = "Changed copy";
    expect(engine.snapshot().name).toBe("Book");
    expect(engine.activeSheet()).toEqual({ id: "data", name: "Data" });
    expect(engine.exportCsv()).toBe("Header\r\nValue\r\n");
    expect(engine.exportCsv("data")).toBe("Header\r\nValue\r\n");
    engine.setDark(true);
    expect(mock.api.toggleDarkMode).toHaveBeenCalledWith(true);
    engine.dispose();
    await mount(true);
    expect(mock.preset.mock.calls[1]?.[0]).toMatchObject({
      header: true,
      toolbar: false,
      formulaBar: true,
      footer: { statisticBar: true, menus: false, zoomSlider: false },
    });
  });

  it("filters initial calculations and unrelated events, coalesces user edits, and unsubscribes", async () => {
    const engine = await mount();
    const change = vi.fn();
    const unsubscribe = engine.onChange(change);
    mock.emit({ ...mutation, type: 2 });
    mock.emit({ ...mutation, options: { fromChangeset: true } });
    mock.emit({ ...mutation, id: "formula.calculate" });
    mock.emit({ ...mutation, params: { unitId: "other" } });
    mock.emit({ ...mutation, params: undefined } as unknown as typeof mutation);
    mock.emit({ ...mutation, options: { fromFormula: true } });
    await Promise.resolve();
    expect(change).not.toHaveBeenCalled();
    mock.emit(mutation);
    mock.emit(mutation);
    await Promise.resolve();
    expect(change).toHaveBeenCalledTimes(1);
    mock.emit({ ...mutation, options: { fromFormula: true } });
    await Promise.resolve();
    expect(change).toHaveBeenCalledTimes(2);
    // Named ranges are formula.* mutations but persisted user state.
    mock.emit({ ...mutation, id: "formula.mutation.set-defined-name" });
    await Promise.resolve();
    expect(change).toHaveBeenCalledTimes(3);
    unsubscribe();
    mock.emit(mutation);
    await Promise.resolve();
    expect(change).toHaveBeenCalledTimes(3);
    engine.dispose();
    expect(mock.subscription.dispose).toHaveBeenCalledOnce();
    expect(mock.univer.dispose).toHaveBeenCalledOnce();
  });

  it("fences queued notifications on load and disposal, including mutations raised during loading", async () => {
    const engine = await mount();
    const change = vi.fn();
    engine.onChange(change);
    mock.emit(mutation);
    mock.api.disposeUnit.mockImplementationOnce(() => {
      mock.emit(mutation);
    });
    engine.load(initial());
    await Promise.resolve();
    expect(change).not.toHaveBeenCalled();
    mock.emit(mutation);
    engine.dispose();
    await Promise.resolve();
    mock.emit(mutation);
    await Promise.resolve();
    expect(change).not.toHaveBeenCalled();
    expect(() => engine.load({ invalid: Number.NaN })).toThrow("JSON");
  });

  it("imports text CSVs into distinct new names or replaces the active sheet and preserves dimensions", async () => {
    const engine = await mount();
    const change = vi.fn();
    engine.onChange(change);
    engine.importCsv("Code,Formula\n001,=1+1", { mode: "new-sheet", name: " Data " });
    const imported = engine.activeSheet();
    expect(imported.name).toBe("Data (2)");
    expect(imported.id).not.toBe("data");
    expect(engine.exportCsv()).toBe("Code,Formula\r\n001,=1+1\r\n");
    const first = engine.snapshot();
    expect((first.sheets as Record<string, { rowCount: number }>)[imported.id]?.rowCount).toBe(
      1000,
    );
    engine.importCsv("Replacement", { mode: "replace-active", name: "Ignored" });
    expect(engine.activeSheet()).toEqual(imported);
    expect(engine.exportCsv()).toBe("Replacement\r\n");
    engine.importCsv("Default", { mode: "new-sheet" });
    expect(engine.activeSheet().name).toBe("Imported sheet");
    engine.importCsv("Blank name", { mode: "new-sheet", name: "   " });
    expect(engine.activeSheet().name).toBe("Imported sheet (2)");
    engine.load(initial());
    engine.importCsv("A,B,C,D,E\n1,2,3,4,5", { mode: "replace-active" });
    const replaced = engine.snapshot().sheets as Record<
      string,
      { rowCount: number; columnCount: number }
    >;
    expect(replaced.data).toMatchObject({ rowCount: 5, columnCount: 5 });
    await Promise.resolve();
    expect(change).toHaveBeenCalledOnce();
    engine.dispose();
  });
});

it("lets charts be drawn over the live cells, without a copy of the workbook", async () => {
  const engine = await mount();
  const saved = mock.workbook.save() as Snapshot;
  expect(engine.peek?.()).toEqual(saved);
  expect(engine.peek?.().sheets).toBe(saved.sheets);
  engine.setCharts?.({ version: 1, entries: [] });
  expect(engine.peek?.().charts).toEqual({ version: 1, entries: [] });
  const first = engine.view?.() as unknown as { current(): unknown };
  expect(first.current()).toBe(mock.workbook);
  expect(engine.view?.()).toBe(first);
  // A table that is pasted has its dates read in its own order, until the grid closes.
  setDateLocale("en-GB");
  const { legacyPaste } = mock.clipboard;
  expect(await legacyPaste("", "1/2")).toBe(true);
  setDateLocale(undefined);
  engine.dispose();
  expect(mock.clipboard.legacyPaste).not.toBe(legacyPaste);
  expect(view.dispose).toHaveBeenCalledOnce();
  expect(completion.dispose).toHaveBeenCalledOnce();
});

it("retains app chart specs on snapshots, CSV import and reload and exposes the current selection", async () => {
  const engine = await mount();
  expect(engine.selection?.()).toEqual({ sheetId: "data", range: "B2:C4" });
  mock.selectRange(null);
  expect(engine.selection?.().range).toBe("A1");
  mock.selectRange("B2:C4");
  const changed = vi.fn();
  const values = vi.fn();
  engine.onChange(changed);
  const off = engine.onValuesChange?.(values);
  const charts = { version: 1, entries: [{ id: "chart" }] };
  engine.setCharts?.(charts);
  charts.entries[0] = { id: "changed outside" };
  await Promise.resolve();
  expect(changed).toHaveBeenCalledOnce();
  expect(values).toHaveBeenCalledOnce();
  const saved = engine.snapshot();
  expect(saved.charts).toEqual({ version: 1, entries: [{ id: "chart" }] });
  engine.importCsv("Value\n1", { mode: "replace-active" });
  expect(engine.snapshot().charts).toEqual(saved.charts);
  engine.load(saved);
  expect(engine.snapshot().charts).toEqual(saved.charts);
  const fromMount = await (await loadEngine())({} as HTMLElement, {
    snapshot: saved,
    dark: false,
    compact: false,
  });
  expect(fromMount.snapshot().charts).toEqual(saved.charts);
  fromMount.dispose();
  off?.();
  mock.calculated();
  expect(values).toHaveBeenCalledOnce();
  engine.dispose();
});

it("refreshes chart values after applied formula results without another autosave", async () => {
  const engine = await mount();
  const changed = vi.fn();
  const values = vi.fn();
  engine.onChange(changed);
  engine.onValuesChange?.(values);
  mock.calculated();
  expect(values).toHaveBeenCalledOnce();
  expect(changed).not.toHaveBeenCalled();
  mock.api.disposeUnit.mockImplementationOnce(() => mock.calculated());
  engine.load(initial());
  expect(values).toHaveBeenCalledOnce();
  engine.dispose();
  mock.calculated();
  expect(values).toHaveBeenCalledOnce();
  expect(mock.calculation.dispose).toHaveBeenCalledOnce();
});

it("enforces view-only access at mount, after reload and after losing write access", async () => {
  const engine = await (await loadEngine())({} as HTMLElement, {
    snapshot: initial(),
    dark: false,
    compact: true,
    readOnly: true,
  });
  expect(mock.workbook.setEditable).toHaveBeenLastCalledWith(false);
  const change = vi.fn();
  engine.onChange(change);
  expect(engine.importCsv("Blocked", { mode: "replace-active" })).toEqual({
    status: "blocked",
    reason: "read-only",
  });
  mock.emit(mutation);
  await Promise.resolve();
  expect(engine.snapshot()).toEqual(initial());
  expect(change).not.toHaveBeenCalled();
  engine.load(initial());
  expect(mock.workbook.setEditable).toHaveBeenLastCalledWith(false);
  engine.setReadOnly(false);
  expect(mock.workbook.setEditable).toHaveBeenLastCalledWith(true);
  mock.emit(mutation);
  engine.setReadOnly(true);
  await Promise.resolve();
  expect(change).not.toHaveBeenCalled();
  engine.setReadOnly(false);
  mock.emit(mutation);
  await Promise.resolve();
  expect(change).toHaveBeenCalledOnce();
  engine.dispose();
});

it("holds editing from mount through comment loading without overriding access or dropping registered anchors", async () => {
  const engine = await (await loadEngine())({} as HTMLElement, {
    snapshot: initial(),
    dark: false,
    compact: true,
    commentsLoading: true,
  });
  expect(mock.workbook.setEditable).toHaveBeenLastCalledWith(false);
  engine.setReadOnly(false);
  expect(mock.workbook.setEditable).toHaveBeenLastCalledWith(false);
  engine.load(initial());
  expect(engine.importCsv("Blocked", { mode: "replace-active" })).toEqual({
    status: "blocked",
    reason: "comments-loading",
  });
  expect(engine.snapshot()).toEqual(initial());
  expect(mock.workbook.setEditable).toHaveBeenLastCalledWith(false);
  const change = vi.fn();
  engine.onChange(change);
  engine.registerCommentAnchors?.({ root: { sheetId: "data", cell: "B3", deleted: false } });
  engine.setCommentsLoading?.(false);
  expect(mock.workbook.setEditable).toHaveBeenLastCalledWith(true);
  await Promise.resolve();
  expect(change).toHaveBeenCalledOnce();
  expect(engine.snapshot().commentAnchors).toEqual({
    version: 1,
    anchors: { root: { sheetId: "data", cell: "B3" } },
  });
  engine.setCommentsLoading?.(true);
  engine.setReadOnly(true);
  engine.setCommentsLoading?.(false);
  expect(mock.workbook.setEditable).toHaveBeenLastCalledWith(false);
  engine.dispose();
});

it("bridges cell selections and structural events without the comments preset", async () => {
  const engine = await mount();
  const select = vi.fn();
  const structure = vi.fn();
  const offSelect = engine.onSelection?.(select);
  const offStructure = engine.onStructure?.(structure);
  expect(engine.selectedCell?.()).toEqual({ sheetId: "data", cell: "B3", deleted: false });
  mock.select();
  mock.activate();
  expect(select).toHaveBeenCalledTimes(2);
  engine.selectCell?.({ sheetId: "data", cell: "D5", deleted: false });
  expect(mock.sheet.setActiveRange).toHaveBeenCalledWith("D5");
  engine.selectCell?.({ sheetId: "data", cell: "D5", deleted: true });
  engine.selectCell?.({ sheetId: "missing", cell: "D5", deleted: false });
  expect(mock.sheet.setActiveRange).toHaveBeenCalledOnce();
  mock.workbook.getActiveCell.mockReturnValueOnce(null);
  expect(engine.selectedCell?.()).toBeUndefined();
  mock.emit({
    ...mutation,
    id: "sheet.mutation.insert-row",
    params: {
      unitId: "book",
      subUnitId: "data",
      range: { startRow: 2, endRow: 3 },
    } as typeof mutation.params,
  });
  expect(structure).toHaveBeenCalledWith({
    sheet: "data",
    axis: "row",
    kind: "insert",
    index: 3,
    count: 2,
  });
  offSelect?.();
  offStructure?.();
  mock.select();
  mock.emit({
    ...mutation,
    id: "sheet.mutation.remove-rows",
    params: {
      unitId: "book",
      subUnitId: "data",
      range: { startRow: 2, endRow: 3 },
    } as typeof mutation.params,
  });
  expect(select).toHaveBeenCalledTimes(3);
  expect(structure).toHaveBeenCalledOnce();
  engine.dispose();
  expect(mock.selectionSubscription.unsubscribe).toHaveBeenCalledOnce();
  expect(mock.sheetSubscription.dispose).toHaveBeenCalledOnce();
});

it("ignores unrelated interceptor commands and missing structural checkpoints, and preserves registered addresses", async () => {
  const engine = await mount();
  // Access the exact interceptor registered by the adapter, without mocking its behavior.
  const injector = mock.univer.__getInjector();
  const interceptors = injector.get("sheet-interceptors") as {
    interceptCommand: ReturnType<typeof vi.fn>;
    interceptAfterCommand: ReturnType<typeof vi.fn>;
  };
  const before = interceptors.interceptCommand.mock.calls.at(-1)?.[0] as {
    getMutations(command: { id: string; params?: { unitId: string } }): unknown;
  };
  const after = interceptors.interceptAfterCommand.mock.calls.at(-1)?.[0] as typeof before;
  expect(
    before.getMutations({ id: "sheet.command.remove-row", params: { unitId: "other" } }),
  ).toEqual({ redos: [], undos: [] });
  expect(before.getMutations({ id: "sheet.command.format", params: { unitId: "book" } })).toEqual({
    redos: [],
    undos: [],
  });
  expect(after.getMutations({ id: "sheet.command.format" })).toEqual({ redos: [], undos: [] });
  expect(after.getMutations({ id: "sheet.command.remove-row" })).toEqual({ redos: [], undos: [] });
  engine.registerCommentAnchors?.({ root: { sheetId: "data", cell: "B3", deleted: false } });
  engine.registerCommentAnchors?.({ root: { sheetId: "data", cell: "Z9", deleted: false } });
  expect(engine.snapshot().commentAnchors).toEqual({
    version: 1,
    anchors: { root: { sheetId: "data", cell: "B3" } },
  });
  engine.setReadOnly(true);
  expect(
    before.getMutations({ id: "sheet.command.remove-row", params: { unitId: "book" } }),
  ).toEqual({ redos: [], undos: [] });
  engine.registerCommentAnchors?.({ other: { sheetId: "data", cell: "C4", deleted: false } });
  engine.dispose();
});

it("registers a persisted draft on view-only workbooks without scheduling a workbook write", async () => {
  const engine = await mount();
  const change = vi.fn();
  engine.onChange(change);
  engine.setReadOnly(true);
  const draft = engine.trackCommentDraft?.({ sheetId: "data", cell: "B3", deleted: false });
  draft?.commit("view-only-thread");
  await Promise.resolve();
  expect(engine.snapshot().commentAnchors).toEqual({
    version: 1,
    anchors: { "view-only-thread": { sheetId: "data", cell: "B3" } },
  });
  expect(change).not.toHaveBeenCalled();
  draft?.dispose();
  engine.dispose();
});

it("accepts revision acknowledgements only for snapshots from the active mount", async () => {
  const engine = await mount();
  expect(engine.commentRevision?.()).toBeUndefined();
  const saved = engine.snapshot();
  engine.setWorkbookRevision?.("", saved);
  engine.setWorkbookRevision?.('"foreign"', initial());
  expect(engine.commentRevision?.()).toBeUndefined();
  engine.setWorkbookRevision?.('"saved"', saved);
  expect(engine.commentRevision?.()).toBe('"saved"');
  engine.load(initial(), '"reloaded"');
  engine.setWorkbookRevision?.('"stale-save"', saved);
  expect(engine.commentRevision?.()).toBe('"reloaded"');
  engine.registerCommentAnchors?.(
    { older: { sheetId: "data", cell: "B3", deleted: false } },
    "snapshot",
    { older: '"saved"' },
  );
  expect(engine.snapshot().commentAnchors).toEqual({
    version: 1,
    anchors: { older: { sheetId: "data", cell: "B3" } },
  });
  const active = engine.snapshot();
  engine.dispose();
  engine.setWorkbookRevision?.('"disposed"', active);
  expect(engine.commentRevision?.()).toBe('"reloaded"');
});

it.each([
  "insert",
  "edit",
  "delete",
] as const)("blocks chart %s in view-only snapshots and suppresses queued saves after losing write access", async (operation) => {
  const chart: ChartSpec = {
    id: "chart",
    sheetId: "data",
    range: "A1:B3",
    type: "column",
    title: "Revenue",
    legend: true,
    series: "columns",
  };
  const data = withCharts(initial(), operation === "insert" ? [] : [chart]);
  const next = withCharts(
    initial(),
    operation === "delete" ? [] : [{ ...chart, title: "Changed revenue" }],
  ).charts;
  const engine = await (await loadEngine())({} as HTMLElement, {
    snapshot: data,
    dark: false,
    compact: false,
    readOnly: true,
  });
  const change = vi.fn();
  engine.onChange(change);
  engine.setCharts?.(next);
  await Promise.resolve();
  expect(engine.snapshot()).toEqual(data);
  expect(change).not.toHaveBeenCalled();
  engine.load(data);
  engine.setCharts?.(next);
  await Promise.resolve();
  expect(engine.snapshot()).toEqual(data);
  expect(change).not.toHaveBeenCalled();
  engine.setReadOnly(false);
  engine.setCharts?.(next);
  expect(engine.snapshot().charts).toEqual(next);
  engine.setReadOnly(true);
  engine.setCharts?.(data.charts);
  await Promise.resolve();
  expect(engine.snapshot().charts).toEqual(next);
  expect(change).not.toHaveBeenCalled();
  engine.setReadOnly(false);
  engine.setCharts?.(data.charts);
  await Promise.resolve();
  expect(engine.snapshot()).toEqual(data);
  expect(change).toHaveBeenCalledOnce();
  engine.dispose();
});

it.each([
  "insert",
  "edit",
  "delete",
] as const)("blocks chart %s while comments load and releases the lock", async (operation) => {
  const chart: ChartSpec = {
    id: "chart",
    sheetId: "data",
    range: "A1:B3",
    type: "column",
    title: "Values",
    legend: true,
    series: "columns",
  };
  const data = operation === "insert" ? initial() : withCharts(initial(), [chart]);
  const engine = await (await loadEngine())({} as HTMLElement, {
    snapshot: data,
    dark: false,
    compact: true,
    commentsLoading: true,
  });
  const change = vi.fn();
  engine.onChange(change);
  const next = withCharts(
    {},
    operation === "delete" ? [] : [{ ...chart, title: "New title" }],
  ).charts;
  engine.setCharts?.(next);
  await Promise.resolve();
  expect(engine.snapshot()).toEqual(data);
  expect(change).not.toHaveBeenCalled();
  engine.setCommentsLoading?.(false);
  engine.setCharts?.(next);
  await Promise.resolve();
  expect(engine.snapshot().charts).toEqual(next);
  expect(change).toHaveBeenCalledOnce();
  engine.dispose();
});

it("omits local filters when a legacy view-only snapshot has no filter baseline", async () => {
  const engine = await (await loadEngine())({} as HTMLElement, {
    snapshot: initial(),
    dark: false,
    compact: true,
    readOnly: true,
  });
  const data = mock.api.createWorkbook.mock.calls.at(-1)?.[0];
  if (!data) throw new Error("Missing workbook");
  data.resources = [{ name: "SHEET_FILTER_PLUGIN", data: "local" }];
  expect(engine.snapshot().resources).toEqual([]);
  engine.dispose();
});

it("restores authoritative filter resources if a view-only engine omits them", async () => {
  const resources = [{ name: "SHEET_FILTER_PLUGIN", data: "saved" }];
  const engine = await (await loadEngine())({} as HTMLElement, {
    snapshot: { ...initial(), resources },
    dark: false,
    compact: true,
    readOnly: true,
  });
  const data = mock.api.createWorkbook.mock.calls.at(-1)?.[0];
  if (!data) throw new Error("Missing workbook");
  delete data.resources;
  expect(engine.snapshot().resources).toEqual(resources);
  engine.dispose();
});

// AUTHORED-BY Claude Fable 5.2
describe("importing delimited files and workbook sheets", () => {
  it("imports semicolon and tab files with typed number and boolean cells", async () => {
    const engine = await mount();
    engine.importCsv("Item;Count;Paid\nPen;3;true\nInk;1.50;false", { mode: "replace-active" });
    const cells = () =>
      (engine.snapshot().sheets as Record<string, { cellData: unknown }>).data?.cellData;
    expect(cells()).toEqual({
      0: { 0: { v: "Item", t: 1 }, 1: { v: "Count", t: 1 }, 2: { v: "Paid", t: 1 } },
      1: { 0: { v: "Pen", t: 1 }, 1: { v: 3, t: 2 }, 2: { v: 1, t: 3 } },
      2: {
        0: { v: "Ink", t: 1 },
        1: { v: 1.5, t: 2, s: { n: { pattern: "0.00" } } },
        2: { v: 0, t: 3 },
      },
    });
    engine.importCsv("a,b\tc\n1,5\t2", { mode: "replace-active", delimiter: "\t" });
    expect(cells()).toEqual({
      0: { 0: { v: "a,b", t: 1 }, 1: { v: "c", t: 1 } },
      1: { 0: { v: "1,5", t: 1 }, 1: { v: 2, t: 2 } },
    });
    expect(engine.exportCsv()).toBe('"a,b",c\r\n"1,5",2\r\n');
    // An empty file clears the sheet and keeps its dimensions.
    engine.importCsv("", { mode: "replace-active" });
    expect(cells()).toEqual({});
    expect((engine.snapshot().sheets as Record<string, unknown>).data).toMatchObject({
      rowCount: 5,
      columnCount: 4,
    });
    engine.dispose();
  });

  it("appends workbook sheets with unique names, own formula groups and one change", async () => {
    const engine = await mount();
    const change = vi.fn();
    engine.onChange(change);
    const source = {
      id: "new",
      name: "Imported",
      sheetOrder: ["sheet1", "gone", "sheet2", "sheet3", "sheet4"],
      sheets: {
        sheet1: {
          id: "sheet1",
          name: "DATA",
          rowCount: 2000,
          columnCount: 40,
          cellData: {
            0: { 0: { v: 1, t: 2, f: "=1", si: "sheet1-f0" }, 1: { v: 1, t: 2, si: "sheet1-f0" } },
            1: { 0: { v: "Bold", t: 1, s: { bl: 1 } } },
          },
          mergeData: [{ startRow: 3, endRow: 4, startColumn: 0, endColumn: 1 }],
        },
        sheet2: { id: "sheet2", name: "data", cellData: {} },
        sheet3: { id: "sheet3", name: "  " },
        sheet4: { id: "sheet4" },
      },
    } as unknown as Snapshot;
    expect(engine.importSheets?.(source)).toEqual({ status: "imported", sheets: 4, leftOut: [] });
    const saved = engine.snapshot() as unknown as {
      sheetOrder: string[];
      sheets: Record<string, Record<string, unknown>>;
    };
    const [existing, first, second, third, fourth] = saved.sheetOrder as [
      string,
      string,
      string,
      string,
      string,
    ];
    expect(saved.sheetOrder).toHaveLength(5);
    expect(existing).toBe("data");
    expect(new Set(saved.sheetOrder).size).toBe(5);
    expect(saved.sheetOrder.map((id) => saved.sheets[id]?.name)).toEqual([
      "Data",
      "DATA (2)",
      "data (3)",
      "Imported sheet",
      "Imported sheet (2)",
    ]);
    expect(saved.sheets[first]).toEqual({
      id: first,
      name: "DATA (2)",
      rowCount: 2000,
      columnCount: 40,
      cellData: {
        0: {
          0: { v: 1, t: 2, f: "=1", si: `${first}-sheet1-f0` },
          1: { v: 1, t: 2, si: `${first}-sheet1-f0` },
        },
        1: { 0: { v: "Bold", t: 1, s: { bl: 1 } } },
      },
      mergeData: [{ startRow: 3, endRow: 4, startColumn: 0, endColumn: 1 }],
    });
    expect(saved.sheets[second]).toMatchObject({ rowCount: 1000, columnCount: 26, cellData: {} });
    expect(saved.sheets[third]).toMatchObject({ id: third, cellData: {} });
    expect(saved.sheets[fourth]).toMatchObject({ id: fourth, rowCount: 1000 });
    // The source workbook is left as it was read.
    expect((source.sheets as Record<string, { id: string }>).sheet1?.id).toBe("sheet1");
    expect(engine.activeSheet()).toEqual({ id: first, name: "DATA (2)" });
    await Promise.resolve();
    expect(change).toHaveBeenCalledOnce();
    expect(
      engine.importSheets?.({ sheetOrder: ["gone"], sheets: {} } as unknown as Snapshot),
    ).toEqual({ status: "imported", sheets: 0, leftOut: [] });
    await Promise.resolve();
    expect(change).toHaveBeenCalledOnce();
    engine.dispose();
  });

  it("refuses workbook sheets while view-only or while comments load", async () => {
    const source = { sheetOrder: ["a"], sheets: { a: { id: "a", name: "A" } } } as Snapshot;
    for (const [option, reason] of [
      [{ readOnly: true }, "read-only"],
      [{ commentsLoading: true }, "comments-loading"],
    ] as const) {
      const engine = await (await loadEngine())({} as HTMLElement, {
        snapshot: initial(),
        dark: false,
        compact: true,
        ...option,
      });
      expect(engine.importSheets?.(source)).toEqual({ status: "blocked", reason });
      expect(engine.snapshot()).toEqual(initial());
      engine.dispose();
    }
  });

  it("rewrites formulas that refer to an imported sheet it had to rename", async () => {
    const engine = await mount();
    const source = {
      sheetOrder: ["a", "b"],
      sheets: {
        // Clashes with the open workbook's "Data", so it becomes "data (2)".
        a: { id: "a", name: "data", cellData: { 0: { 0: { v: 1, t: 2 } } } },
        b: {
          id: "b",
          name: "Sums",
          cellData: {
            0: {
              0: { v: 2, t: 2, f: "=data!A1*2" },
              1: { v: 2, t: 2, f: "='DATA'!A1&\"data!A1\"", si: "f1" },
              2: { v: 3, t: 2, f: "=SUM(Data!A1:A3)+Sums!A1+Other!B2" },
              3: { v: 4, t: 2, f: "=mydata!A1+[1]data!A1" },
              4: { v: "Text", t: 1 },
            },
          },
        },
      },
    } as unknown as Snapshot;
    expect(engine.importSheets?.(source)).toEqual({ status: "imported", sheets: 2, leftOut: [] });
    const saved = engine.snapshot() as unknown as {
      sheetOrder: string[];
      sheets: Record<string, { name: string; cellData: Record<number, Record<number, object>> }>;
    };
    const [, a, b] = saved.sheetOrder as [string, string, string];
    expect([a, b].map((id) => saved.sheets[id]?.name)).toEqual(["data (2)", "Sums"]);
    // Every spelling of the renamed sheet follows it; strings and other sheets stay as written.
    expect(saved.sheets[b]?.cellData[0]).toEqual({
      0: { v: 2, t: 2, f: "='data (2)'!A1*2" },
      1: { v: 2, t: 2, f: "='data (2)'!A1&\"data!A1\"", si: `${b}-f1` },
      2: { v: 3, t: 2, f: "=SUM('data (2)'!A1:A3)+Sums!A1+Other!B2" },
      3: { v: 4, t: 2, f: "=mydata!A1+[1]data!A1" },
      4: { v: "Text", t: 1 },
    });
    expect(saved.sheets[a]?.cellData[0]?.[0]).toEqual({ v: 1, t: 2 });
    engine.dispose();
  });

  it("refuses an import that would take the workbook past the Excel limits", async () => {
    const { LIMITS } = await import("../src/apps/sheets/lib/xlsx/common");
    const engine = await mount();
    const change = vi.fn();
    engine.onChange(change);
    // The open workbook has one sheet and two filled cells.
    const sheets = (count: number) => {
      const order = Array.from({ length: count }, (_, i) => `s${i}`);
      return {
        sheetOrder: order,
        sheets: Object.fromEntries(order.map((id) => [id, { id, name: id }])),
      } as unknown as Snapshot;
    };
    expect(engine.importSheets?.(sheets(LIMITS.sheets))).toEqual({
      status: "blocked",
      reason: "too-many-sheets",
    });
    const cells = (count: number) =>
      ({
        sheetOrder: ["big"],
        sheets: {
          big: { id: "big", name: "Big", cellData: { 0: new Array(count).fill({ v: 1 }) } },
        },
      }) as unknown as Snapshot;
    expect(engine.importSheets?.(cells(LIMITS.cells - 1))).toEqual({
      status: "blocked",
      reason: "too-many-cells",
    });
    expect(engine.snapshot()).toEqual(initial());
    await Promise.resolve();
    expect(change).not.toHaveBeenCalled();
    // Exactly at the limits is still accepted.
    expect(engine.importSheets?.(sheets(LIMITS.sheets - 1))).toEqual({
      status: "imported",
      sheets: LIMITS.sheets - 1,
      leftOut: [],
    });
    engine.dispose();
    const fresh = await mount();
    expect(fresh.importSheets?.(cells(LIMITS.cells - 2))).toEqual({
      status: "imported",
      sheets: 1,
      leftOut: [],
    });
    fresh.dispose();
  });
});

it.each([
  { readOnly: false, dropped: true },
  { readOnly: true, dropped: false },
])("leaves a reader's typing to the locked grid while comments load: %o", async ({
  readOnly,
  dropped,
}) => {
  mock.commandService.beforeCommandExecuted.mockClear();
  const engine = await (await loadEngine())({} as HTMLElement, {
    snapshot: initial(),
    dark: false,
    compact: true,
    commentsLoading: true,
    readOnly,
  });
  const guards = mock.commandService.beforeCommandExecuted.mock.calls as unknown as [
    (command: { id: string }) => void,
  ][];
  const type = () => {
    for (const [guard] of guards) guard({ id: "sheet.command.set-range-values" });
  };
  if (dropped) expect(type).toThrow();
  else expect(type).not.toThrow();
  expect(mock.workbook.setEditable).toHaveBeenLastCalledWith(false);
  engine.dispose();
});

it("hides the whole row of the selected cell", async () => {
  const engine = await (await loadEngine())({} as HTMLElement, {
    snapshot: initial(),
    dark: false,
    compact: true,
  });
  const before = mock.commandService.beforeCommandExecuted.mock.calls as unknown as [
    (command: { id: string }) => void,
  ][];
  for (const [listener] of before) listener({ id: "sheet.command.set-rows-hidden" });
  expect(mock.commandService.syncExecuteCommand).toHaveBeenLastCalledWith(
    "sheet.operation.set-selections",
    expect.objectContaining({
      selections: [
        expect.objectContaining({
          range: { startRow: 1, endRow: 1, startColumn: 0, endColumn: 7, rangeType: 1 },
        }),
      ],
    }),
  );
  engine.dispose();
});

describe("text still being typed in a cell", () => {
  const Editor = "sheet.operation.set-cell-edit-visible";
  const show = (visible: boolean) =>
    mock.emit({ type: 2, id: Editor, params: { visible } as never });
  const type = () => mock.emit({ type: 1, id: "doc.mutation.rich-text-editing" });
  /** Closes the editor as Univer does: the value is in the workbook before the command returns. */
  const closing = (write = true) =>
    mock.commandService.syncExecuteCommand.mockImplementation(() => {
      if (write) mock.emit(mutation);
      show(false);
      return true;
    });
  beforeEach(() => {
    mock.bridge.dirty = false;
    mock.bridge.sheetId = "data";
    mock.workbook.setActiveSheet("data");
    vi.clearAllMocks();
    closing();
  });

  it("puts it in the workbook and tells the save queue before returning, once", async () => {
    const engine = await mount();
    const changed = vi.fn();
    const typing = vi.fn();
    engine.onChange(changed);
    const stop = engine.onTyping?.(typing);
    expect(engine.commitEdit?.()).toBe(false);
    expect(mock.commandService.syncExecuteCommand).not.toHaveBeenCalled();
    show(true);
    // Opened, but nothing typed yet.
    expect(typing).not.toHaveBeenCalled();
    type();
    type();
    expect(typing.mock.calls).toEqual([[true]]);
    expect(engine.commitEdit?.()).toBe(true);
    expect(changed).toHaveBeenCalledOnce();
    expect(changed).toHaveBeenCalledWith("here");
    expect(typing.mock.calls).toEqual([[true], [false]]);
    expect(mock.commandService.syncExecuteCommand).toHaveBeenCalledWith(Editor, {
      unitId: "book",
      visible: false,
    });
    expect(mock.bridge.disableForceKeepVisible).toHaveBeenCalledOnce();
    expect(mock.workbook.setActiveSheet).not.toHaveBeenCalled();
    await Promise.resolve();
    expect(changed).toHaveBeenCalledOnce();
    expect(engine.commitEdit?.()).toBe(false);
    stop?.();
    show(true);
    type();
    expect(typing).toHaveBeenCalledTimes(2);
    engine.dispose();
    expect(engine.commitEdit?.()).toBe(false);
  });

  it("counts a cell emptied with Backspace, and says nothing was typed in one only opened", async () => {
    const engine = await mount();
    const typing = vi.fn();
    engine.onTyping?.(typing);
    mock.bridge.dirty = true;
    show(true);
    expect(typing).toHaveBeenCalledWith(true);
    show(false);
    mock.bridge.dirty = false;
    show(true);
    closing(false);
    expect(engine.commitEdit?.()).toBe(false);
    engine.dispose();
  });

  it("goes back to the edited cell's sheet first, which Univer needs to write at once", async () => {
    const engine = await mount();
    show(true);
    type();
    mock.workbook.setActiveSheet("other");
    mock.workbook.setActiveSheet.mockClear();
    engine.commitEdit?.();
    expect(mock.workbook.setActiveSheet).toHaveBeenCalledWith("data");
    show(true);
    mock.bridge.sheetId = undefined;
    mock.workbook.setActiveSheet.mockClear();
    engine.commitEdit?.();
    expect(mock.workbook.setActiveSheet).not.toHaveBeenCalled();
    engine.dispose();
  });

  it("commits before a lock would refuse it, and never for a reader", async () => {
    const engine = await mount();
    const changed = vi.fn();
    engine.onChange(changed);
    show(true);
    type();
    engine.setCommentsLoading?.(true);
    expect(changed).toHaveBeenCalledOnce();
    engine.setCommentsLoading?.(false);
    show(true);
    type();
    engine.setReadOnly(true);
    expect(changed).toHaveBeenCalledTimes(2);
    const typing = vi.fn();
    engine.onTyping?.(typing);
    show(true);
    type();
    expect(typing).not.toHaveBeenCalled();
    engine.dispose();
  });

  it("forgets it when another workbook is loaded", async () => {
    const engine = await mount();
    const typing = vi.fn();
    show(true);
    type();
    engine.onTyping?.(typing);
    engine.load(initial());
    expect(typing.mock.calls).toEqual([[false]]);
    expect(engine.commitEdit?.()).toBe(false);
    engine.dispose();
  });

  it("gives the formula editor time to finish when it is closed straight after", async () => {
    vi.useFakeTimers();
    try {
      const engine = await mount();
      show(true);
      type();
      engine.commitEdit?.();
      engine.dispose();
      expect(mock.univer.dispose).not.toHaveBeenCalled();
      vi.runAllTimers();
      expect(mock.univer.dispose).toHaveBeenCalledOnce();
      const next = await mount();
      show(true);
      next.commitEdit?.();
      vi.runAllTimers();
      next.dispose();
      expect(mock.univer.dispose).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });
});

// It opened an empty panel, with a small + to find, on a sheet with no rules yet.
it("goes straight to a new conditional format where a sheet has none to look through", async () => {
  const engine = await mount();
  const panel = "sheet.operation.open.conditional.formatting.panel";
  await engine.run?.("conditionalFormatting");
  expect(mock.commandService.executeCommand).toHaveBeenLastCalledWith(panel, { value: 3 });
  mock.formats.push({});
  await engine.run?.("conditionalFormatting");
  expect(mock.commandService.executeCommand).toHaveBeenLastCalledWith(panel, { value: 2 });
  mock.formats.length = 0;
});

it("redraws the charts on the remaining sheet when a reader's active tab goes away", async () => {
  const engine = await (await loadEngine())({} as HTMLElement, {
    snapshot: initial(),
    dark: false,
    compact: true,
    readOnly: true,
  });
  try {
    engine.view?.();
    mock.workbook.setActiveSheet("removed");
    const sheets: string[] = [];
    view.refresh.mockImplementationOnce(() => sheets.push(engine.activeSheet().id));
    engine.adopt?.(initial(), '"remaining"');
    expect(sheets).toEqual(["data"]);
  } finally {
    engine.dispose();
  }
});

it("keeps resources from a newer file when the local engine has no matching plug-in", async () => {
  const engine = await (await loadEngine())({} as HTMLElement, {
    snapshot: initial(),
    dark: false,
    compact: true,
    readOnly: true,
  });
  const resources = [{ name: "FUTURE_PLUGIN", data: '{"display":true}' }];
  engine.adopt?.({ ...initial(), resources }, '"latest"');
  const data = mock.api.createWorkbook.mock.calls.at(-1)?.[0];
  if (!data) throw new Error("Missing workbook");
  delete data.resources;
  expect(engine.snapshot().resources).toEqual(resources);
  engine.dispose();
});

it("honours deletion of a final validation rule while preserving an unfamiliar resource", async () => {
  const extra = { name: "NEW_PLUGIN", data: '{"display":false}' };
  const engine = await (await loadEngine())({} as HTMLElement, {
    snapshot: {
      ...initial(),
      resources: [{ name: "SHEET_DATA_VALIDATION_PLUGIN", data: '{"rules":[]}' }, extra],
    },
    dark: false,
    compact: false,
  });
  try {
    const data = mock.api.createWorkbook.mock.calls.at(-1)?.[0];
    if (!data) throw new Error("Missing workbook");
    data.resources = [];
    expect(engine.snapshot().resources).toEqual([extra]);
  } finally {
    engine.dispose();
  }
});

it.each([
  { sheetOrder: null },
  { sheetOrder: [] },
  { sheetOrder: ["data", "data"] },
  { sheetOrder: [12] },
  { sheetOrder: ["absent"] },
  { sheetOrder: ["constructor"] },
  { sheets: null },
  { sheets: [] },
  { sheets: "data" },
  { sheets: { data: null } },
  { sheets: { data: [] } },
  { sheets: { data: "data" } },
  { resources: {} },
  { resources: [null] },
  { resources: [3] },
  { resources: [[]] },
  { resources: [{ data: "opaque" }] },
  { sheets: { data: { cellData: { 0: null } } } },
])("keeps the last usable grid while a new layout cannot be read (%#)", async (fields) => {
  const engine = await mount();
  try {
    engine.setReadOnly(true);
    const good = engine.snapshot();
    const count = mock.api.disposeUnit.mock.calls.length;
    expect(() => engine.adopt?.({ ...initial(), ...fields } as Snapshot, '"next"')).toThrow();
    expect(mock.api.disposeUnit).toHaveBeenCalledTimes(count);
    expect(engine.snapshot()).toEqual(good);
    expect(engine.activeSheet().name).toBe("Data");
    engine.adopt?.(initial(), '"valid"');
    expect(engine.activeSheet().name).toBe("Data");
  } finally {
    engine.dispose();
  }
});
