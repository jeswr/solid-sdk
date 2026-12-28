// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex GPT-6.1-Sol
import { z } from "zod";
import type { JsonValue, Snapshot } from "../model/snapshot";
import { chartSheet, chartSource, parseChartRange } from "./range";

export const MIN_WIDTH = 160;
export const MIN_HEIGHT = 120;
export const MAX_SIZE = 4000;
/** As many charts as one spreadsheet holds. */
export const MAX_CHARTS = 100;
export const chartTypes = ["column", "bar", "line", "area", "combo", "pie", "scatter"] as const;
type ChartType = (typeof chartTypes)[number];
/** A kind of chart, as people read it. */
export const chartTypeName = (type: ChartType): string =>
  type === "combo" ? "Column and line" : type.charAt(0).toUpperCase() + type.slice(1);
export const canStack = (type: ChartType) => type === "column" || type === "bar" || type === "area";
export const canTrend = (type: ChartType) => type === "line" || type === "scatter";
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
  /** Columns, bars or areas on top of one another. */
  stacked: z.literal(true).exactOptional(),
  /** A straight line through the points of each series of a line or scatter chart. */
  trend: z.literal(true).exactOptional(),
  /** Absent until somebody puts the chart somewhere. */
  place: chartPlaceSchema.exactOptional(),
});
export type ChartSpec = z.infer<typeof chartSpecSchema>;
const drawable = chartSpecSchema.strict().extend({
  place: chartPlaceSchema.strict().exactOptional(),
});
export const chartCollectionSchema = z.object({
  version: z.literal(1),
  entries: z.array(z.unknown()).max(MAX_CHARTS),
});

function readSpec(entry: unknown) {
  let parsed = chartSpecSchema.safeParse(entry);
  // A chart with a damaged place is put somewhere else, never hidden.
  for (const without of [{ trend: true }, { place: true }, { place: true, trend: true }] as const)
    if (!parsed.success) parsed = chartSpecSchema.omit(without).safeParse(entry) as typeof parsed;
  return parsed;
}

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
    const parsed = readSpec(entry);
    try {
      if (!parsed.success || charts.some((chart) => chart.id === parsed.data.id)) throw new Error();
      if (validateSource && drawable.safeParse(entry).success) {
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

const envelope = z.object({
  version: z.number().int().positive(),
  entries: z.unknown().optional(),
});
function unsupported(value: unknown) {
  const version = envelope.safeParse(value);
  if (!version.success) return false;
  const { entries } = version.data;
  return version.data.version > 1 || (Array.isArray(entries) && entries.length > MAX_CHARTS);
}
const identity = z.object({ id: chartSpecSchema.shape.id, type: z.string().min(1) });
const object = z.record(z.string(), z.json());

const placeholder = identity.extend({
  title: chartSpecSchema.shape.title.catch(""),
  sheetId: chartSpecSchema.shape.sheetId.catch(""),
  range: chartSpecSchema.shape.range.catch(null),
  place: chartPlaceSchema.nullable().catch(null),
});
export const CHART_UNAVAILABLE = "This version of Sheets can’t draw this chart.";
export type ChartView =
  | ChartSpec
  | (Pick<ChartSpec, "id" | "title" | "sheetId" | "range" | "place"> & {
      unavailable: true;
      original: ChartSpec | undefined;
      revision: string;
    });

/** Only draw settings we understand. Leave the original entry in the workbook. */
export function chartViews(snapshot: Snapshot) {
  const views = new Map<string, ChartView>();
  const stored = chartCollectionSchema.safeParse(snapshot.charts);
  if (!stored.success) return [];
  for (const entry of stored.data.entries) {
    const parsed = drawable.safeParse(entry);
    if (parsed.success) {
      views.set(parsed.data.id, parsed.data);
      continue;
    }
    const summary = placeholder.safeParse(entry);
    if (!summary.success || views.has(summary.data.id)) continue;
    const { id, title, sheetId, range, place } = summary.data;
    views.set(id, {
      id,
      title,
      sheetId,
      range,
      ...(place && { place }),
      unavailable: true,
      original: readSpec(entry).data,
      revision: JSON.stringify(entry),
    });
  }
  return [...views.values()];
}

export function drawableCharts(snapshot: Snapshot) {
  return chartViews(snapshot).filter((chart): chart is ChartSpec => !("unavailable" in chart));
}

/** A chart restored elsewhere may use a kind this editor cannot display. */
export function chartStored(snapshot: Snapshot, id: string) {
  return chartCollectionSchema
    .safeParse(snapshot.charts)
    .data?.entries.some((entry) => identity.safeParse(entry).data?.id === id);
}

/** Reserve places for charts this version cannot show, even when the editor was already open. */
export function chartRoom(snapshot: Snapshot): number {
  if (unsupported(snapshot.charts)) return 0;
  const stored = chartCollectionSchema.safeParse(snapshot.charts);
  return MAX_CHARTS - (stored.success ? stored.data.entries.length : 0);
}

/** Carry forward only JSON extensions. The renderers always see the narrower readCharts result. */
function extensions(data: Snapshot, known: object) {
  return Object.fromEntries(
    Object.entries(data).filter(
      ([key, value]) => !Object.hasOwn(known, key) && z.json().safeParse(value).success,
    ),
  );
}

export function withCharts(
  snapshot: Snapshot,
  charts: ChartSpec[],
  /** For undo, only the entries being restored can take options from this collection. */
  previous?: JsonValue,
): Snapshot & { charts: JsonValue } {
  const original = snapshot.charts;
  if (unsupported(original) && object.safeParse(original).success)
    return { ...snapshot, charts: original as Snapshot };
  const stored = chartCollectionSchema.safeParse(original);
  if (!stored.success) return { ...snapshot, charts: { version: 1, entries: charts } };

  const remaining = new Map(charts.map((chart) => [chart.id, chart]));
  const entries: Snapshot[] = [];
  const seen = new Set<string>();
  const restored =
    previous === undefined
      ? []
      : chartCollectionSchema.parse(previous).entries.filter((entry) => {
          const parsed = identity.safeParse(entry);
          return parsed.success && remaining.has(parsed.data.id);
        });
  for (const entry of [...stored.data.entries, ...restored]) {
    const parsed = identity.safeParse(entry);
    if (!parsed.success || seen.has(parsed.data.id)) continue;
    const { id } = parsed.data;
    const next = remaining.get(id);
    if (!next) {
      if (!readSpec(entry).success && object.safeParse(entry).success) {
        entries.push(entry as Snapshot);
        seen.add(id);
      }
      continue;
    }
    const old = entry as Snapshot;
    const place = object.safeParse(old.place);
    entries.push({
      ...extensions(old, chartSpecSchema.shape),
      // A future trend setting is invisible here. Leave it on the stored chart
      // until somebody replaces the trend or chooses a different kind.
      ...(old.type === next.type &&
        old.trend !== true &&
        z.json().safeParse(old.trend).success && { trend: old.trend as JsonValue }),
      ...next,
      ...(!next.place &&
        !chartPlaceSchema.safeParse(old.place).success &&
        z.json().safeParse(old.place).success && { place: old.place as JsonValue }),
      ...(next.place &&
        place.success && {
          place: { ...extensions(place.data, chartPlaceSchema.shape), ...next.place },
        }),
    });
    seen.add(id);
    remaining.delete(id);
  }
  entries.push(...remaining.values());
  return {
    ...snapshot,
    charts: {
      ...extensions(original as Snapshot, chartCollectionSchema.shape),
      version: 1,
      entries,
    },
  };
}

export function validateChartSnapshot(snapshot: Snapshot): Snapshot {
  const { charts, issues } = readCharts(snapshot, true);
  for (const issue of issues) console.warn(`Sheets: ${issue}`);
  return withCharts(snapshot, charts);
}
