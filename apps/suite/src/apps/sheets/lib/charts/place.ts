// AUTHORED-BY Claude Opus 5.6
/** Where charts lie on the sheet and on the screen. No DOM and no engine. */
import type { GridLayout } from "../contract";
import type { Snapshot } from "../model/snapshot";
import { chartSource } from "./range";
import { type ChartPlace, type ChartSpec, MAX_SIZE, MIN_HEIGHT, MIN_WIDTH } from "./spec";

/** In sheet pixels: pixels at 100% zoom from the corner of A1. */
export interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}
const DEFAULT = { width: 480, height: 300 };
/** Between a chart and what it is put beside. */
const GAP = 24;

const start = (ends: ArrayLike<number>, index: number) =>
  ends[Math.min(index, ends.length) - 1] ?? 0;
/** The row or column that `at` falls in, which passes over hidden ones. */
export function indexAt(ends: ArrayLike<number>, at: number): number {
  let low = 0;
  let high = Math.max(0, ends.length - 1);
  while (low < high) {
    const middle = (low + high) >> 1;
    if ((ends[middle] as number) > at) high = middle;
    else low = middle + 1;
  }
  return low;
}

/** A range of cells; its ends are included. */
export function cellsRect(
  range: { startRow: number; endRow: number; startColumn: number; endColumn: number },
  { rows, columns }: Pick<GridLayout, "rows" | "columns">,
): Rect {
  const left = start(columns, range.startColumn);
  const top = start(rows, range.startRow);
  return {
    left,
    top,
    width: start(columns, range.endColumn + 1) - left,
    height: start(rows, range.endRow + 1) - top,
  };
}

export function rectOf(
  place: ChartPlace,
  { rows, columns }: Pick<GridLayout, "rows" | "columns">,
): Rect {
  return {
    left: start(columns, place.column) + place.dx,
    top: start(rows, place.row) + place.dy,
    width: place.width,
    height: place.height,
  };
}

/** Holds a rectangle on the sheet and to a size that can be read. */
export function placeAt(rect: Rect, { rows, columns }: GridLayout): ChartPlace {
  const width = Math.round(Math.min(MAX_SIZE, Math.max(MIN_WIDTH, rect.width)));
  const height = Math.round(Math.min(MAX_SIZE, Math.max(MIN_HEIGHT, rect.height)));
  const hold = (at: number, size: number, ends: ArrayLike<number>) =>
    Math.round(Math.max(0, Math.min(at, start(ends, ends.length) - size)));
  const left = hold(rect.left, width, columns);
  const top = hold(rect.top, height, rows);
  const column = indexAt(columns, left);
  const row = indexAt(rows, top);
  return {
    row,
    column,
    dx: left - start(columns, column),
    dy: top - start(rows, row),
    width,
    height,
  };
}

export interface OnScreen {
  left: number;
  top: number;
  /** How much of each side is under the headings or frozen cells, in sheet pixels. */
  hidden: { left: number; top: number };
}
/**
 * Where to draw a rectangle now, in pixels from the host's corner. A chart that lies wholly in the
 * frozen cells stays with them. Any other scrolls, under the frozen cells unless it starts there.
 */
export function onScreen(rect: Rect, { cells, frozen, scroll, scale }: GridLayout): OnScreen {
  const along = (side: "left" | "top", size: "width" | "height") => {
    const edge = frozen[side] + frozen[size];
    const inside = rect[side] >= frozen[side] && rect[side] + rect[size] <= edge;
    const at = (rect[side] - (inside ? frozen[side] : scroll[side])) * scale;
    const from = rect[side] >= edge ? frozen[size] * scale : 0;
    return { at: cells[side] + at, hidden: Math.max(0, (from - at) / scale) };
  };
  const x = along("left", "width");
  const y = along("top", "height");
  return { left: x.at, top: y.at, hidden: { left: x.hidden, top: y.hidden } };
}

const overlap = (a: Rect, b: Rect) =>
  a.left < b.left + b.width &&
  b.left < a.left + a.width &&
  a.top < b.top + b.height &&
  b.top < a.top + a.height;

/**
 * A place for a chart that has none: beside its cells, or below them where the screen is narrow,
 * and clear of other cells and charts where it can be.
 */
export function freePlace(
  spec: Pick<ChartSpec, "sheetId" | "range">,
  snapshot: Snapshot,
  layout: GridLayout,
  taken: readonly Rect[],
): ChartPlace {
  const { rows, columns } = layout;
  const room = layout.cells.width / layout.scale;
  const width = Math.max(MIN_WIDTH, Math.min(DEFAULT.width, room - GAP));
  const height = Math.max(MIN_HEIGHT, (width * DEFAULT.height) / DEFAULT.width);
  const used: { row: number; column: number }[] = [];
  const sheets = snapshot.sheets as Record<string, Snapshot> | undefined;
  const cells = (sheets?.[spec.sheetId]?.cellData ?? {}) as Record<
    string,
    Record<string, { v?: unknown; f?: unknown; p?: unknown } | null> | null
  >;
  for (const [row, line] of Object.entries(cells))
    for (const [column, cell] of Object.entries(line ?? {}))
      if (cell && ((cell.v ?? "") !== "" || cell.f || cell.p))
        used.push({ row: Number(row), column: Number(column) });
  let source = { startRow: 0, endRow: 0, startColumn: 0, endColumn: 0 };
  try {
    source = chartSource(snapshot, spec.sheetId, spec.range).range;
  } catch {
    // Its cells are gone, and the chart says so wherever it is.
  }
  const top = start(rows, source.startRow);
  const left = start(columns, source.startColumn);
  const beside = { left: start(columns, source.endColumn + 1) + GAP, top, width, height };
  const below = { left, top: start(rows, source.endRow + 1) + GAP, width, height };
  const lastColumn = used.reduce((last, cell) => Math.max(last, cell.column), 0);
  const lastRow = used.reduce((last, cell) => Math.max(last, cell.row), 0);
  const narrow = room < DEFAULT.width + GAP;
  const options = [
    ...(narrow ? [below, beside] : [beside, below]),
    { left: start(columns, lastColumn + 1) + GAP, top, width, height },
  ];
  const under = { left, top: start(rows, lastRow + 1) + GAP, width, height };
  // Below everything, one chart under the next, there is always room.
  for (const _ of taken) {
    options.push({ ...under });
    under.top += height + GAP;
  }
  const clear = (rect: Rect) => {
    const place = placeAt(rect, layout);
    const box = rectOf(place, layout);
    if (taken.some((other) => overlap(box, other))) return false;
    const endRow = indexAt(rows, box.top + box.height - 1);
    const endColumn = indexAt(columns, box.left + box.width - 1);
    return !used.some(
      ({ row, column }) =>
        row >= place.row && row <= endRow && column >= place.column && column <= endColumn,
    );
  };
  return placeAt(options.find(clear) ?? under, layout);
}
