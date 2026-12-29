// AUTHORED-BY Claude Opus 5.6
/** A workbook as pages: what the preview shows and what is printed. Reads only. */
import { freePlace, type Rect, rectOf } from "../charts/place";
import { type ChartPlace, type ChartSpec, drawableCharts } from "../charts/spec";
import type { SheetEngine, Snapshot } from "../contract";
import { parseA1 } from "../refs/notation";
import { selectedArea, sheetArea } from "./area";
import type { Measure } from "./cell";
import { textMeasure } from "./measure";
import type { PrintOptions } from "./options";
import { type PrintPlan, planPages } from "./pages";
import { cellReader, type Painted, paintPage } from "./paint";
import type { CellRange, ShownSheet } from "./source";

/** More than this and the person is told before printing. */
export const MANY_PAGES = 100;
/** More than this is more than browsers can print at once. */
export const MOST_PAGES = 1500;

export type PrintedChart = ChartSpec & { place: ChartPlace };
type Engine = Pick<SheetEngine, "peek" | "snapshot" | "shown" | "selection" | "activeSheet">;

export interface PrintSource {
  snapshot: Snapshot;
  /** The visible sheets, in order. */
  sheets: readonly string[];
  active: { id: string; name: string };
  /** The selected cells, unless that is only one. */
  selection: { range: CellRange; label: string } | undefined;
  measure: Measure;
  sheet(
    id: string,
  ): { sheet: ShownSheet; charts: PrintedChart[]; area: CellRange | undefined } | undefined;
}

const WHOLE = Number.MAX_SAFE_INTEGER;

/** A selection in A1 notation, where a whole column or row has only one of the two. */
export function readRange(text: string): CellRange | undefined {
  try {
    const { rows, columns } = parseA1(text);
    return {
      startRow: rows ? rows.start.index - 1 : 0,
      endRow: rows ? rows.end.index - 1 : WHOLE,
      startColumn: columns ? columns.start.index - 1 : 0,
      endColumn: columns ? columns.end.index - 1 : WHOLE,
    };
  } catch {
    return undefined;
  }
}

/** Charts that nobody put anywhere go beside their cells, as on the screen. */
function chartsOf(snapshot: Snapshot, sheet: ShownSheet): PrintedChart[] {
  const here = drawableCharts(snapshot).filter((chart) => chart.sheetId === sheet.id);
  const layout = {
    sheetId: sheet.id,
    scale: 1,
    rows: sheet.rows,
    columns: sheet.columns,
    cells: { left: 0, top: 0, width: 1000, height: 600 },
    frozen: { left: 0, top: 0, width: 0, height: 0 },
    scroll: { left: 0, top: 0 },
  };
  const taken: Rect[] = here.flatMap(({ place }) => (place ? [rectOf(place, sheet)] : []));
  return here.map((chart) => {
    const place = chart.place ?? freePlace(chart, snapshot, layout, taken);
    if (!chart.place) taken.push(rectOf(place, sheet));
    return { ...chart, place };
  });
}

export function printSource(engine: Engine, measure: Measure = textMeasure()): PrintSource {
  const snapshot = engine.peek?.() ?? engine.snapshot();
  const sheets = snapshot.sheets as Record<string, { hidden?: number }>;
  const active = engine.activeSheet();
  const selected = engine.selection?.();
  const range = selected && readRange(selected.range);
  const several = range && (range.endRow > range.startRow || range.endColumn > range.startColumn);
  const known = new Map<string, ReturnType<PrintSource["sheet"]>>();
  return {
    snapshot,
    active,
    sheets: (snapshot.sheetOrder as string[]).filter((id) => sheets[id] && !sheets[id].hidden),
    selection: several ? { range, label: selected.range } : undefined,
    measure,
    sheet(id) {
      if (known.has(id)) return known.get(id);
      const sheet = engine.shown?.(id);
      const charts = sheet ? chartsOf(snapshot, sheet) : [];
      const found = sheet && {
        sheet,
        charts,
        area: sheetArea(sheet, cellReader(sheet, measure), measure, charts),
      };
      known.set(id, found);
      return found;
    },
  };
}

export interface PrintJob {
  source: PrintSource;
  options: PrintOptions;
  plan: PrintPlan;
  paint(page: number): Painted<PrintedChart>;
}

export function printJob(source: PrintSource, options: PrintOptions): PrintJob {
  const ids = options.what === "workbook" ? source.sheets : [source.active.id];
  const chosen = options.what === "selection" ? source.selection?.range : undefined;
  const plan = planPages(
    ids.flatMap((id) => {
      const found = source.sheet(id);
      if (!found) return [];
      const { sheet, area } = found;
      return [{ sheet, area: chosen ? selectedArea(sheet, chosen) : area }];
    }),
    options,
  );
  return {
    source,
    options,
    plan,
    paint(index) {
      const page = plan.pages[index] as PrintPlan["pages"][number];
      const { sheet } = page.sheet;
      return paintPage(
        page,
        cellReader(sheet, source.measure),
        source.measure,
        source.sheet(sheet.id)?.charts,
        options.gridlines,
      );
    },
  };
}
