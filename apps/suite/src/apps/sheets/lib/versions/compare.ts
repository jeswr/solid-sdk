// AUTHORED-BY GPT-6.3 Astra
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
  rowData?: Record<string, { hd?: number }>;
  columnData?: Record<string, { hd?: number }>;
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

const formulaOf = (cell: VersionCell) => typeof cell.f === "string" && cell.f;
const sayingOf = (cell: VersionCell): string => {
  const text = cell.p?.body?.dataStream;
  if (typeof text === "string") return text.replace(/\r?\n?$/, "");
  const v = cell.v;
  if (typeof v === "boolean" || (cell.t === 3 && typeof v === "number"))
    return v ? "TRUE" : "FALSE";
  return typeof v === "string" || typeof v === "number" ? String(v) : "";
};

function keyOf(cell: VersionCell) {
  const formula = formulaOf(cell);
  if (formula) return `formula:${formula}`;
  const value = sayingOf(cell);
  if (!value) return "";
  if (typeof cell.v === "boolean" || cell.t === 3) return `boolean:${value}`;
  return (typeof cell.v === "number" ? "number:" : "text:") + value;
}

/** A cell as a person would say it: its formula, or its value in the cell's own number format. */
export function cellText(cell: VersionCell | null | undefined, book: Snapshot): string {
  if (!cell) return "";
  const formula = formulaOf(cell);
  if (formula) return formula;
  const said = sayingOf(cell);
  if (
    (typeof cell.v === "string" || typeof cell.p?.body?.dataStream === "string") &&
    (/^(?:=|TRUE$|FALSE$)/.test(said) || (said && Number.isFinite(Number(said))))
  )
    return `${said} (text)`;
  if (cell.t === 3 || typeof cell.v !== "number") return said;
  const styles = (book.styles ?? {}) as Record<string, Style>;
  const style = (typeof cell.s === "string" ? styles[cell.s] : cell.s) as Style | null | undefined;
  const pattern = style?.n?.pattern;
  if (typeof pattern !== "string" || !pattern) return said;
  try {
    return numfmt.format(pattern, cell.v);
  } catch {
    return said;
  }
}

const index = (key: string) =>
  /^(?:0|[1-9]\d*)$/.test(key) && Number.isSafeInteger(Number(key) + 1);
const sourceText = (f: string, row: number, column: number) =>
  `Filled from ${indexToColumn(column + 1)}${row + 1} (${f})`;

/** A filled formula has no text of its own. Never present a cached result as a new edit. */
export function entryAt(sheet: Sheet, row: number, column: number) {
  const cell = sheet.cellData?.[row]?.[column];
  if (cell?.si && !formulaOf(cell))
    for (const [r, cells] of Object.entries(sheet.cellData as NonNullable<Sheet["cellData"]>))
      for (const [c, source] of Object.entries(cells ?? {})) {
        const f = source && source.si === cell.si && formulaOf(source);
        if (f && index(r) && index(c)) return { f: sourceText(f, Number(r), Number(c)) };
      }
  return cell;
}

/** Each filled cell, with what to compare it by. A format alone says nothing. */
function filled(sheet: Sheet | undefined): Map<string, { cell: VersionCell; key: string }> {
  const cells = new Map<string, { cell: VersionCell; key: string }>();
  const sources = new Map<string, { f: string; row: number; column: number }>();
  const shared: { at: string; cell: VersionCell }[] = [];
  for (const [row, columns] of Object.entries(sheet?.cellData ?? {}))
    for (const [column, cell] of Object.entries(columns ?? {})) {
      if (!cell || !index(row) || !index(column)) continue;
      const at = `${row},${column}`;
      const place = { row: Number(row), column: Number(column) };
      const f = formulaOf(cell);
      if (cell.si && f) sources.set(cell.si, { f, ...place });
      else if (cell.si) shared.push({ at, cell });
      const key = keyOf(cell);
      if (key !== "") cells.set(at, { cell, key });
    }
  // The formula and how far it was dragged: its result may differ without anyone changing it.
  for (const { at, cell } of shared) {
    const from = sources.get(cell.si as string);
    if (from) {
      const f = sourceText(from.f, from.row, from.column);
      cells.set(at, { cell: { f }, key: `filled:${f}` });
    }
  }
  return cells;
}

/** The cells that differ, sheet by sheet and row by row. */
export function changedCells(version: Snapshot, now: Snapshot): ChangedCell[] {
  const [before, after] = [sheetsOf(version), sheetsOf(now)];
  const changes: ChangedCell[] = [];
  const order = [now.sheetOrder, version.sheetOrder].flatMap((ids) =>
    Array.isArray(ids) ? ids.filter((id): id is string => typeof id === "string") : [],
  );
  for (const id of new Set([...order, ...Object.keys(after), ...Object.keys(before)])) {
    const old = Object.hasOwn(before, id) ? before[id] : undefined;
    const latest = Object.hasOwn(after, id) ? after[id] : undefined;
    const [was, is] = [filled(old), filled(latest)];
    const found: ChangedCell[] = [];
    for (const at of new Set([...was.keys(), ...is.keys()])) {
      if (was.get(at)?.key === is.get(at)?.key) continue;
      const [row, column] = at.split(",").map(Number) as [number, number];
      const prior = was.get(at)?.cell;
      const current = is.get(at)?.cell;
      const a = cellText(prior, version);
      const b = cellText(current, now);
      const name = (latest ?? old)?.name;
      found.push({
        sheetId: id,
        sheet: typeof name === "string" ? name : "Sheet",
        row,
        column,
        cell: `${indexToColumn(column + 1)}${row + 1}`,
        before: a === b && prior ? sayingOf(prior) : a,
        after: a === b && current ? sayingOf(current) : b,
        visible:
          !!old &&
          !old.hidden &&
          old.rowData?.[row]?.hd !== 1 &&
          old.columnData?.[column]?.hd !== 1 &&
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
