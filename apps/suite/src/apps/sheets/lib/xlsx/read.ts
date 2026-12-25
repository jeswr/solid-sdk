// AUTHORED-BY Codex GPT-6.1-Sol
import type { ICellData, IRange, IWorkbookData, IWorksheetData } from "@univerjs/core";
import { strFromU8, Unzip, UnzipInflate } from "fflate";
import { MAX_CHARTS } from "../charts/spec";
import type { Snapshot } from "../model/snapshot";
import { type PlacedChart, readChart, readDrawing } from "./charts";
import {
  children,
  coordinate,
  elements,
  fromExcelFormula,
  LIMITS,
  PACKAGE_REL,
  REL,
  requireXlsx,
  STRICT_REL,
  sheetNames,
  XlsxImportError,
} from "./common";
import { FILTERS, LeftOut, NAMES, readLinks, readNames, readTable } from "./extras";
import {
  CONDITIONAL_FORMATS,
  type RuleContext,
  readConditionalFormats,
  readValidations,
  VALIDATIONS,
} from "./rules";
import { type CellFormat, copyStyle, readLooks, xfStyle } from "./styles";
import { resolveTables, type Table } from "./table-refs";

const BUILTIN_FORMATS = new Map<number, string>([
  [0, "General"],
  [1, "0"],
  [2, "0.00"],
  [3, "#,##0"],
  [4, "#,##0.00"],
  [5, '"$"#,##0_);\\("$"#,##0\\)'],
  [6, '"$"#,##0_);[Red]\\("$"#,##0\\)'],
  [7, '"$"#,##0.00_);\\("$"#,##0.00\\)'],
  [8, '"$"#,##0.00_);[Red]\\("$"#,##0.00\\)'],
  [9, "0%"],
  [10, "0.00%"],
  [11, "0.00E+00"],
  [12, "# ?/?"],
  [13, "# ??/??"],
  [14, "m/d/yyyy"],
  [15, "d-mmm-yy"],
  [16, "d-mmm"],
  [17, "mmm-yy"],
  [18, "h:mm AM/PM"],
  [19, "h:mm:ss AM/PM"],
  [20, "h:mm"],
  [21, "h:mm:ss"],
  [22, "m/d/yyyy h:mm"],
  [37, "#,##0 ;(#,##0)"],
  [38, "#,##0 ;[Red](#,##0)"],
  [39, "#,##0.00;(#,##0.00)"],
  [40, "#,##0.00;[Red](#,##0.00)"],
  [41, '_(* #,##0_);_(* \\(#,##0\\);_(* "-"_);_(@_)'],
  [42, '_("$"* #,##0_);_("$"* \\(#,##0\\);_("$"* "-"_);_(@_)'],
  [43, '_(* #,##0.00_);_(* \\(#,##0.00\\);_(* "-"??_);_(@_)'],
  [44, '_("$"* #,##0.00_);_("$"* \\(#,##0.00\\);_("$"* "-"??_);_(@_)'],
  [45, "mm:ss"],
  [46, "[h]:mm:ss"],
  [47, "mmss.0"],
  [48, "##0.0E+0"],
  [49, "@"],
]);

function targetPath(target: string, source: string): string {
  requireXlsx(
    // biome-ignore lint/suspicious/noControlCharactersInRegex: reject package path controls
    !/[\\?#:%\u0000-\u0020]/u.test(target) && !target.startsWith("//") && target.length > 0,
    "Invalid Excel relationship target",
  );
  const parts = target.startsWith("/") ? [] : source.split("/").slice(0, -1);
  for (const part of target.split("/")) {
    if (part === "..")
      requireXlsx(parts.pop() !== undefined, "Excel relationship leaves the package");
    else if (part && part !== ".") {
      requireXlsx(
        !["__proto__", "constructor", "prototype"].includes(part),
        "Invalid Excel relationship target",
      );
      parts.push(part);
    }
  }
  requireXlsx(parts.length > 0, "Invalid Excel relationship target");
  return parts.join("/");
}

function parseXml(bytes: Uint8Array | undefined, name: string): Document {
  requireXlsx(bytes, `Excel file is missing ${name}`);
  // OOXML permits UTF-16 XML as well as UTF-8. Decode before checking for DTDs.
  const utf16 = (bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0x3c && bytes[1] === 0);
  const bigEndian =
    (bytes[0] === 0xfe && bytes[1] === 0xff) || (bytes[0] === 0 && bytes[1] === 0x3c);
  const text =
    utf16 || bigEndian
      ? new TextDecoder(bigEndian ? "utf-16be" : "utf-16le").decode(bytes)
      : strFromU8(bytes);
  requireXlsx(!/<!DOCTYPE/i.test(text), "Excel XML must not contain a DOCTYPE");
  let elements = 0;
  for (let i = 0; i < text.length; i++)
    if (text.charCodeAt(i) === 60) {
      elements++;
      requireXlsx(elements <= LIMITS.elements, "This Excel file is too complex");
    }
  const doc = new DOMParser().parseFromString(text, "application/xml");
  requireXlsx(doc.getElementsByTagNameNS("*", "parsererror").length === 0, "Invalid Excel XML");
  return doc;
}

function numberAttribute(element: Element, name: string, fallback: number): number {
  const value = element.getAttribute(name);
  const result = value === null ? fallback : Number(value);
  requireXlsx(Number.isFinite(result) && result >= 0, `Invalid Excel ${name}`);
  return result;
}

/** Plain text of a string item, without phonetic (furigana) runs. */
function richText(root: Element): string {
  return elements(root, "t")
    .filter((text) => text.parentElement?.localName !== "rPh")
    .map((text) => text.textContent)
    .join("");
}

interface Range {
  startRow: number;
  endRow: number;
  startColumn: number;
  endColumn: number;
  anchorRow?: number;
  anchorColumn?: number;
}

/** A1 or A1:B2 as a range; undefined for more than two corners or an inverted range. */
function rangeOf(ref: string): Range | undefined {
  const refs = ref.split(":");
  if (refs.length > 2) return undefined;
  const start = coordinate(refs[0] as string);
  const end = coordinate((refs[1] ?? refs[0]) as string);
  if (end.row < start.row || end.column < start.column) return undefined;
  return { startRow: start.row, endRow: end.row, startColumn: start.column, endColumn: end.column };
}

function area(range: Range): number {
  return (range.endRow - range.startRow + 1) * (range.endColumn - range.startColumn + 1);
}

function inside(range: Range, row: number, column: number): boolean {
  return (
    row >= range.startRow &&
    row <= range.endRow &&
    column >= range.startColumn &&
    column <= range.endColumn
  );
}

/** The ranges of a rule or filter, without any that are unreadable or off the sheet. */
function rangesOf(refs: string): IRange[] {
  return refs.split(/\s+/).flatMap((ref) => {
    try {
      // Whole columns are written to Excel's last row, which is past this app's.
      const range = rangeOf(
        ref.replace(/(?<=:\$?[A-Z]+\$?)\d+$/, (row) => `${Math.min(Number(row), LIMITS.rows)}`),
      );
      return range ? [range] : [];
    } catch {
      return [];
    }
  });
}

/** Days between the first day of Excel's 1900 calendar and that of its 1904 one. */
const DAYS_1904 = 1462;

/** An ISO date or time as Excel's day number, or undefined for anything else. */
function isoSerial(value: string): number | undefined {
  const match = /^(\d{4}-\d\d-\d\d)(?:T(\d\d:\d\d(?::\d\d(?:\.\d+)?)?))?Z?$/.exec(value.trim());
  const time = match && Date.parse(`${match[1]}T${match[2] ?? "00:00"}Z`);
  return time === null || Number.isNaN(time) ? undefined : time / 86_400_000 + 25_569;
}

const isOn = (element: Element | undefined, name: string) =>
  /^(?:1|true)$/.test(element?.getAttribute(name) ?? "");

interface SheetContext {
  readonly id: string;
  readonly name: string;
  readonly strings: readonly string[];
  readonly formats: readonly (CellFormat | undefined)[];
  /** Days count from 1904 in this workbook. */
  readonly date1904: boolean;
  /** A stored formula, as the engine reads it on a row. */
  readonly formula: (text: string, row: number) => string;
  readonly color: (element: Element) => string | undefined;
  readonly left: LeftOut;
  readonly countCell: (count?: number) => void;
  readonly countMerges: (count: number) => void;
  readonly countText: (length: number) => void;
}

function readSheet(doc: Document, context: SheetContext): Partial<IWorksheetData> {
  const { id, name, strings, formats, left, countCell, countMerges, countText } = context;
  const sheet: Partial<IWorksheetData> = {
    id,
    name,
    rowCount: 1,
    columnCount: 1,
    cellData: {},
    mergeData: [],
    rowData: {},
    columnData: {},
  };
  const cells = sheet.cellData as NonNullable<IWorksheetData["cellData"]>;
  const touch = (row: number, column: number) => {
    sheet.rowCount = Math.max(sheet.rowCount as number, row + 1);
    sheet.columnCount = Math.max(sheet.columnCount as number, column + 1);
  };
  // Shared formulas by Excel `si`: the Univer id and the range the group may cover.
  const shared = new Map<string, { id: string; range: Range }>();
  const arrays: Range[] = [];
  // Rows that a filter hides come back: the filter's own choices are not carried over.
  const filtered = children(doc, "autoFilter", "filterColumn").length > 0;
  if (filtered) left.add("Choices made in filters: all rows are shown");
  const rows = new Set<number>();
  const rowNumbers = new Map<Element, number>();
  let previousRow = 0;
  for (const row of children(doc, "sheetData", "row")) {
    const r = numberAttribute(row, "r", previousRow + 1);
    previousRow = r;
    rowNumbers.set(row, r);
    requireXlsx(Number.isInteger(r) && r > 0, "Invalid Excel row");
    requireXlsx(!rows.has(r), "Duplicate Excel row");
    rows.add(r);
    // Spreadsheet apps often write empty formatted rows to the sheet's end: skip those.
    if (r > LIMITS.rows && children(row, "c").length === 0) continue;
    requireXlsx(r <= LIMITS.rows, "Excel row limit exceeded");
    const hidden = !filtered && isOn(row, "hidden");
    if (row.hasAttribute("ht") || hidden) {
      // Excel's tallest row is 409 points.
      const h = (Math.min(numberAttribute(row, "ht", 0), 409) * 96) / 72;
      // Row heights count towards the workbook's cell limit, like cells and merges.
      countCell();
      (sheet.rowData as IWorksheetData["rowData"])[r - 1] = {
        ...(row.hasAttribute("ht") ? { h } : {}),
        ...(hidden ? { hd: 1 } : {}),
      };
    }
  }
  const widths: { min: number; max: number; data: { w?: number; hd?: 1 } }[] = [];
  for (const col of children(doc, "cols", "col")) {
    const min = numberAttribute(col, "min", 0);
    const max = numberAttribute(col, "max", 0);
    requireXlsx(
      Number.isInteger(min) &&
        Number.isInteger(max) &&
        min >= 1 &&
        max >= min &&
        max <= LIMITS.columns,
      "Excel column limit exceeded",
    );
    const hidden = isOn(col, "hidden");
    // Excel's widest column is 255 characters.
    const width = Math.min(numberAttribute(col, "width", 0), 255);
    const wide = col.hasAttribute("width") && !(hidden && width === 0);
    if (wide || hidden)
      widths.push({
        min,
        max,
        data: { ...(wide ? { w: width * 7 + 5 } : {}), ...(hidden ? { hd: 1 } : {}) },
      });
  }
  for (const [rowElement, r] of rowNumbers) {
    let previousColumn = -1;
    for (const element of children(rowElement, "c")) {
      countCell();
      const ref = element.getAttribute("r");
      const { row, column } =
        ref === null ? { row: r - 1, column: previousColumn + 1 } : coordinate(ref);
      previousColumn = column;
      requireXlsx(column < LIMITS.columns, "Excel row or column limit exceeded");
      touch(row, column);
      const cell: ICellData = {};
      const value = children(element, "v")[0]?.textContent;
      const formulaElement = children(element, "f")[0];
      const type = element.getAttribute("t");
      const format = formats[numberAttribute(element, "s", 0)];
      if (type === "s") {
        const index = Number(value);
        requireXlsx(
          value != null && Number.isInteger(index) && index >= 0 && index < strings.length,
          "Invalid Excel shared string",
        );
        cell.v = strings[index];
        cell.t = 1;
      } else if (type === "inlineStr") {
        cell.v = richText(element);
        cell.t = 1;
      } else if (value != null) {
        if (type === "b") {
          cell.v = /^(?:1|true)$/i.test(value.trim()) ? 1 : 0;
          cell.t = 3;
        } else if (type === "str" || type === "e" || type === "d") {
          const day = type === "d" && format?.date ? isoSerial(value) : undefined;
          cell.v = day ?? value;
          cell.t = day === undefined ? 1 : 2;
        } else if (value !== "") {
          requireXlsx(
            value.trim() !== "" && Number.isFinite(Number(value)),
            "Invalid Excel number",
          );
          cell.v = Number(value) + (context.date1904 && format?.date ? DAYS_1904 : 0);
          cell.t = 2;
        }
      }
      const formula = context.formula(formulaElement?.textContent ?? "", row);
      const kind = formulaElement?.getAttribute("t");
      const group = formulaElement?.getAttribute("si") ?? "";
      if (formula) {
        cell.f = `=${formula}`;
        const ref = formulaElement?.getAttribute("ref");
        const range = ref ? rangeOf(ref) : undefined;
        // A shared formula's first cell holds the text; Univer gives the group one id.
        if (kind === "shared" && range && !shared.has(group)) {
          const sharedId = `${id}-f${shared.size}`;
          shared.set(group, { id: sharedId, range });
          cell.si = sharedId;
        }
        // An array formula's other cells hold cached results. Univer spills the formula
        // into them itself, and refuses to spill over values, so those are dropped below.
        if (kind === "array" && range && area(range) > 1) {
          countCell(area(range));
          arrays.push({ ...range, anchorRow: row, anchorColumn: column });
        }
      } else if (kind === "shared") {
        // The other cells of a shared formula. Excel's group always starts at the first
        // cell; a cell outside it keeps only its cached value.
        const owner = shared.get(group);
        if (owner && inside(owner.range, row, column)) cell.si = owner.id;
      }
      if (format) cell.s = copyStyle(format.style);
      // Each cell carries its own copy of strings and formats in the snapshot, so count them all.
      countText(
        (typeof cell.v === "string" ? cell.v.length : 0) + formula.length + (format?.size ?? 0),
      );
      cells[row] ??= {};
      requireXlsx(!Object.hasOwn(cells[row], column), "Duplicate Excel cell reference");
      cells[row][column] = cell;
    }
  }
  for (const range of arrays)
    for (let r = range.startRow; r <= range.endRow; r++)
      for (let c = range.startColumn; c <= range.endColumn; c++) {
        const cell = cells[r]?.[c];
        if (!cell || cell.f || cell.si || (r === range.anchorRow && c === range.anchorColumn))
          continue;
        delete cell.v;
        delete cell.t;
      }
  const merges = children(doc, "mergeCells", "mergeCell");
  countMerges(merges.length);
  const ranges: NonNullable<IWorksheetData["mergeData"]> = [];
  for (const merge of merges) {
    const refs = (merge.getAttribute("ref") ?? "").split(":");
    requireXlsx(refs.length === 2, "Invalid Excel merge range");
    const start = coordinate(refs[0] as string);
    const end = coordinate(refs[1] as string);
    requireXlsx(start.row <= end.row && start.column <= end.column, "Invalid Excel merge range");
    // A one-cell merge merges nothing.
    if (start.row === end.row && start.column === end.column) continue;
    countCell();
    touch(end.row, end.column);
    ranges.push({
      startRow: start.row,
      endRow: end.row,
      startColumn: start.column,
      endColumn: end.column,
    });
  }
  // Merged ranges may not overlap. Sorted by first row, each range is compared only with
  // the later ranges that start within its rows; the merge cap bounds the worst case.
  ranges.sort((a, b) => a.startRow - b.startRow);
  for (const [i, a] of ranges.entries())
    for (let j = i + 1; j < ranges.length; j++) {
      const b = ranges[j] as (typeof ranges)[number];
      if (b.startRow > a.endRow) break;
      requireXlsx(
        b.startColumn > a.endColumn || b.endColumn < a.startColumn,
        "Overlapping Excel merged cells",
      );
    }
  sheet.mergeData = ranges;
  // Column definitions often run to the last Excel column; keep widths only for the
  // columns the sheet uses (at least A:Z), without growing the sheet.
  // Ranges may not overlap, so expanding them is bounded by the column count.
  widths.sort((a, b) => a.min - b.min);
  for (const [i, range] of widths.entries())
    requireXlsx(i === 0 || range.min > (widths[i - 1]?.max as number), "Overlapping Excel columns");
  const widthColumns = Math.max(sheet.columnCount as number, 26);
  for (const { min, max, data } of widths)
    for (let c = min - 1; c < Math.min(max, widthColumns); c++)
      (sheet.columnData as IWorksheetData["columnData"])[c] = { ...data };
  const tab = children(doc, "sheetPr", "tabColor")[0];
  const tabColor = tab && context.color(tab);
  if (tabColor) sheet.tabColor = tabColor;
  const usual = children(doc, "sheetFormatPr")[0]?.getAttribute("defaultColWidth");
  if (usual && Number(usual) > 0) sheet.defaultColumnWidth = Math.min(Number(usual), 255) * 7 + 5;
  const sheetView = children(doc, "sheetViews", "sheetView")[0];
  if (sheetView?.getAttribute("showGridLines") === "0") sheet.showGridlines = 0;
  if (isOn(children(doc, "sheetProtection")[0], "sheet"))
    left.add("Sheet protection: anyone who can edit can change every cell");
  const pane = sheetView && children(sheetView, "pane")[0];
  if (
    pane &&
    (pane.getAttribute("state") === "frozen" || pane.getAttribute("state") === "frozenSplit")
  ) {
    const xSplit = numberAttribute(pane, "xSplit", 0);
    const ySplit = numberAttribute(pane, "ySplit", 0);
    requireXlsx(
      Number.isInteger(xSplit) &&
        Number.isInteger(ySplit) &&
        xSplit <= LIMITS.columns &&
        ySplit <= LIMITS.rows,
      "Invalid Excel frozen pane",
    );
    // Excel freezes the first ySplit rows and xSplit columns shown from the sheet view's
    // top-left cell; the pane's own topLeftCell is only where the scrolling pane is.
    // Univer marks the line after the frozen rows and columns (-1 when none are frozen).
    const view = sheetView.getAttribute("topLeftCell");
    const origin = view ? coordinate(view) : { row: 0, column: 0 };
    const startRow = ySplit > 0 ? origin.row + ySplit : -1;
    const startColumn = xSplit > 0 ? origin.column + xSplit : -1;
    requireXlsx(
      startRow <= LIMITS.rows && startColumn <= LIMITS.columns,
      "Invalid Excel frozen pane",
    );
    if (xSplit > 0 || ySplit > 0) {
      // The sheet reaches at least as far as its frozen rows and columns.
      touch(Math.max(0, startRow - 1), Math.max(0, startColumn - 1));
      sheet.freeze = { xSplit, ySplit, startRow, startColumn };
    }
  }
  return sheet;
}

function relationshipId(sheet: Element): string {
  return sheet.getAttributeNS(REL, "id") ?? sheet.getAttributeNS(STRICT_REL, "id") ?? "";
}

function hasRelationshipType(rel: Element, kind: string): boolean {
  const type = rel.getAttribute("Type");
  return type === `${REL}/${kind}` || type === `${STRICT_REL}/${kind}`;
}

function readRelationships(bytes: Uint8Array | undefined, name: string): Map<string, Element> {
  const relationships = new Map<string, Element>();
  for (const rel of parseXml(bytes, name).getElementsByTagNameNS(PACKAGE_REL, "Relationship")) {
    const id = rel.getAttribute("Id") ?? "";
    requireXlsx(!relationships.has(id), "Duplicate Excel relationship");
    relationships.set(id, rel);
  }
  return relationships;
}

function relationshipTarget(rel: Element, source: string): string {
  requireXlsx(
    rel.getAttribute("TargetMode") !== "External",
    "External Excel relationships are not supported",
  );
  return targetPath(rel.getAttribute("Target") ?? "", source);
}

function resolvePart(
  relationships: Map<string, Element>,
  kind: string,
  source: string,
  conventional: string,
  names: Set<string>,
): string | undefined {
  const rel = [...relationships.values()].find((rel) => hasRelationshipType(rel, kind));
  if (!rel) return names.has(conventional) ? conventional : undefined;
  const path = relationshipTarget(rel, source);
  requireXlsx(names.has(path), `Excel file is missing ${path}`);
  return path;
}

/** Where a part keeps its own relationships. */
function relationshipsPath(path: string): string {
  const slash = path.lastIndexOf("/") + 1;
  return `${path.slice(0, slash)}_rels/${path.slice(slash)}.rels`;
}

/** Bytes of input fed to the inflater per step, which bounds the work done past a size limit. */
const CHUNK = 16 * 1024;

/**
 * Extract the wanted ZIP entries. The sizes a ZIP declares can't be trusted, so the
 * inflated bytes are counted as they arrive and extraction stops at the first entry that
 * exceeds the limits. Entries that aren't wanted are skipped without inflating them.
 */
export function extractOfficeParts(
  data: Uint8Array,
  wanted: (name: string) => boolean,
  budget: { total: number; limit?: number },
): { files: Map<string, Uint8Array>; names: Set<string> } {
  const files = new Map<string, Uint8Array>();
  const names = new Set<string>();
  let failure: unknown;
  const unzip = new Unzip((file) => {
    try {
      requireXlsx(!names.has(file.name), "Duplicate Excel ZIP entry");
      names.add(file.name);
      requireXlsx(names.size <= LIMITS.entries, "Too many Excel ZIP entries");
      requireXlsx(
        !/vbaProject\.bin$/i.test(file.name),
        "Macro-enabled Excel files are not supported",
      );
      if (!wanted(file.name)) return;
      const chunks: Uint8Array[] = [];
      let size = 0;
      file.ondata = (error, chunk, final) => {
        if (failure) return;
        try {
          if (error) throw error;
          size += chunk.length;
          budget.total += chunk.length;
          requireXlsx(
            size <= LIMITS.entryBytes && budget.total <= (budget.limit ?? LIMITS.totalBytes),
            "Excel file exceeds the uncompressed size limit",
          );
          chunks.push(chunk);
          if (final) {
            const bytes = new Uint8Array(size);
            let offset = 0;
            for (const part of chunks) {
              bytes.set(part, offset);
              offset += part.length;
            }
            files.set(file.name, bytes);
          }
        } catch (caught) {
          failure = caught;
        }
      };
      file.start();
    } catch (caught) {
      failure ??= caught;
    }
  });
  unzip.register(UnzipInflate);
  for (let offset = 0; offset < data.length && !failure; offset += CHUNK)
    unzip.push(data.subarray(offset, offset + CHUNK), offset + CHUNK >= data.length);
  if (failure) throw failure;
  requireXlsx(names.size > 0, "Couldn't read this Excel file. Choose a valid .xlsx file.");
  return { files, names };
}

/** The first bytes of an old .xls file, which are also those of a file with a password. */
const isCompoundFile = (data: Uint8Array) =>
  [0xd0, 0xcf, 0x11, 0xe0].every((byte, index) => data[index] === byte);

export interface XlsxOptions {
  readonly title: string;
  /** Collects what the import had to leave out, in words for the person who chose the file. */
  readonly leftOut?: string[];
}

export function readXlsx(data: Uint8Array, options: XlsxOptions): Snapshot {
  try {
    requireXlsx(data.byteLength <= LIMITS.compressedBytes, "Excel files must be 50 MiB or smaller");
    requireXlsx(
      !isCompoundFile(data),
      "This Excel file has a password or is in the old .xls format. Open it in Excel, remove the password or save it as .xlsx, then try again.",
    );
    const budget = { total: 0 };
    const { files: parts, names: entryNames } = extractOfficeParts(
      data,
      (name) => name === "[Content_Types].xml" || name === "_rels/.rels",
      budget,
    );
    // Resolve each stage before inflating its parts. A part shared by stages is counted once.
    const loadParts = (wanted: Set<string>) => {
      const next = extractOfficeParts(data, (name) => wanted.has(name) && !parts.has(name), budget);
      for (const [name, bytes] of next.files) parts.set(name, bytes);
    };
    const content = parseXml(parts.get("[Content_Types].xml"), "content types");
    requireXlsx(
      ![...content.getElementsByTagNameNS("*", "Override")].some((part) =>
        /macroEnabled/i.test(part.getAttribute("ContentType") ?? ""),
      ),
      "Macro-enabled Excel files are not supported",
    );
    const rootRelationships = parts.has("_rels/.rels")
      ? readRelationships(parts.get("_rels/.rels"), "package relationships")
      : new Map<string, Element>();
    const workbookPath = resolvePart(
      rootRelationships,
      "officeDocument",
      "",
      "xl/workbook.xml",
      entryNames,
    );
    requireXlsx(workbookPath, "Excel file is missing workbook");
    const workbookRelsPath = relationshipsPath(workbookPath);
    loadParts(new Set([workbookPath, workbookRelsPath]));
    const workbook = parseXml(parts.get(workbookPath), "workbook");
    const date1904 = isOn(children(workbook, "workbookPr")[0], "date1904");
    const left = new LeftOut();
    const relationships = readRelationships(parts.get(workbookRelsPath), "workbook relationships");
    const stringsPath = resolvePart(
      relationships,
      "sharedStrings",
      workbookPath,
      "xl/sharedStrings.xml",
      entryNames,
    );
    const stylesPath = resolvePart(
      relationships,
      "styles",
      workbookPath,
      "xl/styles.xml",
      entryNames,
    );
    /** The existing parts of one kind that a part refers to. Unsafe and missing ones are left out. */
    const related = (from: ReadonlyMap<string, Element>, source: string, kind: string) =>
      [...from.values()].flatMap((rel) => {
        if (!hasRelationshipType(rel, kind)) return [];
        try {
          const path = relationshipTarget(rel, source);
          return entryNames.has(path) ? [path] : [];
        } catch {
          return [];
        }
      });
    const targets = new Map<string, string>();
    for (const [id, rel] of relationships) {
      if (hasRelationshipType(rel, "worksheet"))
        targets.set(id, relationshipTarget(rel, workbookPath));
    }
    const sheets = children(workbook, "sheets", "sheet").filter((sheet) => {
      const id = relationshipId(sheet);
      requireXlsx(relationships.has(id), "Missing Excel sheet relationship");
      return targets.has(id);
    });
    requireXlsx(
      sheets.length > 0 && sheets.length <= LIMITS.sheets,
      "Excel file must contain between 1 and 200 worksheets",
    );
    const needed = new Set(sheets.map((sheet) => targets.get(relationshipId(sheet)) as string));
    // Each worksheet part is read once: repeated references would multiply its cost.
    requireXlsx(needed.size === sheets.length, "Excel worksheets must be separate parts");
    if (stringsPath) needed.add(stringsPath);
    if (stylesPath) needed.add(stylesPath);
    loadParts(needed);
    // The rest is not needed to read the cells: a part that can't be read is left out.
    const paths = sheets.map((sheet) => targets.get(relationshipId(sheet)) as string);
    const themePath = related(relationships, workbookPath, "theme")[0];
    const optional = (wanted: Iterable<string | undefined>) => {
      const names = new Set([...wanted].filter((name) => name !== undefined));
      if (names.size) loadParts(names);
    };
    const parse = (path: string | undefined) => {
      try {
        return path && parts.has(path) ? parseXml(parts.get(path), path) : undefined;
      } catch {
        return undefined;
      }
    };
    const own = (path: string) => {
      try {
        return readRelationships(parts.get(relationshipsPath(path)), path);
      } catch {
        return new Map<string, Element>();
      }
    };
    optional([themePath, ...paths.map(relationshipsPath)]);
    const sheetParts = paths.map((path) => {
      const relationships = own(path);
      const find = (kind: string) => related(relationships, path, kind);
      return {
        relationships,
        tables: find("table"),
        drawing: find("drawing")[0],
        comments: find("comments")[0],
        pivots: find("pivotTable").length,
      };
    });
    optional(
      sheetParts.flatMap((part) => [
        ...part.tables,
        part.comments,
        ...(part.drawing ? [part.drawing, relationshipsPath(part.drawing)] : []),
      ]),
    );
    const items = stringsPath
      ? children(parseXml(parts.get(stringsPath), "shared strings"), "si")
      : [];
    const strings = items.map(richText);
    // One run is a whole cell's formatting; more are formatting on part of its text.
    const rich = items.some((item) => {
      const runs = children(item, "r");
      return runs.length > 1 && runs.some((run) => children(run, "rPr").length > 0);
    });
    const formats: (CellFormat | undefined)[] = [];
    const styles = stylesPath
      ? parseXml(parts.get(stylesPath), "styles")
      : new DOMParser().parseFromString("<styleSheet/>", "application/xml");
    const looks = readLooks(styles, parse(themePath));
    if (stylesPath) {
      const codes = new Map(BUILTIN_FORMATS);
      for (const format of children(styles, "numFmts", "numFmt")) {
        const code = format.getAttribute("formatCode") ?? "General";
        requireXlsx(code.length <= 255, "Excel number format is too long");
        codes.set(Number(format.getAttribute("numFmtId")), code);
      }
      for (const xf of children(styles, "cellXfs", "xf"))
        formats.push(xfStyle(codes.get(numberAttribute(xf, "numFmtId", 0)), looks, xf));
    }
    const snapshot = {
      id: "new",
      name: options.title,
      appVersion: "1.2.0",
      locale: "enUS",
      styles: {},
      sheetOrder: [] as string[],
      sheets: {},
    } as IWorkbookData;
    let cells = 0;
    let merged = 0;
    let text = 0;
    let area = 0;
    // Names are made valid and unique the way Excel requires.
    const names = sheetNames(sheets.map((sheet) => sheet.getAttribute("name") ?? "Sheet"));
    const ids = names.map((_, i) => `sheet${i + 1}`);
    const tables = new Map<string, Table>();
    const headed = sheetParts.map(({ tables: own }, i) =>
      own.flatMap((path) => {
        const doc = parse(path);
        const table = doc && readTable(doc, names[i] as string, (ref) => rangesOf(ref)[0]);
        if (table) tables.set(table.name.toLowerCase(), table);
        return table ? [table] : [];
      }),
    );
    const formula = (text: string, sheet: string, row: number) =>
      resolveTables(fromExcelFormula(text), tables, sheet, row);
    const conditional: Record<string, unknown> = {};
    const validation: Record<string, unknown> = {};
    const filters: Record<string, unknown> = {};
    const found: { path: string; place: PlacedChart["place"]; sheet: string }[] = [];
    for (const [i, element] of sheets.entries()) {
      const id = ids[i] as string;
      const name = names[i] as string;
      const path = paths[i] as string;
      const part = sheetParts[i] as (typeof sheetParts)[number];
      const doc = parseXml(parts.get(path), path);
      // The DOM of a sheet is far larger than its text, which is not needed again.
      parts.delete(path);
      const countText = (length: number) => {
        text += length;
        requireXlsx(text <= LIMITS.text, "Excel text exceeds the size limit");
      };
      const sheet = readSheet(doc, {
        id,
        name,
        strings,
        formats,
        date1904,
        formula: (value, row) => formula(value, name, row),
        color: looks.color,
        left,
        countCell: (count = 1) => {
          cells += count;
          requireXlsx(cells <= LIMITS.cells, "Excel cell limit exceeded");
        },
        countMerges: (count) => {
          merged += count;
          // The overlap check compares merges pairwise, so the limit is for the workbook.
          requireXlsx(merged <= LIMITS.merges, "Too many merged Excel cells");
        },
        countText,
      });
      snapshot.sheetOrder.push(id);
      snapshot.sheets[id] = sheet;
      area += (sheet.rowCount as number) * (sheet.columnCount as number);
      requireXlsx(area <= LIMITS.cells, "Excel occupied grid exceeds the cell limit");
      if (/^(?:hidden|veryHidden)$/.test(element.getAttribute("state") ?? "")) sheet.hidden = 1;
      const rules: RuleContext = {
        id,
        styles: looks.differential,
        color: looks.color,
        formula: (value) => formula(value, name, 0),
        ranges: rangesOf,
      };
      const formatting = readConditionalFormats(doc, rules);
      if (formatting.formats.length) conditional[id] = formatting.formats;
      left.add("Conditional formatting of a kind Sheets doesn't have", formatting.skipped);
      const checks = readValidations(doc, rules);
      if (checks.rules.length) validation[id] = checks.rules;
      left.add("Data validation of a kind Sheets doesn't have", checks.skipped);
      // A sheet has one filter here. A table's own is used when it is the only one.
      const table = headed[i]?.length === 1 ? headed[i]?.[0] : undefined;
      const [filter] = rangesOf(children(doc, "autoFilter")[0]?.getAttribute("ref") ?? "");
      const ref =
        filter ??
        (table?.headerRows
          ? {
              startRow: table.startRow,
              endRow: table.endRow - table.totalsRows,
              startColumn: table.startColumn,
              endColumn: table.endColumn,
            }
          : undefined);
      if (ref && ref.endRow > ref.startRow)
        filters[id] = { ref, filterColumns: [], cachedFilteredOut: [] };
      readLinks(doc, part.relationships, sheet, (value) => rangesOf(value)[0], countText, left);
      left.add("Pivot tables: their results stay as plain values", part.pivots);
      const comments = parse(part.comments);
      if (comments) left.add("Comments", children(comments, "commentList", "comment").length);
      const drawing = parse(part.drawing);
      if (!drawing || !part.drawing) continue;
      const { charts, others } = readDrawing(drawing, sheet);
      left.add("Pictures and shapes", others);
      const links = own(part.drawing);
      for (const chart of charts) {
        const [target] = related(
          new Map([...links].filter(([key]) => key === chart.id)),
          part.drawing,
          "chart",
        );
        if (target) found.push({ path: target, place: chart.place, sheet: id });
      }
    }
    // Something has to be on show.
    if (Object.values(snapshot.sheets).every((sheet) => sheet.hidden))
      delete (snapshot.sheets.sheet1 as Partial<IWorksheetData>).hidden;
    // As many charts as a workbook can hold here.
    const charts: PlacedChart[] = [];
    const drawn = found.slice(0, MAX_CHARTS);
    left.add(`Charts beyond the first ${MAX_CHARTS}`, found.length - drawn.length);
    optional(drawn.map((chart) => chart.path));
    const sheetIds = new Map(names.map((name, i) => [name.toLowerCase(), ids[i] as string]));
    for (const { path, place, sheet } of drawn) {
      const doc = parse(path);
      const chart =
        doc &&
        readChart(
          doc,
          `chart${charts.length + 1}`,
          snapshot as unknown as Snapshot,
          sheetIds,
          (what) => left.add(what),
        );
      if (!chart) left.add("Charts of a kind Sheets can't draw", 1);
      // A chart lives with its data here, so its place on another sheet means nothing.
      else charts.push(chart.sheetId === sheet && place ? { ...chart, place } : chart);
    }
    const sheetElements = children(workbook, "sheets", "sheet");
    const definedNames = readNames(
      workbook,
      sheetElements.map((sheet) => ids[sheets.indexOf(sheet)]),
      (value) => formula(value, "", 0),
      left,
    );
    left.add("Chart sheets", sheetElements.length - sheets.length);
    if (related(relationships, workbookPath, "externalLink").length)
      left.add("Links to other workbooks: their last values are kept until the next change");
    if (rich) left.add("Bold, colours and fonts on part of a cell's text");
    const resources = Object.entries({
      [NAMES]: definedNames,
      [CONDITIONAL_FORMATS]: conditional,
      [VALIDATIONS]: validation,
      [FILTERS]: filters,
    }).flatMap(([name, value]) =>
      Object.keys(value).length ? [{ name, data: JSON.stringify(value) }] : [],
    );
    if (resources.length) snapshot.resources = resources;
    options.leftOut?.push(...left.list());
    return (charts.length
      ? { ...snapshot, charts: { version: 1, entries: charts } }
      : snapshot) as unknown as Snapshot;
  } catch (error) {
    if (error instanceof XlsxImportError) throw error;
    throw new XlsxImportError("Couldn't read this Excel file. Choose a valid .xlsx file.");
  }
}
