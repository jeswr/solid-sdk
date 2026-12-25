// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Claude Opus 5.5
import { CSV_IMPORT_LIMITS, CsvLimitError, parseCsv as parseTolerant } from "../univer-spike/csv";
import { cellType } from "./infer";
import {
  type CsvColumnType,
  type CsvDelimiter,
  type CsvError,
  type CsvLimits,
  validateTable,
} from "./model";
import { parseCsv, sniffDelimiter } from "./parse";

/** A parsed import: raw text rows plus the value type each column's cells take. */
export interface DelimitedTable {
  readonly rows: string[][];
  readonly delimiter: CsvDelimiter;
  /** Types for the first row, which is typed only when it is like the rows below it. */
  readonly first: readonly CsvColumnType[];
  /** Types for every later row, so a text header never turns a number column into text. */
  readonly body: readonly CsvColumnType[];
}

/** An engine cell: text (1), number (2) or boolean (3, stored as 0/1). */
export interface ImportedCell {
  v: string | number;
  t: 1 | 2 | 3;
  /** Shows a date, and an amount such as 4.50 or 1,200, as the file has it. */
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

const PLAIN = /^-?(?:0|[1-9]\d*)(?:\.\d+)?$/;
const GROUPED = /^-?[1-9]\d{0,2}(?:,\d{3})+(?:\.\d+)?$/;
/**
 * An amount, code or phone number: no letters but an exponent. One that can't be read as a number
 * keeps its column as text, since a total that passes over it would look right and be wrong.
 */
const DIGITS = /^(?=.*\d)[-+\d\s.,'%()\p{Sc}]+(?:e[-+]?\d+)?$/iu;
/** The digits that a spreadsheet keeps, and the decimals that a number format takes. */
const MAX_DIGITS = 15;
const MAX_PLACES = 30;

type Read = Pick<ImportedCell, "v" | "s">;

/** A number whose cell shows it as it is written here; undefined if something would be lost. */
function numberOf(value: string): Read | undefined {
  const grouped = GROUPED.test(value);
  const text = grouped ? value.replaceAll(",", "") : value;
  const number = Number(text);
  // Worked-out numbers, such as 0.30000000000000004, may have more digits.
  if (
    value !== "" &&
    Number.isFinite(number) &&
    String(number) === value &&
    !/^-?\d{16}/.test(value)
  )
    return { v: number };
  if (!PLAIN.test(text) || text.replace(/[-.]/g, "").replace(/^0+/, "").length > MAX_DIGITS)
    return undefined;
  const places = text.split(".")[1]?.length ?? 0;
  if (places > MAX_PLACES) return undefined;
  const pattern = `${grouped ? "#,##0" : "0"}${places ? `.${"0".repeat(places)}` : ""}`;
  return { v: number || 0, s: { n: { pattern } } };
}

/** 1 March 1900. Before it, spreadsheets count a day that never was. */
const FIRST_DAY = 61;
/** The day number of a date written year first, which reads the same everywhere. */
function dateOf(value: string): Read | undefined {
  if (cellType(value) !== "date") return undefined;
  const day = Date.parse(value) / 86_400_000 + 25_569;
  return day < FIRST_DAY ? undefined : { v: day, s: { n: { pattern: "yyyy-mm-dd" } } };
}

const isBoolean = (value: string) => /^(?:true|false|TRUE|FALSE)$/.test(value);

/** Version numbers count on from 1.9 to 1.10, and 1.1 is another one than 1.10. */
function areVersions(values: readonly string[]): boolean {
  if (!values.every((value) => /^\d+\.\d+$/.test(value))) return false;
  const all = new Set(values);
  return values.some((value) => {
    const [, short, major] = /^((\d+)\.\d)0$/.exec(value) ?? [];
    return short !== undefined && (all.has(short) || all.has(`${major}.9`));
  });
}

/**
 * What a column's cells become. Most of them decide, and the others, such as N/A, stay as they
 * are; but nothing becomes a number while another amount, such as 007 or 1,5, has to stay text.
 */
function columnType(values: readonly string[], commas: boolean): CsvColumnType {
  const filled = values.filter((value) => value !== "");
  if (!filled.length) return "text";
  if (filled.every(isBoolean)) return "boolean";
  let numbers = 0;
  let dates = 0;
  let unread = 0;
  for (const value of filled)
    if (numberOf(value) && (commas || !value.includes(","))) numbers++;
    else if (dateOf(value)) dates++;
    else if (DIGITS.test(value)) unread++;
  if (2 * dates > filled.length) return "date";
  return 2 * numbers > filled.length && !unread && !areVersions(filled) ? "number" : "text";
}

/** The types of a column's first cell, which may be a heading, and of the cells below it. */
function columnTypes(values: readonly string[]): { first: CsvColumnType; body: CsvColumnType } {
  const [first = "", ...rest] = values;
  // Even in a quoted CSV field, 1,250 might be one and a quarter. Only another
  // group or a decimal point in a grouped number settles it, anywhere in the column.
  const commas = values.some((value) => GROUPED.test(value) && /,.*[,.]/.test(value));
  const own = columnType([first], commas);
  const below = columnType(rest, commas);
  const odd = below === "number" && own !== "number" && DIGITS.test(first);
  const body = odd ? "text" : below;
  return { first: own === body || rest.every((value) => value === "") ? own : "text", body };
}

function cellOf(value: string, type: CsvColumnType | undefined): ImportedCell {
  const read = type === "number" ? numberOf(value) : type === "date" ? dateOf(value) : undefined;
  if (read) return { ...read, t: 2 };
  return type === "boolean" && value !== ""
    ? { v: value.toLowerCase() === "true" ? 1 : 0, t: 3 }
    : { v: value, t: 1 };
}

/** Cells for texts of one column that were split off others: numbers where they all can be. */
export function numberCells(values: readonly string[], _separator: string): ImportedCell[] {
  const { first, body } = columnTypes(values);
  return values.map((value, at) => {
    const type = at ? body : first;
    return cellOf(value, type === "number" ? type : "text");
  });
}

function typed(rows: string[][], delimiter: CsvDelimiter): DelimitedTable {
  validateTable(rows, DELIMITED_IMPORT_LIMITS);
  const types = (rows[0] ?? []).map((_, column) =>
    columnTypes(rows.map((row) => row[column] as string)),
  );
  return {
    rows,
    delimiter,
    first: types.map(({ first }) => first),
    body: types.map(({ body }) => body),
  };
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
    cells[r] = Object.fromEntries(row.map((value, c) => [c, cellOf(value, types[c])]));
  });
  return cells;
}
