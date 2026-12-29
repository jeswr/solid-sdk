// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
import {
  CellValueType,
  type ICellData,
  type IWorkbookData,
  LocaleType,
  numfmt,
} from "@univerjs/core";
import { getCellValue } from "@univerjs/sheets";
import { csvPlainText } from "@/lib/csv-formula";
import { linkedCellCsvText, linkPlainText } from "../hyperlinks";
import { parseCsv, serializeCsv } from "./csv";

export interface CsvSheet {
  id: string;
  name: string;
  csv: string;
}

/** Plain inputs for SHT-00's descriptor writer; these are not RDF statements. */
export interface ColumnProjection {
  name: string;
  type: "string" | "number" | "date" | "boolean";
}

/** A loop, not `Math.max(...rows)`: spreading one argument per row overflows the stack. */
function width(grid: readonly (readonly string[])[]): number {
  let columns = 1;
  for (const row of grid) if (row.length > columns) columns = row.length;
  return columns;
}

/** Preserve lexical text, including leading zeroes, dates and formula-looking text. */
export function csvToWorkbook(
  id: string,
  name: string,
  sheets: readonly CsvSheet[],
): IWorkbookData {
  if (sheets.length === 0) throw new TypeError("A workbook needs at least one sheet");
  const data: IWorkbookData = {
    id,
    name,
    appVersion: "1.2.0",
    locale: LocaleType.EN_US,
    styles: {},
    sheetOrder: [],
    sheets: {},
  };
  for (const sheet of sheets) {
    if (!sheet.id || sheet.id === "__proto__" || Object.hasOwn(data.sheets, sheet.id)) {
      throw new TypeError("Sheet IDs must be nonempty, unique and not __proto__");
    }
    const grid = parseCsv(sheet.csv);
    const cellData: Record<number, Record<number, ICellData>> = {};
    grid.forEach((row, r) => {
      const cells: Record<number, ICellData> = {};
      row.forEach((v, c) => {
        cells[c] = { v, t: CellValueType.STRING };
      });
      cellData[r] = cells;
    });
    data.sheetOrder.push(sheet.id);
    // Store supported IDs as own data properties.
    Object.defineProperty(data.sheets, sheet.id, {
      enumerable: true,
      configurable: true,
      writable: true,
      value: {
        id: sheet.id,
        name: sheet.name,
        rowCount: Math.max(1, grid.length),
        columnCount: width(grid),
        cellData,
      },
    });
  }
  return data;
}

export interface CsvExportOptions {
  /**
   * For a file the user downloads (not the pod's projection, which must round-trip): prefix
   * text cells that start like a formula with `'` (see `csvPlainText`), linked cells included,
   * so Excel or LibreOffice shows them as text instead of running them.
   * Dates and times are written as the cell shows them, not as the days the engine counts.
   * Other numbers and boolean cells are written unchanged, so negative numbers stay numbers.
   */
  readonly download?: boolean;
}

/**
 * A date or time in its cell's own format; undefined for any other cell. The pod's projection takes
 * only days written year first, which it reads back as dates.
 */
function shownDate(
  { v, s }: ICellData,
  styles: IWorkbookData["styles"] | undefined,
  download: boolean,
): string | undefined {
  const pattern = (typeof s === "string" ? styles?.[s] : s)?.n?.pattern;
  if (typeof v !== "number" || !pattern || !numfmt.isDateFormat(pattern)) return undefined;
  const written = (value: number) => {
    const shown = numfmt.format(pattern, value, { locale: "en", throws: false });
    // A day or time that the format can't show.
    return shown.includes("######") ? undefined : shown;
  };
  if (!download)
    return pattern === "yyyy-mm-dd" && Number.isInteger(v) && v >= 61 ? written(v) : undefined;
  const shown = written(Math.abs(v));
  if (v >= 0 || !shown) return shown;
  return /[dy]/i.test(pattern.replace(/"[^"]*"|\\.|\[[^\]]*\]/g, "")) ? undefined : `-${shown}`;
}

/** CSV is a value projection: cached formulas, plain rich text, no style metadata. */
export function workbookToCsv(
  snapshot: IWorkbookData,
  sheetId: string,
  { download = false }: CsvExportOptions = {},
): string {
  const text = (value: string) => (download ? csvPlainText(value) : value);
  if (!Object.hasOwn(snapshot.sheets, sheetId)) throw new RangeError("Unknown sheet ID");
  const sheet = snapshot.sheets[sheetId];
  if (!sheet) throw new TypeError("Missing sheet data");
  const cells = sheet.cellData ?? {};
  let height = 0;
  let width = 0;
  for (const [r, row] of Object.entries(cells)) {
    for (const c of Object.keys(row)) {
      const ri = Number(r);
      const ci = Number(c);
      if (!Number.isSafeInteger(ri) || !Number.isSafeInteger(ci) || ri < 0 || ci < 0) {
        throw new RangeError("Cell coordinates must be nonnegative integers");
      }
      height = Math.max(height, ri + 1);
      width = Math.max(width, ci + 1);
    }
  }
  return serializeCsv(
    Array.from({ length: height }, (_, r) =>
      Array.from({ length: width }, (_, c) => {
        const cell = cells[r]?.[c];
        const linked = cell ? linkedCellCsvText(cell) : undefined;
        if (linked !== undefined) return text(linked);
        const richText = cell?.p?.body?.dataStream;
        if (richText) return text(linkPlainText(richText));
        if (cell?.v != null) {
          if (cell.t === CellValueType.BOOLEAN) {
            return getCellValue(CellValueType.BOOLEAN, cell) ? "true" : "false";
          }
          const date = shownDate(cell, snapshot.styles, download);
          // A time below 0 is a value, like any number below 0.
          if (date) return /^-[\d:.]+$/.test(date) ? date : text(date);
          // A cell marked as a number may still hold other text; only a real number is exempt.
          return typeof cell.v === "string" &&
            (cell.t !== CellValueType.NUMBER || !Number.isFinite(Number(cell.v)))
            ? text(cell.v)
            : String(cell.v);
        }
        return "";
      }),
    ),
  );
}

/** First row supplies names; blanks are ignored and mixed/empty columns stay text. */
export function inferColumns(csv: string): ColumnProjection[] {
  const [header, ...rows] = parseCsv(csv);
  if (!header) return [];
  return header.map((name, c) => {
    const values = rows.map((row) => row[c] ?? "").filter((v) => v !== "");
    let type: ColumnProjection["type"] = "string";
    if (values.length > 0) {
      if (values.every((v) => /^(true|false)$/.test(v))) type = "boolean";
      else if (
        values.every(
          (v) => /^-?(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?$/.test(v) && Number.isFinite(Number(v)),
        )
      )
        type = "number";
      else if (
        values.every(
          (v) =>
            /^\d{4}-\d{2}-\d{2}$/.test(v) &&
            Number.isFinite(Date.parse(v)) &&
            new Date(v).toISOString().slice(0, 10) === v,
        )
      )
        type = "date";
    }
    return { name, type };
  });
}
