// AUTHORED-BY Claude Opus 5.6
/**
 * What goes where on a page: lines, fills and texts, in sheet pixels from the corner of the
 * page's cells. Nothing here draws, and nothing here reads the canvas.
 */
import type { IBorderData } from "@univerjs/core";
import { cellsRect, type Rect, rectOf } from "../charts/place";
import type { ChartPlace } from "../charts/spec";
import {
  colourOf,
  fitNumber,
  INK,
  type Measure,
  type PrintCell,
  printCell,
  type Run,
} from "./cell";
import { type Band, type PrintPage, sizeOf } from "./pages";
import type { CellRange, ShownSheet } from "./source";

export interface Fill extends Rect {
  colour: string;
}
export interface Line {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  width: number;
  colour: string;
  dash?: string;
}
export interface Bar extends Fill {
  /** Fades out towards the end that the value reaches. */
  fades?: "left" | "right";
}
export interface Content {
  key: string;
  cell: PrintCell;
  /** What may be seen, and the cell itself, which can lie partly outside it. */
  clip: Rect;
  box: Rect;
  /** How big a turned text is before it is turned. */
  turned?: { width: number; height: number };
}
export interface PlacedChart<T> {
  chart: T;
  rect: Rect;
}
export interface Painted<T> {
  size: { width: number; height: number };
  /** One path for all gridlines. */
  grid: string;
  fills: Fill[];
  lines: Line[];
  bars: Bar[];
  contents: Content[];
  charts: { chart: T; clip: Rect; box: Rect }[];
}

/** Room at each side of a list's value, and of the icon of a conditional format. */
export const CHIP = { side: 6, inside: 4 };
export const ICON = { size: 15, gap: 2 };
const BAR_GAP = 2;

const DOTS = "1 1";
const DASHES = "3 3";
/** The engine's border styles, by number: how wide and with which dashes. */
const BORDERS: Record<number, { width: number; dash?: string; double?: boolean }> = {
  1: { width: 1 },
  2: { width: 1, dash: DOTS },
  3: { width: 1, dash: "2 2" },
  4: { width: 1, dash: DASHES },
  5: { width: 1, dash: "2 5 2" },
  6: { width: 1, dash: "2 2 5 2 2" },
  7: { width: 1, double: true },
  8: { width: 2 },
  9: { width: 2, dash: DASHES },
  10: { width: 2, dash: "2 5 2" },
  11: { width: 2, dash: "2 2 5 2 2" },
  12: { width: 1, dash: "2 5 2" },
  13: { width: 3 },
};

export const crop = (a: Rect, b: Rect): Rect | undefined => {
  const left = Math.max(a.left, b.left);
  const top = Math.max(a.top, b.top);
  const width = Math.min(a.left + a.width, b.left + b.width) - left;
  const height = Math.min(a.top + a.height, b.top + b.height) - top;
  return width > 0.01 && height > 0.01 ? { left, top, width, height } : undefined;
};

const key = (row: number, column: number) => `${row},${column}`;

/** Remembers each cell, since a page asks for its neighbours' many times. */
export function cellReader(sheet: ShownSheet, measure: Measure) {
  const seen = new Map<string, PrintCell | undefined>();
  const merges = new Map<string, CellRange>();
  for (const merge of sheet.merges) merges.set(key(merge.startRow, merge.startColumn), merge);
  return (row: number, column: number): PrintCell | undefined => {
    const id = key(row, column);
    if (seen.has(id)) return seen.get(id);
    const shown = sheet.cell(row, column);
    let cell = shown && printCell(shown);
    const [run] = cell?.runs ?? [];
    if (shown && cell && run && !shown.data.p) {
      const { width } = cellsRect(
        merges.get(id) ?? { startRow: row, endRow: row, startColumn: column, endColumn: column },
        sheet,
      );
      const room = width - cell.padding.l - cell.padding.r - (cell.icon ? ICON.size + ICON.gap : 0);
      if (shown.style.stf === 1) {
        // Shrink to fit.
        const wide = measure(run.text, run.look).width;
        if (wide > room && room > 0) {
          const look = { ...run.look, size: Math.max(1, (run.look.size * room) / wide) };
          cell = { ...cell, look, runs: [{ ...run, look }] };
        }
      } else if (shown.data.t !== 3 && cell.value) {
        const text = fitNumber(shown, run.look, room, measure);
        cell = { ...cell, text, runs: [{ ...run, text }] };
      }
    }
    seen.set(id, cell);
    return cell;
  };
}
export type ReadCell = ReturnType<typeof cellReader>;

/**
 * How far a text runs over the empty cells beside it. The columns it covers, its own included.
 * `within` are the columns that are printed.
 */
export function overflow(
  read: ReadCell,
  sheet: ShownSheet,
  merged: (row: number, column: number) => CellRange | undefined,
  row: number,
  column: number,
  within: { from: number; to: number },
  measure: Measure,
): { from: number; to: number } {
  const own = { from: column, to: column };
  const cell = read(row, column);
  if (
    !cell?.runs.length ||
    cell.value ||
    cell.wrap !== "overflow" ||
    cell.align === "justify" ||
    cell.chip ||
    cell.icon ||
    cell.checkbox !== undefined ||
    cell.stacked ||
    merged(row, column)
  )
    return own;
  const width = (index: number) => sizeOf(sheet.columns, index);
  const long = Math.max(
    ...cell.text.split("\n").map((line) => {
      // One look for the whole line is near enough where a word or two differs.
      const size = measure(line, (cell.runs[0] as Run).look);
      if (!cell.angle) return size.width;
      const turn = (Math.abs(cell.angle) * Math.PI) / 180;
      return size.width * Math.cos(turn) + size.height * Math.sin(turn);
    }),
  );
  const extra = long + cell.padding.l + cell.padding.r - width(column);
  if (extra <= 0) return own;
  const reach = (step: 1 | -1, needed: number) => {
    let at = column;
    for (let left = needed; left > 0; left -= width(at)) {
      const next = at + step;
      if (next < within.from || next > within.to) break;
      if (read(row, next)?.blocks || merged(row, next)) break;
      at = next;
    }
    return at;
  };
  if (cell.align === "right") return { from: reach(-1, extra), to: column };
  if (cell.align === "center") return { from: reach(-1, extra / 2), to: reach(1, extra / 2) };
  return { from: column, to: reach(1, extra) };
}

/** Turned text keeps to the height of its cell where it wraps, and is on one line otherwise. */
function textSize(cell: PrintCell, box: Rect, measure: Measure) {
  const lines = cell.text.split("\n").map((line) => measure(line, cell.runs[0]?.look ?? cell.look));
  const most = cell.wrap === "wrap" ? box.height : Number.POSITIVE_INFINITY;
  return {
    width: Math.min(most, Math.max(...lines.map(({ width }) => width))),
    height: lines.reduce(
      (sum, { width, height }) => sum + height * Math.max(1, Math.ceil(width / most)),
      0,
    ),
  };
}

/** Joins fills of one colour that touch, or thin white lines show between them in a PDF. */
function joined(fills: Fill[]): Fill[] {
  const rows: Fill[] = [];
  for (const fill of fills) {
    const last = rows.at(-1);
    if (
      last?.colour === fill.colour &&
      last.top === fill.top &&
      last.height === fill.height &&
      Math.abs(last.left + last.width - fill.left) < 0.01
    )
      last.width += fill.width;
    else rows.push({ ...fill });
  }
  const done: Fill[] = [];
  const open = new Map<string, Fill>();
  for (const fill of rows) {
    const same = `${fill.left} ${fill.width} ${fill.colour}`;
    const above = open.get(same);
    if (above && Math.abs(above.top + above.height - fill.top) < 0.01) above.height += fill.height;
    else {
      done.push(fill);
      open.set(same, fill);
    }
  }
  return done;
}

const round = (value: number) => Math.round(value * 100) / 100;

function borderLines(
  border: IBorderData[keyof IBorderData],
  [x1, y1, x2, y2]: [number, number, number, number],
  lines: Line[],
) {
  const style = border && BORDERS[border.s];
  if (!border || !style) return;
  const { width, dash, double } = style;
  const colour = colourOf(border.cl) ?? INK;
  const add = (by: number) => {
    const [dx, dy] = y1 === y2 ? [0, by] : [by, 0];
    lines.push({
      x1: round(x1 + dx),
      y1: round(y1 + dy),
      x2: round(x2 + dx),
      y2: round(y2 + dy),
      width,
      colour,
      ...(dash && { dash }),
    });
  };
  if (double) {
    add(-1);
    add(1);
  } else add(0);
}

export function paintPage<T extends { place: ChartPlace }>(
  page: PrintPage,
  read: ReadCell,
  measure: Measure,
  charts: readonly T[] = [],
  gridlines = true,
): Painted<T> {
  const { sheet, area } = page.sheet;
  const end = (bands: Band[]) => Math.max(...bands.map(({ at, size }) => at + size));
  const painted: Painted<T> = {
    size: { width: end(page.columns), height: end(page.rows) },
    grid: "",
    fills: [],
    lines: [],
    bars: [],
    contents: [],
    charts: [],
  };
  for (const [down, rows] of page.rows.entries())
    for (const [across, columns] of page.columns.entries())
      paintPart(`${down}${across}`, rows, columns);
  return painted;

  /** One block of cells that lie together on the page as they do on the sheet. */
  function paintPart(name: string, rows: Band, columns: Band) {
    const pane = { left: columns.at, top: rows.at, width: columns.size, height: rows.size };
    const right = pane.left + pane.width;
    const bottom = pane.top + pane.height;
    const onPage = (rect: Rect): Rect => ({
      ...rect,
      left: rect.left - columns.start + columns.at,
      top: rect.top - rows.start + rows.at,
    });
    const place = (range: CellRange) => onPage(cellsRect(range, sheet));
    const merges = new Map<string, CellRange>();
    // One more on each side, whose borders lie on the edge of this block.
    for (const merge of sheet.merges)
      for (
        let row = Math.max(merge.startRow, rows.from - 1);
        row <= Math.min(merge.endRow, rows.to + 1);
        row++
      )
        for (
          let column = Math.max(merge.startColumn, area.startColumn);
          column <= Math.min(merge.endColumn, area.endColumn);
          column++
        )
          merges.set(key(row, column), merge);
    const merged = (row: number, column: number) => merges.get(key(row, column));
    const shown = (ends: ArrayLike<number>, { from, to }: Band) => {
      const list: number[] = [];
      for (let index = from; index <= to; index++) if (sizeOf(ends, index) > 0) list.push(index);
      return list;
    };
    const rowList = shown(sheet.rows, rows);
    const columnList = shown(sheet.columns, columns);
    const fills: Fill[] = [];
    /** Cells whose right or bottom edge a text or a merged cell runs over. */
    const openRight = new Set<string>();
    const openBottom = new Set<string>();
    const done = new Set<CellRange>();
    const within = { from: area.startColumn, to: area.endColumn };

    const content = (row: number, column: number, box: Rect, clip: Rect | undefined) => {
      const cell = read(row, column);
      if (!cell || !clip) return;
      const hasBox = cell.checkbox !== undefined || cell.icon;
      if (!cell.runs.length && !cell.pictures.length && !hasBox) return;
      const turned = cell.angle ? textSize(cell, box, measure) : undefined;
      painted.contents.push({
        key: `${name}:${row},${column}`,
        cell,
        clip,
        box,
        ...(turned && { turned }),
      });
    };
    const bar = (cell: PrintCell, box: Rect) => {
      if (!cell.bar) return;
      const { color, value, startPoint, isGradient } = cell.bar;
      const room = box.width - 2 * BAR_GAP;
      const zero = box.left + BAR_GAP + (room * startPoint) / 100;
      const share = value > 0 ? 1 - startPoint / 100 : startPoint / 100;
      const width = Math.max(1, (room * share * Math.abs(value)) / 100);
      const rect = crop(
        {
          left: value > 0 ? zero : zero - width,
          top: box.top + BAR_GAP,
          width,
          height: box.height - 2 * BAR_GAP,
        },
        pane,
      );
      if (rect)
        painted.bars.push({
          ...rect,
          colour: color,
          ...(isGradient && { fades: value > 0 ? ("right" as const) : ("left" as const) }),
        });
    };

    for (const row of rowList) {
      for (const column of columnList) {
        const merge = merged(row, column);
        if (merge) {
          if (column < merge.endColumn) openRight.add(key(row, column));
          if (row < merge.endRow) openBottom.add(key(row, column));
          if (done.has(merge)) continue;
          done.add(merge);
        }
        const [top, left] = merge ? [merge.startRow, merge.startColumn] : [row, column];
        const box = place(
          merge ?? { startRow: row, endRow: row, startColumn: column, endColumn: column },
        );
        const clip = crop(box, pane);
        const cell = read(top, left);
        if (!cell || !clip) continue;
        if (cell.fill) fills.push({ ...clip, colour: cell.fill });
        bar(cell, box);
        if (merge) content(top, left, box, clip);
      }
      // Texts, which can come from cells beside this block.
      const texts = columnList.filter((column) => !merged(row, column));
      const outside = (from: number, step: 1 | -1) => {
        for (let column = from; column >= within.from && column <= within.to; column += step) {
          if (merged(row, column)) return;
          if (read(row, column)?.blocks) {
            if (sizeOf(sheet.columns, column) > 0) texts.push(column);
            return;
          }
        }
      };
      outside(columns.from - 1, -1);
      outside(columns.to + 1, 1);
      for (const column of texts) {
        const reach = overflow(read, sheet, merged, row, column, within, measure);
        for (let over = reach.from; over < reach.to; over++) openRight.add(key(row, over));
        const line = { startRow: row, endRow: row };
        content(
          row,
          column,
          place({ ...line, startColumn: column, endColumn: column }),
          crop(place({ ...line, startColumn: reach.from, endColumn: reach.to }), pane),
        );
      }
    }
    painted.fills.push(...joined(fills));

    // Borders, with those that the cells around this block have on its edge.
    const nextTo = (list: number[], ends: ArrayLike<number>, band: Band) => {
      const from = (at: number, step: 1 | -1) => {
        let index = at;
        while (index >= 0 && index < ends.length && sizeOf(ends, index) <= 0) index += step;
        return index >= 0 && index < ends.length ? [index] : [];
      };
      return [...from(band.from - 1, -1), ...list, ...from(band.to + 1, 1)];
    };
    const inside = (value: number, low: number, high: number) =>
      value >= low - 0.01 && value <= high + 0.01;
    const drawBorders = (row: number, column: number) => {
      const borders = read(row, column)?.borders;
      if (!borders) return;
      const merge = merged(row, column);
      const { left, top, width, height } = place({
        startRow: row,
        endRow: row,
        startColumn: column,
        endColumn: column,
      });
      const [x1, x2] = [Math.max(left, pane.left), Math.min(left + width, right)];
      const [y1, y2] = [Math.max(top, pane.top), Math.min(top + height, bottom)];
      const { lines } = painted;
      if (x2 > x1) {
        if (inside(top, pane.top, bottom) && (!merge || row === merge.startRow))
          borderLines(borders.t, [x1, top, x2, top], lines);
        if (inside(top + height, pane.top, bottom) && (!merge || row === merge.endRow))
          borderLines(borders.b, [x1, top + height, x2, top + height], lines);
      }
      if (y2 > y1) {
        if (inside(left, pane.left, right) && (!merge || column === merge.startColumn))
          borderLines(borders.l, [left, y1, left, y2], lines);
        if (inside(left + width, pane.left, right) && (!merge || column === merge.endColumn))
          borderLines(borders.r, [left + width, y1, left + width, y2], lines);
      }
      if (x2 > x1 && y2 > y1 && !merge) {
        borderLines(borders.tl_br, [x1, y1, x2, y2], lines);
        borderLines(borders.bl_tr, [x1, y2, x2, y1], lines);
      }
    };
    for (const row of nextTo(rowList, sheet.rows, rows))
      for (const column of nextTo(columnList, sheet.columns, columns)) drawBorders(row, column);

    if (gridlines) {
      const edge = (ends: ArrayLike<number>, index: number, band: Band) =>
        round(Math.min((ends[index] as number) - band.start + band.at, band.at + band.size));
      let path = `M${round(pane.left)} ${round(bottom)}V${round(pane.top)}H${round(right)}`;
      // Each line goes on for as long as nothing runs over it.
      const run = (
        list: number[],
        open: (index: number) => boolean,
        from: number,
        to: (index: number) => number,
        draw: (start: number, stop: number) => string,
      ) => {
        let start: number | undefined;
        let stop = from;
        for (const index of list) {
          if (open(index)) {
            if (start !== undefined) path += draw(start, stop);
            start = undefined;
          } else start ??= stop;
          stop = to(index);
        }
        if (start !== undefined) path += draw(start, stop);
      };
      for (const row of rowList) {
        const y = edge(sheet.rows, row, rows);
        run(
          columnList,
          (column) => openBottom.has(key(row, column)),
          round(pane.left),
          (column) => edge(sheet.columns, column, columns),
          (start, stop) => `M${start} ${y}H${stop}`,
        );
      }
      for (const column of columnList) {
        const x = edge(sheet.columns, column, columns);
        run(
          rowList,
          (row) => openRight.has(key(row, column)),
          round(pane.top),
          (row) => edge(sheet.rows, row, rows),
          (start, stop) => `M${x} ${start}V${stop}`,
        );
      }
      painted.grid += path;
    }

    for (const chart of charts) {
      const rect = rectOf(chart.place, sheet);
      const wholly =
        (!rows.repeated || rect.top + rect.height <= rows.start + rows.size) &&
        (!columns.repeated || rect.left + rect.width <= columns.start + columns.size);
      // Only a chart that lies in the frozen cells is repeated with them.
      if (!wholly) continue;
      const box = onPage(rect);
      const clip = crop(box, pane);
      if (clip) painted.charts.push({ chart, clip, box });
    }
  }
}
