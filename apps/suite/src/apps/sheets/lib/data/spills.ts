// AUTHORED-BY Claude Opus 5.6
// One formula can fill many cells. The engine works the others out as it calculates and keeps them
// apart from the workbook, so a copy of the workbook holds only the first. This puts them back for
// whoever reads that copy: downloads, charts and projections.
import type { ICellData, IRange, IWorkbookData, IWorksheetData } from "@univerjs/core";
import type { Snapshot } from "../model/snapshot";

type Cells = Record<number, Record<number, ICellData | null>>;
/** By sheet, the cells that formulas filled, and the ranges they fill. */
export interface Spills {
  cells: Record<string, Cells | null | undefined>;
  ranges: Record<string, Record<number, Record<number, IRange | null>> | null | undefined>;
}

/** The ranges that formulas fill, by the sheet's id; only for a workbook about to be written out. */
export const FILLED_RANGES = "filledRanges";
export const filledRanges = (snapshot: Snapshot) =>
  (snapshot[FILLED_RANGES] ?? {}) as unknown as Record<string, IRange[]>;

/** Univer keeps the reach of a formula also when it is one cell. */
const isWide = ({ startRow, endRow, startColumn, endColumn }: IRange) =>
  endRow > startRow || endColumn > startColumn;

/**
 * The workbook with every filled cell in its place. Sheets without such formulas are the same
 * objects as before; nothing of `snapshot` changes. `look` adds to a cell's style.
 */
export function withSpills(
  snapshot: Snapshot,
  { cells, ranges }: Spills,
  look: (sheetId: string, row: number, column: number) => ICellData["s"] | undefined = () =>
    undefined,
): Snapshot {
  const book = snapshot as unknown as IWorkbookData;
  const sheets = { ...book.sheets };
  const filled: Record<string, IRange[]> = {};
  for (const [id, rows] of Object.entries(ranges)) {
    const sheet = sheets[id];
    const found = Object.values(rows ?? {}).flatMap((row) =>
      Object.values(row).flatMap((range) => (range && isWide(range) ? [range] : [])),
    );
    if (!sheet || !found.length) continue;
    const cellData: Cells = { ...sheet.cellData };
    for (const range of found)
      for (let row = range.startRow; row <= range.endRow; row++) {
        const own = { ...cellData[row] };
        for (let column = range.startColumn; column <= range.endColumn; column++) {
          const result = cells[id]?.[row]?.[column];
          const own_ = own[column];
          const shown = look(id, row, column);
          if (!result && !shown) continue;
          const style = (value: ICellData["s"]) =>
            typeof value === "string" ? book.styles?.[value] : value;
          const styles = [style(result?.s), style(own_?.s), shown as object | undefined];
          own[column] = {
            ...(own_?.f ? own_ : { v: result?.v ?? null, ...(result?.t && { t: result.t }) }),
            ...(styles.some(Boolean) && { s: Object.assign({}, ...styles) }),
          };
        }
        cellData[row] = own;
      }
    sheets[id] = { ...sheet, cellData: cellData as IWorksheetData["cellData"] };
    filled[id] = found;
  }
  if (!Object.keys(filled).length) return snapshot;
  return { ...snapshot, sheets, [FILLED_RANGES]: filled } as unknown as Snapshot;
}

/** Functions whose result can fill many cells. */
const FILLS =
  /\b(?:PIVOTBY|GROUPBY|SORT|SORTBY|UNIQUE|FILTER|SEQUENCE|RANDARRAY|TRANSPOSE|HSTACK|VSTACK|TOCOL|TOROW|WRAPCOLS|WRAPROWS|TAKE|DROP|CHOOSECOLS|CHOOSEROWS|EXPAND|TEXTSPLIT|MAKEARRAY|MAP|SCAN|BYROW|BYCOL|LET|LAMBDA|XLOOKUP|FREQUENCY|MMULT|MINVERSE|MUNIT|LINEST|LOGEST|TREND|GROWTH|MODE\.MULT|INDEX|OFFSET|INDIRECT)\s*\(/i;

/**
 * The engine works out a formula as a workbook opens only if it has no result yet, and then the
 * cells that it filled besides its own stay empty. Take the results of such formulas away.
 */
export function forgetSpillResults(book: Partial<IWorkbookData>): Partial<IWorkbookData> {
  for (const sheet of Object.values(book.sheets ?? {}))
    for (const row of Object.values(sheet.cellData ?? {}))
      for (const cell of Object.values((row ?? {}) as Record<number, ICellData | null>))
        if (cell?.f && FILLS.test(cell.f)) {
          delete cell.v;
          delete cell.t;
        }
  return book;
}
