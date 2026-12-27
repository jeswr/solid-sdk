// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
import type { ICellData, ICellDataForSheetInterceptor, IWorkbookData } from "@univerjs/core";
import { expect, it, vi } from "vitest";
import type { Snapshot } from "../src/apps/sheets/lib/contract";

const headless = await vi.hoisted(async () => {
  const { createRequire } = await import("node:module");
  const require = createRequire(import.meta.url);
  // Resolve installed transitive dependencies beside their preset under pnpm.
  // CJS throughout keeps facade extensions and DI tokens on the same core instance.
  const fromPreset = createRequire(require.resolve("@univerjs/preset-sheets-core"));
  const core = require("@univerjs/core") as typeof import("@univerjs/core");
  const sheets = require("@univerjs/sheets") as typeof import("@univerjs/sheets");
  const { FUniver } = require("@univerjs/core/facade") as typeof import("@univerjs/core/facade");
  require("@univerjs/sheets/facade");
  const formula = fromPreset("@univerjs/engine-formula");
  fromPreset("@univerjs/engine-formula/facade");
  const sheetsFormula = fromPreset("@univerjs/sheets-formula");
  const validation = fromPreset("@univerjs/data-validation");
  const sheetsValidation = fromPreset("@univerjs/sheets-data-validation");
  const formatting = fromPreset("@univerjs/sheets-conditional-formatting");
  const numberFormats = fromPreset("@univerjs/sheets-numfmt");
  const create = () => {
    const univer = new core.Univer({
      locale: core.LocaleType.EN_US,
      locales: {
        [core.LocaleType.EN_US]: fromPreset("@univerjs/sheets-data-validation/locale/en-US"),
      },
    });
    univer.registerPlugin(sheets.UniverSheetsPlugin);
    univer.registerPlugin(formula.UniverFormulaEnginePlugin);
    univer.registerPlugin(sheetsFormula.UniverSheetsFormulaPlugin);
    univer.registerPlugin(validation.UniverDataValidationPlugin);
    univer.registerPlugin(sheetsValidation.UniverSheetsDataValidationPlugin);
    univer.registerPlugin(formatting.UniverSheetsConditionalFormattingPlugin);
    univer.registerPlugin(numberFormats.UniverSheetsNumfmtPlugin);
    univer.__getInjector().add(["typed-style", { useValue: { getDefaultStyle: () => ({}) } }]);
    return { univer, univerAPI: FUniver.newAPI(univer) };
  };
  return {
    core,
    formula,
    sheets,
    sheetsFormula,
    sheetsValidation,
    formatting,
    create,
    current: null as ReturnType<typeof create> | null,
  };
});

// Replace only the browser preset bootstrap. The app's mountUniver, snapshot(),
// load(), real facade, resource models and command bus run unchanged.
// The engine needs no DOM or canvas. Failure regressions mount the panel in a temporary DOM.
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
vi.mock("@univerjs/preset-sheets-sort/locales/en-US", () => ({ default: {} }));
vi.mock("@univerjs/preset-sheets-filter/locales/en-US", () => ({ default: {} }));
vi.mock("@univerjs/preset-sheets-find-replace/locales/en-US", () => ({ default: {} }));
vi.mock("@univerjs/preset-sheets-core/locales/en-US", () => ({ default: {} }));
vi.mock("@univerjs/preset-sheets-data-validation/locales/en-US", () => ({ default: {} }));
vi.mock("@univerjs/preset-sheets-conditional-formatting/locales/en-US", () => ({ default: {} }));
vi.mock("@/lib/session/pod-session", () => ({
  usePodSessionState: () => ({ status: "loading" }),
}));

import * as Y from "yjs";
import { trackDeletedChart } from "../src/apps/sheets/lib/charts/range";
import { type ChartSpec, readCharts, withCharts } from "../src/apps/sheets/lib/charts/spec";
import {
  cells,
  LOCAL_ORIGIN,
  seedSheets,
  sheetStates,
} from "../src/apps/sheets/lib/collaboration/model";
import type { WorkbookCollaboration } from "../src/apps/sheets/lib/collaboration/persistence";
import { currentCommentAnchor } from "../src/apps/sheets/lib/comments/anchors";
import { CellCommentStore } from "../src/apps/sheets/lib/comments/store";
import { mountUniver } from "../src/apps/sheets/lib/engine/univer";
import { harness, WEBID } from "./sheets-workbook-helpers";

/** A fill colour as the engine stores it (a file-format value, not a UI token). */
const YELLOW = `#${"ffff00"}`;

function initial(): Snapshot {
  return withCharts(
    {
      id: "collaborative",
      name: "Shared",
      sheetOrder: ["data"],
      styles: {},
      sheets: {
        data: {
          id: "data",
          name: "Data",
          rowCount: 6,
          columnCount: 4,
          cellData: { 0: { 0: { v: "Header", t: 1 } }, 2: { 1: { v: "Below", t: 1 } } },
        },
      },
      commentAnchors: { version: 1, anchors: { root: { sheetId: "data", cell: "B3" } } },
    },
    [
      {
        id: "chart",
        sheetId: "data",
        range: "A1:B3",
        type: "column",
        title: "Values",
        legend: true,
        series: "columns",
      },
    ],
  );
}

async function mounted(doc: Y.Doc, snapshot = initial(), readOnly = false) {
  const collaboration = { doc, readOnly } as WorkbookCollaboration;
  const engine = await mountUniver({} as HTMLElement, {
    snapshot,
    dark: false,
    compact: true,
    readOnly,
    collaboration,
    workbookRevision: '"mount"',
  });
  const injector = headless.current?.univer.__getInjector();
  injector?.get(headless.core.IUniverInstanceService).focusUnit(snapshot.id as string);
  const commands = injector?.get(headless.core.ICommandService);
  const history = injector?.get(headless.core.IUndoRedoService);
  const execute = async (id: string, params?: object) => {
    expect(await commands?.executeCommand(id, params)).toBe(true);
  };
  const cell = (row: number, column: number, value: ICellData) =>
    execute("sheet.command.set-range-values", {
      unitId: snapshot.id,
      subUnitId: "data",
      value,
      range: { startRow: row, endRow: row, startColumn: column, endColumn: column },
    });
  const structural = (axis: "row" | "col", kind: "insert" | "remove", index: number, count = 1) =>
    execute(`sheet.command.${kind}-${axis}`, {
      unitId: snapshot.id,
      subUnitId: "data",
      direction: axis === "row" ? headless.core.Direction.UP : headless.core.Direction.LEFT,
      range: {
        startRow: axis === "row" ? index : 0,
        endRow: axis === "row" ? index + count - 1 : 5,
        startColumn: axis === "col" ? index : 0,
        endColumn: axis === "col" ? index + count - 1 : 3,
      },
    });
  return {
    engine,
    doc,
    commands,
    history,
    execute,
    cell,
    structural,
    undo: () => execute("univer.command.undo"),
    redo: () => execute("univer.command.redo"),
    data: () => (engine.snapshot() as unknown as IWorkbookData).sheets.data,
  };
}

/** Every copy of the whole workbook asks the engine for its filters and rules as well. */
const copies = () => vi.spyOn(headless.core.ResourceManagerService.prototype, "getResources");

async function pair(snapshot = initial()) {
  const a = new Y.Doc();
  a.transact(() => seedSheets(a, snapshot));
  const b = new Y.Doc();
  Y.applyUpdate(b, Y.encodeStateAsUpdate(a));
  const left = await mounted(a, structuredClone(snapshot));
  const right = await mounted(b, structuredClone(snapshot));
  const transport = {};
  const queueA: Uint8Array[] = [];
  const queueB: Uint8Array[] = [];
  a.on("update", (update, origin) => {
    if (origin !== transport) queueA.push(update);
  });
  b.on("update", (update, origin) => {
    if (origin !== transport) queueB.push(update);
  });
  const sync = () => {
    const fromA = queueA.splice(0);
    const fromB = queueB.splice(0);
    if (fromA.length) Y.applyUpdate(b, Y.mergeUpdates(fromA), transport);
    if (fromB.length) Y.applyUpdate(a, Y.mergeUpdates(fromB), transport);
  };
  const dispose = () => {
    left.engine.dispose();
    right.engine.dispose();
    // The panels ask once more while a restored workbook's engine takes over: the page crashed.
    expect(left.engine.peek?.().sheets).toBeTruthy();
    a.destroy();
    b.destroy();
  };
  return { left, right, sync, dispose };
}

it("revives a late-discovered deleted comment when another engine undoes the deletion", async () => {
  const h = await harness();
  const book = await h.service.create({ title: "Late remote comment" });
  const store = new CellCommentStore(book.container, h.fetch);
  const anchor = { sheetId: "data", cell: "B3", deleted: false };
  const root = await store.create("Keep this comment", WEBID, anchor, undefined, '"mount"');
  const base = initial();
  delete base.commentAnchors;
  const p = await pair(base);
  try {
    p.left.engine.registerCommentAnchors?.({ [root.url]: anchor }, "current");
    h.setHook((call) =>
      call.method === "GET" && call.url.includes("/comments/")
        ? new Response(null, { status: 503 })
        : undefined,
    );
    await expect(store.list()).rejects.toThrow();
    await p.left.structural("row", "remove", 2);
    p.sync();
    expect(p.right.data()?.rowCount).toBe(5);
    h.setHook(() => undefined);
    const listed = await store.list();
    expect(listed).toHaveLength(1);
    p.right.engine.registerCommentAnchors?.(
      { [root.url]: listed[0]?.root.anchor as typeof anchor },
      "snapshot",
      { [root.url]: listed[0]?.root.workbookRevision },
    );
    expect(currentCommentAnchor(p.right.engine.snapshot(), root.url, anchor).deleted).toBe(true);
    await p.left.undo();
    p.sync();
    expect(p.right.data()?.cellData?.[2]?.[1]?.v).toBe("Below");
    for (const replica of [p.left, p.right])
      expect(currentCommentAnchor(replica.engine.snapshot(), root.url, anchor)).toEqual(anchor);
    await p.left.redo();
    p.sync();
    expect(currentCommentAnchor(p.right.engine.snapshot(), root.url, anchor).deleted).toBe(true);
    await p.left.undo();
    p.sync();
    expect(currentCommentAnchor(p.right.engine.snapshot(), root.url, anchor)).toEqual(anchor);
  } finally {
    p.dispose();
  }
});

it.each([
  "row",
  "col",
] as const)("resolves formulas after concurrent %s insertions and invalidates deleted references", async (axis) => {
  const base = initial() as unknown as IWorkbookData;
  (base.sheets.data as IWorkbookData["sheets"][string]).cellData = {
    0: { 0: { f: "=B3" } },
    2: { 1: { v: 42, t: 2 } },
  };
  const p = await pair(base as unknown as Snapshot);
  try {
    await p.left.structural(axis, "insert", axis === "row" ? 2 : 1);
    await p.right.structural(axis, "insert", axis === "row" ? 2 : 1);
    p.sync();
    const expected = axis === "row" ? "=B5" : "=D3";
    for (const replica of [p.left, p.right]) {
      expect(replica.data()?.cellData?.[0]?.[0]?.f).toBe(expected);
    }
    await vi.waitFor(() => {
      for (const replica of [p.left, p.right])
        expect(replica.data()?.cellData?.[0]?.[0]?.v).toBe(42);
    });
    await p.left.structural(axis, "remove", axis === "row" ? 4 : 3);
    p.sync();
    for (const replica of [p.left, p.right])
      expect(replica.data()?.cellData?.[0]?.[0]?.f).toBe("=#REF!");
    await vi.waitFor(() => {
      for (const replica of [p.left, p.right])
        expect(replica.data()?.cellData?.[0]?.[0]?.v).toBe("#REF!");
    });
  } finally {
    p.dispose();
  }
});

it("keeps absolute/mixed range and other-sheet formula references attached to their targets", async () => {
  const base = initial() as unknown as IWorkbookData;
  const data = base.sheets.data as IWorkbookData["sheets"][string];
  data.name = "Data Sheet";
  data.cellData = {
    0: { 0: { f: "=SUM($B$3:B$4)+$B3+B$3" } },
    2: { 1: { v: 42, t: 2 } },
    3: { 1: { v: 8, t: 2 } },
  };
  base.sheetOrder.push("other");
  base.sheets.other = {
    ...structuredClone(data),
    id: "other",
    name: "Other Sheet",
    cellData: { 0: { 0: { f: "='Data Sheet'!$B$3" } } },
  };
  const p = await pair(base as unknown as Snapshot);
  try {
    for (const axis of ["row", "col"] as const) {
      await p.left.structural(axis, "insert", axis === "row" ? 2 : 1);
      await p.right.structural(axis, "insert", axis === "row" ? 2 : 1);
      p.sync();
    }
    for (const replica of [p.left, p.right]) {
      expect(replica.data()?.cellData?.[0]?.[0]?.f).toBe("=SUM($D$5:D$6)+$D5+D$5");
      expect(replica.data()?.cellData?.[4]?.[3]?.v).toBe(42);
      expect(replica.data()?.cellData?.[5]?.[3]?.v).toBe(8);
      expect(
        (replica.engine.snapshot() as unknown as IWorkbookData).sheets.other?.cellData?.[0]?.[0]?.f,
      ).toBe("='Data Sheet'!$D$5");
    }
  } finally {
    p.dispose();
  }
});

it.each([
  "left",
  "right",
] as const)("tracks the chart's source while the %s grid undoes a deletion", async (side) => {
  const p = await pair();
  const engine = p.left.engine;
  const spec = readCharts(engine.snapshot()).charts[0] as ChartSpec;
  engine.setCharts?.({ version: 1, entries: [] });
  const pending = trackDeletedChart(engine, spec);
  try {
    await p[side].structural("row", "remove", 0, 3);
    p.sync();
    expect(pending.current().range).toBeNull();
    await p[side].undo();
    p.sync();
    expect(pending.current().range).toBe("A1:B3");
    await p[side].redo();
    p.sync();
    await p[side].undo();
    p.sync();
    await p.right.structural("row", "insert", 0);
    p.sync();
    expect(pending.current().range).toBe("A2:B4");
    expect(readCharts(engine.snapshot()).charts).toEqual([]);
  } finally {
    pending.dispose();
    p.dispose();
  }
});

it("restores chart and comment checkpoints against a concurrent insertion when undoing a deletion", async () => {
  const base = initial();
  base.commentAnchors = { version: 1, anchors: { root: { sheetId: "data", cell: "B2" } } };
  const p = await pair(base);
  const draft = p.left.engine.trackCommentDraft?.({ sheetId: "data", cell: "B2", deleted: false });
  try {
    await p.left.structural("row", "remove", 1);
    await p.right.structural("row", "insert", 0);
    p.sync();
    await p.left.undo();
    p.sync();
    for (const replica of [p.left, p.right]) {
      expect(readCharts(replica.engine.snapshot()).charts[0]?.range).toBe("A2:B4");
      expect(replica.engine.snapshot().commentAnchors).toMatchObject({
        anchors: { root: { sheetId: "data", cell: "B3" } },
      });
    }
    expect(draft?.current()).toMatchObject({ cell: "B3", deleted: false });
    await p.left.redo();
    p.sync();
    await p.left.undo();
    p.sync();
    expect(readCharts(p.left.engine.snapshot()).charts).toEqual(
      readCharts(p.right.engine.snapshot()).charts,
    );
    expect(p.left.engine.snapshot().commentAnchors).toEqual(
      p.right.engine.snapshot().commentAnchors,
    );
  } finally {
    draft?.dispose();
    p.dispose();
  }
});

it("merges concurrent edits to different cells, converges one cell, and only undoes the local edit", async () => {
  const p = await pair();
  try {
    await p.left.cell(0, 0, { v: "Alice" });
    await p.right.cell(1, 0, { v: "Bob" });
    p.sync();
    for (const replica of [p.left, p.right]) {
      expect(replica.data()?.cellData?.[0]?.[0]?.v).toBe("Alice");
      expect(replica.data()?.cellData?.[1]?.[0]?.v).toBe("Bob");
    }
    await p.left.undo();
    p.sync();
    expect(p.right.data()?.cellData?.[0]?.[0]?.v).toBe("Header");
    expect(p.right.data()?.cellData?.[1]?.[0]?.v).toBe("Bob");
    await p.left.redo();
    p.sync();
    await p.left.cell(1, 1, { v: "One" });
    await p.right.cell(1, 1, { v: "Two" });
    p.sync();
    expect(p.left.data()?.cellData).toEqual(p.right.data()?.cellData);
    expect(["One", "Two"]).toContain(p.left.data()?.cellData?.[1]?.[1]?.v);
  } finally {
    p.dispose();
  }
});

it("keeps a concurrent edit attached to its row and shifts remote chart/comment metadata through the native pipeline", async () => {
  const p = await pair();
  try {
    await p.left.structural("row", "insert", 1);
    await p.right.cell(2, 1, { v: "Still below" });
    p.sync();
    for (const replica of [p.left, p.right]) {
      expect(replica.data()?.cellData?.[3]?.[1]?.v).toBe("Still below");
      expect(replica.engine.snapshot().commentAnchors).toMatchObject({
        anchors: { root: { cell: "B4" } },
      });
      expect(readCharts(replica.engine.snapshot()).charts[0]?.range).toBe("A1:B4");
    }
    // B's native history originally targeted row 2; Yjs undo follows row 3.
    expect(p.right.history?.pitchTopUndoElement()?.undoMutations[0]?.id).toBe(
      "sheets.mutation.collaborative-history",
    );
    await p.right.undo();
    p.sync();
    expect(p.left.data()?.cellData?.[3]?.[1]?.v).toBe("Below");
    await p.left.undo();
    p.sync();
    expect(p.left.data()?.rowCount).toBe(6);
    expect(p.right.data()?.cellData?.[2]?.[1]?.v).toBe("Below");
  } finally {
    p.dispose();
  }
});

it("merges concurrent insertions, column edits, styles and clears; remote traffic adds no native undo entry", async () => {
  const p = await pair();
  try {
    await p.left.structural("row", "insert", 1);
    await p.right.structural("row", "insert", 1);
    p.sync();
    expect(p.left.data()?.rowCount).toBe(8);
    expect(p.left.data()?.cellData).toEqual(p.right.data()?.cellData);
    await p.left.cell(4, 1, { v: "Bold", s: { bl: 1 } });
    await p.right.structural("col", "insert", 0);
    p.sync();
    expect(p.right.data()?.cellData?.[4]?.[2]?.v).toBe("Bold");
    expect(p.left.data()?.cellData).toEqual(p.right.data()?.cellData);
    await p.left.cell(4, 2, { v: null, s: null });
    p.sync();
    expect(p.left.data()?.cellData).toEqual(p.right.data()?.cellData);
  } finally {
    p.dispose();
  }
});

it("hydrates an older snapshot from Y state and applies remote mutations in view-only mode", async () => {
  const doc = new Y.Doc();
  doc.transact(() => seedSheets(doc, initial()));
  const writer = await mounted(doc);
  await writer.structural("row", "insert", 1);
  await writer.cell(3, 1, { v: "Latest" });
  const viewerDoc = new Y.Doc();
  Y.applyUpdate(viewerDoc, Y.encodeStateAsUpdate(doc));
  const viewer = await mounted(viewerDoc, initial(), true);
  const updates = vi.fn();
  viewerDoc.on("update", updates);
  try {
    expect(viewer.data()?.cellData?.[3]?.[1]?.v).toBe("Latest");
    expect(viewer.engine.snapshot().commentAnchors).toMatchObject({
      anchors: { root: { cell: "B4" } },
    });
    await writer.structural("row", "insert", 1);
    Y.applyUpdate(viewerDoc, Y.encodeStateAsUpdate(doc), "remote");
    expect(viewer.data()?.cellData?.[4]?.[1]?.v).toBe("Latest");
    expect(updates).toHaveBeenCalledOnce();
    expect(viewer.engine.snapshot().collaboration).toHaveProperty("stateVector");
  } finally {
    viewer.engine.dispose();
    writer.engine.dispose();
    viewerDoc.destroy();
    doc.destroy();
  }
});

it.each([
  "row",
  "col",
] as const)("moves %ss in either direction through the structural pipeline and preserves stable cell identities", async (axis) => {
  const p = await pair();
  try {
    for (const [from, to] of [
      [2, 0],
      [0, 4],
    ] as const) {
      const range = {
        startRow: axis === "row" ? from : 0,
        endRow: axis === "row" ? from : 5,
        startColumn: axis === "col" ? from : 0,
        endColumn: axis === "col" ? from : 3,
        rangeType: axis === "row" ? headless.core.RANGE_TYPE.ROW : headless.core.RANGE_TYPE.COLUMN,
      };
      await p.left.execute(`sheet.command.move-${axis === "row" ? "rows" : "cols"}`, {
        unitId: "collaborative",
        subUnitId: "data",
        range,
        fromRange: range,
        toRange: {
          ...range,
          ...(axis === "row" ? { startRow: to, endRow: to } : { startColumn: to, endColumn: to }),
        },
      });
      p.sync();
      expect(p.left.data()?.cellData).toEqual(p.right.data()?.cellData);
      expect(p.left.engine.snapshot().commentAnchors).toEqual(
        p.right.engine.snapshot().commentAnchors,
      );
      expect(readCharts(p.left.engine.snapshot()).charts).toEqual(
        readCharts(p.right.engine.snapshot()).charts,
      );
      await p.left.undo();
      p.sync();
      expect(p.left.data()?.cellData).toEqual(p.right.data()?.cellData);
    }
  } finally {
    p.dispose();
  }
});

it("replays multi-row/column deletion and its metadata checkpoints, including redo", async () => {
  const p = await pair();
  const draft = p.right.engine.trackCommentDraft?.({ sheetId: "data", cell: "B3", deleted: false });
  try {
    await p.left.structural("row", "remove", 1, 2);
    p.sync();
    expect(p.right.engine.snapshot().commentAnchors).toMatchObject({
      anchors: { root: "deleted" },
    });
    expect(draft?.current().deleted).toBe(true);
    await p.left.undo();
    p.sync();
    expect(p.left.engine.snapshot().commentAnchors).toMatchObject({
      anchors: { root: { cell: "B3" } },
    });
    expect(p.right.engine.snapshot().commentAnchors).toEqual(
      p.left.engine.snapshot().commentAnchors,
    );
    expect(draft?.current()).toMatchObject({ cell: "B3", deleted: false });
    expect(readCharts(p.right.engine.snapshot()).charts[0]?.range).toBe("A1:B3");
    expect(p.left.data()?.cellData).toEqual(p.right.data()?.cellData);
    await p.left.redo();
    p.sync();
    await p.right.structural("col", "remove", 1);
    p.sync();
    expect(p.left.data()?.columnCount).toBe(3);
    await p.right.undo();
    p.sync();
    expect(p.left.data()?.cellData).toEqual(p.right.data()?.cellData);
  } finally {
    draft?.dispose();
    p.dispose();
  }
});

it("imports CSV into the merged state and keeps sheet-list edits on native snapshot history", async () => {
  const p = await pair();
  try {
    p.left.engine.importCsv("New,Values,Extra,Columns,Five\n1,2,3,4,5", { mode: "replace-active" });
    p.sync();
    expect(p.left.data()?.cellData).toEqual(p.right.data()?.cellData);
    expect(p.right.data()?.columnCount).toBe(5);
    p.left.engine.importCsv("Second\nSheet", { mode: "new-sheet", name: "Second" });
    p.sync();
    expect(p.right.engine.snapshot().sheetOrder as string[]).toEqual(["data"]);
    expect(p.left.engine.activeSheet().name).toBe("Second");
    const saved = p.left.engine.snapshot();
    p.left.engine.load(saved);
    expect(p.left.engine.snapshot().sheets).toEqual(saved.sheets);
  } finally {
    p.dispose();
  }
});

it("commits one Y transaction per structural command and still accepts edits after a rejected native command", async () => {
  const p = await pair();
  try {
    const updated = vi.fn();
    p.left.doc.on("update", updated);
    await p.left.structural("row", "insert", 1, 2);
    expect(updated).toHaveBeenCalledOnce();
    await expect(
      p.left.commands?.executeCommand("sheet.command.insert-col", {
        unitId: "collaborative",
        subUnitId: "data",
        direction: headless.core.Direction.UP,
        range: { startRow: 0, endRow: 5, startColumn: 0, endColumn: 0 },
      }),
    ).rejects.toThrow("out of bounds");
    await p.left.cell(0, 0, { v: "After failure" });
    p.sync();
    expect(p.right.data()?.cellData?.[0]?.[0]?.v).toBe("After failure");
    expect(p.right.history?.getUndoRedoStatus("collaborative").undos).toBe(0);
  } finally {
    p.dispose();
  }
});

it("does not undo an earlier local command when the latest cell edit has already been replaced remotely", async () => {
  const p = await pair();
  try {
    await p.left.cell(0, 0, { v: "Keep until second undo" });
    await p.left.cell(1, 0, { v: "Local" });
    p.sync();
    await p.right.cell(1, 0, { v: "Remote winner" });
    p.sync();
    await p.left.undo();
    p.sync();
    expect(p.left.data()?.cellData?.[0]?.[0]?.v).toBe("Keep until second undo");
    expect(p.left.data()?.cellData?.[1]?.[0]?.v).toBe("Remote winner");
    await p.left.redo();
    p.sync();
    expect(p.left.data()?.cellData?.[1]?.[0]?.v).toBe("Remote winner");
    await p.left.undo();
    await p.left.undo();
    p.sync();
    expect(p.left.data()?.cellData?.[0]?.[0]?.v).toBe("Header");
  } finally {
    p.dispose();
  }
});

it("seeds a locally added sheet without putting sheet-list edits on collaborative history", async () => {
  const p = await pair();
  try {
    await p.left.execute("sheet.command.insert-sheet", {
      unitId: "collaborative",
      sheet: { id: "new-sheet", name: "New", rowCount: 3, columnCount: 2, cellData: {} },
    });
    p.sync();
    expect(p.right.engine.snapshot().sheetOrder).toEqual(["data"]);
    await p.left.cell(0, 0, { v: "Local" });
    await p.left.undo();
    p.sync();
    expect(p.left.data()?.cellData?.[0]?.[0]?.v).toBe("Header");
    expect(p.left.engine.snapshot().sheetOrder).toContain("new-sheet");
  } finally {
    p.dispose();
  }
});

it("rejects history replay as a viewer and ignores stale history after a snapshot reload", async () => {
  const p = await pair();
  try {
    await p.left.cell(0, 0, { v: "Local" });
    const replay = p.left.history
      ?.pitchTopUndoElement()
      ?.undoMutations.find(({ id }) => id === "sheets.mutation.collaborative-history");
    if (!replay) throw new Error("Missing collaborative history");
    p.left.engine.setReadOnly(true);
    expect(p.left.commands?.syncExecuteCommand(replay.id, replay.params)).toBe(false);
    p.left.engine.setReadOnly(false);
    p.left.engine.load(p.left.engine.snapshot());
    expect(p.left.commands?.syncExecuteCommand(replay.id, replay.params)).toBe(true);
    expect(p.left.data()?.cellData?.[0]?.[0]?.v).toBe("Local");
    const command = p.left.commands?.registerCommand({
      id: "sheets.command.no-change",
      type: headless.core.CommandType.COMMAND,
      handler: () => true,
    });
    await p.left.execute("sheets.command.no-change");
    command?.dispose();
  } finally {
    p.dispose();
  }
});

it("handles direct clears, empty mutations, absent sheets and invalid cell coordinates without manufacturing Y cells", async () => {
  const p = await pair();
  try {
    const params = { unitId: "collaborative", subUnitId: "data" };
    await p.left.execute("sheet.mutation.set-range-values", {
      ...params,
      cellValue: { 0: { 0: null } },
    });
    p.sync();
    expect(p.right.data()?.cellData?.[0]?.[0]).toBeUndefined();
    await p.left.execute("sheet.mutation.set-range-values", params);
    expect(
      await p.left.commands?.executeCommand("sheet.mutation.set-range-values", {
        ...params,
        subUnitId: "missing",
        cellValue: { 0: { 0: { v: "Absent" } } },
      }),
    ).toBe(false);
    await p.left.execute("sheet.mutation.set-range-values", {
      ...params,
      cellValue: { 90: { 0: { v: "Outside rows" } }, 0: { 90: { v: "Outside columns" } } },
    });
    p.sync();
    expect(p.right.data()?.cellData?.[90]).toBeUndefined();
    expect(p.right.data()?.cellData?.[0]?.[90]).toBeUndefined();
  } finally {
    p.dispose();
  }
});

it("can retry a temporarily rejected remote structural replay from the already accepted Y state", async () => {
  const p = await pair();
  try {
    const block = p.right.commands?.beforeCommandExecuted((command, options) => {
      if (options?.fromCollab && command.id === "sheet.mutation.insert-row")
        throw new headless.core.CanceledError();
    });
    await p.left.structural("row", "insert", 1);
    expect(() => p.sync()).toThrow("Couldn't apply spreadsheet update");
    block?.dispose();
    p.right.doc.transact(() => {}, "retry");
    expect(p.left.data()?.cellData).toEqual(p.right.data()?.cellData);
    expect(p.right.engine.snapshot().commentAnchors).toEqual(
      p.left.engine.snapshot().commentAnchors,
    );
  } finally {
    p.dispose();
  }
});

it("keeps changed chart sources and unknown snapshot metadata intact during remote deletion undo", async () => {
  const p = await pair();
  try {
    p.right.engine.registerCommentAnchors?.({
      unknown: { sheetId: "unknown", cell: "A1", deleted: false },
      outside: { sheetId: "data", cell: "Z90", deleted: false },
    });
    const draft = p.right.engine.trackCommentDraft?.({
      sheetId: "data",
      cell: "B3",
      deleted: false,
    });
    await p.left.structural("row", "remove", 0, 3);
    p.sync();
    expect(readCharts(p.right.engine.snapshot()).charts[0]?.range).toBeNull();
    draft?.commit("published-after-deletion");
    draft?.dispose();
    await p.left.undo();
    p.sync();
    expect(p.right.engine.snapshot().commentAnchors).toMatchObject({
      anchors: { "published-after-deletion": { cell: "B3" } },
    });
    await p.left.structural("row", "remove", 1, 2);
    p.sync();
    p.right.engine.setCharts?.(
      withCharts({}, [
        { ...(readCharts(p.right.engine.snapshot()).charts[0] as ChartSpec), range: "C1:D2" },
        {
          id: "foreign",
          sheetId: "unknown",
          range: "A1:B2",
          type: "column",
          title: "Unknown sheet",
          legend: true,
          series: "columns",
        },
      ]).charts,
    );
    await p.left.undo();
    p.sync();
    expect(readCharts(p.right.engine.snapshot()).charts[0]?.range).toBe("C1:D4");
    expect(readCharts(p.right.engine.snapshot()).charts[1]?.range).toBe("A1:B2");
  } finally {
    p.dispose();
  }
});

it("replays a locally imported sheet into a recovered tab and verifies the saved copy", async () => {
  const h = await harness();
  const book = await h.service.create({ title: "Data", snapshot: initial() });
  const runtime = (await h.service.collaborate?.(
    book.container,
    book.snapshot,
    false,
  )) as WorkbookCollaboration;
  const writer = await mounted(runtime.doc, book.snapshot);
  const csv = "Item,Amount\r\nTea,42\r\n";
  const imported = writer.engine.importCsv(csv, { mode: "new-sheet", name: "Receipts" });
  expect(imported.status).toBe("imported");
  const { id } = writer.engine.activeSheet();
  writer.engine.dispose();
  const original = book.snapshot as unknown as IWorkbookData;
  const recovered = {
    ...original,
    sheetOrder: [...original.sheetOrder, id],
    sheets: {
      ...original.sheets,
      [id]: { id, name: "Recovered sheet 1", rowCount: 1000, columnCount: 26, cellData: {} },
    },
  };
  const reader = await mounted(runtime.doc, recovered as unknown as Snapshot, true);
  try {
    const proof = runtime.copiedEdits();
    expect(proof.included(book.snapshot)).toBe(false);
    expect(reader.engine.exportCsv(id)).toBe(csv);
    const copy = await h.service.create({
      title: "Copy",
      snapshot: reader.engine.snapshot(),
      copy: true,
    });
    expect(proof.included((await h.service.open(copy.container)).snapshot)).toBe(true);
  } finally {
    reader.engine.dispose();
    await runtime.destroy();
  }
});

it("saves merged cells, the Y state vector, CSV values and JSON-LD column descriptors", async () => {
  const h = await harness();
  const book = await h.service.create({ title: "Projections", snapshot: initial() });
  const runtime = (await h.service.collaborate?.(
    book.container,
    book.snapshot,
    false,
  )) as WorkbookCollaboration;
  const active = await mounted(runtime.doc, book.snapshot);
  try {
    await active.cell(0, 0, { v: "Merged header" });
    await active.structural("row", "insert", 1);
    const snapshot = active.engine.snapshot();
    await h.service.save(book.container, snapshot, book.version);
    const stored = await h.storage.loadSnapshot(book.container);
    expect(stored.value.collaboration).toEqual(snapshot.collaboration);
    expect(await (await h.fetch(`${book.container}sheets/1.csv`)).text()).toContain(
      "Merged header",
    );
    expect((await h.storage.loadDescriptor(book.container, 1)).value).toMatchObject({
      columns: expect.arrayContaining([expect.objectContaining({ name: "Merged header" })]),
    });
  } finally {
    active.engine.dispose();
    await runtime.destroy();
  }
});

it("hydrates legacy cell-only snapshots without adding chart or comment metadata", async () => {
  const base = initial();
  delete base.charts;
  delete base.commentAnchors;
  const doc = new Y.Doc();
  doc.transact(() => seedSheets(doc, base));
  const active = await mounted(doc, base);
  try {
    await active.cell(0, 0, { v: "Cell only" });
    expect(active.engine.snapshot().charts).toBeUndefined();
    expect(active.engine.snapshot().commentAnchors).toBeUndefined();
  } finally {
    active.engine.dispose();
    doc.destroy();
  }
});

it.each([
  [9, 7],
  [2, 1],
])("uses the Y structure when a legacy snapshot has %i rows and %i columns", async (rows, columns) => {
  const doc = new Y.Doc();
  doc.transact(() => seedSheets(doc, initial()));
  const stale = initial();
  const sheet = (stale.sheets as Record<string, Snapshot>).data as Snapshot;
  sheet.rowCount = rows;
  sheet.columnCount = columns;
  sheet.cellData = { 0: { 0: { v: "Stale" } } };
  const active = await mounted(doc, stale);
  try {
    expect(active.data()?.rowCount).toBe(6);
    expect(active.data()?.columnCount).toBe(4);
    expect(active.data()?.cellData?.[0]?.[0]?.v).toBe("Header");
  } finally {
    active.engine.dispose();
    doc.destroy();
  }
});

it("preserves an out-of-grid range through a remote insertion above it", async () => {
  const base = initial() as unknown as IWorkbookData;
  const sheet = base.sheets.data as IWorkbookData["sheets"][string];
  sheet.rowCount = 1000;
  sheet.cellData = { 0: { 0: { f: "=SUM(B1:B2000)" } }, 2: { 1: { v: 42, t: 2 } } };
  const p = await pair(base as unknown as Snapshot);
  try {
    expect(p.left.data()?.cellData?.[0]?.[0]?.f).toBe("=SUM(B1:B2000)");
    await p.right.structural("row", "insert", 2);
    p.sync();
    for (const replica of [p.left, p.right])
      expect(replica.data()?.cellData?.[0]?.[0]?.f).toBe("=SUM(B1:B2001)");
    await vi.waitFor(() => {
      for (const replica of [p.left, p.right])
        expect(replica.data()?.cellData?.[0]?.[0]?.v).toBe(42);
    });
  } finally {
    p.dispose();
  }
});

it("keeps a concurrently entered reversed range attached to its values", async () => {
  const base = initial() as unknown as IWorkbookData;
  (base.sheets.data as IWorkbookData["sheets"][string]).cellData = {
    0: { 0: { v: 8, t: 2 } },
    2: { 1: { v: 42, t: 2 } },
  };
  const p = await pair(base as unknown as Snapshot);
  try {
    await p.left.cell(0, 3, { f: "=SUM(B3:A1)" });
    const original = p.left.data()?.cellData?.[0]?.[3]?.f;
    await p.right.structural("row", "insert", 2);
    p.sync();
    for (const replica of [p.left, p.right])
      expect(replica.data()?.cellData?.[0]?.[3]?.f).toBe(
        original === "=SUM(B3:A1)" ? "=SUM(B4:A1)" : "=SUM(A1:B4)",
      );
    await vi.waitFor(() => {
      for (const replica of [p.left, p.right])
        expect(replica.data()?.cellData?.[0]?.[3]?.v).toBe(50);
    });
  } finally {
    p.dispose();
  }
});

it("captures cut/paste and drag-move (move-range) so reconcile keeps the move and peers receive it", async () => {
  const p = await pair();
  try {
    const rect = (row: number, column: number) => ({
      startRow: row,
      endRow: row,
      startColumn: column,
      endColumn: column,
    });
    // Move B3 ("Below") to D5, then force the reconcile that used to revert it.
    await p.left.execute("sheet.command.move-range", {
      fromRange: rect(2, 1),
      toRange: rect(4, 3),
    });
    p.sync();
    for (const replica of [p.left, p.right]) {
      expect(replica.data()?.cellData?.[4]?.[3]?.v).toBe("Below");
      expect(replica.data()?.cellData?.[2]?.[1]?.v).toBeUndefined();
    }
    p.left.doc.transact(() => {}, "reconcile-probe");
    expect(p.left.data()?.cellData?.[4]?.[3]?.v).toBe("Below");
    await p.left.undo();
    p.sync();
    for (const replica of [p.left, p.right]) {
      expect(replica.data()?.cellData?.[2]?.[1]?.v).toBe("Below");
      expect(replica.data()?.cellData?.[4]?.[3]?.v).toBeUndefined();
    }
  } finally {
    p.dispose();
  }
});

it("does not capture the destination side of a move into a sheet the log has not seeded yet", async () => {
  const two = initial();
  (two.sheetOrder as string[]).push("other");
  (two.sheets as Record<string, object>).other = {
    id: "other",
    name: "Other",
    rowCount: 6,
    columnCount: 4,
    cellData: {},
  };
  const a = new Y.Doc();
  a.transact(() => seedSheets(a, initial()));
  const left = await mounted(a, two);
  try {
    // The engine seeds added sheets on mount; model a peer log that has not got it yet.
    a.transact(() => sheetStates(a).delete("other"), LOCAL_ORIGIN);
    await left.execute("sheet.command.move-range", {
      fromRange: { startRow: 2, endRow: 2, startColumn: 1, endColumn: 1 },
      toRange: { startRow: 0, endRow: 0, startColumn: 0, endColumn: 0 },
      toSubUnitId: "other",
    });
    // The destination sheet is seeded by the command's commit, not by the move capture.
    expect([...a.getMap("sheets").keys()]).toEqual(["data", "other"]);
    // sst-8s31: the seed's reconcile must not run before the move's own clear reaches Y,
    // or it writes the moved-from cell back into the grid while Y has it deleted.
    expect(left.data()?.cellData?.[2]?.[1]?.v).toBeUndefined();
    const data = sheetStates(a).get("data");
    if (!data) throw new Error("Missing data sheet");
    expect(JSON.stringify(cells(data).toJSON())).not.toContain("Below");
    const other = (left.engine.snapshot() as unknown as IWorkbookData).sheets.other;
    expect(other?.cellData?.[0]?.[0]?.v).toBe("Below");
    a.transact(() => {}, "reconcile-probe");
    expect(left.data()?.cellData?.[2]?.[1]?.v).toBeUndefined();
  } finally {
    left.engine.dispose();
    a.destroy();
  }
});

// AUTHORED-BY Claude Fable 5.2
it("imports workbook sheets into the real engine and seeds their collaborative state", async () => {
  const p = await pair();
  try {
    const source = {
      id: "new",
      name: "Excel",
      sheetOrder: ["sheet1", "sheet2"],
      sheets: {
        sheet1: {
          id: "sheet1",
          name: "Data",
          rowCount: 2,
          columnCount: 2,
          cellData: {
            0: {
              0: { v: "Styled", t: 1, s: { bl: 1, bg: { rgb: YELLOW } } },
              1: { v: 2, t: 2 },
            },
            1: { 0: { v: 3, t: 2, f: "=B1+1" } },
          },
        },
        sheet2: { id: "sheet2", name: "Notes", rowCount: 1, columnCount: 1, cellData: {} },
      },
    } as unknown as Snapshot;
    expect(p.left.engine.importSheets?.(source)).toEqual({
      status: "imported",
      sheets: 2,
      leftOut: [],
    });
    const saved = p.left.engine.snapshot() as unknown as IWorkbookData;
    expect(saved.sheetOrder).toHaveLength(3);
    const [, first, second] = saved.sheetOrder as [string, string, string];
    expect(p.left.engine.activeSheet()).toEqual({ id: first, name: "Data (2)" });
    expect(saved.sheets[second]?.name).toBe("Notes");
    const cells = saved.sheets[first]?.cellData;
    expect(cells?.[0]?.[0]?.v).toBe("Styled");
    expect(cells?.[1]?.[0]?.f).toBe("=B1+1");
    const style = cells?.[0]?.[0]?.s;
    expect(typeof style === "string" ? saved.styles?.[style] : style).toMatchObject({
      bl: 1,
      bg: { rgb: YELLOW },
    });
    expect([...sheetStates(p.left.doc).keys()].sort()).toEqual(["data", first, second].sort());
    // Sheet-list edits stay on snapshot history: the other editor keeps its own sheet list.
    p.sync();
    expect(p.right.engine.snapshot().sheetOrder as string[]).toEqual(["data"]);
    p.left.engine.load(saved as unknown as Snapshot);
    expect(p.left.engine.snapshot().sheets).toEqual(saved.sheets);
  } finally {
    p.dispose();
  }
});

// AUTHORED-BY Claude Opus 5.5
it("does not rewrite a peer's sanitised unsafe link cell on every reconcile (pr540 M2, pr554 F3)", async () => {
  const doc = new Y.Doc();
  doc.transact(() => seedSheets(doc, initial()));
  const sheet = sheetStates(doc).get("data") as Parameters<typeof cells>[0];
  const keyOf = (value: string) =>
    [...cells(sheet)].find(([, cell]) => cell.v === value)?.[0] as string;
  const header = keyOf("Header");
  const below = keyOf("Below");
  const unsafe = "javascript:alert(1)";
  const rich: ICellData = {
    t: 1,
    p: {
      id: "cell",
      documentStyle: {},
      body: {
        dataStream: "\u001fClick\u001e\r\n",
        paragraphs: [{ startIndex: 7, paragraphId: "paragraph" }],
        customRanges: [
          {
            rangeType: headless.core.CustomRangeType.HYPERLINK,
            rangeId: "link",
            startIndex: 0,
            endIndex: 6,
            properties: { url: unsafe },
          },
        ],
      },
    },
  };
  // A peer (not this engine) wrote unsafe links: the engine sanitises them on apply.
  doc.transact(() => {
    cells(sheet).set(header, rich);
    cells(sheet).set(below, { v: "Legacy", t: 1, linkUrl: unsafe, linkId: "legacy" } as ICellData);
  }, "peer");
  const replica = await mounted(doc);
  try {
    expect(JSON.stringify(replica.data()?.cellData)).not.toContain(unsafe);
    const rewritten: string[] = [];
    replica.commands?.onCommandExecuted((command, options) => {
      if (!options?.fromCollab || command.id !== "sheet.mutation.set-range-values") return;
      const { cellValue } = command.params as {
        cellValue: Record<string, Record<string, unknown>>;
      };
      for (const [row, columns] of Object.entries(cellValue))
        for (const column of Object.keys(columns)) rewritten.push(`${row},${column}`);
    });
    // An unrelated remote change reconciles the sheet again.
    doc.transact(() => doc.getMap("styles").set("peer", {}), "peer");
    expect(rewritten).toEqual([]);
    expect(JSON.stringify(replica.data()?.cellData)).not.toContain(unsafe);
  } finally {
    replica.engine.dispose();
    doc.destroy();
  }
});

it("keeps a number format for the other person, through undo, and after opening again", async () => {
  // Univer sets these with mutations of their own. They never reached the shared log, so
  // reopening the workbook merged the log over the saved file and every format was lost.
  const p = await pair();
  const format = (pattern?: string) =>
    p.left.execute("sheet.command.numfmt.set.numfmt", {
      unitId: "collaborative",
      subUnitId: "data",
      values: [
        { row: 0, col: 0, ...(pattern && { pattern }) },
        { row: 0, col: 1, ...(pattern && { pattern }) },
      ],
    });
  const shown = (replica: { engine: { snapshot(): Snapshot } }) => {
    const book = replica.engine.snapshot() as unknown as IWorkbookData;
    return [0, 1].map((column) => {
      const style = book.sheets.data?.cellData?.[0]?.[column]?.s;
      return (typeof style === "string" ? book.styles[style] : style)?.n?.pattern;
    });
  };
  try {
    await p.left.cell(0, 0, { v: 0.25 });
    await format("0.00%");
    p.sync();
    expect(shown(p.left)).toEqual(["0.00%", "0.00%"]);
    expect(shown(p.right)).toEqual(["0.00%", "0.00%"]);
    const again = await mounted(p.left.doc, p.left.engine.snapshot());
    expect(shown(again)).toEqual(["0.00%", "0.00%"]);
    again.engine.dispose();
  } finally {
    p.dispose();
  }
  const q = await pair();
  try {
    const run = (pattern?: string) =>
      q.left.execute("sheet.command.numfmt.set.numfmt", {
        unitId: "collaborative",
        subUnitId: "data",
        values: [{ row: 0, col: 0, ...(pattern && { pattern }) }],
      });
    await run("0.00%");
    await run("yyyy-mm-dd");
    q.sync();
    expect(shown(q.right)[0]).toBe("yyyy-mm-dd");
    await q.left.undo();
    q.sync();
    expect([shown(q.left)[0], shown(q.right)[0]]).toEqual(["0.00%", "0.00%"]);
    await run();
    q.sync();
    expect([shown(q.left)[0], shown(q.right)[0]]).toEqual([undefined, undefined]);
  } finally {
    q.dispose();
  }
});

it("marks the cells with open comments, follows them as rows move, and saves no mark", async () => {
  const { left, right, sync, dispose } = await pair();
  const marked = () => {
    const sheet = headless.current?.univerAPI.getActiveWorkbook()?.getActiveSheet().getSheet();
    const cells: string[] = [];
    for (let row = 0; row < 6; row++)
      for (let col = 0; col < 4; col++)
        if ((sheet?.getCell(row, col) as ICellDataForSheetInterceptor | null)?.markers?.tr)
          cells.push(`${row},${col}`);
    return cells;
  };
  // `right` was mounted last, so it is the engine these marks are read from.
  right.engine.registerCommentAnchors?.({
    empty: { sheetId: "data", cell: "D5", deleted: false },
    elsewhere: { sheetId: "other", cell: "A1", deleted: false },
  });
  expect(marked()).toEqual([]);
  right.engine.markComments?.(["root", "empty", "elsewhere", "unknown"]);
  expect(marked()).toEqual(["2,1", "4,3"]);
  await right.structural("row", "insert", 0);
  expect(marked()).toEqual(["3,1", "5,3"]);
  sync();
  await left.structural("row", "remove", 3);
  sync();
  expect(marked()).toEqual(["4,3"]);
  expect(JSON.stringify(right.engine.snapshot())).not.toContain("markers");
  right.engine.markComments?.([]);
  expect(marked()).toEqual([]);
  dispose();
});

it("undoes and redoes a whole paste, although another command ends in the middle of it", async () => {
  const doc = new Y.Doc();
  const snapshot = initial();
  doc.transact(() => seedSheets(doc, snapshot));
  const h = await mounted(doc, snapshot);
  const at = { unitId: snapshot.id, subUnitId: "data" };
  // As the engine pastes: values, then the formula bar shows them, then formulas, then one undo.
  h.commands?.registerCommand({
    id: "test.command.formula-bar",
    type: headless.core.CommandType.COMMAND,
    handler: () => true,
  });
  h.commands?.registerCommand({
    id: "test.command.paste",
    type: headless.core.CommandType.COMMAND,
    handler: () => {
      const set = (cell: ICellData) => ({
        id: "sheet.mutation.set-range-values",
        params: { ...at, cellValue: { 4: { 0: cell, 1: cell } } },
      });
      const redoMutations = [set({ v: 7, t: 2 }), set({ f: "=ROW()", v: null })];
      const [values, formulas] = redoMutations as [
        (typeof redoMutations)[0],
        (typeof redoMutations)[0],
      ];
      h.commands?.syncExecuteCommand(values.id, values.params);
      h.commands?.syncExecuteCommand("test.command.formula-bar");
      h.commands?.syncExecuteCommand(formulas.id, formulas.params);
      const empty = set({ v: null, f: null, t: null } as ICellData);
      h.history?.pushUndoRedo({
        unitID: snapshot.id as string,
        undoMutations: [empty, empty],
        redoMutations,
      });
      return true;
    },
  });
  try {
    await h.execute("test.command.paste");
    expect(h.data()?.cellData?.[4]?.[1]?.f).toBe("=ROW()");
    await h.undo();
    expect(h.data()?.cellData?.[4]).toBeUndefined();
    expect([...cells(sheetStates(doc).get("data") as never).keys()]).toHaveLength(2);
    await h.redo();
    expect(h.data()?.cellData?.[4]?.[0]?.f).toBe("=ROW()");
    await h.undo();
    expect(h.data()?.cellData?.[4]).toBeUndefined();
  } finally {
    h.engine.dispose();
    doc.destroy();
  }
});

it("shares what a failed command had already changed", async () => {
  const doc = new Y.Doc();
  const snapshot = initial();
  doc.transact(() => seedSheets(doc, snapshot));
  const h = await mounted(doc, snapshot);
  h.commands?.registerCommand({
    id: "test.command.other",
    type: headless.core.CommandType.COMMAND,
    handler: () => true,
  });
  h.commands?.registerCommand({
    id: "test.command.fails",
    type: headless.core.CommandType.COMMAND,
    handler: () => {
      h.commands?.syncExecuteCommand("sheet.mutation.set-range-values", {
        unitId: snapshot.id,
        subUnitId: "data",
        cellValue: { 4: { 0: { v: "kept" } } },
      });
      h.commands?.syncExecuteCommand("test.command.other");
      throw new Error("failed");
    },
  });
  try {
    await expect(h.commands?.executeCommand("test.command.fails")).rejects.toThrow("failed");
    await vi.waitFor(() =>
      expect(JSON.stringify([...cells(sheetStates(doc).get("data") as never).values()])).toContain(
        "kept",
      ),
    );
  } finally {
    h.engine.dispose();
    doc.destroy();
  }
});

it("keeps formula results on screen while someone else's edit arrives", async () => {
  // The log has only the formula, so every edit elsewhere used to blank its result for a moment,
  // which a save could catch.
  const snapshot = initial();
  const { data } = snapshot.sheets as unknown as Record<string, { cellData: object }>;
  Object.assign((data as { cellData: object }).cellData, { 3: { 0: { f: "=1+1" } } });
  const p = await pair(snapshot);
  try {
    p.left.commands?.syncExecuteCommand(
      "sheet.mutation.set-range-values",
      {
        unitId: snapshot.id,
        subUnitId: "data",
        cellValue: { 3: { 0: { f: "=1+1", v: 2, t: 2 } } },
      },
      { fromFormula: true },
    );
    await p.right.cell(4, 0, { v: "x", t: 1 });
    p.sync();
    expect(p.left.data()?.cellData?.[4]?.[0]?.v).toBe("x");
    expect(p.left.data()?.cellData?.[3]?.[0]).toEqual({ f: "=1+1", v: 2, t: 2 });
  } finally {
    p.dispose();
  }
});

it("does not copy the whole workbook for a command that changes nothing in it", async () => {
  // Every command and mutation used to, so each key press waited in a sheet of some thousand rows.
  const doc = new Y.Doc();
  const snapshot = initial();
  doc.transact(() => seedSheets(doc, snapshot));
  const h = await mounted(doc, snapshot);
  const saved = copies();
  saved.mockClear();
  try {
    await h.cell(4, 0, { v: "x", t: 1 });
    expect(saved).not.toHaveBeenCalled();
    h.commands?.registerCommand({
      id: "test.command.nothing",
      type: headless.core.CommandType.COMMAND,
      handler: () => true,
    });
    await h.execute("test.command.nothing");
    expect(saved).not.toHaveBeenCalled();
  } finally {
    h.engine.dispose();
    doc.destroy();
  }
});

/** A workbook of `rows` numbered rows, with a formula beside every tenth. */
function long(rows: number): Snapshot {
  const snapshot = initial();
  const sheet = (snapshot as unknown as IWorkbookData).sheets
    .data as IWorkbookData["sheets"][string];
  sheet.rowCount = rows;
  sheet.cellData = Object.fromEntries(
    Array.from({ length: rows }, (_, row) => [
      row,
      {
        0: { v: row, t: 2 },
        1: { v: `Row ${row}`, t: 1 },
        ...(row % 10 ? {} : { 2: { f: `=A${row + 1}*2`, v: row * 2, t: 2 } }),
      },
    ]),
  );
  return snapshot;
}

/** The cells a person's edit, an undo or a peer's update wrote to the grid. */
function written(h: Awaited<ReturnType<typeof mounted>>) {
  let count = 0;
  h.commands?.onCommandExecuted((command, options) => {
    if (command.id !== "sheet.mutation.set-range-values" || !options?.fromCollab) return;
    const { cellValue } = command.params as { cellValue: Record<string, object> };
    for (const row of Object.values(cellValue)) count += Object.keys(row).length;
  });
  return () => count;
}

it("does work for the cells that changed, not for the whole sheet", async () => {
  // Every edit, undo and update from somebody else used to copy and compare the whole workbook,
  // which stopped the page for most of a second in a sheet of 20,000 rows.
  const p = await pair(long(2000));
  const saved = copies();
  const stored = cells(sheetStates(p.right.doc).get("data") as Parameters<typeof cells>[0]);
  const all = vi.spyOn(stored, "keys");
  const entries = vi.spyOn(stored, Symbol.iterator);
  const read = vi.spyOn(stored, "get");
  const count = written(p.right);
  try {
    await p.left.cell(1500, 1, { v: "Changed", t: 1 });
    await p.left.cell(3, 3, { f: "=A4+A1500" });
    p.sync();
    expect(p.right.data()?.cellData?.[1500]?.[1]).toEqual({ v: "Changed", t: 1 });
    expect(p.right.data()?.cellData?.[3]?.[3]?.f).toBe("=A4+A1500");
    // Each is cleared, then written.
    expect(count()).toBe(4);
    saved.mockClear();
    await p.right.cell(7, 1, { v: "Mine", t: 1 });
    await p.right.undo();
    expect(p.right.data()?.cellData?.[7]?.[1]).toEqual({ v: "Row 7", t: 1 });
    expect(count()).toBe(6);
    // The one copy is `data()` above.
    expect(saved).toHaveBeenCalledTimes(1);
    expect(all).not.toHaveBeenCalled();
    expect(entries).not.toHaveBeenCalled();
    expect(read.mock.calls.length).toBeLessThan(20);
  } finally {
    p.dispose();
  }
});

it("takes away what somebody else took out of a cell, and a style nobody uses", async () => {
  const p = await pair(long(20));
  try {
    await p.left.cell(4, 1, { v: "Row 4", t: 1, s: { bl: 1 } });
    p.sync();
    const bold = () => p.right.data()?.cellData?.[4]?.[1]?.s;
    expect(bold()).toBeTruthy();
    const { doc } = p.left;
    const stored = cells(sheetStates(doc).get("data") as Parameters<typeof cells>[0]);
    const styles = doc.getMap("styles");
    const [key, cell] = [...stored].find(([, value]) => value.v === "Row 4") as [string, object];
    doc.transact(() => {
      const { s: _style, ...plain } = cell as Record<string, unknown>;
      stored.set(key, plain as never);
      for (const id of [...styles.keys()]) styles.delete(id);
    });
    p.sync();
    expect(p.right.data()?.cellData?.[4]?.[1]).toEqual({ v: "Row 4", t: 1 });
  } finally {
    p.dispose();
  }
});

it("compares a whole sheet again after rows move, and moves only what did", async () => {
  const p = await pair(long(2000));
  const count = written(p.right);
  try {
    await p.left.structural("row", "insert", 0);
    p.sync();
    const words = (side: typeof p.left) =>
      Object.values(side.data()?.cellData ?? {}).map((row) => [row[1]?.v, row[2]?.f]);
    expect(words(p.right)).toEqual(words(p.left));
    expect(p.right.data()?.cellData?.[11]?.[2]?.f).toBe("=A12*2");
    // Moving the rows leaves only the 200 formulas to rewrite, each cleared first.
    expect(count()).toBe(400);
  } finally {
    p.dispose();
  }
});

it("keeps an edit made here while an update for other cells arrives", async () => {
  const p = await pair(long(50));
  try {
    await p.left.cell(1, 1, { v: "Theirs", t: 1 });
    await p.right.cell(2, 1, { v: "Mine", t: 1 });
    p.sync();
    for (const side of [p.left, p.right]) {
      expect(side.data()?.cellData?.[1]?.[1]?.v).toBe("Theirs");
      expect(side.data()?.cellData?.[2]?.[1]?.v).toBe("Mine");
    }
    await p.right.undo();
    p.sync();
    for (const side of [p.left, p.right]) {
      expect(side.data()?.cellData?.[1]?.[1]?.v).toBe("Theirs");
      expect(side.data()?.cellData?.[2]?.[1]?.v).toBe("Row 2");
    }
  } finally {
    p.dispose();
  }
});

it("reads the order of the rows once for an imported file, however long it is", async () => {
  // Asking for every cell made the time grow with the square of the rows: 20,000 took 88 seconds.
  const doc = new Y.Doc();
  const snapshot = initial();
  doc.transact(() => seedSheets(doc, snapshot));
  const h = await mounted(doc, snapshot);
  const rows = vi.spyOn(sheetStates(doc).get("data")?.get("rowIds") as Y.Array<string>, "toArray");
  const asked = async (length: number) => {
    rows.mockClear();
    const csv = Array.from({ length }, (_, row) => `${row},Row ${row}`).join("\n");
    expect(h.engine.importCsv(csv, { mode: "replace-active" }).status).toBe("imported");
    return rows.mock.calls.length;
  };
  try {
    const short = await asked(10);
    expect(await asked(1000)).toBeLessThanOrEqual(short + 2);
    expect(h.data()?.cellData?.[999]?.[1]).toEqual({ v: "Row 999", t: 1 });
    expect(cells(sheetStates(doc).get("data") as Parameters<typeof cells>[0]).size).toBe(2000);
  } finally {
    h.engine.dispose();
    doc.destroy();
  }
});

/** Two people in a workbook of two sheets, where Ann can delete the one Bob is typing in. */
async function deleting() {
  const snapshot = initial();
  const book = snapshot as unknown as IWorkbookData;
  const data = book.sheets.data as IWorkbookData["sheets"][string];
  data.cellData = { 0: { 0: { v: "o0" } }, 1: { 0: { v: "o1" } }, 2: { 0: { v: "o2" } } };
  book.sheetOrder.push("other");
  book.sheets.other = { ...structuredClone(data), id: "other", name: "Other", cellData: {} };
  const p = await pair(snapshot);
  const words = (side: typeof p.left) =>
    Array.from({ length: side.data()?.rowCount ?? 0 }, (_, row) =>
      String(side.data()?.cellData?.[row]?.[0]?.v ?? ""),
    );
  return {
    ...p,
    words,
    remove: () =>
      p.left.execute("sheet.command.remove-sheet", { unitId: snapshot.id, subUnitId: "data" }),
    other: (value: string) =>
      p.left.execute("sheet.command.set-range-values", {
        unitId: snapshot.id,
        subUnitId: "other",
        value: { v: value },
        range: { startRow: 0, endRow: 0, startColumn: 0, endColumn: 0 },
      }),
  };
}

it("shows what someone else typed in a deleted sheet once its deletion is undone", async () => {
  // The sheet came back as it was when deleted, and stayed so while the workbook was open.
  const p = await deleting();
  try {
    await p.remove();
    await p.right.cell(1, 0, { v: "theirs" });
    p.sync();
    await p.left.undo();
    expect(p.words(p.left)).toEqual(["o0", "theirs", "o2", "", "", ""]);
    // Each undo brings back the copy the deletion took, however often it is done.
    await p.left.redo();
    await p.left.undo();
    expect(p.words(p.left)).toEqual(["o0", "theirs", "o2", "", "", ""]);
    await p.right.cell(2, 0, { v: "later" });
    p.sync();
    expect(p.words(p.left)).toEqual(p.words(p.right));
    expect(p.words(p.left)).toEqual(["o0", "theirs", "later", "", "", ""]);
  } finally {
    p.dispose();
  }
});

it("keeps edits in the rows they were typed in after a sheet with moved rows comes back", async () => {
  // Rows added while the sheet was away were not in the grid, so edits went to other rows.
  const p = await deleting();
  try {
    await p.remove();
    await p.right.cell(1, 0, { v: "theirs" });
    await p.right.structural("row", "insert", 0);
    p.sync();
    // An edit elsewhere meanwhile must not lose track of the rows the sheet had.
    await p.other("Elsewhere");
    await p.left.undo();
    await p.left.undo();
    expect(p.words(p.left)).toEqual(["", "o0", "theirs", "o2", "", "", ""]);
    expect(readCharts(p.left.engine.snapshot()).charts[0]?.range).toBe("A2:B4");
    await p.left.cell(3, 0, { v: "first" });
    await p.left.cell(3, 0, { v: "second" });
    await p.left.cell(0, 0, { v: "third" });
    await p.right.cell(4, 0, { v: "mine after" });
    p.sync();
    const rows = ["third", "o0", "theirs", "second", "mine after", "", ""];
    expect(p.words(p.left)).toEqual(rows);
    expect(p.words(p.right)).toEqual(rows);
    // And again, from the same undo step.
    for (let time = 0; time < 3; time++) await p.left.undo();
    await p.left.redo();
    await p.left.redo();
    await p.left.redo();
    p.sync();
    expect(p.words(p.left)).toEqual(p.words(p.right));
  } finally {
    p.dispose();
  }
});

it("brings back an added sheet with what others wrote in it when adding it is redone", async () => {
  const p = await deleting();
  const sheet = () =>
    (p.left.engine.snapshot() as unknown as IWorkbookData).sheets.added?.cellData?.[0]?.[0]?.v;
  try {
    await p.left.execute("sheet.command.insert-sheet", {
      unitId: "collaborative",
      sheet: { id: "added", name: "Added", rowCount: 3, columnCount: 2, cellData: {} },
    });
    await p.left.undo();
    const state = sheetStates(p.left.doc).get("added") as Parameters<typeof cells>[0];
    const { rowIds, colIds } = state.get("initial") as { rowIds: string[]; colIds: string[] };
    p.left.doc.transact(
      () => cells(state).set(`${rowIds[0]}|${colIds[0]}`, { v: "theirs", t: 1 }),
      "remote",
    );
    await p.left.redo();
    expect(sheet()).toBe("theirs");
  } finally {
    p.dispose();
  }
});
