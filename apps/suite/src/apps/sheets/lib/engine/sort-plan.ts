// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
// What a sort may move, worked out from the cells: which rows stay at the bottom because they add
// up the others, and which formulas a new order would leave pointing at the wrong row.
// Rows and columns count from 0 here, as the engine counts them; references count from 1.
import type { ICellData, Nullable } from "@univerjs/core";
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

/** Whether `column` is one that `area` can be sorted by. */
export const isSortColumn = (column: number, area: SortArea) =>
  Number.isInteger(column) && column >= area.startColumn && column <= area.endColumn;

/** The cell's number; undefined for words, ticks and nothing. */
function numberIn(cell: Nullable<ICellData>): number | undefined {
  // 3 is a tick box's true or false, kept as 1 or 0.
  if (!cell || cell.p || cell.t === 3 || cell.v === null || cell.v === undefined) return undefined;
  const words = typeof cell.v !== "number" && cell.t !== 2 && cell.t !== 4;
  const value = words || !String(cell.v).trim() ? Number.NaN : Number(cell.v);
  return Number.isFinite(value) ? value : undefined;
}
/**
 * Orders a number against another number or words, numbers first from A to Z. The engine reads a
 * number saved without its cell type, as templates and older files have them, as words: 1500
 * would come before 200. Null leaves the order to the engine, which puts empty cells last.
 */
export function compareNumbers(
  type: "asc" | "desc",
  a: Nullable<ICellData>,
  b: Nullable<ICellData>,
): number | null {
  const [first, second] = [numberIn(a), numberIn(b)];
  const way = type === "asc" ? 1 : -1;
  if (first !== undefined && second !== undefined) return Math.sign(first - second) * way || 0;
  const other = first === undefined ? a : b;
  if (first === second || !other || (!other.p && (other.v ?? "") === "")) return null;
  return first === undefined ? way : -way;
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

/** What a cell of a table's first two rows holds; `text` is its value as the workbook keeps it. */
export interface HeadingCell {
  text: string;
  formula: boolean;
  /** How the number is written, such as `d mmm yyyy`. */
  pattern?: string | undefined;
}
type Kind = "empty" | "words" | "year" | "date" | "number";
function kindOf({ text, formula, pattern = "" }: HeadingCell): Kind {
  if (!text && !formula) return "empty";
  if (formula) return "number";
  const value = Number(text);
  if (!Number.isFinite(value)) return "words";
  if (/[dy]/i.test(pattern.replace(/"[^"]*"|\\.|\[[^\]]*\]/g, ""))) return "date";
  return Number.isInteger(value) && value >= 1900 && value <= 2100 ? "year" : "number";
}
/**
 * Whether a table's first row looks like its headings: words, and perhaps years or dates over
 * columns that hold something else.
 */
export function looksLikeHeader(
  first: readonly HeadingCell[],
  second: readonly HeadingCell[],
): boolean {
  const kinds = first.map(kindOf);
  const below = second.map(kindOf);
  const times = kinds.flatMap((kind, at) => (kind === "year" || kind === "date" ? [at] : []));
  return (
    kinds.includes("words") &&
    !kinds.includes("number") &&
    (!times.length || times.some((at) => below[at] !== kinds[at]))
  );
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

/** A sum of every moving row, cell by cell, such as `=C2+C3+C4`: the order makes no difference. */
function addsEveryRow(cell: SortFormula, area: SortArea, sheet: string): boolean {
  if (!sameSheet(cell.sheet, sheet) || isInside(cell, area, sheet)) return false;
  const cells = formulaReferences(cell.formula);
  let between = "";
  let end = 0;
  for (const { text, start } of cells) {
    between += cell.formula.slice(end, start);
    end = start + text.length;
  }
  if (!/^=\s*[+\s]*$/.test(between + cell.formula.slice(end))) return false;
  const rows = new Set<number>();
  const columns = new Set<number>();
  for (const { ref } of cells) {
    if (!ref.rows || !ref.columns || !sameSheet(ref.sheet ?? cell.sheet, sheet)) return false;
    if (ref.rows.start.index !== ref.rows.end.index) return false;
    if (ref.columns.start.index !== ref.columns.end.index) return false;
    rows.add(ref.rows.start.index - 1);
    columns.add(ref.columns.start.index);
  }
  const count = area.endRow - area.startRow + 1;
  return (
    columns.size === 1 &&
    cells.length === count &&
    rows.size === count &&
    Math.min(...rows) === area.startRow &&
    Math.max(...rows) === area.endRow
  );
}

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
      ) &&
      !addsEveryRow(cell, area, sheet)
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
