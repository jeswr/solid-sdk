// AUTHORED-BY Claude Opus 5.6
import { numfmt } from "@univerjs/core";
import type { Snapshot } from "../contract";
import { indexToColumn } from "../refs/notation";

export interface VersionCell {
  f?: string | null;
  /** Cells that one formula was dragged over share this; only the first holds the formula. */
  si?: string | null;
  v?: unknown;
  /** 3 is true or false, held as 1 or 0. */
  t?: number | null;
  s?: unknown;
  /** Text with more than one look keeps its letters here. */
  p?: { body?: { dataStream?: string } } | null;
}
interface Sheet {
  name?: string;
  hidden?: number;
  rowCount?: number;
  columnCount?: number;
  cellData?: Record<string, Record<string, VersionCell | null>>;
}
interface Style {
  n?: { pattern?: string } | null;
}

/** One cell that says something else in a version than it does now. */
export interface ChangedCell {
  sheetId: string;
  sheet: string;
  row: number;
  column: number;
  /** In A1 notation. */
  cell: string;
  before: string;
  after: string;
  /** Whether the version has a place to show it: not on a hidden sheet, or one added since. */
  visible: boolean;
}

export const sheetsOf = (book: Snapshot) => (book.sheets ?? {}) as Record<string, Sheet>;

const sayingOf = (cell: VersionCell | null | undefined): string =>
  String(cell?.f || cell?.p?.body?.dataStream?.replace(/\r?\n?$/, "") || (cell?.v ?? ""));

/** A cell as a person would say it: its formula, or its value in the cell's own number format. */
export function cellText(cell: VersionCell | null | undefined, book: Snapshot): string {
  const said = sayingOf(cell);
  if (!cell || cell.f || cell.p) return said;
  if (cell.t === 3 && said) return Number(cell.v) ? "TRUE" : "FALSE";
  if (typeof cell.v !== "number") return said;
  const styles = (book.styles ?? {}) as Record<string, Style>;
  const style = (typeof cell.s === "string" ? styles[cell.s] : cell.s) as Style | null | undefined;
  const pattern = style?.n?.pattern;
  if (!pattern) return said;
  try {
    return numfmt.format(pattern, cell.v);
  } catch {
    return said;
  }
}

/** Each filled cell, with what to compare it by. A format alone says nothing. */
function filled(sheet: Sheet | undefined): Map<string, { cell: VersionCell; key: string }> {
  const cells = new Map<string, { cell: VersionCell; key: string }>();
  const sources = new Map<string, { f: string; row: number; column: number }>();
  const shared: { at: string; cell: VersionCell; row: number; column: number }[] = [];
  for (const [row, columns] of Object.entries(sheet?.cellData ?? {}))
    for (const [column, cell] of Object.entries(columns)) {
      if (!cell) continue;
      const at = `${row},${column}`;
      const place = { row: Number(row), column: Number(column) };
      if (cell.si && cell.f) sources.set(cell.si, { f: cell.f, ...place });
      else if (cell.si) shared.push({ at, cell, ...place });
      const key = sayingOf(cell);
      if (key !== "") cells.set(at, { cell, key });
    }
  // The formula and how far it was dragged: its result may differ without anyone changing it.
  for (const { at, cell, row, column } of shared) {
    const from = sources.get(cell.si as string);
    if (from) cells.set(at, { cell, key: `${from.f} ${row - from.row} ${column - from.column}` });
  }
  return cells;
}

/** The cells that differ, sheet by sheet and row by row. */
export function changedCells(version: Snapshot, now: Snapshot): ChangedCell[] {
  const [before, after] = [sheetsOf(version), sheetsOf(now)];
  const changes: ChangedCell[] = [];
  const order = [now.sheetOrder, version.sheetOrder].flatMap((ids) =>
    Array.isArray(ids) ? (ids as string[]) : [],
  );
  for (const id of new Set([...order, ...Object.keys(after), ...Object.keys(before)])) {
    const old = before[id];
    const [was, is] = [filled(old), filled(after[id])];
    const found: ChangedCell[] = [];
    for (const at of new Set([...was.keys(), ...is.keys()])) {
      if (was.get(at)?.key === is.get(at)?.key) continue;
      const [row, column] = at.split(",").map(Number) as [number, number];
      found.push({
        sheetId: id,
        sheet: (after[id] ?? old)?.name ?? "Sheet",
        row,
        column,
        cell: `${indexToColumn(column + 1)}${row + 1}`,
        before: cellText(was.get(at)?.cell, version),
        after: cellText(is.get(at)?.cell, now),
        visible:
          !!old &&
          !old.hidden &&
          row < (old.rowCount ?? Number.POSITIVE_INFINITY) &&
          column < (old.columnCount ?? Number.POSITIVE_INFINITY),
      });
    }
    found.sort((a, b) => a.row - b.row || a.column - b.column);
    for (const change of found) changes.push(change);
  }
  return changes;
}

/** How a version differs from the spreadsheet now, in a line a person can choose by. */
export function describeChanges(changes: readonly ChangedCell[]): string {
  const different = changes.length;
  if (!different) return "Every cell says the same as now.";
  const names = [...new Map(changes.map(({ sheetId, sheet }) => [sheetId, sheet])).values()];
  const cells = different === 1 ? "1 cell is" : `${different.toLocaleString("en-GB")} cells are`;
  const more = names.length - 3;
  const where = [...names.slice(0, 3), ...(more > 0 ? [`${more} more`] : [])];
  const last = where.pop() as string;
  return `${cells} different now, in ${where.length ? `${where.join(", ")} and ${last}` : last}.`;
}

export const compareWithNow = (version: Snapshot, now: Snapshot): string =>
  describeChanges(changedCells(version, now));

/** What a changed cell says in the version and now, for the list and for screen readers. */
export const describeChange = ({ before, after }: ChangedCell): string =>
  `${before || "empty"}, now ${after || "empty"}`;
