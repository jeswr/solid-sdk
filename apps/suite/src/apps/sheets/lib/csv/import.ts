// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Claude Opus 5.5
import { CSV_IMPORT_LIMITS, CsvLimitError, parseCsv as parseTolerant } from "../univer-spike/csv";
import { inferColumnTypes } from "./infer";
import type { CsvColumnType, CsvDelimiter, CsvError, CsvLimits } from "./model";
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
  /** Keeps the zeros at the end of an amount such as 4.50 on show. */
  s?: { n: { pattern: string } };
}

const count = (value: number) => value.toLocaleString("en-US");

/**
 * Delimited import accepts what Excel import accepts (`CSV_IMPORT_LIMITS`, from the xlsx
 * `LIMITS`), so the same data imports whichever format it was saved in. The csv library's
 * own `CSV_LIMITS` stay the bound for its other uses, such as CSV export.
 */
export const DELIMITED_IMPORT_LIMITS: CsvLimits = Object.freeze({
  maxCodeUnits: CSV_IMPORT_LIMITS.text,
  maxCells: CSV_IMPORT_LIMITS.cells,
  maxRows: CSV_IMPORT_LIMITS.rows,
  maxColumns: CSV_IMPORT_LIMITS.columns,
});

/** Shown when a file is larger than Sheets imports. */
export const CSV_TOO_LARGE = `This file is too large to import. Sheets can import up to ${count(DELIMITED_IMPORT_LIMITS.maxCells)} cells and ${count(DELIMITED_IMPORT_LIMITS.maxCodeUnits)} characters.`;

/** Tab for `.tsv`/`.tab` files and the TSV media type; otherwise the content decides. */
export function fileDelimiter(name: string, type = ""): CsvDelimiter | undefined {
  return /\.(?:tsv|tab)$/i.test(name) ||
    type.split(";")[0]?.trim().toLowerCase() === "text/tab-separated-values"
    ? "\t"
    : undefined;
}

/**
 * The text of a chosen file. Excel's plain "CSV" is in Windows' own encoding and its "Unicode
 * text" is UTF-16; read as UTF-8, their accents and currency signs would be lost.
 */
export async function readDelimitedText(file: Blob): Promise<string> {
  // No character takes more than four bytes, so a bigger file is too large before it is read.
  if (file.size > 4 * DELIMITED_IMPORT_LIMITS.maxCodeUnits) throw new CsvLimitError(CSV_TOO_LARGE);
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    // Windows' own encoding, or UTF-8 with something wrong in it.
  }
  const text = new TextDecoder().decode(bytes);
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return text;
  const broken = text.split("\ufffd").length - 1;
  // One bad byte in a UTF-8 file costs that character alone. In Windows' encoding the accents
  // themselves are what can't be read, and hardly any two of them make a UTF-8 character.
  const read = (text.match(/[\u0080-\ufffc\ufffe\uffff]/g) ?? []).length;
  return read > broken ? text : new TextDecoder("windows-1252").decode(bytes);
}

/** A file name without its delimited-text extension, for sheet and workbook titles. */
export function importTitle(name: string): string {
  return name.replace(/\.(?:csv|tsv|tab)$/i, "");
}

const digit = (char: string | undefined) => char !== undefined && char >= "0" && char <= "9";

/**
 * The separator used most in the first record, outside quotes; comma wins ties. When the
 * record has semicolons and every comma sits between two digits, the commas are decimal
 * commas (`1,5;2,5`, a common European export) and semicolon is the separator.
 */
function guessDelimiter(text: string): CsvDelimiter {
  const counts = { ",": 0, ";": 0, "\t": 0 };
  let decimalCommas = 0;
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const char = text[i] as string;
    if (char === '"') quoted = !quoted;
    else if (quoted) continue;
    else if (char === "\r" || char === "\n") break;
    else if (char === "," || char === ";" || char === "\t") {
      counts[char]++;
      if (char === "," && digit(text[i - 1]) && digit(text[i + 1])) decimalCommas++;
    }
  }
  if (counts[";"] > 0 && counts[","] === decimalCommas && counts[";"] >= counts["\t"]) return ";";
  let best: CsvDelimiter = ",";
  for (const candidate of [";", "\t"] as const)
    if (counts[candidate] > counts[best]) best = candidate;
  return best;
}

const decimals = (value: string) => (value.split(".")[1] ?? "").length;

/**
 * Whether a column of numbers can become number cells without changing how any is written:
 * all are canonical, or all have the same decimals, as amounts of money do (`4.50`, `12.00`).
 */
function plainNumbers(values: readonly string[]): boolean {
  const filled = values.filter((value) => value !== "");
  if (filled.every((value) => String(Number(value)) === value)) return true;
  const places = decimals(filled[0] as string);
  return (
    places > 0 &&
    places <= 20 &&
    filled.every((value) => decimals(value) === places && Number(value).toFixed(places) === value)
  );
}

/**
 * Numbers and booleans become typed cells only when the whole column can, so `001` and `1e5`
 * keep their text, and so does a mix such as `1.9` and `1.10`. Dates stay text.
 */
function valueTypes(rows: readonly (readonly string[])[]): CsvColumnType[] {
  return inferColumnTypes(rows, DELIMITED_IMPORT_LIMITS).map((type, c) =>
    type === "date" || (type === "number" && !plainNumbers(rows.map((row) => row[c] as string)))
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
    const delimiter = options.delimiter ?? sniffDelimiter(input, DELIMITED_IMPORT_LIMITS);
    return typed(parseCsv(input, { delimiter, limits: DELIMITED_IMPORT_LIMITS }), delimiter);
  } catch (error) {
    // The strict reader only throws CsvError.
    if ((error as CsvError).code === "limit") throw new CsvLimitError(CSV_TOO_LARGE);
  }
  const delimiter = options.delimiter ?? guessDelimiter(input.replace(/^﻿/, ""));
  const rows = parseTolerant(input, CSV_IMPORT_LIMITS, delimiter);
  let width = 0;
  for (const row of rows) if (row.length > width) width = row.length;
  if (rows.length * width > DELIMITED_IMPORT_LIMITS.maxCells)
    throw new CsvLimitError(CSV_TOO_LARGE);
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
          ? {
              v: Number(value),
              t: 2,
              ...(String(Number(value)) === value
                ? {}
                : { s: { n: { pattern: `0.${"0".repeat(decimals(value))}` } } }),
            }
          : type === "boolean"
            ? { v: value === "true" ? 1 : 0, t: 3 }
            : { v: value, t: 1 };
    });
    cells[r] = out;
  });
  return cells;
}
