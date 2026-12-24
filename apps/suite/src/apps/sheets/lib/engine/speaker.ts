// AUTHORED-BY Claude Opus 5.6
/** Reads the selection out of the engine, and says what changed once the person pauses. */
import { CellValueType, type ICellData, type Nullable, numfmt } from "@univerjs/core";
import type { FUniver } from "@univerjs/presets";
import type { SheetsSelectionsService } from "@univerjs/sheets";
import {
  cellText,
  changeText,
  editingText,
  headingText,
  type SpokenArea,
  type SpokenCell,
  type SpokenSelection,
  selectionText,
} from "./speech";

/** Longer than a held arrow key takes to repeat, so that only the last cell is spoken. */
const PAUSE = 120;
/** Adding up more cells than this could be felt while selecting. */
const SUMMED = 10_000;

type Workbook = ReturnType<FUniver["createWorkbook"]>;
type Sheet = ReturnType<Workbook["getActiveSheet"]>;

export interface Speech {
  /** Say this now. */
  say(text: string): void;
  /** What the grid tells someone who comes to it. */
  here(text: string): void;
}

const filled = (cell: Nullable<ICellData>) =>
  !!(cell?.f || cell?.si || cell?.p || (cell?.v ?? "") !== "");

function total(sheet: Sheet, area: SpokenArea): number | undefined {
  const cells = (area.endRow - area.startRow + 1) * (area.endColumn - area.startColumn + 1);
  if (cells > SUMMED) return undefined;
  const raw = sheet.getSheet();
  let sum = 0;
  let count = 0;
  for (let row = area.startRow; row <= area.endRow; row++)
    for (let column = area.startColumn; column <= area.endColumn; column++) {
      const cell = raw.getCellRaw(row, column);
      if (!filled(cell)) continue;
      if (typeof cell?.v !== "number" || cell.t === CellValueType.BOOLEAN) return undefined;
      // Dates are numbers too, and adding them up means nothing.
      const pattern = raw.getComposedCellStyle(row, column)?.n?.pattern;
      if (pattern && numfmt.isDateFormat(pattern)) return undefined;
      count++;
      sum += cell.v;
    }
  return count > 1 ? sum : undefined;
}

export function sheetReader(
  workbook: () => Workbook,
  selections: Pick<SheetsSelectionsService, "getCurrentSelections">,
  marked: (sheetId: string, area: SpokenArea) => boolean,
) {
  const cellAt = (sheet: Sheet, area: SpokenArea): SpokenCell => {
    const raw = sheet.getSheet().getCellRaw(area.startRow, area.startColumn);
    return {
      area,
      value: sheet.getRange(area.startRow, area.startColumn).getDisplayValue(),
      formula: !!(raw?.f || raw?.si),
      comment: marked(sheet.getSheetId(), area),
    };
  };
  const active = () => {
    const all = selections.getCurrentSelections();
    const selection = all.findLast(({ primary }) => primary);
    return selection?.primary && { all, primary: selection.primary, range: selection.range };
  };
  return {
    selection(): SpokenSelection | undefined {
      const found = active();
      if (!found) return undefined;
      const sheet = workbook().getActiveSheet();
      const rows = sheet.getMaxRows();
      const columns = sheet.getMaxColumns();
      const { startRow, endRow, startColumn, endColumn } = found.primary;
      // Whole columns and rows can come without the ends they share with the sheet.
      const range = {
        startRow: found.range.startRow || 0,
        endRow: Number.isNaN(found.range.endRow) ? rows - 1 : found.range.endRow,
        startColumn: found.range.startColumn || 0,
        endColumn: Number.isNaN(found.range.endColumn) ? columns - 1 : found.range.endColumn,
      };
      return {
        sheet: { id: sheet.getSheetId(), name: sheet.getSheetName(), rows, columns },
        cell: cellAt(sheet, { startRow, endRow, startColumn, endColumn }),
        range,
        others: found.all.length - 1,
        sum: found.all.length === 1 ? total(sheet, range) : undefined,
      };
    },
    /** What the active cell holds, which its formula or format may show as something else. */
    content(): string {
      const found = active();
      if (!found) return "";
      return `${workbook().getActiveSheet().getRange(found.primary.startRow, found.primary.startColumn).getFormula() || this.selection()?.cell.value}`;
    },
    /** The frozen heading of the active cell's column or row, or the first filled cell in it. */
    heading(axis: "column" | "row"): string {
      const primary = active()?.primary;
      if (!primary) return "";
      const sheet = workbook().getActiveSheet();
      const raw = sheet.getSheet();
      const { startRow, startColumn, xSplit, ySplit } = raw.getFreeze();
      const index = axis === "column" ? primary.startColumn : primary.startRow;
      const last = axis === "column" ? primary.startRow : primary.startColumn;
      const at = (place: number) => {
        const [row, column] = axis === "column" ? [place, index] : [index, place];
        return filled(raw.getCellRaw(row, column))
          ? cellAt(sheet, { startRow: row, endRow: row, startColumn: column, endColumn: column })
          : undefined;
      };
      const frozen = axis === "column" ? ySplit > 0 && startRow - 1 : xSplit > 0 && startColumn - 1;
      let heading = frozen === false ? undefined : at(frozen);
      for (let place = 0; !heading && place <= last; place++) heading = at(place);
      return headingText(axis, heading, index);
    },
  };
}

export function createSpeaker({
  reader,
  listening,
  inCells,
  editing,
  speech,
}: {
  reader: ReturnType<typeof sheetReader>;
  /** Whether the keyboard is in the grid or its own controls. */
  listening(): boolean;
  /** Whether it is in the cells themselves. */
  inCells(): boolean;
  editing(): boolean;
  speech: Speech;
}) {
  let before = reader.selection();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let closed = false;
  const settle = () => {
    timer = undefined;
    // What is typed is read out by the screen reader itself.
    if (editing()) return;
    const now = reader.selection();
    if (!now) return;
    const text = changeText(before, now) ?? (closed ? cellText(now.cell) : undefined);
    closed = false;
    before = now;
    // Changed while the cells have the keyboard, it could be read out as well.
    if (!inCells()) speech.here(selectionText(now));
    if (text && listening()) speech.say(text);
  };
  const changed = () => {
    clearTimeout(timer);
    timer = setTimeout(settle, PAUSE);
  };
  if (before) speech.here(selectionText(before));
  return {
    /** Something here may have moved the selection or changed its cell. */
    changed,
    /** Someone else's edit arrived. Nobody asked to hear it, but it is not news later either. */
    elsewhere() {
      if (timer !== undefined || editing()) return;
      before = reader.selection();
      // Whoever comes back to the grid hears what is there now.
      if (before && !inCells()) speech.here(selectionText(before));
    },
    opened(byKey: boolean) {
      if (byKey) speech.say(editingText(reader.content()));
    },
    closed() {
      closed = true;
      changed();
    },
    dispose: () => clearTimeout(timer),
  };
}
