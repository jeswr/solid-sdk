// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
/**
 * What the toolbar and menus around the grid need from the engine: how the selected cells look
 * now, a call whenever that may have changed, and the changes that take a value.
 */
import {
  CommandType,
  type ICommandService,
  type IDisposable,
  type Injector,
  IUndoRedoService,
} from "@univerjs/core";
import { FormatPainterSessionService } from "@univerjs/preset-sheets-core";
import { SheetsSelectionsService } from "@univerjs/sheets";
import type { FWorkbook } from "@univerjs/sheets/facade";
import { changeCommand, type SheetChange } from "./commands";
import { dateSerial, numberFormats } from "./number-formats";

export interface CellLook {
  readonly bold: boolean;
  readonly italic: boolean;
  readonly underline: boolean;
  readonly strikethrough: boolean;
  readonly font: string;
  readonly size: number;
  readonly textColour: string | undefined;
  readonly fillColour: string | undefined;
  /** Undefined while the engine decides: numbers to the right, text to the left. */
  readonly align: "left" | "centre" | "right" | undefined;
  readonly vertical: "top" | "middle" | "bottom";
  readonly wrap: "overflow" | "clip" | "wrap";
  /** Upwards when positive. */
  readonly degrees: number | "stacked";
  readonly pattern: string;
  readonly merged: boolean;
  /** How many separate groups of cells are selected. What follows is about the last of them. */
  readonly groups: number;
  /** How many rows and columns are selected, and whether they are whole ones. */
  readonly rows: number;
  readonly columns: number;
  readonly whole: "rows" | "columns" | "sheet" | undefined;
  readonly hiddenRows: boolean;
  readonly hiddenColumns: boolean;
  readonly rowHeight: number;
  readonly columnWidth: number;
  /** Whether the next cells pressed take this look, and whether the ones after them do too. */
  readonly painting: "off" | "once" | "on";
  /** The engine only takes the look of a cell once it has settled, a few seconds after opening. */
  readonly canPaint: boolean;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  /** In percent. */
  readonly zoom: number;
  readonly gridlines: boolean;
  readonly frozen: boolean;
  readonly hiddenSheets: readonly { id: string; name: string }[];
  /** Whether there is a filter on the sheet. */
  readonly filtered: boolean;
}

const ALIGN: readonly CellLook["align"][] = [undefined, "left", "centre", "right"];
const VERTICAL = ["bottom", "top", "middle", "bottom"] as const;
const WRAP = ["overflow", "overflow", "clip", "wrap"] as const;
const WHOLE = [undefined, "rows", "columns", "sheet"] as const;
/** The engine's own default look. */
const FONT = "Arial";
const SIZE = 11;

/** Changes of view that alter what the bar shows; every edit does too. */
const VIEW = new Set(["sheet.operation.set-zoom-ratio", "sheet.operation.set-worksheet-active"]);

export interface BarDeps {
  injector: Pick<Injector, "get">;
  commands: ICommandService;
  workbook: () => FWorkbook;
  /** Whether cells can be changed now. */
  open: () => boolean;
  filtered: () => boolean;
}

export function engineBar({ injector, commands, workbook, open, filtered }: BarDeps) {
  // An access change can retire this grid before React detaches its toolbar.
  // Stop both the subscriptions and any reads queued by the last selection.
  const stops = new Set<() => void>();
  const here = () => {
    const book = workbook();
    return { unitId: book.getId(), subUnitId: book.getActiveSheet().getSheetId() };
  };
  const look = (): CellLook => {
    const book = workbook();
    const sheet = book.getActiveSheet();
    const raw = sheet.getSheet();
    const selections = injector.get(SheetsSelectionsService);
    const selection = selections.getCurrentLastSelection();
    const range = selection?.range ?? { startRow: 0, endRow: 0, startColumn: 0, endColumn: 0 };
    const row = selection?.primary?.actualRow ?? range.startRow;
    const column = selection?.primary?.actualColumn ?? range.startColumn;
    const style = raw.getComposedCellStyle(row, column);
    const painter = injector.get(FormatPainterSessionService);
    const history = injector.get(IUndoRedoService);
    const turned = style.tr;
    return {
      bold: style.bl === 1,
      italic: style.it === 1,
      underline: style.ul?.s === 1,
      strikethrough: style.st?.s === 1,
      font: style.ff ?? FONT,
      size: style.fs ?? SIZE,
      textColour: style.cl?.rgb ?? undefined,
      fillColour: style.bg?.rgb ?? undefined,
      align: ALIGN[style.ht ?? 0],
      vertical: VERTICAL[style.vt ?? 0] as CellLook["vertical"],
      wrap: WRAP[style.tb ?? 0] as CellLook["wrap"],
      degrees: turned?.v ? "stacked" : -(turned?.a ?? 0) || 0,
      pattern: style.n?.pattern ?? "",
      merged: raw
        .getMergeData()
        .some(
          (merge) =>
            merge.startRow <= range.endRow &&
            merge.endRow >= range.startRow &&
            merge.startColumn <= range.endColumn &&
            merge.endColumn >= range.startColumn,
        ),
      groups: selections.getCurrentSelections().length,
      rows: range.endRow - range.startRow + 1,
      columns: range.endColumn - range.startColumn + 1,
      whole: WHOLE[selection?.range.rangeType ?? 0],
      hiddenRows: raw.getHiddenRows(range.startRow, range.endRow).length > 0,
      hiddenColumns: raw.getHiddenCols(range.startColumn, range.endColumn).length > 0,
      rowHeight: raw.getRowHeight(row),
      columnWidth: raw.getColumnWidth(column),
      painting: painter.mode === "continuous" ? "on" : painter.mode,
      canPaint: painter.mode !== "off" || painter.canStart(),
      canUndo: history.pitchTopUndoElement() !== null,
      canRedo: history.pitchTopRedoElement() !== null,
      zoom: Math.round(raw.getZoomRatio() * 100),
      gridlines: raw.getConfig().showGridlines !== 0,
      frozen: raw.getFreeze().xSplit > 0 || raw.getFreeze().ySplit > 0,
      hiddenSheets: book
        .getSheets()
        .filter((each) => each.isSheetHidden())
        .map((each) => ({ id: each.getSheetId(), name: each.getSheetName() })),
      filtered: filtered(),
    };
  };
  return {
    look,
    dispose() {
      for (const stop of stops) stop();
    },
    onLook(listener: () => void): () => void {
      let queued = false;
      let live = true;
      // A paste or a sort makes many mutations at once.
      const tell = () => {
        if (queued) return;
        queued = true;
        queueMicrotask(() => {
          queued = false;
          if (live) listener();
        });
      };
      const selected = injector.get(SheetsSelectionsService).selectionChanged$.subscribe(tell);
      const history = injector.get(IUndoRedoService).undoRedoStatus$.subscribe(tell);
      const painting = injector.get(FormatPainterSessionService).state$.subscribe(tell);
      const executed = commands.onCommandExecuted((command) => {
        if (command.type === CommandType.MUTATION || VIEW.has(command.id)) tell();
      });
      const stop = () => {
        if (!stops.delete(stop)) return;
        live = false;
        selected.unsubscribe();
        history.unsubscribe();
        painting.unsubscribe();
        executed.dispose();
      };
      stops.add(stop);
      return stop;
    },
    async change(change: SheetChange): Promise<boolean> {
      if (!open()) return false;
      const [id, params] = changeCommand(change, here());
      return commands.executeCommand(id, params);
    },
    async insertNow(part: "date" | "time", now = new Date()): Promise<boolean> {
      const cell = workbook().getActiveCell();
      if (!open() || !cell) return false;
      const formats = numberFormats();
      return commands.executeCommand("sheet.command.set-range-values", {
        ...here(),
        range: cell.getRange(),
        value: {
          v: dateSerial(now, part),
          t: 2,
          f: null,
          p: null,
          s: { n: { pattern: formats[part] } },
        },
      });
    },
    /** Show the sheet after or before this one. */
    stepSheet(step: 1 | -1): void {
      const book = workbook();
      const sheets = book.getSheets().filter((each) => !each.isSheetHidden());
      const now = sheets.findIndex((each) => each.getSheetId() === here().subUnitId);
      const next = sheets[now + step];
      if (next) book.setActiveSheet(next);
    },
    /** Select the whole of the rows or columns that hold the selection. */
    async selectWhole(part: "rows" | "columns"): Promise<boolean> {
      return selectWhole(injector, commands, workbook(), part);
    },
  };
}

type Commands = Pick<ICommandService, "beforeCommandExecuted" | "syncExecuteCommand">;

function selectWhole(
  injector: BarDeps["injector"],
  commands: Commands,
  book: FWorkbook,
  part: "rows" | "columns",
): boolean {
  const selections = injector.get(SheetsSelectionsService).getCurrentSelections();
  if (selections.length === 0) return false;
  const active = book.getActiveSheet();
  const raw = active.getSheet();
  const rangeType = WHOLE.indexOf(part);
  return commands.syncExecuteCommand("sheet.operation.set-selections", {
    unitId: book.getId(),
    subUnitId: active.getSheetId(),
    selections: selections.map(({ range, primary }) => ({
      range:
        part === "rows"
          ? { ...range, startColumn: 0, endColumn: raw.getColumnCount() - 1, rangeType }
          : { ...range, startRow: 0, endRow: raw.getRowCount() - 1, rangeType },
      primary,
      style: null,
    })),
  });
}

/** The engine hides and shows nothing unless whole rows or columns are selected. */
const NEEDS_WHOLE = new Map<string, "rows" | "columns">([
  ["sheet.command.set-rows-hidden", "rows"],
  ["sheet.command.set-selected-rows-visible", "rows"],
  ["sheet.command.set-col-hidden", "columns"],
  ["sheet.command.set-selected-cols-visible", "columns"],
]);

/** Lets rows and columns be hidden and shown from any cell in them, by menu or by key. */
export function hideFromAnyCell(
  injector: BarDeps["injector"],
  commands: Commands,
  workbook: () => FWorkbook,
): IDisposable {
  return commands.beforeCommandExecuted(({ id }) => {
    const part = NEEDS_WHOLE.get(id);
    if (part) selectWhole(injector, commands, workbook(), part);
  });
}
