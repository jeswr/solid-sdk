// AUTHORED-BY Codex GPT-6.1-Sol
import { z } from "zod";
import type { Snapshot } from "../model/snapshot";
import { chartSheet, chartSource, parseChartRange } from "./range";

export const MIN_WIDTH = 160;
export const MIN_HEIGHT = 120;
export const MAX_SIZE = 4000;
/** As many charts as one spreadsheet holds. */
export const MAX_CHARTS = 100;
export const chartTypes = ["column", "bar", "line", "pie", "scatter"] as const;
/**
 * Where a chart lies on its sheet: the cell under its top left corner and how far into that cell,
 * then its size, in the sheet's own pixels at 100% zoom. Rows and columns count from 0.
 */
export const chartPlaceSchema = z.object({
  row: z.number().int().min(0),
  column: z.number().int().min(0),
  dx: z.number().min(0),
  dy: z.number().min(0),
  width: z.number().min(MIN_WIDTH).max(MAX_SIZE),
  height: z.number().min(MIN_HEIGHT).max(MAX_SIZE),
});
export type ChartPlace = z.infer<typeof chartPlaceSchema>;
export const chartSpecSchema = z.object({
  id: z.string().min(1).max(100),
  sheetId: z.string().min(1).max(100),
  type: z.enum(chartTypes),
  range: z
    .string()
    .max(200)
    .refine((value) => {
      try {
        parseChartRange(value);
        return true;
      } catch {
        return false;
      }
    }, "Enter a rectangular A1 range")
    .nullable(),
  title: z.string().max(200),
  legend: z.boolean(),
  series: z.enum(["columns", "rows"]),
  /** Columns or bars on top of one another instead of side by side. */
  stacked: z.literal(true).exactOptional(),
  /** Absent until somebody puts the chart somewhere. */
  place: chartPlaceSchema.exactOptional(),
});
export type ChartSpec = z.infer<typeof chartSpecSchema>;
export const chartCollectionSchema = z.object({
  version: z.literal(1),
  entries: z.array(z.unknown()).max(MAX_CHARTS),
});

/** Validate independently so one bad chart cannot hide the workbook or its other charts. */
export function readCharts(
  snapshot: Snapshot,
  validateSource = false,
): { charts: ChartSpec[]; issues: string[] } {
  if (snapshot.charts === undefined) return { charts: [], issues: [] };
  const collection = chartCollectionSchema.safeParse(snapshot.charts);
  if (!collection.success)
    return { charts: [], issues: ["Ignored an invalid or unsupported chart collection"] };
  const charts: ChartSpec[] = [];
  const issues: string[] = [];
  for (const [index, entry] of collection.data.entries.entries()) {
    let parsed = chartSpecSchema.safeParse(entry);
    // A chart with a damaged place is put somewhere else, never hidden.
    if (!parsed.success)
      parsed = chartSpecSchema.omit({ place: true }).safeParse(entry) as typeof parsed;
    try {
      if (!parsed.success || charts.some((chart) => chart.id === parsed.data.id)) throw new Error();
      if (validateSource) {
        if (parsed.data.range === null) chartSheet(snapshot, parsed.data.sheetId);
        else
          parsed.data.range = chartSource(
            snapshot,
            parsed.data.sheetId,
            parsed.data.range,
          ).range.a1;
      }
      charts.push(parsed.data);
    } catch {
      issues.push(`Ignored invalid chart entry ${index + 1}`);
    }
  }
  return { charts, issues };
}

export function withCharts(
  snapshot: Snapshot,
  charts: ChartSpec[],
): Snapshot & { charts: { version: 1; entries: ChartSpec[] } } {
  return { ...snapshot, charts: { version: 1, entries: charts } };
}

export function validateChartSnapshot(snapshot: Snapshot): Snapshot {
  const { charts, issues } = readCharts(snapshot, true);
  for (const issue of issues) console.warn(`Sheets: ${issue}`);
  return withCharts(snapshot, charts);
}
