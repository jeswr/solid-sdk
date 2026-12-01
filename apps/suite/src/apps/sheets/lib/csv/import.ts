// AUTHORED-BY Claude Fable 5.2
import { CsvLimitError, parseCsv as parseTolerant } from "../univer-spike/csv";
import { inferColumnTypes } from "./infer";
import { CSV_LIMITS, type CsvColumnType, type CsvDelimiter, type CsvError } from "./model";
import { parseCsv, sniffDelimiter } from "./parse";

/** A parsed import: raw text rows plus the value type each column's cells take. */
export interface DelimitedTable {
  readonly rows: string[][];
  readonly delimiter: CsvDelimiter;
  /** Types for the first row, which is typed only when it agrees with the rows below it. */
  readonly first: readonly CsvColumnType[];
  /** Types for every later row, so a text header never turns a number column into text. */
  readonly body: readonly CsvColumnType[];
}

/** An engine cell: text (1), number (2) or boolean (3, stored as 0/1). */
export interface ImportedCell {
  v: string | number;
  t: 1 | 2 | 3;
}

const count = (value: number) => value.toLocaleString("en-US");

/** Shown when a file is larger than Sheets imports. */
export const CSV_TOO_LARGE = `This file is too large to import. Sheets can import up to ${count(CSV_LIMITS.maxCells)} cells and ${count(CSV_LIMITS.maxCodeUnits)} characters.`;

const TOLERANT_LIMITS = Object.freeze({
  rows: CSV_LIMITS.maxRows,
  columns: CSV_LIMITS.maxColumns,
  cells: CSV_LIMITS.maxCells,
  text: CSV_LIMITS.maxCodeUnits,
});

/** Tab for `.tsv`/`.tab` files and the TSV media type; otherwise the content decides. */
export function fileDelimiter(name: string, type = ""): CsvDelimiter | undefined {
  return /\.(?:tsv|tab)$/i.test(name) ||
    type.split(";")[0]?.trim().toLowerCase() === "text/tab-separated-values"
    ? "\t"
    : undefined;
}

/** A file name without its delimited-text extension, for sheet and workbook titles. */
export function importTitle(name: string): string {
  return name.replace(/\.(?:csv|tsv|tab)$/i, "");
}

/** The separator used most in the first record, outside quotes; comma wins ties. */
function guessDelimiter(text: string): CsvDelimiter {
  const counts = { ",": 0, ";": 0, "\t": 0 };
  let quoted = false;
  for (const char of text) {
    if (char === '"') quoted = !quoted;
    else if (quoted) continue;
    else if (char === "\r" || char === "\n") break;
    else if (char === "," || char === ";" || char === "\t") counts[char]++;
  }
  let best: CsvDelimiter = ",";
  for (const candidate of [";", "\t"] as const)
    if (counts[candidate] > counts[best]) best = candidate;
  return best;
}

/**
 * Numbers and booleans become typed cells only when every value in the column is written
 * canonically, so `001`, `1.10` and `1e5` keep their text. Dates stay text.
 */
function valueTypes(rows: readonly (readonly string[])[]): CsvColumnType[] {
  return inferColumnTypes(rows).map((type, c) =>
    type === "date" ||
    (type === "number" && rows.some((row) => row[c] !== "" && String(Number(row[c])) !== row[c]))
      ? "text"
      : type,
  );
}

function typed(rows: string[][], delimiter: CsvDelimiter): DelimitedTable {
  return { rows, delimiter, first: valueTypes(rows), body: valueTypes(rows.slice(1)) };
}

/**
 * Parse an imported comma, semicolon or tab separated file. The strict parser sniffs the
 * delimiter; files it refuses (ragged rows, an ambiguous delimiter, bare CR) fall back to
 * the tolerant reader with the most likely delimiter, padded to a rectangle. Formulas are
 * never evaluated. Throws `CsvLimitError` or `CsvSyntaxError`, both safe to show.
 */
export function readDelimited(
  input: string,
  options: { readonly delimiter?: CsvDelimiter | undefined } = {},
): DelimitedTable {
  try {
    const delimiter = options.delimiter ?? sniffDelimiter(input);
    return typed(parseCsv(input, { delimiter }), delimiter);
  } catch (error) {
    // The strict reader only throws CsvError.
    if ((error as CsvError).code === "limit") throw new CsvLimitError(CSV_TOO_LARGE);
  }
  const delimiter = options.delimiter ?? guessDelimiter(input.replace(/^﻿/, ""));
  const rows = parseTolerant(input, TOLERANT_LIMITS, delimiter);
  let width = 0;
  for (const row of rows) if (row.length > width) width = row.length;
  if (rows.length * width > CSV_LIMITS.maxCells) throw new CsvLimitError(CSV_TOO_LARGE);
  for (const row of rows) while (row.length < width) row.push("");
  try {
    return typed(rows, delimiter);
  } catch {
    // Control characters the strict reader refuses: keep every cell as text.
    return { rows, delimiter, first: [], body: [] };
  }
}

/** Engine cell data for a parsed table. */
export function tableCells(table: DelimitedTable): Record<number, Record<number, ImportedCell>> {
  const cells: Record<number, Record<number, ImportedCell>> = {};
  table.rows.forEach((row, r) => {
    const types = r === 0 ? table.first : table.body;
    const out: Record<number, ImportedCell> = {};
    row.forEach((value, c) => {
      const type = value === "" ? "text" : types[c];
      out[c] =
        type === "number"
          ? { v: Number(value), t: 2 }
          : type === "boolean"
            ? { v: value === "true" ? 1 : 0, t: 3 }
            : { v: value, t: 1 };
    });
    cells[r] = out;
  });
  return cells;
}
