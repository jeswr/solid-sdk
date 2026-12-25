// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
import { csvPlainText } from "@/lib/csv-formula";
import { AmountFormatError, assertImportSize, DateFormatError, type UnclearDate } from "./errors";
import type { Column, CsvOptions, DateFormat, Delimiter, ImportedTransaction } from "./types";
import { parseAmount, parseDate, sniffDateFormat } from "./values";

/** RFC 4180 quoting with CRLF/LF/CR, escaped quotes, BOM and blank-line support. */
export function parseCsv(text: string, delimiter: Delimiter = ","): string[][] {
  assertImportSize(text);
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  let closed = false;
  const source = text.replace(/^\uFEFF/, "");
  const finishRow = () => {
    row.push(field);
    if (row.length > 1 || row.some((cell) => cell.trim() !== "")) rows.push(row);
    row = [];
    field = "";
    closed = false;
  };
  for (let i = 0; i < source.length; i++) {
    const char = source[i] as string;
    if (quoted) {
      if (char === '"') {
        if (source[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          quoted = false;
          closed = true;
        }
      } else field += char;
    } else if (char === delimiter) {
      row.push(field);
      field = "";
      closed = false;
    } else if (char === "\r" || char === "\n") {
      finishRow();
      if (char === "\r" && source[i + 1] === "\n") i++;
    } else if (char === '"' && field === "" && !closed) quoted = true;
    else {
      if (closed || char === '"') throw new Error("Invalid CSV quoting");
      field += char;
    }
  }
  if (quoted) throw new Error("Unterminated CSV field");
  finishRow();
  return rows;
}

/** A cell's text, without the `'` that a download puts before what looks like a formula. */
export function cellText(cell: string): string {
  const text = cell.trim();
  const rest = text.slice(1);
  return text.startsWith("'") && csvPlainText(rest) === text ? rest : text;
}

/** Choose the consistent multi-column delimiter; require a choice on ties. */
export function sniffDelimiter(text: string): Delimiter {
  assertImportSize(text);
  const candidates: Delimiter[] = [",", ";", "\t", "|"];
  const matches = candidates.filter((delimiter) => {
    try {
      const rows = parseCsv(text, delimiter);
      const width = rows[0]?.length ?? 0;
      return width > 1 && rows.every((row) => row.length === width);
    } catch {
      return false;
    }
  });
  if (matches.length !== 1) throw new Error("Choose a CSV delimiter");
  return matches[0] as Delimiter;
}

/** How every date is written; asks when they could mean different days. */
function dateFormatOf(dates: readonly string[]): DateFormat {
  const found = sniffDateFormat(dates);
  if (found) return found;
  let read: UnclearDate[];
  try {
    read = dates.map((written) => ({
      written,
      dayFirst: parseDate(written, "DD/MM/YYYY"),
      monthFirst: parseDate(written, "MM/DD/YYYY"),
    }));
  } catch {
    throw new DateFormatError(undefined);
  }
  const unclear = read.find(({ dayFirst, monthFirst }) => dayFirst !== monthFirst);
  if (unclear) throw new DateFormatError(unclear);
  // Such as 02/02/2026: the same day either way.
  return "DD/MM/YYYY";
}

/** What stands before the decimals; asks when every amount fits both readings and they differ. */
function decimalSeparatorOf(amounts: readonly string[]): "." | "," {
  const read = (separator: "." | ",") => {
    try {
      return amounts.map((written) => parseAmount(written, separator));
    } catch {
      return undefined;
    }
  };
  const point = read(".");
  const comma = read(",");
  if (!comma) return ".";
  if (!point) return ",";
  const at = amounts.findIndex((_, index) => point[index] !== comma[index]);
  if (at < 0) return ".";
  throw new AmountFormatError({
    written: amounts[at] as string,
    point: point[at] as string,
    comma: comma[at] as string,
  });
}

const OUT = /^(d|dr|db|dbit|debit|withdrawal|out|money out)\.?$/i;
const IN = /^(c|cr|crdt|credit|deposit|in|money in)\.?$/i;
/** Whether a cell says that its row's amount is a debit or a credit. */
export const isMarker = (value: string) => OUT.test(value) || IN.test(value);
const OUTWARDS = /\b(debit(s|ed)?|withdraw(als?|n)|dr|(paid|money) out)\b/i;
const INWARDS = /\b(credit(s|ed)?|deposit(s|ed)?|cr|(paid|money) in)\b/i;
/** Whether a cell's words, "Direct Debit" for one, say that money went out, if they say anything. */
export function saysOut(value: string): boolean | undefined {
  if (isMarker(value)) return OUT.test(value);
  const out = OUTWARDS.test(value);
  return out === INWARDS.test(value) ? undefined : out;
}
/** Fail atomically on malformed rows, mappings or ambiguous dates. Only `options.only` leaves rows out. */
export function importCsv(text: string, options: CsvOptions): ImportedTransaction[] {
  const rows = parseCsv(text, options.delimiter ?? sniffDelimiter(text));
  if (rows.length === 0) return [];
  const header = rows[0] as string[];
  const hasHeader = options.hasHeader ?? true;
  const all = hasHeader ? rows.slice(1) : rows;
  const resolve = (column: Column): number => {
    const index = typeof column === "number" ? column : header.indexOf(column);
    if (
      (typeof column === "string" && (!hasHeader || header.lastIndexOf(column) !== index)) ||
      !Number.isInteger(index) ||
      index < 0 ||
      index >= header.length
    )
      throw new Error("Invalid or ambiguous CSV column mapping");
    return index;
  };
  const columns = options.columns;
  if (
    columns.amount !== undefined
      ? columns.debit !== undefined || columns.credit !== undefined
      : columns.debit === undefined && columns.credit === undefined
  ) {
    throw new Error("Map an amount column or debit/credit columns");
  }
  const dateIndex = resolve(columns.date);
  const descriptionIndex = resolve(columns.description);
  const amountIndex = columns.amount === undefined ? undefined : resolve(columns.amount);
  const debitIndex = columns.debit === undefined ? undefined : resolve(columns.debit);
  const creditIndex = columns.credit === undefined ? undefined : resolve(columns.credit);
  const markerIndex = columns.marker === undefined ? undefined : resolve(columns.marker);
  const currencyIndex = columns.currency === undefined ? undefined : resolve(columns.currency);
  if (all.some((row) => row.length !== header.length))
    throw new Error("Inconsistent CSV row width");
  const { only } = options;
  const data = only
    ? all.filter((row) => cellText(row[only.column] as string) === only.value)
    : all;
  if (data.length === 0) return [];
  const dates = data.map((row) => (row[dateIndex] as string).trim());
  const format = options.dateFormat ?? dateFormatOf(dates);
  const separator =
    options.decimalSeparator ??
    decimalSeparatorOf(
      data.flatMap((row) =>
        [amountIndex, debitIndex, creditIndex].flatMap((index) =>
          index === undefined ? [] : [(row[index] as string).trim()].filter(Boolean),
        ),
      ),
    );
  return data.map((row) => {
    const cell = (index: number) => (row[index] as string).trim();
    let amount: string;
    if (amountIndex !== undefined) {
      amount = parseAmount(cell(amountIndex), separator);
      if (markerIndex !== undefined) {
        const out = saysOut(cell(markerIndex));
        if (out === undefined) throw new Error("Expected debit or credit beside each amount");
        // Some banks give a debit its minus as well.
        const size = amount.replace("-", "");
        amount = out && size !== "0" ? `-${size}` : size;
      }
    } else {
      const debit = debitIndex === undefined ? "" : cell(debitIndex);
      const credit = creditIndex === undefined ? "" : cell(creditIndex);
      if ((!debit && !credit) || (debit && credit))
        throw new Error("Expected one debit or credit value");
      amount = parseAmount(debit || credit, separator);
      if (amount.startsWith("-")) throw new Error("Debit/credit values must be unsigned");
      if (debit && amount !== "0") amount = `-${amount}`;
    }
    if (options.flip && amount !== "0")
      amount = amount.startsWith("-") ? amount.slice(1) : `-${amount}`;
    const description = cellText(row[descriptionIndex] as string);
    if (!description) throw new Error("Missing transaction description");
    const currency = currencyIndex === undefined ? options.currency : cell(currencyIndex);
    return {
      date: parseDate(cell(dateIndex), format),
      amount,
      description,
      ...(currency ? { currency } : {}),
    };
  });
}
