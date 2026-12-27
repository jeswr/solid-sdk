// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
/** Charts, between a workbook's DrawingML and this app's chart settings. */
import type { IWorksheetData } from "@univerjs/core";
import { chartData, detectHeaders, numeric } from "../charts/model";
import { parseChartRange, specValues } from "../charts/range";
import { type ChartSpec, canStack, canTrend } from "../charts/spec";
import type { Snapshot } from "../model/snapshot";
import { cellRef, REL, xml } from "./common";
import { quoteSheetName } from "./sheet-refs";

const CHART = "http://schemas.openxmlformats.org/drawingml/2006/chart";
const DRAWING = "http://schemas.openxmlformats.org/drawingml/2006/main";
const SHEET_DRAWING = "http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing";
/** English Metric Units in a CSS pixel. */
const EMU = 9525;
/** Excel's usual column width and row height, in pixels. */
const COLUMN = 64;
const ROW = 20;

/** The cell under a chart's top left corner, how far into it, and the chart's size in pixels. */
interface Place {
  row: number;
  column: number;
  dx: number;
  dy: number;
  width: number;
  height: number;
}
export type PlacedChart = ChartSpec & { place?: Place };

const kids = (element: Element | undefined, name: string): Element[] =>
  [...(element?.children ?? [])].filter((child) => child.localName === name);
const kid = (element: Element | undefined, ...path: string[]): Element | undefined =>
  path.reduce((at: Element | undefined, name) => kids(at, name)[0], element);
const val = (element: Element | undefined) => element?.getAttribute("val") ?? "";

/** What a sheet's drawing holds: its charts by relationship id, and everything else. */
export function readDrawing(doc: Document, sheet: Partial<IWorksheetData>) {
  const charts: { id: string; place: Place }[] = [];
  let others = 0;
  for (const anchor of doc.documentElement.children) {
    const frame = kid(anchor, "graphicFrame");
    const chart = kid(frame, "graphic", "graphicData", "chart");
    const id = chart?.getAttributeNS(REL, "id");
    if (id) charts.push({ id, place: readPlace(anchor, sheet) });
    else others++;
  }
  return { charts, others };
}

const amount = (element: Element | undefined, name: string) =>
  Math.max(0, Math.floor(Number(kid(element, name)?.textContent)) || 0);

/** Pixels from one corner of an anchor to the other along the columns or the rows. */
function span(
  from: Element | undefined,
  to: Element | undefined,
  name: "col" | "row",
  size: (index: number) => number,
): number {
  const start = amount(from, name);
  const end = Math.min(amount(to, name), start + 1000);
  let total = (amount(to, `${name}Off`) - amount(from, `${name}Off`)) / EMU;
  for (let index = start; index < end; index++) total += size(index);
  return total;
}

function readPlace(anchor: Element, sheet: Partial<IWorksheetData>): Place {
  const from = kid(anchor, "from");
  const to = kid(anchor, "to");
  const ext = kid(anchor, "ext");
  const size = (name: string) => Number(ext?.getAttribute(name)) / EMU;
  const width = to
    ? span(from, to, "col", (c) => sheet.columnData?.[c]?.w ?? sheet.defaultColumnWidth ?? COLUMN)
    : size("cx");
  const height = to
    ? span(from, to, "row", (r) => sheet.rowData?.[r]?.h ?? sheet.defaultRowHeight ?? ROW)
    : size("cy");
  const within = (value: number, least: number) =>
    Math.round(Math.min(4000, Math.max(least, value || 0)));
  return {
    row: amount(from, "row"),
    column: amount(from, "col"),
    dx: Math.round(amount(from, "colOff") / EMU),
    dy: Math.round(amount(from, "rowOff") / EMU),
    width: within(width, 160),
    height: within(height, 120),
  };
}

const KINDS: Record<string, ChartSpec["type"]> = {
  barChart: "column",
  bar3DChart: "column",
  lineChart: "line",
  line3DChart: "line",
  areaChart: "area",
  area3DChart: "area",
  pieChart: "pie",
  pie3DChart: "pie",
  doughnutChart: "pie",
  scatterChart: "scatter",
};

/** The one range a chart draws, when its parts lie side by side the way this app needs them. */
function chartRange(series: Element[]) {
  let sheet: string | undefined;
  let box: Omit<ReturnType<typeof parseChartRange>, "sheet" | "a1"> | undefined;
  type Source = ReturnType<typeof parseChartRange>;
  const parts: { index: number; part: string; range: Source }[] = [];
  const values = new Map<number, Source>();
  for (const [index, item] of series.entries())
    for (const part of ["tx", "cat", "xVal", "val", "yVal"]) {
      const formula = [...(kid(item, part)?.children ?? [])]
        .map((source) => kid(source, "f")?.textContent)
        .find(Boolean);
      if (!formula) continue;
      const range = parseChartRange(formula);
      sheet ??= range.sheet;
      if (!range.sheet || range.sheet !== sheet) return undefined;
      parts.push({ index, part, range });
      if (part === "val" || part === "yVal") values.set(index, range);
      box = {
        startRow: Math.min(box?.startRow ?? range.startRow, range.startRow),
        endRow: Math.max(box?.endRow ?? range.endRow, range.endRow),
        startColumn: Math.min(box?.startColumn ?? range.startColumn, range.startColumn),
        endColumn: Math.max(box?.endColumn ?? range.endColumn, range.endColumn),
      };
    }
  const first = values.get(0);
  if (!box || !first || values.size !== series.length) return undefined;
  const byRows = first.startRow === first.endRow && first.startColumn !== first.endColumn;
  const lastSeries = byRows ? box.endRow : box.endColumn;
  const lastPoint = byRows ? box.endColumn : box.endRow;
  // The rectangle can contain values outside the original series. Check the actual
  // coordinates after detecting headers, including the names and the shared labels.
  const matches = (points: number) =>
    parts.every(({ index, part, range }) => {
      const shared = part === "cat" || part === "xVal";
      const at = lastSeries - series.length + (shared ? 0 : index + 1);
      const start = lastPoint - points + (part === "tx" ? 0 : 1);
      const end = part === "tx" ? start : lastPoint;
      const [r1, c1, r2, c2] = byRows ? [at, start, at, end] : [start, at, end, at];
      return (
        range.startRow === r1 &&
        range.startColumn === c1 &&
        range.endRow === r2 &&
        range.endColumn === c2
      );
    });
  return {
    sheet,
    a1: `${cellRef(box.startRow, box.startColumn)}:${cellRef(box.endRow, box.endColumn)}`,
    series: byRows ? ("rows" as const) : ("columns" as const),
    matches,
  };
}

/** Whether a series has one straight trend line, with nothing else asked of it. */
function plainTrend(series: Element): boolean {
  const [trend, more] = kids(series, "trendline");
  return (
    !more && val(kid(trend, "trendlineType")) === "linear" && kid(trend, "intercept") === undefined
  );
}

/**
 * One Excel chart as a chart of this app, or undefined when it has a kind or a layout that this
 * app can't draw: showing different numbers would be worse than saying it was left out.
 */
export function readChart(
  doc: Document,
  id: string,
  snapshot: Snapshot,
  sheetIds: ReadonlyMap<string, string>,
  /** Told, in words for the person, what is drawn another way than in Excel. */
  changed: (what: string) => void,
): ChartSpec | undefined {
  try {
    const chart = kid(doc.documentElement, "chart");
    const plots = [...(kid(chart, "plotArea")?.children ?? [])].filter((child) =>
      child.localName.endsWith("Chart"),
    );
    // Columns come first, wherever the line was written.
    const line = plots.length === 2 && plots.find(({ localName }) => localName === "lineChart");
    if (line) plots.sort((a, b) => Number(a === line) - Number(b === line));
    const plot = plots[0];
    let type =
      plot && plots.length === 1
        ? KINDS[plot.localName]
        : line && plot?.localName === "barChart" && val(kid(plot, "barDir")) !== "bar"
          ? "combo"
          : undefined;
    if (!type || !plot) return undefined;
    if (type === "column" && val(kid(plot, "barDir")) === "bar") type = "bar";
    const series = plots.flatMap((each) => kids(each, "ser"));
    const source = chartRange(series);
    if (line && (kids(line, "ser").length !== 1 || series.length < 2)) return undefined;
    const sheetId = sheetIds.get(source?.sheet?.toLowerCase() ?? "");
    if (!source || !sheetId) return undefined;
    const title = [...(kid(chart, "title")?.getElementsByTagNameNS(DRAWING, "t") ?? [])]
      .map((run) => run.textContent)
      .join("");
    const spec: ChartSpec = {
      id,
      sheetId,
      type,
      range: source.a1,
      title: title.slice(0, 200),
      legend: kid(chart, "legend") !== undefined,
      series: source.series,
    };
    const grouping = val(kid(plot, "grouping"));
    if (/stacked/i.test(grouping) && canStack(type)) spec.stacked = true;
    const drawn = chartData(spec, specValues(snapshot, spec));
    if (
      drawn.series.length !== series.length + (type === "scatter" ? 1 : 0) ||
      !source.matches(drawn.labels.length)
    )
      return undefined;
    const trends = series.flatMap((item) => kids(item, "trendline"));
    if (canTrend(type) && trends.length && series.every(plainTrend)) spec.trend = true;
    else if (trends.length) changed("Some charts lost their trend lines");
    if (type === "combo") {
      if (/stacked/i.test(grouping)) changed("Stacked columns with a line now stand side by side");
      const axes = plots.map((each) => kids(each, "axId").map(val).join());
      if (axes[0] !== axes[1]) changed("Charts with two scales now use one");
    }
    if (plot.localName === "doughnutChart") changed("Doughnut charts are now pie charts");
    if (grouping === "percentStacked" && type !== "combo")
      changed("Charts stacked to 100% now show the amounts themselves");
    else if (type === "line" && grouping === "stacked")
      changed("Stacked line charts now show each line from zero");
    return spec;
  } catch {
    return undefined;
  }
}

/** Fixed colours, because a file with no theme of its own has no others. */
const COLOURS = ["4472C4", "ED7D31", "A5A5A5", "FFC000", "5B9BD5"];
const fill = (index: number) =>
  `<a:solidFill><a:srgbClr val="${COLOURS[index % COLOURS.length]}"/></a:solidFill>`;

/** A chart as Excel's `chartSpace`, or undefined when its range is gone or too large to draw. */
export function chartXml(
  spec: ChartSpec,
  snapshot: Snapshot,
  sheetName: string,
): string | undefined {
  let values: unknown[][];
  let range: ReturnType<typeof parseChartRange>;
  try {
    values = specValues(snapshot, spec);
    range = parseChartRange(spec.range as string);
  } catch {
    return undefined;
  }
  const byRows = spec.series === "rows";
  if (byRows) values = (values[0] as unknown[]).map((_, i) => values.map((row) => row[i]));
  const headers = detectHeaders(values);
  const top = headers.row ? 1 : 0;
  const width = (values[0] as unknown[]).length;
  const last = values.length - 1;
  /** Cells of one series, from one of its values to another, as an absolute reference. */
  const ref = (index: number, from: number, to: number) => {
    const at = (item: number) =>
      (byRows
        ? cellRef(range.startRow + index, range.startColumn + item)
        : cellRef(range.startRow + item, range.startColumn + index)
      ).replace(/^([A-Z]+)/, "$$$1$$");
    return `${quoteSheetName(sheetName)}!${at(from)}${from === to ? "" : `:${at(to)}`}`;
  };
  const source = (name: string, kind: "str" | "num", formula: string) =>
    `<c:${name}><c:${kind}Ref><c:f>${xml(formula)}</c:f></c:${kind}Ref></c:${name}>`;
  const numbered = Array.from({ length: width }, (_, index) => index).filter(
    (index) =>
      (index > 0 || !headers.column) &&
      values.slice(top).some((row) => numeric(row[index]) !== null),
  );
  const scatter = spec.type === "scatter";
  const across = numbered[0];
  const drawn = scatter ? numbered.slice(1) : spec.type === "pie" ? numbered.slice(0, 1) : numbered;
  if (across === undefined || !drawn.length) return undefined;
  const area = spec.type === "area";
  const stacked = spec.stacked === true && canStack(spec.type);
  const lineAt = spec.type === "combo" && drawn.length > 1 ? drawn.length - 1 : undefined;
  const parts = drawn.map((index, order) => {
    const lined = spec.type === "line" || order === lineAt;
    const line = `<a:ln w="28575">${fill(order)}</a:ln>`;
    const look = lined
      ? `<c:spPr>${line}</c:spPr>`
      : area
        ? `<c:spPr>${fill(order).replace("/><", '><a:alpha val="30000"/></a:srgbClr><')}${line}</c:spPr>`
        : scatter
          ? "<c:spPr><a:ln><a:noFill/></a:ln></c:spPr>"
          : spec.type === "pie"
            ? values
                .slice(top, top + 50)
                .map(
                  (_, point) =>
                    `<c:dPt><c:idx val="${point}"/><c:spPr>${fill(point)}</c:spPr></c:dPt>`,
                )
                .join("")
            : `<c:spPr>${fill(order)}</c:spPr>`;
    const marker =
      scatter || lined
        ? `<c:marker><c:symbol val="circle"/><c:size val="6"/><c:spPr>${fill(order)}</c:spPr></c:marker>`
        : "";
    const trend =
      spec.trend && canTrend(spec.type)
        ? `<c:trendline><c:spPr><a:ln w="19050">${fill(order)}<a:prstDash val="dash"/></a:ln></c:spPr><c:trendlineType val="linear"/><c:dispRSqr val="0"/><c:dispEq val="0"/></c:trendline>`
        : "";
    const labels = headers.column ? source("cat", "str", ref(0, top, last)) : "";
    return `<c:ser><c:idx val="${order}"/><c:order val="${order}"/>${headers.row ? source("tx", "str", ref(index, 0, 0)) : ""}${look}${marker}${trend}${
      scatter
        ? `${source("xVal", "num", ref(across, top, last))}${source("yVal", "num", ref(index, top, last))}`
        : `${labels}${source("val", "num", ref(index, top, last))}`
    }${lined ? '<c:smooth val="0"/>' : ""}</c:ser>`;
  });
  const series = parts.slice(0, lineAt).join("");
  const axis = (kind: "cat" | "val", id: number, other: number, position: string) =>
    `<c:${kind}Ax><c:axId val="${id}"/><c:scaling><c:orientation val="${spec.type === "bar" && kind === "cat" ? "maxMin" : "minMax"}"/></c:scaling><c:delete val="0"/><c:axPos val="${position}"/>${kind === "val" && id === 2 ? '<c:majorGridlines><c:spPr><a:ln w="9525"><a:solidFill><a:srgbClr val="D9D9D9"/></a:solidFill></a:ln></c:spPr></c:majorGridlines>' : ""}<c:numFmt formatCode="General" sourceLinked="${kind === "val" ? 1 : 0}"/><c:majorTickMark val="out"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/><c:crossAx val="${other}"/>${spec.type === "bar" && kind === "val" ? '<c:crosses val="max"/>' : '<c:crosses val="autoZero"/>'}</c:${kind}Ax>`;
  const ids = '<c:axId val="1"/><c:axId val="2"/>';
  const bar = spec.type === "bar";
  const lines = (each: string) =>
    `<c:lineChart><c:grouping val="standard"/><c:varyColors val="0"/>${each}<c:marker val="1"/>${ids}</c:lineChart>`;
  const plot =
    spec.type === "pie"
      ? `<c:pieChart><c:varyColors val="1"/>${series}<c:firstSliceAng val="0"/></c:pieChart>`
      : scatter
        ? `<c:scatterChart><c:scatterStyle val="lineMarker"/><c:varyColors val="0"/>${series}${ids}</c:scatterChart>${axis("val", 1, 2, "b")}${axis("val", 2, 1, "l")}`
        : `${
            spec.type === "line"
              ? lines(series)
              : area
                ? `<c:areaChart><c:grouping val="${stacked ? "stacked" : "standard"}"/><c:varyColors val="0"/>${series}${ids}</c:areaChart>`
                : `<c:barChart><c:barDir val="${bar ? "bar" : "col"}"/><c:grouping val="${stacked ? "stacked" : "clustered"}"/><c:varyColors val="0"/>${series}<c:gapWidth val="50"/>${stacked ? '<c:overlap val="100"/>' : ""}${ids}</c:barChart>${lineAt === undefined ? "" : lines(parts[lineAt] as string)}`
          }${axis("cat", 1, 2, bar ? "l" : "b")}${axis("val", 2, 1, bar ? "b" : "l")}`;
  const title = spec.title.trim();
  return `<c:chartSpace xmlns:c="${CHART}" xmlns:a="${DRAWING}" xmlns:r="${REL}"><c:roundedCorners val="0"/><c:chart>${
    title
      ? `<c:title><c:tx><c:rich><a:bodyPr/><a:p><a:pPr><a:defRPr sz="1400" b="0"/></a:pPr><a:r><a:rPr lang="en-GB" sz="1400" b="0"/><a:t>${xml(title)}</a:t></a:r></a:p></c:rich></c:tx><c:overlay val="0"/></c:title>`
      : ""
  }<c:autoTitleDeleted val="${title ? 0 : 1}"/><c:plotArea><c:layout/>${plot}</c:plotArea>${spec.legend ? '<c:legend><c:legendPos val="b"/><c:overlay val="0"/></c:legend>' : ""}<c:plotVisOnly val="1"/><c:dispBlanksAs val="gap"/></c:chart></c:chartSpace>`;
}

/** The drawing that places a sheet's charts. A chart that was never placed goes beside its data. */
export function drawingXml(charts: readonly PlacedChart[]): string {
  let unplaced = 0;
  const anchors = charts.map((chart, index) => {
    const range = parseChartRange(chart.range as string);
    const place = chart.place ?? {
      row: range.startRow + 18 * unplaced++,
      column: range.endColumn + 1,
      dx: 24,
      dy: 0,
      width: 480,
      height: 300,
    };
    const emu = (pixels: number) => Math.round(pixels * EMU);
    return `<xdr:oneCellAnchor><xdr:from><xdr:col>${place.column}</xdr:col><xdr:colOff>${emu(place.dx)}</xdr:colOff><xdr:row>${place.row}</xdr:row><xdr:rowOff>${emu(place.dy)}</xdr:rowOff></xdr:from><xdr:ext cx="${emu(place.width)}" cy="${emu(place.height)}"/><xdr:graphicFrame macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="${index + 2}" name="Chart ${index + 1}"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr><xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm><a:graphic><a:graphicData uri="${CHART}"><c:chart xmlns:c="${CHART}" r:id="rId${index + 1}"/></a:graphicData></a:graphic></xdr:graphicFrame><xdr:clientData/></xdr:oneCellAnchor>`;
  });
  return `<xdr:wsDr xmlns:xdr="${SHEET_DRAWING}" xmlns:a="${DRAWING}" xmlns:r="${REL}">${anchors.join("")}</xdr:wsDr>`;
}
