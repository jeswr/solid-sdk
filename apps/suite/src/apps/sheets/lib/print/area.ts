// AUTHORED-BY Claude Opus 5.6
/** Which cells of a sheet there are to print. */
import { indexAt, rectOf } from "../charts/place";
import type { ChartPlace } from "../charts/spec";
import type { Measure } from "./cell";
import { sizeOf } from "./pages";
import { overflow, type ReadCell } from "./paint";
import type { CellRange, ShownSheet } from "./source";

const total = (ends: ArrayLike<number>) => ends[ends.length - 1] as number;

/** A selection, held to the sheet's cells: a whole column ends where the sheet's contents do. */
export function selectedArea(sheet: ShownSheet, range: CellRange): CellRange | undefined {
  const { rows, columns, used } = sheet;
  const wholeColumns = range.startRow === 0 && range.endRow >= rows.length - 1;
  const wholeRows = range.startColumn === 0 && range.endColumn >= columns.length - 1;
  const area = {
    ...range,
    endRow: Math.min(range.endRow, wholeColumns ? (used?.row ?? -1) : rows.length - 1),
    endColumn: Math.min(range.endColumn, wholeRows ? (used?.column ?? -1) : columns.length - 1),
  };
  return area.endRow >= area.startRow && area.endColumn >= area.startColumn ? area : undefined;
}

/**
 * From A1 to the last cell with something to see, the end of the longest text that runs over
 * empty cells, and the far corner of the charts. Undefined for an empty sheet.
 */
export function sheetArea(
  sheet: ShownSheet,
  read: ReadCell,
  measure: Measure,
  charts: readonly { place: ChartPlace }[] = [],
): CellRange | undefined {
  let row = sheet.used?.row ?? -1;
  let column = sheet.used?.column ?? -1;
  for (const { startRow, startColumn, endRow, endColumn } of sheet.merges) {
    // Only the whole of a merged cell can be read.
    if (startRow <= row && startColumn <= column) {
      row = Math.max(row, endRow);
      column = Math.max(column, endColumn);
    }
  }
  const merged = (at: number, across: number) =>
    sheet.merges.find(
      (range) =>
        at >= range.startRow &&
        at <= range.endRow &&
        across >= range.startColumn &&
        across <= range.endColumn,
    );
  const within = { from: 0, to: sheet.columns.length - 1 };
  for (const [at, across] of sheet.lastText)
    if (sizeOf(sheet.rows, at) > 0 && sizeOf(sheet.columns, across) > 0)
      column = Math.max(column, overflow(read, sheet, merged, at, across, within, measure).to);
  for (const chart of charts) {
    const box = rectOf(chart.place, sheet);
    const right = Math.min(box.left + box.width, total(sheet.columns)) - 1;
    const bottom = Math.min(box.top + box.height, total(sheet.rows)) - 1;
    row = Math.max(row, indexAt(sheet.rows, bottom));
    column = Math.max(column, indexAt(sheet.columns, right));
  }
  return row < 0 || column < 0
    ? undefined
    : { startRow: 0, startColumn: 0, endRow: row, endColumn: column };
}
