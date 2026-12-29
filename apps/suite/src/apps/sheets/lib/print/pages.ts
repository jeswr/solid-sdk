// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
/** Which rows and columns go on which page. Sizes are in pixels, 96 to the inch. */
import { indexAt, type Rect } from "../charts/place";
import { MARGINS, type MarginSide, PAPERS, type PrintOptions, readMargin } from "./options";
import type { CellRange, ShownSheet } from "./source";

const INCH = 96;
/** What a line of names, date or page numbers needs in the margin, with some air. */
const LINE = 40;
/** Frozen rows that take more of the page than this are printed once, or little else would fit. */
const MOST_REPEATED = 0.5;
const SMALLEST = 0.1;

/** Part of a sheet's rows or columns on a page. */
export interface Band {
  /** The first and last row or column that show in it. */
  from: number;
  to: number;
  /** Where it starts on the sheet and on the page, and how long it is, all at 100%. */
  start: number;
  at: number;
  size: number;
  /** Frozen rows or columns that an earlier page has too. */
  repeated: boolean;
}
export interface SheetPages {
  sheet: ShownSheet;
  area: CellRange;
  scale: number;
}
export interface PrintPage {
  sheet: SheetPages;
  rows: Band[];
  columns: Band[];
}
export interface PrintPlan {
  paper: { width: number; height: number };
  /** Where the cells go on the paper. */
  body: Rect;
  pages: PrintPage[];
  marginError: string;
  tooNarrow: boolean;
  tooShort: boolean;
  /** Frozen rows or columns were too big to repeat. */
  tooBigToRepeat: boolean;
}

const startOf = (ends: ArrayLike<number>, index: number) => ends[index - 1] ?? 0;
/** How long a row or column is; hidden ones have no size. */
export const sizeOf = (ends: ArrayLike<number>, index: number) =>
  (ends[index] as number) - startOf(ends, index);

/** Splits rows or columns over pages with room for `room`, repeating the frozen ones. */
export function split(
  ends: ArrayLike<number>,
  first: number,
  last: number,
  room: number,
  frozen?: { start: number; end: number },
): { pages: Band[][]; tooBig: boolean } {
  const begin = startOf(ends, first);
  const end = ends[last] as number;
  const band = (start: number, stop: number, at: number, repeated: boolean): Band => ({
    from: indexAt(ends, start),
    // Just before the end, since a row's own end is where the next one starts.
    to: indexAt(ends, stop - 0.01),
    start,
    at,
    size: stop - start,
    repeated,
  });
  const top = frozen ? Math.max(begin, startOf(ends, frozen.start)) : 0;
  const bottom = frozen ? Math.min(end, startOf(ends, frozen.end)) : 0;
  const tooBig = bottom - top > room * MOST_REPEATED;
  const repeats = !tooBig && bottom > top;
  const pages: Band[][] = [];
  for (let start = begin; start < end; ) {
    const again = repeats && start >= bottom ? bottom - top : 0;
    const left = room - again;
    let stop = end;
    if (end - start > left + 0.01) {
      const at = indexAt(ends, start + left + 0.01);
      stop = startOf(ends, at);
      // One that is longer than the page goes on over the next.
      if (stop <= start) stop = start + left;
    }
    pages.push([...(again ? [band(top, bottom, 0, true)] : []), band(start, stop, again, false)]);
    start = stop;
  }
  return { pages, tooBig: tooBig && pages.length > 1 };
}

export interface SheetToPrint {
  sheet: ShownSheet;
  /** Undefined prints nothing of it. */
  area: CellRange | undefined;
}

/** Use the same measurements in the controls, preview and printed pages. */
export function pageLayout(options: PrintOptions) {
  const size = PAPERS[options.paper];
  const [across, along] = options.landscape ? [size.height, size.width] : [size.width, size.height];
  // Rounded down: a page a hair longer than the paper is followed by an empty one.
  const paper = { width: Math.floor(across * INCH), height: Math.floor(along * INCH) };
  const margin = (side: MarginSide) =>
    options.margins === "custom"
      ? (readMargin(options.customMargins[side]) / 25.4) * INCH
      : MARGINS[options.margins].size * INCH;
  const top = Math.max(margin("top"), options.workbookName || options.sheetName ? LINE : 0);
  const bottom = Math.max(margin("bottom"), options.date || options.pageNumbers ? LINE : 0);
  const left = margin("left");
  const right = margin("right");
  const body = {
    left,
    top,
    width: paper.width - left - right,
    height: paper.height - top - bottom,
  };
  // Validate the physical measurements before rounding paper to CSS pixels.
  // Leave room for floating-point error when exactly 25.4 mm remains.
  const tooNarrow = across * INCH - left - right < INCH - 1e-9;
  const tooShort = along * INCH - top - bottom < INCH - 1e-9;
  const marginError =
    !Number.isFinite(body.width) || !Number.isFinite(body.height)
      ? "Enter a number of millimetres, 0 or more, for each margin."
      : tooNarrow && tooShort
        ? "Reduce the margins to leave at least 25.4 mm each way for cells."
        : tooNarrow
          ? "Reduce the left and right margins to leave at least 25.4 mm for cells."
          : tooShort
            ? "Reduce the top and bottom margins to leave at least 25.4 mm for cells."
            : "";
  return { paper, body, marginError, tooNarrow, tooShort };
}

export function planPages(sheets: readonly SheetToPrint[], options: PrintOptions): PrintPlan {
  const layout = pageLayout(options);
  if (layout.marginError) return { ...layout, pages: [], tooBigToRepeat: false };
  const { body } = layout;
  const pages: PrintPage[] = [];
  let tooBigToRepeat = false;
  for (const { sheet, area } of sheets) {
    if (!area) continue;
    const width =
      (sheet.columns[area.endColumn] as number) - startOf(sheet.columns, area.startColumn);
    const height = (sheet.rows[area.endRow] as number) - startOf(sheet.rows, area.startRow);
    if (width <= 0 || height <= 0) continue;
    const across = body.width / width;
    const scale =
      options.scale === "custom"
        ? options.percent / 100
        : options.scale === "width"
          ? Math.max(SMALLEST, Math.min(1, across))
          : options.scale === "page"
            ? Math.max(SMALLEST, Math.min(1, across, body.height / height))
            : 1;
    const frozen = options.repeatFrozen
      ? { rows: sheet.frozenRows, columns: sheet.frozenColumns }
      : {};
    const rows = split(sheet.rows, area.startRow, area.endRow, body.height / scale, frozen.rows);
    const columns = split(
      sheet.columns,
      area.startColumn,
      area.endColumn,
      body.width / scale,
      frozen.columns,
    );
    tooBigToRepeat ||= rows.tooBig || columns.tooBig;
    const printed = { sheet, area, scale };
    // Down the sheet first, then across.
    for (const right of columns.pages)
      for (const down of rows.pages) pages.push({ sheet: printed, rows: down, columns: right });
  }
  return { ...layout, pages, tooBigToRepeat };
}
