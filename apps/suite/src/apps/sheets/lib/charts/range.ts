// AUTHORED-BY Codex GPT-6.1-Sol
import type { Snapshot } from "../model/snapshot";
import { shiftReference } from "../refs/edits";
import type { StructuralEdit } from "../refs/model";
import { formatA1, parseA1 } from "../refs/notation";
import type { ChartPlace, ChartSpec } from "./spec";

/** Rectangular chart references, independent of the rendering budget. */
export function parseChartRange(text: string) {
  const ref = parseA1(text.trim());
  if (!ref.rows || !ref.columns || ref.rows.reversed || ref.columns.reversed)
    throw new Error("Use a cell range such as A1:C10");
  const startRow = ref.rows.start.index - 1;
  const endRow = ref.rows.end.index - 1;
  const startColumn = ref.columns.start.index - 1;
  const endColumn = ref.columns.end.index - 1;
  return {
    startRow,
    endRow,
    startColumn,
    endColumn,
    sheet: ref.sheet,
    a1: formatA1({ rows: ref.rows, columns: ref.columns }),
  };
}

export function chartSheet(snapshot: Snapshot, sheetId: string) {
  const sheets = snapshot.sheets as Record<string, Snapshot> | undefined;
  const sheet = sheets && Object.hasOwn(sheets, sheetId) ? sheets[sheetId] : undefined;
  if (!sheet) throw new Error("Choose an existing sheet");
  return sheet;
}

export function chartSource(snapshot: Snapshot, sheetId: string, text: string | null) {
  const sheet = chartSheet(snapshot, sheetId);
  if (text === null) throw new Error("Data range deleted. Edit or delete this chart.");
  const range = parseChartRange(text);
  if (range.sheet !== undefined && range.sheet !== sheet.name)
    throw new Error("The range must refer to this chart's sheet");
  if (range.endRow >= Number(sheet.rowCount) || range.endColumn >= Number(sheet.columnCount))
    throw new Error("The range extends beyond this sheet");
  return { range, sheet };
}

const DAY = 86_400_000;
/** A day number as a chart's label. Charts took the 46,054 behind a date for an amount. */
function dateText(value: unknown, pattern: string | undefined): string | undefined {
  if (typeof value !== "number" || !pattern) return undefined;
  const bare = pattern.replace(/"[^"]*"|\[[^\]]*\]|\\./g, "");
  if (!/[dy]/i.test(bare)) return undefined;
  const at = new Date(Math.round((value - 25_569) * DAY));
  if (Number.isNaN(at.getTime())) return undefined;
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "UTC",
    ...(/d/i.test(bare) && { day: "numeric" }),
    ...(/m/i.test(bare) && { month: "short" }),
    ...(/y/i.test(bare) && { year: "numeric" }),
  }).format(at);
}

/** Read cached formula results (v); dates are read as their text unless `dates` is "number"; blanks and unsupported cell values remain empty. */
export function chartValues(
  snapshot: Snapshot,
  sheetId: string,
  text: string | null,
  dates: "text" | "number" = "text",
): unknown[][] {
  const { range, sheet } = chartSource(snapshot, sheetId, text);
  if ((range.endRow - range.startRow + 1) * (range.endColumn - range.startColumn + 1) > 10_000)
    throw new Error("Range too large to chart. Select at most 10,000 cells.");
  type Cells = Record<string, Record<string, { v?: unknown; s?: unknown }>> | undefined;
  const cells = sheet.cellData as Cells;
  // Results that a formula wrote beside its own cell (`SheetEngine.peek`).
  const beside = (snapshot.spilled as { cells?: Record<string, Cells> } | undefined)?.cells?.[
    sheetId
  ];
  const styles = snapshot.styles as Record<string, Style | null> | undefined;
  type Style = { n?: { pattern?: string } | null };
  const pattern = (style: unknown) =>
    (typeof style === "string" ? styles?.[style] : (style as Style | undefined))?.n?.pattern;
  return Array.from({ length: range.endRow - range.startRow + 1 }, (_, row) =>
    Array.from({ length: range.endColumn - range.startColumn + 1 }, (_, column) => {
      const cell = cells?.[range.startRow + row]?.[range.startColumn + column];
      const value = cell?.v ?? beside?.[range.startRow + row]?.[range.startColumn + column]?.v;
      return (dates === "text" && dateText(value, pattern(cell?.s))) || (value ?? null);
    }),
  );
}

/** The cells a chart draws. A scatter chart measures along both its axes, dates too. */
export const specValues = (snapshot: Snapshot, spec: ChartSpec) =>
  chartValues(snapshot, spec.sheetId, spec.range, spec.type === "scatter" ? "number" : "text");

/** A chart stays beside the cells it lies on. Moving rows or columns about leaves it where it is. */
export function shiftPlace(
  place: ChartPlace,
  { axis, kind, index, count }: Omit<StructuralEdit, "sheet">,
): ChartPlace {
  const first = index - 1;
  const at = place[axis];
  if (kind === "reorder" || at < first) return place;
  if (kind === "insert") return { ...place, [axis]: at + count };
  if (at >= first + count) return { ...place, [axis]: at - count };
  // Its own cell went: the corner moves to the cell that took its place.
  return { ...place, [axis]: first, [axis === "row" ? "dy" : "dx"]: 0 };
}

/** Follow structural edits by sheet ID; null retains a fully deleted source for undo. */
export function shiftChartRanges(
  charts: ChartSpec[],
  sheetId: string,
  edit: Omit<StructuralEdit, "sheet">,
): ChartSpec[] {
  return charts.map((spec) => {
    if (spec.sheetId !== sheetId) return spec;
    const chart = spec.place ? { ...spec, place: shiftPlace(spec.place, edit) } : spec;
    if (chart.range === null) return chart;
    const { rows, columns } = parseA1(chart.range);
    // Identity was resolved above. Reference helpers use a local context, never an ID as a name.
    const shifted = shiftReference({ rows, columns }, { ...edit, sheet: "source" }, "source");
    return { ...chart, range: shifted === null ? null : formatA1(shifted) };
  });
}
