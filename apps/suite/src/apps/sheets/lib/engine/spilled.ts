// AUTHORED-BY Claude Opus 5.6
/**
 * The results a formula such as FILTER or UNIQUE writes into the cells beside its own. The engine
 * draws them but keeps them out of the workbook, so charts and files have to ask for them here.
 */
import type { ICellData, IRange, IWorkbookData, Nullable, ObjectMatrix } from "@univerjs/core";

type Cells<T> = Record<number, Record<number, T>>;
export interface Spilled {
  /** By sheet, row and column: what each of those cells shows. */
  readonly cells: Record<string, Cells<ICellData>>;
  /** By sheet, row and column of the formula: the cells its result covers. */
  readonly ranges: Record<string, Cells<IRange>>;
}

export interface SpillSource {
  getArrayFormulaCellData(): Record<
    string,
    Nullable<Record<string, Nullable<Cells<Nullable<ICellData>> | ObjectMatrix<ICellData>>>>
  >;
  getArrayFormulaRange(): Record<string, Nullable<Record<string, Nullable<Cells<IRange>>>>>;
}

/** Undefined when no formula of the workbook reaches past its own cell. */
export function spilledCells(source: SpillSource, workbook: string): Spilled | undefined {
  const cells: Spilled["cells"] = {};
  const ranges: Spilled["ranges"] = {};
  for (const [sheet, rows] of Object.entries(source.getArrayFormulaRange()[workbook] ?? {}))
    for (const [row, columns] of Object.entries(rows ?? {}))
      for (const [column, range] of Object.entries(columns ?? {}))
        if (range && (range.endRow > range.startRow || range.endColumn > range.startColumn)) {
          ranges[sheet] ??= {};
          ranges[sheet][Number(row)] = {
            ...ranges[sheet][Number(row)],
            [Number(column)]: range,
          };
        }
  if (Object.keys(ranges).length === 0) return undefined;
  const values = source.getArrayFormulaCellData()[workbook] ?? {};
  for (const sheet of Object.keys(ranges)) cells[sheet] = (values[sheet] ?? {}) as Cells<ICellData>;
  return { cells, ranges };
}

/** A copy of the workbook that holds those results as plain values, for a file. */
export function withSpilled<T extends Pick<IWorkbookData, "sheets">>(
  data: T,
  spilled: Spilled | undefined,
): T {
  if (!spilled) return data;
  const sheets = { ...data.sheets };
  for (const [id, areas] of Object.entries(spilled.ranges)) {
    const sheet = sheets[id];
    if (!sheet) continue;
    const cellData: Cells<ICellData> = { ...(sheet.cellData as Cells<ICellData>) };
    for (const range of Object.values(areas).flatMap((row) => Object.values(row)))
      for (let r = range.startRow; r <= range.endRow; r++) {
        const row = { ...cellData[r] };
        for (let c = range.startColumn; c <= range.endColumn; c++) {
          const { v, t } = spilled.cells[id]?.[r]?.[c] ?? {};
          if (v != null && row[c]?.v == null)
            row[c] = { ...row[c], v, ...(t == null ? {} : { t }) };
        }
        cellData[r] = row;
      }
    sheets[id] = { ...sheet, cellData };
  }
  return { ...data, sheets };
}
