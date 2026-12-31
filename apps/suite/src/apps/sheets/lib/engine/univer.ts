// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra

import { SHEET_PALETTE } from "@jeswr/solid-sheets";
import {
  CanceledError,
  FOCUSING_UNIVER_EDITOR,
  ICommandService,
  IContextService,
  InterceptorEffectEnum,
  IResourceManagerService,
  IUndoRedoService,
  LifecycleService,
  LifecycleStages,
  type Nullable,
  Quantity,
  Rectangle,
  UniverInstanceType,
} from "@univerjs/core";
import { UniverSheetsConditionalFormattingPreset } from "@univerjs/preset-sheets-conditional-formatting";
import UniverPresetSheetsConditionalFormattingEnUS from "@univerjs/preset-sheets-conditional-formatting/locales/en-US";
import {
  type FormulaDataModel,
  IDescriptionService,
  IEditorBridgeService,
  IEditorService,
  ILayoutService,
  IRenderManagerService,
  ISheetClipboardService,
  IShortcutService,
  KeyCode,
  SheetSkeletonManagerService,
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
import { dataTools } from "../data/adapter";
import { forgetSpillResults } from "../data/spills";
import {
  openCellLink,
  presetLinkTarget,
  sanitizeCellLinks,
  sanitizeWorkbookLinks,
} from "../hyperlinks";
import { assertSnapshot } from "../model/snapshot";
import { safeCellStyle } from "../pictures";
import type { PivotLayouts } from "../pivot/function";
import type { AxisRange, StructuralEdit } from "../refs/model";
import { indexToColumn, parseA1 } from "../refs/notation";
import { workbookToCsv } from "../univer-spike/workbook";
import { combineExtras } from "../xlsx/combine";
import { LIMITS } from "../xlsx/common";
import { engineBar, hideFromAnyCell } from "./bar";
import { readCaret } from "./caret";
import { READING, sheetCommand } from "./commands";
import { completeFunctions } from "./complete";
import { followDateOrder, followPastedDates } from "./date-order";
import { freeKeys } from "./free-keys";
import { sheetFunctions } from "./functions";
import { keepKeyboard } from "./keep-keyboard";
import { gridKeyboard } from "./keyboard";
import {
  HIDDEN_MENUS,
  plainMessages,
  plainPanels,
  viewOnlyMessages,
  withoutProtection,
} from "./messages";
import { CELL_EDITOR } from "./names";
import { shownSheet } from "./shown";
import {
  compareNumbers,
  type HeadingCell,
  isSortColumn,
  looksLikeHeader,
  movedFormula,
  type SortArea,
  type SortFormula,
  totalRows,
  unsettledFormulas,
} from "./sort-plan";
import { createSpeaker, sheetReader } from "./speaker";
import { commonFirst } from "./suggestions";
import { keepNumbersAsText, markNumbersAsText } from "./text-numbers";
import { sheetsTheme } from "./theme";
import { typeWithoutColour } from "./typed-colour";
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

/** A remote layout replaces a working grid. Check the references it needs
 * before touching the current selection, resources or collaboration state. */
function checkLayout({ sheetOrder, sheets, resources }: Snapshot) {
  const record = (value: unknown): value is Snapshot =>
    !!value && typeof value === "object" && !Array.isArray(value);
  if (
    !Array.isArray(sheetOrder) ||
    !sheetOrder.length ||
    new Set(sheetOrder).size !== sheetOrder.length ||
    !record(sheets) ||
    sheetOrder.some(
      (id) => typeof id !== "string" || !Object.hasOwn(sheets, id) || !record(sheets[id]),
    ) ||
    (resources !== undefined &&
      (!Array.isArray(resources) ||
        resources.some((item) => !record(item) || typeof item.name !== "string")))
  )
    throw new TypeError("Couldn't read the new sheet layout");
}

const prepareGrid = (data: Snapshot) =>
  forgetSpillResults(withoutProtection(sanitizeWorkbookLinks(data)) as Partial<IWorkbookData>);

export const mountUniver: MountEngine = async (container, options) => {
  const pivots: PivotLayouts = new Map();
  let speaker: ReturnType<typeof createSpeaker> | undefined;
  let reader: ReturnType<typeof sheetReader>;
  const keep = keepKeyboard(container);
  // Listens before the engine does, which takes every Tab for the cells.
  const keyboard =
    options.speech &&
    gridKeyboard(container, {
      editing: () => editing,
      caret: () => readCaret(injector.get(IEditorService).getFocusEditor()),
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
        plainMessages(UniverPresetSheetsCoreEnUS),
        plainMessages(UniverPresetSheetsDataValidationEnUS),
        plainMessages(UniverPresetSheetsConditionalFormattingEnUS),
        plainMessages(UniverPresetSheetsSortEnUS),
        plainMessages(UniverPresetSheetsFilterEnUS),
        plainMessages(UniverPresetSheetsFindReplaceEnUS),
        plainMessages(UniverPresetSheetsHyperLinkEnUS),
        viewOnlyMessages(plainMessages(UniverPresetSheetsCoreEnUS)),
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
        // Univer 1.2 renders the formula bar inside the header; the toolbar is the app's own.
        header: true,
        toolbar: false,
        menu: HIDDEN_MENUS,
        formulaBar: true,
        formula: { function: sheetFunctions(pivots) },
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
  // Univer serialises the resources of installed plugins only. Carry other
  // resources through unchanged, starting from the sanitised input on every load.
  let originalResources: IWorkbookData["resources"];
  let emptyFields: Record<string, unknown>;
  let originalCalculation: Record<string, unknown>;
  const createGrid = (clean: Partial<IWorkbookData>) => {
    originalResources = clean.resources;
    // The grid skips null fields and normalises calculation options to the
    // ones it understands. Sheets doesn't edit the workbook's calculation
    // settings, so an unrelated change should keep them as supplied.
    const fields = Object.entries(clean);
    emptyFields = Object.fromEntries(fields.filter(([, value]) => value === null));
    originalCalculation = Object.fromEntries(
      fields.filter(([key]) => key === "calculationSettings" || key === "dateSystem"),
    );
    return univerAPI.createWorkbook(clean);
  };
  let workbook = createGrid(prepareGrid(options.snapshot));
  // A workbook that names no language would write its months and weekdays in Chinese. Engines
  // without number formats have no such setting.
  workbook.setNumfmtLocal?.("en");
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
  typeWithoutColour(injector);
  const selectionSubscription = injector
    .get(SheetsSelectionsService)
    .selectionChanged$.subscribe(selectionChanged);
  const sheetSubscription = univerAPI.addEvent(
    univerAPI.Event.ActiveSheetChanged,
    selectionChanged,
  );
  const listeners = new Set<(origin: "here" | "elsewhere") => void>();
  const valueListeners = new Set<() => void>();
  const valuesChanged = () => {
    for (const listener of valueListeners) listener();
  };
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
            { charts },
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
    valuesChanged();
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
  let cancelled: Nullable<{ sheetId: string; row: number; column: number }>;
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
  let personal: { sheetId: string; hidden: ReadonlySet<number> } | undefined;
  // setEditable does not guard native history replay. Cancel user commands before
  // they can mutate the workbook or consume undo/redo history while anchors load.
  // Navigation operations/commands and background calculation mutations can still run.
  const loadingGuard = commands.beforeCommandExecuted((command) => {
    // Univer passes the grid's hidden rows to SUBTOTAL and similar functions.
    // The result is saved for everyone. Keep manual hiding and the workbook's
    // own filter in the calculation, leaving the personal view on the grid.
    if (
      personal?.hidden.size &&
      (command.id === "formula.mutation.set-formula-calculation-start" ||
        command.id === "formula.mutation.set-formula-string-batch-calculation")
    ) {
      type Rows = ReturnType<FormulaDataModel["getHiddenRowsFiltered"]>;
      const { rowData } = command.params as { rowData: Rows };
      const sheet = workbook.getSheetBySheetId(personal.sheetId);
      const rows = rowData[workbook.getId()]?.[personal.sheetId];
      if (sheet && rows) {
        const filtered = new Set(sheet.getFilter()?.getFilteredOutRows());
        const raw = sheet.getSheet();
        for (const index of personal.hidden) {
          if (filtered.has(index)) continue;
          if (raw.getRowRawVisible(index)) delete rows[index];
          else rows[index] = { hd: 1 };
        }
      }
    }
    // Picking a reference with an arrow can move the grid selection too. Escape overwrites
    // the edit location with that selection, so read it while the editor is still open.
    if (command.id === SHOW_EDITOR && editing) {
      const { keycode } = command.params as { keycode?: number };
      cancelled =
        keycode === KeyCode.ESC ? injector.get(IEditorBridgeService).getEditLocation() : undefined;
    }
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
    if (quick) {
      for (const listener of sortListeners)
        listener(quick[1] === "custom" ? {} : { ascending: quick[1] === "asc" });
      throw new CanceledError();
    }
  });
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
  // The ordinary filter owns its criteria, history and stored resource. A personal
  // view only contributes more hidden rows when the grid asks about visibility.
  const viewRows = interceptors.intercept(INTERCEPTOR_POINT.ROW_FILTERED, {
    priority: 100,
    handler: (filtered, { subUnitId, row }, next) =>
      next(filtered || (personal?.sheetId === subUnitId && personal.hidden.has(row))),
  });
  const commentMarks = interceptors.intercept(INTERCEPTOR_POINT.CELL_CONTENT, {
    effect: InterceptorEffectEnum.Style,
    handler: (cell, { subUnitId, row, col }, next) =>
      next(
        anchors.hasMarks() && anchors.isMarked(subUnitId, `${indexToColumn(col + 1)}${row + 1}`)
          ? { ...cell, markers: { ...cell?.markers, tr: COMMENT_MARK } }
          : cell,
      ),
  });
  const tools = dataTools({
    container,
    workbook: () => workbook,
    injector,
    commands,
    layouts: pivots,
    area: sortArea,
    rows: (area, header) => sortedRows(area, header, formulasOf(workbook.getActiveSheet())).rows,
    locked: () =>
      readOnly
        ? "This spreadsheet is view only."
        : commentsLoading
          ? "Wait for comments to finish loading."
          : undefined,
  });
  const formulaResults = interceptors.intercept(INTERCEPTOR_POINT.CELL_CONTENT, {
    effect: InterceptorEffectEnum.Value | InterceptorEffectEnum.Style,
    // After Univer has put the result in the cell, and before it writes numbers out.
    priority: 50,
    handler: (cell, { subUnitId, row, col }, next) => next(tools.drawn(cell, subUnitId, row, col)),
  });
  const kept = keepNumbersAsText(injector, commands);
  const hiding = hideFromAnyCell(injector, commands, () => workbook);
  const shortcuts = injector.get(IShortcutService, Quantity.OPTIONAL);
  const keys = freeKeys(commands, shortcuts);
  const textNumbers = markNumbersAsText(injector, interceptors, () => {
    const sheet = workbook.getActiveSheet();
    const cell = workbook.getActiveCell();
    return {
      book: workbook.getWorkbook(),
      cell: cell && sheet.getSheet().getCellRaw(cell.getRow(), cell.getColumn()),
    };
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
            { charts },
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
    valuesChanged();
  });
  const subscription = univerAPI.addEvent(univerAPI.Event.CommandExecuted, (event) => {
    if (event.id === SHOW_EDITOR) {
      const { visible, keycode } = event.params as { visible: boolean; keycode?: number };
      if (visible && !editing) speaker?.opened(keycode === KeyCode.F2);
      else if (!visible && editing) speaker?.closed();
      editing = visible;
      if (cancelled) {
        const { sheetId, row, column } = cancelled;
        cancelled = undefined;
        const sheet = workbook.getActiveSheet();
        const cell = workbook.getActiveCell();
        if (
          sheet.getSheetId() === sheetId &&
          (cell?.getRow() !== row || cell.getColumn() !== column)
        )
          sheet.setActiveRange(sheet.getRange(row, column));
      }
      // Backspace opens the editor on an emptied cell.
      setTyped(editing && !readOnly && injector.get(IEditorBridgeService).getEditorDirty());
    } else if (event.id === TYPED && editing && !readOnly) setTyped(true);
    if (
      readOnly &&
      !loading &&
      FILTER_MUTATIONS.has(event.id) &&
      event.params?.unitId === workbook.getId()
    ) {
      valuesChanged();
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
          { charts },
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
  /** The cells as they are now, not a copy. */
  const live = () => workbook.getWorkbook().getSnapshot();
  const snapshot = (): Snapshot => {
    // What the engine's own `save` holds, copied once rather than twice.
    const manager = injector.get(IResourceManagerService);
    // Installed plugins write only their name and serialised data. Extra
    // fields can belong to a newer editor. Keep those fields, but never
    // reintroduce a rule the installed plugin has deliberately removed.
    const resources = manager
      .getResources(workbook.getId(), UniverInstanceType.UNIVER_SHEET)
      ?.map((saved) => ({
        ...originalResources?.find((item) => item.name === saved.name),
        ...saved,
      }));
    const kept = originalResources?.filter(
      (item) =>
        item.name !== SHEET_FILTER_SNAPSHOT_ID &&
        !resources?.some(({ name }) => name === item.name) &&
        !manager.getAllResourceHooks().some(({ pluginName }) => pluginName === item.name),
    );
    const data: Snapshot = JSON.parse(
      JSON.stringify({
        ...emptyFields,
        ...live(),
        ...originalCalculation,
        resources: kept?.length ? [...(resources ?? []), ...kept] : resources,
      }),
    );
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
    assertSnapshot(data);
    snapshotCursors.set(data, { generation: logGeneration, cursor: structuralLog.length });
    return data;
  };
  /** The live cells, with the charts and comment anchors that the engine does not hold. */
  const peek = (): Snapshot => ({
    ...(live() as unknown as Snapshot),
    ...anchors.snapshot(),
    ...(charts === undefined ? {} : { charts }),
  });
  let view: ReturnType<typeof gridView> | undefined;
  let stopPastedDates: (() => void) | undefined;
  let completion: { dispose(): void } | undefined;
  const load = (data: Snapshot, newerSnapshot = true, revision?: string) => {
    assertSnapshot(data);
    const clean = prepareGrid(data);
    loading = true;
    charts = data.charts;
    personal = undefined;
    filterBaseline = data.resources;
    editedSinceLoad = false;
    ++generation;
    queued = false;
    editing = false;
    setTyped(false);
    try {
      univerAPI.disposeUnit(workbook.getId());
      pivots.clear();
      workbook = createGrid(clean);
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
    // The engine can announce a replacement canvas before createGrid returns,
    // while drawings still see the old workbook. Deleting the selected tab
    // leaves no selection to restore and may produce no further layout event.
    view?.refresh();
  };
  if (options.collaboration) {
    collaboration = new CollaborationBridge(
      options.collaboration.doc,
      commands,
      injector.get(IUndoRedoService),
      live,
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
  const filtered = () => workbook.getActiveSheet().getFilter() !== null;
  const bar = engineBar({
    injector,
    commands,
    workbook: () => workbook,
    open: () => !readOnly && !commentsLoading,
    filtered,
  });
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
    data: tools,
    ...bar,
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
      const { column, ascending, thenBy = [] } = config;
      const keys = [{ column, ascending }, ...thenBy];
      if (
        new Set(keys.map((key) => key.column)).size !== keys.length ||
        !keys.every((key) => isSortColumn(key.column, range)) ||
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
      // The sort plugin is needed only here. It keeps the order across sorts and sheet changes.
      if (!sort.getAllCompareFns().includes(compareNumbers)) sort.registerCompareFn(compareNumbers);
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
        orderRules: keys.map((key) => ({
          colIndex: key.column,
          type: key.ascending ? SortType.ASC : SortType.DESC,
        })),
      });
      return sorted
        ? { status: "sorted" }
        : { status: "blocked", reason: "Couldn't sort this range." };
    },
    sortChoices,
    table() {
      const choice = sortChoices().find(({ scope }) => scope === "table");
      return choice && { range: choice.range };
    },
    onSortRequest(listener) {
      sortListeners.add(listener);
      return () => sortListeners.delete(listener);
    },
    focus() {
      // A dialog can finish closing after the grid was replaced.
      if (!disposed) keep.allow(() => injector.get(ILayoutService).focus());
    },
    drawn: () => injector.get(LifecycleService).onStage(LifecycleStages.Rendered),
    async run(action) {
      if ((readOnly || commentsLoading) && !READING.has(action)) return false;
      const rules = workbook.getActiveSheet().getConditionalFormattingRules?.() ?? [];
      const [id, params] = sheetCommand(
        // With none to look through, the list of rules is an empty panel.
        action === "conditionalFormatting" && rules.length === 0 ? "newFormattingRule" : action,
      );
      return commands.executeCommand(id, params);
    },
    async setNumberFormat(pattern) {
      const selections = injector.get(SheetsSelectionsService).getCurrentSelections();
      if (readOnly || commentsLoading || selections.length === 0) return false;
      const values = [];
      for (const { range } of selections)
        for (let row = range.startRow; row <= range.endRow; row++)
          for (let col = range.startColumn; col <= range.endColumn; col++)
            values.push({ row, col, pattern: pattern || undefined });
      return commands.executeCommand("sheet.command.numfmt.set.numfmt", { values });
    },
    async setZoom(ratio) {
      return commands.executeCommand("sheet.command.set-zoom-ratio", {
        unitId: workbook.getId(),
        subUnitId: workbook.getActiveSheet().getSheetId(),
        zoomRatio: Math.min(4, Math.max(0.1, ratio)),
      });
    },
    filterCells(sheetId) {
      if (disposed) return undefined;
      const sheet = workbook.getSheetBySheetId(sheetId);
      if (!sheet) return undefined;
      const raw = sheet.getSheet();
      const filtered = new Set(sheet.getFilter()?.getFilteredOutRows());
      return {
        rows: raw.getMaxRows(),
        columns: raw.getMaxColumns(),
        visible: (row) => raw.getRowRawVisible(row) && !filtered.has(row),
        cell(row, column) {
          const cell = raw.getCellValueOnly(row, column);
          if (cell?.t === 3) return cell.v ? "TRUE" : "FALSE";
          const value = cell?.p?.body?.dataStream ?? cell?.v;
          return typeof value === "number" || typeof value === "string" ? value : "";
        },
      };
    },
    filterView(sheetId, hidden) {
      if (disposed) return;
      // A reload can bring new rows into a view where every row matched.
      personal = { sheetId, hidden };
      // Changing a view must not send even a "dirty" mutation to collaborators.
      const render = injector.get(IRenderManagerService).getRenderUnitById(workbook.getId());
      render?.with(SheetSkeletonManagerService).makeDirty({ sheetId });
      redrawMarks();
    },
    hasFilter: filtered,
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
    // The panels ask once more while an engine that has gone is being replaced.
    peek: () => (disposed ? peek() : tools.filled(peek())),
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
    axes: positionOf,
    shown: (sheetId) => shownSheet(workbook.getWorkbook(), injector, sheetId),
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
      const previousView = personal;
      load(data, true, revision);
      if (previousView) valuesChanged();
    },
    isEditing: () => workbook.isCellEditing(),
    commitEdit,
    onTyping(listener) {
      typingListeners.add(listener);
      return () => typingListeners.delete(listener);
    },
    adopt(data, revision) {
      checkLayout(data);
      const id = workbook.getActiveSheet().getSheetId();
      const range = workbook.getActiveSheet().getActiveRange()?.getA1Notation();
      const scroll = workbook.getScrollStateBySheetId(id);
      if (readOnly) data = options.collaboration?.viewLayout?.(data) ?? data;
      // Which rows this person hides is their own choice, not the other person's.
      const filters = (resources: Snapshot[string] | undefined, own: boolean) =>
        (Array.isArray(resources) ? resources : []).filter(
          (resource) =>
            ((resource as { name?: unknown } | null)?.name === SHEET_FILTER_SNAPSHOT_ID) === own,
        );
      load(
        readOnly
          ? data
          : {
              ...data,
              resources: [
                ...filters(data.resources, false),
                ...filters(snapshot().resources, true),
              ],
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
      valuesChanged();
    },
    snapshot,
    exportSnapshot: () => tools.filled(snapshot()),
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
        tools.filled(snapshot()) as unknown as IWorkbookData,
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
      if (previous && !value) {
        load(data, false);
        // The replacement worksheet has no local row visibility yet.
        valuesChanged();
      }
      ++generation;
      queued = false;
      setEditable();
    },
    dispose() {
      disposed = true;
      bar.dispose();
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
      viewRows.dispose();
      formulaResults.dispose();
      tools.dispose();
      textNumbers.dispose();
      keys.dispose();
      keep.dispose();
      hiding.dispose();
      kept.dispose();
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
