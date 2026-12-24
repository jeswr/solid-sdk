// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6

import { SHEET_PALETTE } from "@jeswr/solid-sheets";
import {
  CanceledError,
  FOCUSING_UNIVER_EDITOR,
  ICommandService,
  IContextService,
  InterceptorEffectEnum,
  IUndoRedoService,
  Rectangle,
} from "@univerjs/core";
import { UniverSheetsConditionalFormattingPreset } from "@univerjs/preset-sheets-conditional-formatting";
import UniverPresetSheetsConditionalFormattingEnUS from "@univerjs/preset-sheets-conditional-formatting/locales/en-US";
import {
  FormulaDataModel,
  IDescriptionService,
  IEditorBridgeService,
  ILayoutService,
  ISheetClipboardService,
  KeyCode,
  UniverSheetsCorePreset,
} from "@univerjs/preset-sheets-core";
import UniverPresetSheetsCoreEnUS from "@univerjs/preset-sheets-core/locales/en-US";
import { UniverSheetsDataValidationPreset } from "@univerjs/preset-sheets-data-validation";
import UniverPresetSheetsDataValidationEnUS from "@univerjs/preset-sheets-data-validation/locales/en-US";
import {
  FILTER_MUTATIONS,
  SHEET_FILTER_SNAPSHOT_ID,
  UniverSheetsFilterPreset,
} from "@univerjs/preset-sheets-filter";
import UniverPresetSheetsFilterEnUS from "@univerjs/preset-sheets-filter/locales/en-US";
import {
  OpenReplaceDialogOperation,
  UniverSheetsFindReplacePreset,
} from "@univerjs/preset-sheets-find-replace";
import UniverPresetSheetsFindReplaceEnUS from "@univerjs/preset-sheets-find-replace/locales/en-US";
import {
  InsertHyperLinkOperation,
  OpenHyperLinkEditPanelOperation,
  UniverSheetsHyperLinkPreset,
} from "@univerjs/preset-sheets-hyper-link";
import UniverPresetSheetsHyperLinkEnUS from "@univerjs/preset-sheets-hyper-link/locales/en-US";
import {
  SheetsSortService,
  SortRangeCommand,
  SortType,
  UniverSheetsSortPreset,
} from "@univerjs/preset-sheets-sort";
import UniverPresetSheetsSortEnUS from "@univerjs/preset-sheets-sort/locales/en-US";
import {
  CommandType,
  createUniver,
  type ICellData,
  type IWorkbookData,
  type IWorksheetData,
  LocaleType,
  mergeLocales,
} from "@univerjs/presets";
import {
  expandToContinuousRange,
  INTERCEPTOR_POINT,
  SheetInterceptorService,
  SheetsSelectionsService,
} from "@univerjs/sheets";
import { dateLocale } from "@/lib/dates";
import { shiftChartRanges } from "../charts/range";
import { type ChartSpec, readCharts, withCharts } from "../charts/spec";
import { CollaborationBridge } from "../collaboration/bridge";
import { type Axes, axes, checkpoint, sheetStates } from "../collaboration/model";
import {
  captureAnchorIdentities,
  identityRange,
  rangeIdentity,
  restoreAnchorIdentities,
} from "../collaboration/ranges";
import { type AnchorDeletions, WorkbookCommentAnchors } from "../comments/anchors";
import { type CellAnchor, commentStructuralEdit, shiftCellAnchor } from "../comments/selector";
import type { MountEngine, Snapshot, SortChoice, SortRequest, SortScope } from "../contract";
import { readDelimited, tableCells } from "../csv/import";
import {
  openCellLink,
  presetLinkTarget,
  sanitizeCellLinks,
  sanitizeWorkbookLinks,
} from "../hyperlinks";
import { serializeSnapshot } from "../model/snapshot";
import { safeCellStyle } from "../pictures";
import type { AxisRange, StructuralEdit } from "../refs/model";
import { indexToColumn, parseA1 } from "../refs/notation";
import { workbookToCsv } from "../univer-spike/workbook";
import { combineExtras } from "../xlsx/combine";
import { LIMITS } from "../xlsx/common";
import { lookCommand, NUMBER_FORMATS, type NumberFormat, sheetCommand } from "./commands";
import { completeFunctions } from "./complete";
import { followDateOrder, followPastedDates, monthFirst } from "./date-order";
import { SHEET_FUNCTIONS } from "./functions";
import { gridKeyboard } from "./keyboard";
import { plainPanels, viewOnlyMessages } from "./messages";
import { CELL_EDITOR } from "./names";
import {
  type HeadingCell,
  looksLikeHeader,
  movedFormula,
  type SortArea,
  type SortFormula,
  totalRows,
  unsettledFormulas,
} from "./sort-plan";
import { createSpeaker, sheetReader } from "./speaker";
import { type SpillSource, spilledCells, withSpilled } from "./spilled";
import { sheetsTheme } from "./theme";
import { commonFirst, localCurrency, toolbarMenu } from "./toolbar";
import { gridView } from "./view";

/**
 * `formula.*` mutations are background calculation traffic, except these, which
 * change persisted workbook state (named ranges, tables) and must autosave.
 */
const PERSISTED_FORMULA_MUTATIONS = new Set([
  "formula.mutation.set-defined-name",
  "formula.mutation.remove-defined-name",
  "formula.mutation.set-super-table",
  "formula.mutation.remove-super-table",
  "formula.mutation.set-super-table-option",
]);

// The other-formula dirty signal (used by DV and CF formulas) carries no persisted
// state. Its params are keyed by unit id, so the unitId check below drops it too; this
// names it explicitly. CF viewport and style caches update without mutations.
const RECOMPUTE_MUTATIONS = new Set(["sheet.mutation.data-validation-formula-mark-dirty"]);

const FILTER_COMMANDS = new Set([
  "sheet.command.smart-toggle-filter",
  "sheet.command.set-filter-range",
  "sheet.command.remove-sheet-filter",
  "sheet.command.set-filter-criteria",
  "sheet.command.clear-filter-criteria",
  "sheet.command.re-calc-filter",
]);
const isFilterCommand = (id: string) => FILTER_COMMANDS.has(id);

// Univer also uses COMMAND for navigation that does not edit cells or history.
const NAVIGATION_COMMANDS = new Set([
  "sheet.command.scroll-to-cell",
  "sheet.command.set-worksheet-activate",
  "sheet.command.select-range",
  "sheet.command.move-selection",
  "sheet.command.move-selection-enter-tab",
  "sheet.command.expand-selection",
  "sheet.command.select-all",
  "sheet.command.set-scroll-relative",
  "sheet.command.scroll-view",
  "sheet.command.scroll-view-reset",
]);

/** How long the engine's formula editor goes on working after it was closed. */
const SETTLE_MS = 400;
/** Opens and closes the cell editor, which the formula bar writes to as well. */
const SHOW_EDITOR = "sheet.operation.set-cell-edit-visible";
const TYPED = "doc.mutation.rich-text-editing";
/** The engine's own sort commands, in its toolbar and right-click menu. */
const QUICK_SORT = /^sheet\.command\.sort-range-(asc|desc|custom)(-|$)/;

const SET_CURRENCY = "sheet.command.numfmt.set.currency";
/** Room for the longest words of each column. */
const widths = (cells: Record<number, Record<number, ICellData>>) => {
  const columns: Record<number, { w: number }> = {};
  for (const row of Object.values(cells))
    for (const [column, { v }] of Object.entries(row)) {
      const w = Math.min(300, String(v ?? "").length * 9 + 16);
      if (w > (columns[Number(column)]?.w ?? 88)) columns[Number(column)] = { w };
    }
  return columns;
};
/** The headings of a new summary stay in view. */
const FIRST_ROW = { xSplit: 0, ySplit: 1, startRow: 1, startColumn: -1 };

/** The corner of a cell with an open comment. */
const COMMENT_MARK = { size: 8, color: SHEET_PALETTE.primary[500] };

interface StructuralOperation {
  chartSources?: {
    sheetId: string;
    sources: {
      id: string;
      sheetId: string;
      range: ChartSpec["range"];
      place?: ChartSpec["place"];
      /** Where the deletion moved it to; anywhere else and somebody has moved it since. */
      moved?: ChartSpec["place"];
      revision: number;
      identity?: Axes | undefined;
    }[];
  };
  redo: AnchorDeletions[];
  undo: AnchorDeletions[];
}
interface StructuralMutation {
  unitId: string;
  operation: StructuralOperation;
  direction: "undo" | "redo";
  phase: "begin" | "end";
}

export const mountUniver: MountEngine = async (container, options) => {
  let speaker: ReturnType<typeof createSpeaker> | undefined;
  let reader: ReturnType<typeof sheetReader>;
  // Listens before the engine does, which takes every Tab for the cells.
  const keyboard =
    options.speech &&
    gridKeyboard(container, {
      editing: () => editing,
      say: options.speech.say,
      heading: (axis) => reader.heading(axis),
      moved: () => speaker?.changed(),
      typesInCells: (value) =>
        injector.get(IContextService).setContextValue(FOCUSING_UNIVER_EDITOR, value),
    });
  const { univer, univerAPI } = createUniver({
    locale: LocaleType.EN_US,
    locales: {
      [LocaleType.EN_US]: mergeLocales(
        UniverPresetSheetsCoreEnUS,
        UniverPresetSheetsDataValidationEnUS,
        UniverPresetSheetsConditionalFormattingEnUS,
        UniverPresetSheetsSortEnUS,
        UniverPresetSheetsFilterEnUS,
        UniverPresetSheetsFindReplaceEnUS,
        UniverPresetSheetsHyperLinkEnUS,
        viewOnlyMessages(UniverPresetSheetsCoreEnUS),
        plainPanels(
          UniverPresetSheetsDataValidationEnUS,
          UniverPresetSheetsConditionalFormattingEnUS,
          UniverPresetSheetsFilterEnUS,
        ),
      ),
    },
    darkMode: options.dark,
    theme: sheetsTheme,
    presets: [
      UniverSheetsCorePreset({
        container,
        // Univer 1.2 renders the formula bar inside the header; compact hides only the ribbon.
        header: true,
        menu: toolbarMenu,
        ribbonType: "simple",
        toolbar: !options.compact,
        formulaBar: true,
        formula: { function: SHEET_FUNCTIONS },
        footer: {
          sheetBar: true,
          statisticBar: true,
          menus: !options.compact,
          zoomSlider: !options.compact,
        },
      }),
      UniverSheetsDataValidationPreset(),
      UniverSheetsConditionalFormattingPreset(),
      UniverSheetsSortPreset(),
      UniverSheetsFilterPreset(),
      UniverSheetsFindReplacePreset(),
      UniverSheetsHyperLinkPreset({
        urlHandler: {
          navigateToOtherWebsite(url) {
            openCellLink(url);
          },
        },
      }),
    ],
  });
  let workbook = univerAPI.createWorkbook(
    sanitizeWorkbookLinks(options.snapshot) as Partial<IWorkbookData>,
  );
  let charts = options.snapshot.charts;
  // Only manual source edits (including deletion/recreation) advance revisions.
  const chartRevisions = new Map<string, number>();
  let readOnly = options.readOnly ?? false;
  let commentsLoading = options.commentsLoading ?? false;
  // View filters never become authoritative, even when Write is later restored.
  let filterBaseline = options.snapshot.resources;
  const setEditable = () => workbook.setEditable(!readOnly && !commentsLoading);
  setEditable();
  const selections = new Set<(anchor: CellAnchor | undefined) => void>();
  const structures = new Set<(edit: StructuralEdit) => void>();
  const selectedCell = (): CellAnchor | undefined => {
    const range = workbook.getActiveCell();
    if (!range) return undefined;
    return {
      sheetId: workbook.getActiveSheet().getSheetId(),
      cell: `${indexToColumn(range.getColumn() + 1)}${range.getRow() + 1}`,
      deleted: false,
    };
  };
  const selectionChanged = () => {
    speaker?.changed();
    for (const listener of selections) listener(selectedCell());
  };
  const injector = univer.__getInjector();
  commonFirst(injector.get(IDescriptionService), (word) =>
    workbook.getDefinedNames().some((item) => item.getName().toUpperCase() === word),
  );
  const selectionSubscription = injector
    .get(SheetsSelectionsService)
    .selectionChanged$.subscribe(selectionChanged);
  const sheetSubscription = univerAPI.addEvent(
    univerAPI.Event.ActiveSheetChanged,
    selectionChanged,
  );
  const listeners = new Set<(origin: "here" | "elsewhere") => void>();
  const valueListeners = new Set<() => void>();
  const anchors = new WorkbookCommentAnchors(options.snapshot);
  type Identity = { sheetId: string; rowId: string; colId: string };
  const identities = { anchors: new Map<string, Identity>(), drafts: new Map<string, Identity>() };
  let identityRevision = -1;
  const chartIdentities = new Map<
    string,
    { sheetId: string; rowIds: string[]; colIds: string[]; revision: number; lost: boolean }
  >();
  let beforePositions: Map<string, Axes> | undefined;
  const metadata = (phase: "before" | "after", positions: Map<string, Axes>) => {
    if (phase === "before")
      beforePositions = new Map(
        [...positions].map(([id, position]) => [
          id,
          { rowIds: [...position.rowIds], colIds: [...position.colIds] },
        ]),
      );
    const checkpoint = anchors.identitySnapshot();
    if (checkpoint.revision !== identityRevision) {
      identities.anchors.clear();
      identities.drafts.clear();
      chartIdentities.clear();
      identityRevision = checkpoint.revision;
    }
    const restore: AnchorDeletions = { revision: checkpoint.revision, anchors: {}, drafts: {} };
    for (const kind of ["anchors", "drafts"] as const) {
      if (phase === "before") {
        for (const [id, anchor] of Object.entries(checkpoint[kind])) {
          const axes = positions.get(anchor.sheetId);
          const ref = parseA1(anchor.cell);
          const rowId = axes?.rowIds[(ref.rows as AxisRange).start.index - 1];
          const colId = axes?.colIds[(ref.columns as AxisRange).start.index - 1];
          if (rowId && colId) identities[kind].set(id, { sheetId: anchor.sheetId, rowId, colId });
        }
      } else {
        for (const [id, identity] of identities[kind]) {
          const axes = positions.get(identity.sheetId) as Axes;
          const row = axes.rowIds.indexOf(identity.rowId);
          const col = axes.colIds.indexOf(identity.colId);
          if (row >= 0 && col >= 0) {
            const anchor = {
              sheetId: identity.sheetId,
              cell: `${indexToColumn(col + 1)}${row + 1}`,
              deleted: false,
            };
            if (kind === "drafts") restore.drafts[id] = anchor;
            else restore.anchors[id] = { sheetId: anchor.sheetId, cell: anchor.cell };
          }
        }
      }
    }
    if (phase === "after") anchors.revive(restore);
    const current = readCharts({ charts } as Snapshot).charts;
    charts =
      charts === undefined
        ? charts
        : withCharts(
            {},
            current.map((chart) => {
              let identity = chartIdentities.get(chart.id);
              const revision = chartRevisions.get(chart.id) ?? 0;
              if (identity?.revision !== revision) {
                chartIdentities.delete(chart.id);
                identity = undefined;
              }
              const axes = positions.get(chart.sheetId);
              if (!axes) return chart;
              if (phase === "before" && !identity?.lost && chart.range !== null) {
                const ref = parseA1(chart.range);
                identity = {
                  sheetId: chart.sheetId,
                  rowIds: [
                    axes.rowIds[(ref.rows as AxisRange).start.index - 1] as string,
                    axes.rowIds[(ref.rows as AxisRange).end.index - 1] as string,
                  ],
                  colIds: [
                    axes.colIds[(ref.columns as AxisRange).start.index - 1] as string,
                    axes.colIds[(ref.columns as AxisRange).end.index - 1] as string,
                  ],
                  revision,
                  lost: false,
                };
                chartIdentities.set(chart.id, identity);
              }
              if (phase === "after" && identity) {
                const rows = identity.rowIds.map((id) => axes.rowIds.indexOf(id));
                const cols = identity.colIds.map((id) => axes.colIds.indexOf(id));
                if ([...rows, ...cols].some((index) => index < 0)) identity.lost = true;
                else if (identity.lost) {
                  identity.lost = false;
                  return {
                    ...chart,
                    range: `${indexToColumn(Math.min(...cols) + 1)}${Math.min(...rows) + 1}:${indexToColumn(Math.max(...cols) + 1)}${Math.max(...rows) + 1}`,
                  };
                }
              }
              return chart;
            }),
          ).charts;
  };
  // Keep the actual deletion records carried by native undo/redo. Late discovery
  // fills those same records so a future inverse can revive the newly found root.
  let savedRevision = options.workbookRevision;
  let mountRevision = savedRevision;
  let logGeneration = 0;
  // Saves acknowledge the snapshot captured before I/O, even if more edits ran
  // before the response. Never associate that ETag with the response-time cursor.
  const savedCursors = new Map<string, number>();
  const snapshotCursors = new WeakMap<Snapshot, { generation: number; cursor: number }>();
  snapshotCursors.set(options.snapshot, { generation: logGeneration, cursor: 0 });
  const structuralLog: {
    revision: string | undefined;
    edit: StructuralEdit;
    deleted: AnchorDeletions;
    inverse: AnchorDeletions | undefined;
    beforeAxes: Axes | undefined;
  }[] = [];
  let disposed = false;
  let loading = false;
  let queued = false;
  let generation = 0;
  let editedSinceLoad = false;
  // Whether anything since the last notification was done on this screen, and whether the last
  // edit was: background formula results belong to the edit that caused them.
  let changedHere = false;
  let editedHere = true;
  const announce = () => {
    if (disposed || !queued) return;
    queued = false;
    const origin = changedHere ? "here" : "elsewhere";
    changedHere = false;
    if (origin === "here") speaker?.changed();
    else speaker?.elsewhere();
    for (const listener of listeners) listener(origin);
    for (const listener of valueListeners) listener();
  };
  const notify = (here = true) => {
    changedHere ||= here;
    if (disposed || queued) return;
    queued = true;
    const current = generation;
    queueMicrotask(() => {
      if (current === generation) announce();
    });
  };
  // Text being typed is not in the workbook until the editor closes. `typed` is whether there is
  // any: an editor that was only opened holds nothing to lose.
  let editing = false;
  let typed = false;
  let settled: ReturnType<typeof setTimeout> | undefined;
  const typingListeners = new Set<(typing: boolean) => void>();
  const setTyped = (value: boolean) => {
    if (value === typed) return;
    typed = value;
    for (const listener of typingListeners) listener(value);
  };
  const commands = injector.get(ICommandService);
  /**
   * Put what is being typed into the workbook and tell the listeners, all before returning. The
   * engine writes at once only while the edited cell's sheet is the one on screen; a formula may
   * have gone to another sheet to point at its cells.
   */
  const commitEdit = () => {
    if (disposed || !editing) return false;
    const pending = typed;
    clearTimeout(settled);
    settled = setTimeout(() => {
      settled = undefined;
    }, SETTLE_MS);
    const bridge = injector.get(IEditorBridgeService);
    const sheetId = bridge.getEditLocation()?.sheetId;
    if (sheetId && sheetId !== workbook.getActiveSheet().getSheetId())
      workbook.setActiveSheet(sheetId);
    bridge.disableForceKeepVisible();
    commands.syncExecuteCommand(SHOW_EDITOR, { unitId: workbook.getId(), visible: false });
    announce();
    return pending;
  };
  const sortListeners = new Set<(request: SortRequest) => void>();
  const positionOf = (sheetId: string): Axes | undefined => {
    const state = options.collaboration && sheetStates(options.collaboration.doc).get(sheetId);
    return state ? axes(state) : undefined;
  };
  const stableRange = (sheetId: string, range: string | null) =>
    rangeIdentity(positionOf(sheetId), range);
  const resolveRange = (sheetId: string, identity: Axes) =>
    identityRange(positionOf(sheetId), identity);
  const anchorCheckpoints = new WeakMap<AnchorDeletions, Map<string, Axes>>();
  const captureAnchors = (deleted: AnchorDeletions, fromCollab = false) => {
    if (!options.collaboration) return;
    const known = (kind: "anchors" | "drafts", id: string) =>
      fromCollab ? identities[kind].get(id) : undefined;
    anchorCheckpoints.set(deleted, captureAnchorIdentities(deleted, known, positionOf));
  };
  const restoreAnchors = (deleted: AnchorDeletions) => {
    const stable = anchorCheckpoints.get(deleted);
    return stable ? restoreAnchorIdentities(deleted, stable, positionOf) : deleted;
  };
  let collaboration: CollaborationBridge | undefined;
  // setEditable does not guard native history replay. Cancel user commands before
  // they can mutate the workbook or consume undo/redo history while anchors load.
  // Navigation operations/commands and background calculation mutations can still run.
  const loadingGuard = commands.beforeCommandExecuted((command) => {
    // Native toolbar/context-menu operations bypass the app menu. Guard these
    // too, including a permission change while the link panel is already open.
    if (
      /^sheets\.(command|mutation)\..*hyper-link/.test(command.id) ||
      /^sheet\.operation\.(insert-hyper-link|open-hyper-link-edit-panel)/.test(command.id)
    ) {
      if (readOnly || commentsLoading) throw new CanceledError();
      const params = command.params as
        | { link?: { payload: string }; payload?: { payload?: string }; url?: string }
        | undefined;
      const url = params?.link?.payload ?? params?.payload?.payload ?? params?.url;
      if (url !== undefined) {
        const safe = presetLinkTarget(url);
        if (!safe) {
          // The link dialog shows nothing for a cancelled command, so say why it did nothing.
          // Mutations are replays (peers, history); only the user's own command is announced.
          if (command.type === CommandType.COMMAND) options.onLinkRefused?.();
          throw new CanceledError();
        }
        if (params?.link) params.link.payload = safe;
        if (params?.payload) params.payload.payload = safe;
        if (params?.url !== undefined) params.url = safe;
      }
    }
    // Clipboard HTML and formula results both reach the cell mutation. Sanitize
    // here, before the canvas or hyperlink popup can observe an unsafe target.
    if (command.id === "sheet.mutation.set-range-values") {
      const params = command.params as {
        cellValue: Record<number, Record<number, ICellData | null>>;
      };
      for (const row of Object.values(params.cellValue ?? {}))
        for (const [column, cell] of Object.entries(row))
          if (cell) row[Number(column)] = sanitizeCellLinks(cell);
    }
    if (command.type !== CommandType.COMMAND) return;
    // A reader's change is refused by the locked grid, which says "view only". Cancelling it here
    // while the comments load would drop their typing without a word.
    if (
      commentsLoading &&
      !readOnly &&
      !isFilterCommand(command.id) &&
      !NAVIGATION_COMMANDS.has(command.id)
    )
      throw new CanceledError();
    if (
      readOnly &&
      (/^sheet\.command\.(sort-|reorder-range|replace)/.test(command.id) ||
        /^ui\.command\.replace-/.test(command.id) ||
        /^univer\.command\.(undo|redo)$/.test(command.id))
    )
      throw new CanceledError();
    // Undo comes back through the edit log, like someone else's edit, but it was asked for here.
    if (/^univer\.command\.(undo|redo)$/.test(command.id)) speaker?.changed();
    // They sort the selection as it is, or take a header and totals along: ask in the app's dialog.
    const quick = QUICK_SORT.exec(command.id);
    // The engine knows the dollar and the euro by its own language, which is always English.
    if (command.id === SET_CURRENCY && !readOnly) {
      void setNumberFormat(localCurrency());
      throw new CanceledError();
    }
    if (quick) {
      for (const listener of sortListeners)
        listener(quick[1] === "custom" ? {} : { ascending: quick[1] === "asc" });
      throw new CanceledError();
    }
  });
  const setNumberFormat = async (format: NumberFormat) => {
    const range = workbook.getActiveSheet().getActiveRange();
    if (readOnly || commentsLoading || !range) return false;
    const { startRow, endRow, startColumn, endColumn } = range.getRange();
    const values = [];
    for (let row = startRow; row <= endRow; row++)
      for (let col = startColumn; col <= endColumn; col++)
        values.push({ row, col, pattern: NUMBER_FORMATS[format] || undefined });
    return commands.executeCommand("sheet.command.numfmt.set.numfmt", { values });
  };
  const interceptors = injector.get(SheetInterceptorService);
  const stopDateOrder = followDateOrder(interceptors);
  const formulasOf = (sheet: ReturnType<typeof workbook.getActiveSheet>) => {
    const found: SortFormula[] = [];
    const name = sheet.getSheetName();
    sheet
      .getSheet()
      .getCellMatrix()
      .forValue((row, column, cell) => {
        // A shared formula is written out in its first cell only.
        const formula = cell?.f || (cell?.si && sheet.getRange(row, column).getFormula());
        if (formula) found.push({ sheet: name, row, column, formula });
      });
    return found;
  };
  // The engine's own formula handling shifts what stays in place too; this runs after it.
  const keepFixedReferences = interceptors.interceptCommand({
    priority: -1,
    getMutations(command) {
      const none = { redos: [], undos: [] };
      if (command.id !== "sheet.command.reorder-range") return none;
      const { unitId, subUnitId, range, order } = command.params as {
        unitId: string;
        subUnitId: string;
        range: SortArea;
        order: Record<number, number>;
      };
      // The command has just found the sheet itself.
      const sheet = workbook.getSheetBySheetId(subUnitId) as NonNullable<
        ReturnType<typeof workbook.getSheetBySheetId>
      >;
      const cellValue: Record<number, Record<number, ICellData>> = {};
      const target = new Map(Object.entries(order).map(([to, from]) => [from, Number(to)]));
      for (const cell of formulasOf(sheet)) {
        const to = target.get(cell.row);
        if (
          to === undefined ||
          to === cell.row ||
          cell.column < range.startColumn ||
          cell.column > range.endColumn
        )
          continue;
        const f = movedFormula(cell, to - cell.row, range, sheet.getSheetName());
        if (f === undefined) continue;
        cellValue[to] = {
          ...cellValue[to],
          [cell.column]: {
            ...structuredClone(sheet.getSheet().getCellRaw(cell.row, cell.column)),
            f,
            si: null,
          },
        };
      }
      return Object.keys(cellValue).length === 0
        ? none
        : {
            // The engine's own undo brings back every cell of the range.
            redos: [
              { id: "sheet.mutation.set-range-values", params: { unitId, subUnitId, cellValue } },
            ],
            undos: [],
          };
    },
  });
  /** The cells a sort would cover, header included; undefined where there is nothing to sort. */
  const sortArea = (scope: SortScope): SortArea | undefined => {
    const sheet = workbook.getActiveSheet();
    const data = sheet.getDataRange().getRange();
    const plain = ({ startRow, endRow, startColumn, endColumn }: SortArea) => ({
      startRow,
      endRow,
      startColumn,
      endColumn,
    });
    if (scope === "sheet") return plain(data);
    const selected = sheet.getActiveRange()?.getRange();
    if (!selected) return undefined;
    const raw = sheet.getSheet();
    const filled = (row: number, column: number) => {
      const cell = raw.getCellRaw(row, column);
      return cell?.f || cell?.si || cell?.p || (cell?.v ?? "") !== "" ? 1 : 0;
    };
    const count = (row: number, { startColumn, endColumn }: SortArea) => {
      let cells = 0;
      for (let column = startColumn; column <= endColumn; column++) cells += filled(row, column);
      return cells;
    };
    // A whole column or row goes on to the end of the sheet: leave out what is empty there.
    const area = plain({ ...selected, endRow: Math.min(selected.endRow, data.endRow) });
    if (area.startColumn === 0 && area.endColumn === raw.getMaxColumns() - 1)
      area.endColumn = data.endColumn;
    while (area.startRow <= area.endRow && !count(area.startRow, area)) area.startRow++;
    while (area.startRow <= area.endRow && !count(area.endRow, area)) area.endRow--;
    if (area.startRow > area.endRow) return undefined;
    if (scope === "range") return area;
    const table = plain(
      expandToContinuousRange({ ...area }, { up: true, down: true, left: true, right: true }, raw),
    );
    // A title above the header, alone on its row, is not part of the table.
    while (
      table.endRow - table.startRow > 1 &&
      count(table.startRow, table) === 1 &&
      count(table.startRow + 1, table) > 1
    )
      table.startRow++;
    return table;
  };
  /** The rows of an area that move: neither its header nor the totals under it. */
  const sortedRows = (area: SortArea, header: boolean, formulas: SortFormula[]) => {
    const rows = { ...area, startRow: area.startRow + Number(header) };
    const totals = totalRows(rows, workbook.getActiveSheet().getSheetName(), formulas);
    return { rows: { ...rows, endRow: rows.endRow - totals }, totals };
  };
  const sortChoices = () => {
    const sheet = workbook.getActiveSheet();
    const name = sheet.getSheetName();
    const raw = sheet.getSheet();
    const here = formulasOf(sheet);
    const everywhere = workbook
      .getSheets()
      .flatMap((each) => (each.getSheetId() === sheet.getSheetId() ? here : formulasOf(each)));
    const areas = new Map<SortScope, SortArea>();
    const table = sortArea("table");
    const range = sortArea("range");
    const holds = (outer: SortArea, inner: SortArea) =>
      outer.startRow <= inner.startRow &&
      outer.endRow >= inner.endRow &&
      outer.startColumn <= inner.startColumn &&
      outer.endColumn >= inner.endColumn;
    if (table) areas.set("table", table);
    // One cell only says which table is meant.
    if (table && range && range.endRow > range.startRow && !holds(range, table)) {
      const rowsOnly =
        range.startColumn <= table.startColumn &&
        range.endColumn >= table.endColumn &&
        range.startRow >= table.startRow;
      // Whole rows of the table stay together, so the selection can be taken at its word.
      if (rowsOnly) areas.clear();
      areas.set("range", range);
      if (rowsOnly) areas.set("table", table);
    }
    const whole = sortArea("sheet") as SortArea;
    if (![...areas.values()].some((area) => holds(area, whole))) areas.set("sheet", whole);
    const active = workbook.getActiveCell()?.getColumn();
    return [...areas].map(([scope, area]): SortChoice => {
      const columns = [];
      const heading = (row: number, index: number): HeadingCell => {
        const cell = raw.getCell(row, index);
        return {
          text: `${cell?.v ?? cell?.p?.body?.dataStream ?? ""}`.trim(),
          formula: !!cell?.f,
          pattern: raw.getComposedCellStyle(row, index)?.n?.pattern,
        };
      };
      const first: HeadingCell[] = [];
      const second: HeadingCell[] = [];
      for (let index = area.startColumn; index <= area.endColumn; index++) {
        const cell = heading(area.startRow, index);
        first.push(cell);
        second.push(heading(area.startRow + 1, index));
        columns.push({ index, letter: indexToColumn(index + 1), heading: cell.text });
      }
      const notes = (header: boolean) => {
        const { rows, totals } = sortedRows(area, header, here);
        return { totals, unsettled: unsettledFormulas(rows, name, everywhere) };
      };
      return {
        scope,
        range: `${indexToColumn(area.startColumn + 1)}${area.startRow + 1}:${indexToColumn(area.endColumn + 1)}${area.endRow + 1}`,
        narrow:
          scope === "range" &&
          table !== undefined &&
          (area.startColumn > table.startColumn || area.endColumn < table.endColumn),
        column:
          active !== undefined && active >= area.startColumn && active <= area.endColumn
            ? active
            : area.startColumn,
        columns,
        // Rows from the middle of a table have no header of their own.
        header:
          looksLikeHeader(first, second) &&
          (scope !== "range" || table === undefined || area.startRow <= table.startRow),
        withHeader: notes(true),
        withoutHeader: notes(false),
      };
    });
  };
  const commentMarks = interceptors.intercept(INTERCEPTOR_POINT.CELL_CONTENT, {
    effect: InterceptorEffectEnum.Style,
    handler: (cell, { subUnitId, row, col }, next) =>
      next(
        anchors.hasMarks() && anchors.isMarked(subUnitId, `${indexToColumn(col + 1)}${row + 1}`)
          ? { ...cell, markers: { ...cell?.markers, tr: COMMENT_MARK } }
          : cell,
      ),
  });
  const redrawMarks = () => {
    if (disposed || loading) return;
    try {
      workbook.getActiveSheet().refreshCanvas();
    } catch {
      // Not on screen yet: its first drawing asks for the marks.
    }
  };
  const structuralMutation = "sheets.mutation.structural-metadata";
  let activeOperation: StructuralMutation | undefined;
  const structuralCommand = commands.registerCommand({
    id: structuralMutation,
    type: CommandType.MUTATION,
    handler: (_accessor, params: StructuralMutation) => {
      if (readOnly || commentsLoading || params.unitId !== workbook.getId()) return false;
      if (params.phase === "begin") {
        params.operation[params.direction] = [];
        activeOperation = params;
        const record = params.operation.chartSources;
        if (params.direction === "undo" && record) {
          const now = new Map(
            readCharts({ charts } as Snapshot).charts.map((chart) => [chart.id, chart.place]),
          );
          for (const source of record.sources)
            if (JSON.stringify(now.get(source.id)) !== JSON.stringify(source.moved))
              delete source.place;
        }
        if (params.direction === "redo" && record) {
          // Refresh before every deletion replay, including redo after source edits.
          record.sources = readCharts({ charts } as Snapshot)
            .charts.filter((chart) => chart.sheetId === record.sheetId)
            .map((chart) => ({
              id: chart.id,
              sheetId: chart.sheetId,
              range: chart.range,
              place: chart.place,
              revision: chartRevisions.get(chart.id) ?? 0,
              identity: stableRange(chart.sheetId, chart.range),
            }));
        }
      } else {
        const record = params.operation.chartSources;
        if (params.direction === "redo" && record) {
          const now = new Map(
            readCharts({ charts } as Snapshot).charts.map((chart) => [chart.id, chart.place]),
          );
          for (const source of record.sources) source.moved = now.get(source.id);
        }
        if (params.direction === "undo" && record && charts !== undefined) {
          const sources = new Map(record.sources.map((source) => [source.id, source]));
          // Inverse mutations shift both features first. Restore lost chart boundaries
          // only if the user has not manually replaced that source since capture.
          charts = withCharts(
            {},
            readCharts({ charts }).charts.map((chart) => {
              const source = sources.get(chart.id);
              return source?.sheetId === chart.sheetId &&
                source.revision === (chartRevisions.get(chart.id) ?? 0)
                ? {
                    ...chart,
                    range: source.identity
                      ? resolveRange(source.sheetId, source.identity)
                      : source.range,
                    ...(source.place && { place: source.place }),
                  }
                : chart;
            }),
          ).charts;
        }
        activeOperation = undefined;
      }
      return true;
    },
  });
  const mutation = (
    operation: StructuralOperation,
    direction: "undo" | "redo",
    phase: "begin" | "end",
  ) => ({
    id: structuralMutation,
    params: { unitId: workbook.getId(), operation, direction, phase },
  });
  // Native undo/redo carries each command's deletion history, including deletions
  // caused by undo itself. Unrelated insertions never get that history.
  const beforeStructure = interceptors.interceptCommand({
    getMutations(command) {
      const params = command.params as { unitId: string; subUnitId: string } | undefined;
      if (
        readOnly ||
        params?.unitId !== workbook.getId() ||
        !/^sheet\.command\.(insert-row|insert-col|remove-row|remove-col)$/.test(command.id)
      )
        return { redos: [], undos: [] };
      const operation: StructuralOperation = { redo: [], undo: [] };
      if (charts !== undefined && /^sheet\.command\.remove-(row|col)$/.test(command.id)) {
        operation.chartSources = { sheetId: params.subUnitId, sources: [] };
      }
      return {
        preRedos: [mutation(operation, "redo", "begin")],
        preUndos: [mutation(operation, "undo", "begin")],
        redos: [],
        undos: [],
      };
    },
  });
  const afterStructure = interceptors.interceptAfterCommand({
    getMutations(command) {
      if (
        !/^sheet\.command\.(insert-row|insert-col|remove-row|remove-col)$/.test(command.id) ||
        !activeOperation
      )
        return { redos: [], undos: [] };
      const { operation } = activeOperation;
      return {
        redos: [mutation(operation, "redo", "end")],
        undos: [mutation(operation, "undo", "end")],
      };
    },
  });
  const calculation = univerAPI.getFormula().calculationResultApplied(() => {
    if (disposed || loading) return;
    if (editedHere) speaker?.changed();
    else speaker?.elsewhere();
    for (const listener of valueListeners) listener();
  });
  const subscription = univerAPI.addEvent(univerAPI.Event.CommandExecuted, (event) => {
    if (event.id === SHOW_EDITOR) {
      const { visible, keycode } = event.params as { visible: boolean; keycode?: number };
      if (visible && !editing) speaker?.opened(keycode === KeyCode.F2);
      else if (!visible && editing) speaker?.closed();
      editing = visible;
      // Backspace opens the editor on an emptied cell.
      setTyped(editing && !readOnly && injector.get(IEditorBridgeService).getEditorDirty());
    } else if (event.id === TYPED && editing && !readOnly) setTyped(true);
    if (
      readOnly &&
      !loading &&
      FILTER_MUTATIONS.has(event.id) &&
      event.params?.unitId === workbook.getId()
    ) {
      for (const listener of valueListeners) listener();
    }
    if (
      event.type !== CommandType.MUTATION ||
      (readOnly && !event.options?.fromCollab) ||
      loading ||
      event.options?.fromChangeset ||
      RECOMPUTE_MUTATIONS.has(event.id) ||
      (event.id.startsWith("formula.") && !PERSISTED_FORMULA_MUTATIONS.has(event.id)) ||
      event.params?.unitId !== workbook.getId()
    )
      return;
    // Initial formula calculation belongs to loading, including its asynchronous results.
    if (event.options?.fromFormula && !editedSinceLoad) return;
    const edit = commentStructuralEdit(event.id, event.params);
    if (edit) {
      // Filters stay in workbook.json, outside Yjs: collaborators choose their
      // own hidden rows. Remote mutations bypass Univer's filter command
      // interceptors, so clear this sheet's local filter rather than retain a
      // stale range/criteria after row or column insertion, removal or movement.
      if (event.options?.fromCollab && commands.hasCommand("sheet.mutation.remove-filter")) {
        // View-only exports/unlock use the saved baseline, so invalidate its
        // affected sheet too while preserving saved filters on other sheets.
        if (readOnly && Array.isArray(filterBaseline))
          filterBaseline = filterBaseline.map((resource) => {
            if (
              !resource ||
              typeof resource !== "object" ||
              Array.isArray(resource) ||
              resource.name !== SHEET_FILTER_SNAPSHOT_ID ||
              typeof resource.data !== "string"
            )
              return resource;
            const filters = JSON.parse(resource.data) as Record<string, unknown>;
            delete filters[edit.sheet];
            return { ...resource, data: JSON.stringify(filters) };
          });
        commands.syncExecuteCommand(
          "sheet.mutation.remove-filter",
          { unitId: workbook.getId(), subUnitId: edit.sheet },
          { fromCollab: true },
        );
      }
      if (charts !== undefined) {
        charts = withCharts(
          {},
          shiftChartRanges(readCharts({ charts }).charts, edit.sheet, edit),
        ).charts;
      }
      const state = options.collaboration && sheetStates(options.collaboration.doc).get(edit.sheet);
      const beforeAxes = event.options?.fromCollab
        ? beforePositions?.get(edit.sheet)
        : state
          ? axes(state)
          : undefined;
      const deleted = anchors.shift(edit);
      captureAnchors(deleted, event.options?.fromCollab);
      let inverse: AnchorDeletions | undefined;
      if (activeOperation) {
        const { operation, direction } = activeOperation;
        operation[direction].push(deleted);
        inverse = operation[direction === "undo" ? "redo" : "undo"].pop();
        if (inverse) anchors.revive(restoreAnchors(inverse));
      }
      if (anchors.hasMarks()) queueMicrotask(redrawMarks);
      structuralLog.push({ revision: savedRevision, edit, deleted, inverse, beforeAxes });
      for (const listener of structures) listener(edit);
    }
    editedSinceLoad = true;
    if (!event.options?.fromFormula) editedHere = !event.options?.fromCollab;
    notify(editedHere);
  });
  const snapshot = (): Snapshot => {
    const data: Snapshot = JSON.parse(JSON.stringify(workbook.save()));
    if (readOnly && (data.resources !== undefined || filterBaseline !== undefined)) {
      const resources = Array.isArray(data.resources) ? data.resources : [];
      const baseline = Array.isArray(filterBaseline) ? filterBaseline : [];
      data.resources = [
        ...resources.filter(
          (resource) =>
            resource &&
            typeof resource === "object" &&
            !Array.isArray(resource) &&
            resource.name !== SHEET_FILTER_SNAPSHOT_ID,
        ),
        ...baseline.filter(
          (resource) =>
            resource &&
            typeof resource === "object" &&
            !Array.isArray(resource) &&
            resource.name === SHEET_FILTER_SNAPSHOT_ID,
        ),
      ];
    }
    delete data.commentAnchors;
    Object.assign(data, anchors.snapshot());
    // Univer drops unknown top-level metadata when saving its canvas model.
    if (charts !== undefined) data.charts = JSON.parse(JSON.stringify(charts));
    if (options.collaboration)
      data.collaboration =
        options.collaboration.checkpoint?.() ?? checkpoint(options.collaboration.doc);
    serializeSnapshot(data);
    snapshotCursors.set(data, { generation: logGeneration, cursor: structuralLog.length });
    return data;
  };
  const withLiveCharts = (data: Snapshot): Snapshot => ({
    ...data,
    ...(charts === undefined ? {} : { charts }),
  });
  /** What formulas wrote beside their own cells, which the workbook itself never holds. */
  const spilled = () =>
    spilledCells(injector.get(FormulaDataModel) as unknown as SpillSource, workbook.getId());
  let view: ReturnType<typeof gridView> | undefined;
  let stopPastedDates: (() => void) | undefined;
  let completion: { dispose(): void } | undefined;
  const load = (data: Snapshot, newerSnapshot = true, revision?: string) => {
    serializeSnapshot(data);
    loading = true;
    charts = data.charts;
    filterBaseline = data.resources;
    editedSinceLoad = false;
    ++generation;
    queued = false;
    editing = false;
    setTyped(false);
    try {
      univerAPI.disposeUnit(workbook.getId());
      workbook = univerAPI.createWorkbook(sanitizeWorkbookLinks(data) as Partial<IWorkbookData>);
      setEditable();
      anchors.load(data);
      if (newerSnapshot) {
        structuralLog.length = 0;
        savedCursors.clear();
        ++logGeneration;
        mountRevision = revision;
        savedRevision = revision;
        snapshotCursors.set(data, { generation: logGeneration, cursor: 0 });
      }
      activeOperation = undefined;
      selectionChanged();
    } finally {
      loading = false;
    }
    if (newerSnapshot) collaboration?.reset(data);
  };
  if (options.collaboration) {
    collaboration = new CollaborationBridge(
      options.collaboration.doc,
      commands,
      injector.get(IUndoRedoService),
      snapshot,
      () => !readOnly && !commentsLoading,
      options.snapshot,
      (styles) => {
        for (const [id, style] of styles)
          workbook
            .getWorkbook()
            .getStyles()
            .addCustomStyle(id, safeCellStyle(style) as typeof style);
      },
      metadata,
    );
  }
  if (options.speech) {
    reader = sheetReader(
      () => workbook,
      injector.get(SheetsSelectionsService),
      (sheetId, { startRow, startColumn }) =>
        anchors.isMarked(sheetId, `${indexToColumn(startColumn + 1)}${startRow + 1}`),
    );
    speaker = createSpeaker({
      reader,
      speech: options.speech,
      editing: () => editing,
      inCells: () => document.activeElement?.id === CELL_EDITOR,
      listening() {
        const active = document.activeElement;
        return container.contains(active) && !active?.closest(".sht-chart-layer");
      },
    });
  }
  return {
    async editLink() {
      if (readOnly || commentsLoading) return;
      const cell = workbook.getActiveCell();
      const link = cell?.getHyperLinks()[0];
      if (cell && link) {
        await commands.executeCommand(OpenHyperLinkEditPanelOperation.id, {
          unitId: workbook.getId(),
          subUnitId: workbook.getActiveSheet().getSheetId(),
          row: cell.getRow(),
          col: cell.getColumn(),
          customRangeId: link.id,
          type: "viewing",
        });
      } else await commands.executeCommand(InsertHyperLinkOperation.id);
    },
    sortRange(config) {
      if (readOnly) return { status: "blocked", reason: "This spreadsheet is view only." };
      if (commentsLoading)
        return { status: "blocked", reason: "Wait for comments to finish loading before sorting." };
      const sheet = workbook.getActiveSheet();
      const range = sortArea(config.scope);
      if (!range) return { status: "blocked", reason: "Select a range with data to sort." };
      if (
        !Number.isInteger(config.column) ||
        config.column < range.startColumn ||
        config.column > range.endColumn ||
        range.endRow < range.startRow + Number(config.header)
      )
        return {
          status: "blocked",
          reason: "Select a range with data and choose a column within it.",
        };
      // Validate and dispatch only the data rows. Passing the merged header to
      // SortRangeCommand makes its merge handling skip the unmerged data rows.
      const location = {
        unitId: workbook.getId(),
        subUnitId: sheet.getSheetId(),
        range: sortedRows(range, config.header, formulasOf(sheet)).rows,
      };
      // Match the four checks performed by Univer's native sort UI.
      const sort = injector.get(SheetsSortService);
      if (!sort.singleCheck(location))
        return { status: "blocked", reason: "Select at least two data rows to sort." };
      // Native mergeCheck ignores partially overlapping merges, including merges
      // that cross from the excluded header into the data rows.
      const crossesMergeBoundary = sheet.getMergedRanges().some((merged) => {
        const merge = merged.getRange();
        return (
          Rectangle.intersects(location.range, merge) && !Rectangle.contains(location.range, merge)
        );
      });
      if (crossesMergeBoundary || !sort.mergeCheck(location))
        return {
          status: "blocked",
          reason: "Merged cells must be the same size to sort this range.",
        };
      if (!sort.formulaCheck(location))
        return { status: "blocked", reason: "Ranges containing array formulas cannot be sorted." };
      if (!sort.emptyCheck(location))
        return { status: "blocked", reason: "Select a range with data to sort." };
      const sorted = commands.syncExecuteCommand(SortRangeCommand.id, {
        ...location,
        hasTitle: false,
        orderRules: [
          { colIndex: config.column, type: config.ascending ? SortType.ASC : SortType.DESC },
        ],
      });
      return sorted
        ? { status: "sorted" }
        : { status: "blocked", reason: "Couldn't sort this range." };
    },
    sortChoices,
    table() {
      const choice = sortChoices().find(({ scope }) => scope === "table");
      const area = sortArea("table");
      if (!choice || !area) return undefined;
      const sheet = workbook.getActiveSheet();
      const raw = sheet.getSheet();
      const { header, withHeader, withoutHeader, columns, range } = choice;
      const beside = spilled()?.cells[sheet.getSheetId()];
      const startRow = area.startRow + Number(header);
      const endRow = area.endRow - (header ? withHeader : withoutHeader).totals;
      const rows = [];
      for (let row = startRow; row <= endRow; row++) {
        const cells = [];
        for (let column = area.startColumn; column <= area.endColumn; column++) {
          const cell = raw.getCellRaw(row, column);
          cells.push({
            // TRUE is kept as 1, which is something else to a formula.
            v: cell?.t === 3 ? Boolean(Number(cell.v)) : (cell?.v ?? beside?.[row]?.[column]?.v),
            pattern: raw.getComposedCellStyle(row, column)?.n?.pattern,
          });
        }
        rows.push(cells);
      }
      return {
        sheet: sheet.getSheetName(),
        range,
        startRow,
        startColumn: area.startColumn,
        headings: columns.map(({ heading }) => (header ? heading : "")),
        rows,
      };
    },
    addSheet(name, cells) {
      if (readOnly || commentsLoading) return false;
      // One undo takes the sheet and what is on it away again.
      const batch = injector.get(IUndoRedoService).__tempBatchingUndoRedo(workbook.getId());
      try {
        const index =
          workbook
            .getSheets()
            .findIndex((sheet) => sheet.getSheetId() === workbook.getActiveSheet().getSheetId()) +
          1;
        const id = crypto.randomUUID();
        const rows = Math.max(1000, Object.keys(cells).length + 100);
        commands.syncExecuteCommand("sheet.command.insert-sheet", {
          unitId: workbook.getId(),
          index,
          sheet: {
            id,
            name,
            rowCount: rows,
            columnCount: 60,
            freeze: FIRST_ROW,
            columnData: widths(cells),
          },
        });
        workbook.setActiveSheet(id);
        return commands.syncExecuteCommand<object, boolean>("sheet.command.set-range-values", {
          unitId: workbook.getId(),
          subUnitId: id,
          // It covers what `value` holds; without one the command wants a selection.
          range: { startRow: 0, endRow: 0, startColumn: 0, endColumn: 0 },
          value: cells,
        });
      } finally {
        batch.dispose();
      }
    },
    insertToday() {
      const range = workbook.getActiveCell()?.getRange();
      if (readOnly || commentsLoading || editing || !range) return false;
      const now = new Date();
      const day = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / 86_400_000;
      return commands.syncExecuteCommand<object, boolean>("sheet.command.set-range-values", {
        range,
        value: {
          // Days are counted from 30 December 1899.
          v: day + 25_569,
          t: 2,
          s: { n: { pattern: monthFirst(dateLocale()) ? "m/d/yyyy" : "dd/mm/yyyy" } },
        },
      });
    },
    onSortRequest(listener) {
      sortListeners.add(listener);
      return () => sortListeners.delete(listener);
    },
    focus: () => injector.get(ILayoutService).focus(),
    async run(action) {
      if ((readOnly || commentsLoading) && action !== "copy") return false;
      const rules = workbook.getActiveSheet().getConditionalFormattingRules?.() ?? [];
      const [id, params] = sheetCommand(
        // With none to look through, the list of rules is an empty panel.
        action === "conditionalFormatting" && rules.length === 0 ? "newFormattingRule" : action,
      );
      return commands.executeCommand(id, params);
    },
    setNumberFormat,
    async setLook(look) {
      if (readOnly || commentsLoading) return false;
      return commands.executeCommand(...lookCommand(look));
    },
    async setZoom(ratio) {
      return commands.executeCommand("sheet.command.set-zoom-ratio", {
        unitId: workbook.getId(),
        subUnitId: workbook.getActiveSheet().getSheetId(),
        zoomRatio: Math.min(4, Math.max(0.1, ratio)),
      });
    },
    hasFilter: () => workbook.getActiveSheet().getFilter() !== null,
    async toggleFilter() {
      return commands.executeCommand("sheet.command.smart-toggle-filter");
    },
    async clearFilter() {
      return commands.executeCommand("sheet.command.clear-filter-criteria", {
        unitId: workbook.getId(),
        subUnitId: workbook.getActiveSheet().getSheetId(),
      });
    },
    async findReplace() {
      await commands.executeCommand(OpenReplaceDialogOperation.id);
    },
    setCharts(value) {
      if (readOnly || commentsLoading) return;
      const previous = new Map(
        readCharts({ charts } as Snapshot).charts.map((chart) => [
          chart.id,
          JSON.stringify([chart.sheetId, chart.range]),
        ]),
      );
      const next = new Map(
        readCharts({ charts: value }).charts.map((chart) => [
          chart.id,
          JSON.stringify([chart.sheetId, chart.range]),
        ]),
      );
      // Keep tombstones so removing and recreating an ID cannot revive its history.
      for (const id of new Set([...previous.keys(), ...next.keys()])) {
        if (previous.get(id) !== next.get(id))
          chartRevisions.set(id, (chartRevisions.get(id) ?? 0) + 1);
      }
      charts = JSON.parse(JSON.stringify(value));
      notify();
    },
    peek: () => {
      const live = withLiveCharts(workbook.getWorkbook().getSnapshot() as unknown as Snapshot);
      const beside = spilled();
      return beside ? { ...live, spilled: beside as unknown as Snapshot } : live;
    },
    forFile() {
      const beside = spilled();
      const data = withSpilled(snapshot() as unknown as IWorkbookData, beside);
      return {
        ...data,
        ...(beside && { spilled: { ranges: beside.ranges } }),
      } as unknown as Snapshot;
    },
    view() {
      if (!view) {
        view = gridView(container, univerAPI, injector, () => workbook);
        // The clipboard is part of the screen too; a workbook without one has neither.
        stopPastedDates = followPastedDates(injector.get(ISheetClipboardService), () => {
          const target = workbook.getActiveSheet().getActiveRange()?.getCellStyleData();
          return target?.n?.pattern === "@";
        });
        completion = completeFunctions(injector, commands);
      }
      return view;
    },
    selection() {
      const sheet = workbook.getActiveSheet();
      return {
        sheetId: sheet.getSheetId(),
        range: sheet.getActiveRange()?.getA1Notation() ?? "A1",
      };
    },
    onValuesChange(listener) {
      valueListeners.add(listener);
      return () => valueListeners.delete(listener);
    },
    setCommentsLoading(value) {
      // The lock would refuse the edit when it is committed.
      if (value) commitEdit();
      commentsLoading = value;
      setEditable();
    },
    commentRevision: () => savedRevision,
    setWorkbookRevision(revision, data) {
      const checkpoint = snapshotCursors.get(data);
      if (disposed || !revision || checkpoint?.generation !== logGeneration) return;
      savedCursors.set(revision, checkpoint.cursor);
      savedRevision = revision;
    },
    registerCommentAnchors(values, position = "snapshot", revisions = {}) {
      const existing = anchors.snapshot().commentAnchors?.anchors ?? {};
      const rebased: Record<string, CellAnchor> = {};
      for (const [id, selector] of Object.entries(values)) {
        if (Object.hasOwn(existing, id)) continue;
        let anchor = selector;
        const revision = revisions[id];
        // An absent/foreign baseline cannot safely be inferred from coordinates.
        const start = revision
          ? (savedCursors.get(revision) ?? (revision === mountRevision ? 0 : -1))
          : -1;
        if (position === "snapshot" && start >= 0) {
          for (const { edit, deleted, inverse, beforeAxes } of structuralLog.slice(start)) {
            const next = shiftCellAnchor(anchor, edit);
            if (!anchor.deleted && next.deleted) {
              deleted.anchors[id] = { sheetId: anchor.sheetId, cell: anchor.cell };
              // Discovery may follow a failed initial list. Fill the native history
              // record with the identities at deletion time, including removed IDs.
              const ref = parseA1(anchor.cell);
              const rowId = beforeAxes?.rowIds[(ref.rows as AxisRange).start.index - 1];
              const colId = beforeAxes?.colIds[(ref.columns as AxisRange).start.index - 1];
              if (rowId && colId) {
                anchorCheckpoints.get(deleted)?.set(`anchors:${id}`, {
                  rowIds: [rowId],
                  colIds: [colId],
                });
                // Remote undo restores by identity, including roots discovered
                // only after their row/column was removed on another replica.
                identities.anchors.set(id, { sheetId: anchor.sheetId, rowId, colId });
              }
            }
            anchor = next;
            const revived = inverse?.anchors[id];
            if (anchor.deleted && revived) anchor = { ...revived, deleted: false };
          }
        }
        rebased[id] = anchor;
      }
      if (anchors.register(rebased) && !readOnly) notify();
    },
    markComments(ids) {
      anchors.mark(ids);
      redrawMarks();
    },
    trackCommentDraft(anchor) {
      const draft = anchors.track(anchor);
      return {
        ...draft,
        commit(annotationId) {
          draft.commit(annotationId);
          if (!readOnly) notify();
        },
      };
    },
    load(data, revision) {
      load(data, true, revision);
    },
    isEditing: () => workbook.isCellEditing(),
    commitEdit,
    onTyping(listener) {
      typingListeners.add(listener);
      return () => typingListeners.delete(listener);
    },
    adopt(data, revision) {
      const id = workbook.getActiveSheet().getSheetId();
      const range = workbook.getActiveSheet().getActiveRange()?.getA1Notation();
      const scroll = workbook.getScrollStateBySheetId(id);
      // Which rows this person hides is their own choice, not the other person's.
      const filters = (resources: Snapshot[string] | undefined, own: boolean) =>
        (Array.isArray(resources) ? resources : []).filter(
          (resource) =>
            ((resource as { name?: unknown } | null)?.name === SHEET_FILTER_SNAPSHOT_ID) === own,
        );
      load(
        {
          ...data,
          resources: [...filters(data.resources, false), ...filters(snapshot().resources, true)],
        },
        false,
      );
      collaboration?.reset(data);
      savedCursors.set(revision, structuralLog.length);
      savedRevision = revision;
      const sheet = workbook.getSheetBySheetId(id);
      if (sheet) {
        workbook.setActiveSheet(id);
        if (range) sheet.setActiveRange(sheet.getRange(range));
        if (scroll) sheet.scrollToCell(scroll.sheetViewStartRow, scroll.sheetViewStartColumn);
      }
      selectionChanged();
      for (const listener of valueListeners) listener();
    },
    snapshot,
    selectedCell,
    selectCell(anchor) {
      if (anchor.deleted) return;
      const sheet = workbook.getSheetBySheetId(anchor.sheetId);
      if (!sheet) return;
      workbook.setActiveSheet(anchor.sheetId);
      sheet.setActiveRange(sheet.getRange(anchor.cell));
      selectionChanged();
    },
    onSelection(listener) {
      selections.add(listener);
      return () => selections.delete(listener);
    },
    onStructure(listener) {
      structures.add(listener);
      return () => structures.delete(listener);
    },
    onChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    activeSheet() {
      const sheet = workbook.getActiveSheet();
      return { id: sheet.getSheetId(), name: sheet.getSheetName() };
    },
    exportCsv(sheetId, options) {
      return workbookToCsv(
        withSpilled(snapshot() as unknown as IWorkbookData, spilled()),
        sheetId ?? workbook.getActiveSheet().getSheetId(),
        options,
      );
    },
    importCsv(csv, config) {
      if (readOnly) return { status: "blocked", reason: "read-only" };
      if (commentsLoading) return { status: "blocked", reason: "comments-loading" };
      const table = readDelimited(csv, { delimiter: config.delimiter });
      const rows = table.rows;
      const data = snapshot() as unknown as IWorkbookData;
      const active = workbook.getActiveSheet().getSheetId();
      const id = config.mode === "new-sheet" ? crypto.randomUUID() : active;
      const existing = data.sheets[id];
      let name = config.name?.trim() || "Imported sheet";
      if (config.mode === "new-sheet") {
        const names = new Set(Object.values(data.sheets).map((sheet) => sheet.name));
        const base = name;
        for (let n = 2; names.has(name); n++) name = `${base} (${n})`;
        data.sheetOrder.push(id);
      }
      data.sheets[id] = {
        ...existing,
        id,
        name: existing?.name ?? name,
        rowCount: Math.max(existing?.rowCount ?? 1000, rows.length),
        columnCount: Math.max(existing?.columnCount ?? 26, rows[0]?.length ?? 0),
        cellData: tableCells(table),
      };
      // CSV import replaces canvas state, but unseen selectors still refer to
      // the mounted snapshot. Only an external snapshot reload resets the log.
      load(data as unknown as Snapshot, false);
      collaboration?.importSheet(data as unknown as Snapshot, id);
      workbook.setActiveSheet(id);
      editedSinceLoad = true;
      notify();
      return { status: "imported" };
    },
    importSheets(source) {
      if (readOnly) return { status: "blocked", reason: "read-only" };
      if (commentsLoading) return { status: "blocked", reason: "comments-loading" };
      const incoming = source as unknown as IWorkbookData;
      const data = snapshot() as unknown as IWorkbookData;
      // `readXlsx` limits each file; the merged workbook must stay within the same limits,
      // or "Download as Excel" would write a file that can't be imported again.
      const sources = incoming.sheetOrder.flatMap((id) => {
        const sheet = incoming.sheets[id];
        return sheet ? [{ ...sheet, id }] : [];
      });
      if (data.sheetOrder.length + sources.length > LIMITS.sheets)
        return { status: "blocked", reason: "too-many-sheets" };
      const cellCount = (sheets: Iterable<Partial<IWorksheetData>>) => {
        let count = 0;
        for (const sheet of sheets)
          for (const row of Object.values(sheet.cellData ?? {})) count += Object.keys(row).length;
        return count;
      };
      if (cellCount(Object.values(data.sheets)) + cellCount(sources) > LIMITS.cells)
        return { status: "blocked", reason: "too-many-cells" };
      // Excel compares sheet names without case, so two names differing only by case clash.
      const names = new Set(Object.values(data.sheets).map((sheet) => sheet.name?.toLowerCase()));
      const added: string[] = [];
      // A renamed sheet's formulas (in any imported sheet) must follow it, or they would
      // silently read the open workbook's sheet of the old name.
      const renames = new Map<string, string>();
      const placed = sources.map((sheet) => {
        const id = crypto.randomUUID();
        const base = sheet.name?.trim() || "Imported sheet";
        let name = base;
        for (let n = 2; names.has(name.toLowerCase()); n++) name = `${base} (${n})`;
        names.add(name.toLowerCase());
        if (sheet.name && name !== sheet.name) renames.set(sheet.name.toLowerCase(), name);
        return { id, name, sheet, from: sheet.id };
      });
      const { formula, leftOut } = combineExtras(data, incoming, {
        ids: new Map(placed.map(({ id, from }) => [from, id])),
        renames,
      });
      for (const { id, name, sheet } of placed) {
        // Shared-formula ids are only unique within the imported file.
        const cellData: Record<number, Record<number, ICellData>> = {};
        for (const [r, row] of Object.entries(sheet.cellData ?? {})) {
          const cells: Record<number, ICellData> = {};
          for (const [c, original] of Object.entries(row as Record<number, ICellData>)) {
            let cell = original.si ? { ...original, si: `${id}-${original.si}` } : original;
            if (typeof cell.f === "string") {
              const f = formula(cell.f);
              if (f !== cell.f) cell = { ...cell, f };
            }
            cells[Number(c)] = cell;
          }
          cellData[Number(r)] = cells;
        }
        data.sheetOrder.push(id);
        data.sheets[id] = {
          ...sheet,
          id,
          name,
          rowCount: Math.max(1000, sheet.rowCount ?? 0),
          columnCount: Math.max(26, sheet.columnCount ?? 0),
          cellData,
        };
        added.push(id);
      }
      const first = added.find((id) => data.sheets[id]?.hidden !== 1) ?? added[0];
      if (first === undefined) return { status: "imported", sheets: 0, leftOut };
      // Like CSV import, this replaces canvas state and keeps the structural log.
      load(data as unknown as Snapshot, false);
      for (const id of added) collaboration?.importSheet(data as unknown as Snapshot, id);
      workbook.setActiveSheet(first);
      editedSinceLoad = true;
      notify();
      return { status: "imported", sheets: added.length, leftOut };
    },
    setDark(dark) {
      univerAPI.toggleDarkMode(dark);
    },
    setReadOnly(value, collaborationReadOnly = value) {
      const previous = readOnly;
      if (value) commitEdit();
      const data = snapshot();
      readOnly = value;
      if (options.collaboration) options.collaboration.readOnly = collaborationReadOnly;
      if (!previous && value) filterBaseline = data.resources;
      if (previous && !value) load(data, false);
      ++generation;
      queued = false;
      setEditable();
    },
    dispose() {
      disposed = true;
      keyboard?.dispose();
      speaker?.dispose();
      stopDateOrder();
      stopPastedDates?.();
      completion?.dispose();
      view?.dispose();
      collaboration?.dispose();
      ++generation;
      subscription.dispose();
      calculation.dispose();
      loadingGuard.dispose();
      selectionSubscription.unsubscribe();
      sheetSubscription.dispose();
      beforeStructure.dispose();
      afterStructure.dispose();
      keepFixedReferences.dispose();
      structuralCommand.dispose();
      commentMarks.dispose();
      selections.clear();
      structures.clear();
      listeners.clear();
      valueListeners.clear();
      typingListeners.clear();
      sortListeners.clear();
      // The formula editor's timers throw when they find the engine gone.
      if (settled) setTimeout(() => univer.dispose(), SETTLE_MS);
      else univer.dispose();
    },
  };
};
