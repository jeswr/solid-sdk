// AUTHORED-BY Claude Opus 5.6
// What a sort may move, worked out from the cells: which rows stay at the bottom because they add
// up the others, and which formulas a new order would leave pointing at the wrong row.
// Rows and columns count from 0 here, as the engine counts them; references count from 1.
import { formulaReferences } from "../refs/formula";
import { type Axis, type AxisRange, type Reference, sameSheet } from "../refs/model";
import { formatA1 } from "../refs/notation";

export interface SortArea {
  startRow: number;
  endRow: number;
  startColumn: number;
  endColumn: number;
}
export interface SortFormula {
  /** The name of the sheet that it is on. */
  sheet: string;
  row: number;
  column: number;
  formula: string;
}

/** The most rows of totals looked for under a table. */
const MOST_TOTALS = 4;
const ADDS_UP =
  /\b(?:SUM|SUBTOTAL|AGGREGATE|AVERAGE|COUNT|MIN|MAX|MEDIAN|MODE|PRODUCT|STDEV|VAR)[A-Z.]*\s*\(/i;

const overlaps = (range: AxisRange | null, start: number, end: number) =>
  range === null || (range.start.index - 1 <= end && range.end.index - 1 >= start);

/** The rows above its own that a formula reads one or more cells of; none if it reads its own. */
function rowsAbove(cell: SortFormula, area: SortArea): Set<number> {
  const rows = new Set<number>();
  for (const { ref } of formulaReferences(cell.formula)) {
    if (ref.sheet !== undefined && !sameSheet(ref.sheet, cell.sheet)) continue;
    if (!ref.rows || !overlaps(ref.columns, area.startColumn, area.endColumn)) continue;
    const from = ref.rows.start.index - 1;
    const to = ref.rows.end.index - 1;
    if (from === cell.row && to === cell.row) continue;
    if (to >= cell.row) return new Set();
    for (let row = Math.max(from, area.startRow); row <= to; row++) rows.add(row);
  }
  return rows;
}

/**
 * How many rows at the bottom of `area` (its data, without a header) are totals: the first of them
 * adds up at least half of the rows above it, and each row under it also counts with rows above.
 * A column that adds up as it goes has such a formula on every row, and is not a total.
 */
export function totalRows(area: SortArea, sheet: string, formulas: Iterable<SortFormula>): number {
  const above = new Map<number, number>();
  const totals = new Set<number>();
  for (const cell of formulas) {
    if (
      !sameSheet(cell.sheet, sheet) ||
      cell.row > area.endRow ||
      cell.row < area.startRow ||
      cell.row < area.endRow - MOST_TOTALS ||
      cell.column < area.startColumn ||
      cell.column > area.endColumn
    )
      continue;
    const rows = rowsAbove(cell, area).size;
    above.set(cell.row, Math.max(rows, above.get(cell.row) ?? 0));
    const sums = ADDS_UP.test(cell.formula) || !/[A-Z.]\s*\(/i.test(cell.formula);
    if (sums && rows >= Math.max(2, (cell.row - area.startRow) / 2)) totals.add(cell.row);
  }
  if (totals.size === 0) return 0;
  const first = Math.min(...totals);
  if (area.endRow - first >= MOST_TOTALS) return 0;
  for (let row = first + 1; row <= area.endRow; row++) if (!above.get(row)) return 0;
  return area.endRow - first + 1;
}

type Reading =
  /** A cell of the formula's own row, which moves with it. */
  | "own"
  /** Some of the rows that move, but not all of them. */
  | "moving"
  /** Nothing that moves, or all of it: the same cells are right wherever the formula goes. */
  | "fixed";

function reading(ref: Reference, cell: SortFormula, area: SortArea, sheet: string): Reading {
  const { rows, columns } = ref;
  if (!rows || !sameSheet(ref.sheet ?? cell.sheet, sheet)) return "fixed";
  const own = (axis: Axis) => !axis.absolute && axis.index - 1 === cell.row;
  if (isInside(cell, area, sheet) && own(rows.start) && own(rows.end))
    return columns &&
      (columns.start.index - 1 < area.startColumn || columns.end.index - 1 > area.endColumn)
      ? "moving"
      : "own";
  const covers = rows.start.index - 1 <= area.startRow && rows.end.index - 1 >= area.endRow;
  return covers ||
    !overlaps(rows, area.startRow, area.endRow) ||
    !overlaps(columns, area.startColumn, area.endColumn)
    ? "fixed"
    : "moving";
}

const isInside = ({ sheet, row, column }: SortFormula, area: SortArea, sorted: string) =>
  sameSheet(sheet, sorted) &&
  row >= area.startRow &&
  row <= area.endRow &&
  column >= area.startColumn &&
  column <= area.endColumn;

/** How many formulas, anywhere, read some of the rows that move: their results may change. */
export function unsettledFormulas(
  area: SortArea,
  sheet: string,
  formulas: Iterable<SortFormula>,
): number {
  let count = 0;
  for (const cell of formulas)
    if (
      formulaReferences(cell.formula).some(
        ({ ref }) => reading(ref, cell, area, sheet) === "moving",
      )
    )
      count++;
  return count;
}

/**
 * The formula once its row has moved by `offset`. The engine shifts every relative reference as a
 * copy would, also one to a cell that stays where it is, such as a rate beside the table: that one
 * keeps its place here. Undefined when the engine's own version is right.
 */
export function movedFormula(
  cell: SortFormula,
  offset: number,
  area: SortArea,
  sheet: string,
): string | undefined {
  let formula = "";
  let end = 0;
  let kept = false;
  for (const { text, start, ref } of formulaReferences(cell.formula)) {
    let next = text;
    const { rows } = ref;
    const relative = rows && !(rows.start.absolute && rows.end.absolute);
    if (relative && reading(ref, cell, area, sheet) === "fixed") kept = true;
    else if (relative) next = shifted(ref, rows, offset);
    formula += cell.formula.slice(end, start) + next;
    end = start + text.length;
  }
  return kept ? formula + cell.formula.slice(end) : undefined;
}

function shifted(ref: Reference, rows: AxisRange, offset: number): string {
  const move = (axis: Axis) => (axis.absolute ? axis : { ...axis, index: axis.index + offset });
  const start = move(rows.start);
  const end = move(rows.end);
  if (start.index < 1 || end.index < 1) return "#REF!";
  const ordered = start.index <= end.index ? { start, end } : { start: end, end: start };
  return formatA1({ ...ref, rows: ordered });
}
