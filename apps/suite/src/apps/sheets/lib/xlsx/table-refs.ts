// AUTHORED-BY Claude Opus 5.6
import { cellRef } from "./common";
import { quoteSheetName } from "./sheet-refs";

/** An Excel table: a named block of cells that formulas can refer to by column name. */
export interface Table {
  readonly name: string;
  readonly sheet: string;
  readonly startRow: number;
  readonly endRow: number;
  readonly startColumn: number;
  readonly endColumn: number;
  readonly headerRows: number;
  readonly totalsRows: number;
  /** Column names in lower case, in order. */
  readonly columns: readonly string[];
}

const ITEMS = ["#all", "#data", "#headers", "#totals", "#this row"];

/** The end of the bracketed part that starts at `start`. An apostrophe escapes the next character. */
function closing(text: string, start: number): number {
  let depth = 0;
  for (let i = start; i < text.length; i++) {
    const char = text[i];
    if (char === "'") i++;
    else if (char === "[") depth++;
    else if (char === "]" && --depth === 0) return i;
  }
  return -1;
}

/** The items and columns between a reference's outer brackets, or undefined for anything unusual. */
function specifiers(inner: string): { items: string[]; columns: string[] } | undefined {
  const items: string[] = [];
  const columns: string[] = [];
  const add = (part: string) => {
    const name = part.replace(/'(.)/g, "$1").toLowerCase();
    if (ITEMS.includes(name)) items.push(name);
    else columns.push(name);
  };
  const text = inner.trim();
  if (text.startsWith("@")) {
    items.push("#this row");
    const rest = text.slice(1);
    if (rest) add(rest.startsWith("[") ? rest.slice(1, -1) : rest);
  } else if (!text.startsWith("[")) {
    if (text) add(text);
  } else
    for (let i = 0; i < text.length; ) {
      const char = text[i] as string;
      if (char === "[") {
        const end = closing(text, i);
        add(text.slice(i + 1, end));
        // The brackets round all this are balanced, so these are too.
        i = Math.max(i, end) + 1;
      } else if (/[,:\s]/.test(char)) i++;
      else return undefined;
    }
  return columns.length > 2 ? undefined : { items, columns };
}

function resolve(table: Table, inner: string, sheet: string, row: number): string | undefined {
  const parts = specifiers(inner);
  if (!parts) return undefined;
  const places = parts.columns.map((name) => table.columns.indexOf(name));
  if (places.includes(-1)) return undefined;
  const first = table.startColumn + (places[0] ?? 0);
  const last = table.startColumn + (places.at(-1) ?? table.endColumn - table.startColumn);
  const data = [table.startRow + table.headerRows, table.endRow - table.totalsRows] as const;
  const rows = (parts.items.length ? parts.items : ["#data"]).map(
    (item): readonly [number, number] =>
      item === "#all"
        ? [table.startRow, table.endRow]
        : item === "#headers"
          ? [table.startRow, table.startRow + table.headerRows - 1]
          : item === "#totals"
            ? [table.endRow - table.totalsRows + 1, table.endRow]
            : item === "#this row"
              ? [row, row]
              : data,
  );
  const top = Math.min(...rows.map(([start]) => start));
  const bottom = Math.max(...rows.map(([, end]) => end));
  if (top > bottom || rows.some(([start, end]) => start > end)) return undefined;
  // A formula filled down shares its text, so "this row" must be able to follow it.
  const thisRow = parts.items.includes("#this row");
  const cell = (r: number, c: number) =>
    cellRef(r, c).replace(/^([A-Z]+)(\d+)$/, thisRow ? "$$$1$2" : "$$$1$$$2");
  const start = cell(top, Math.min(first, last));
  const end = cell(bottom, Math.max(first, last));
  const prefix = table.sheet === sheet ? "" : `${quoteSheetName(table.sheet)}!`;
  return `${prefix}${start === end ? start : `${start}:${end}`}`;
}

/**
 * Write the table references of a formula (`Sales[Amount]`, `Sales[[#This Row],[Price]]`) as
 * cell ranges. The spreadsheet engine has no tables, and would show an error for them as soon as
 * it recalculated. A reference that can't be resolved stays as it is.
 */
export function resolveTables(
  formula: string,
  tables: ReadonlyMap<string, Table>,
  sheet: string,
  row: number,
): string {
  if (tables.size === 0) return formula;
  let result = "";
  let rest = formula;
  // A string, a quoted sheet name, a reference to another sheet or workbook, or a bare name.
  const token = /"(?:[^"]|"")*"|'(?:[^']|'')*'|[\p{L}\p{N}_.\\!$]+/u;
  for (;;) {
    const match = token.exec(rest);
    if (!match) return result + rest;
    const text = match[0];
    result += rest.slice(0, match.index);
    rest = rest.slice(match.index + text.length);
    const bracketed = rest.startsWith("[");
    const end = bracketed ? closing(rest, 0) : -1;
    // Brackets that never close: not a formula anyone can read.
    if (bracketed && end < 0) return formula;
    const original = text + rest.slice(0, end + 1);
    const table = rest.startsWith("(") ? undefined : tables.get(text.toLowerCase());
    result += (table && resolve(table, rest.slice(1, Math.max(1, end)), sheet, row)) ?? original;
    rest = rest.slice(end + 1);
  }
}
