// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex GPT-6.1-Sol
import { type ChartSpec, canStack, canTrend, chartTypeName } from "./spec";

export function numeric(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string" && value.trim() !== "") {
    const number = Number(value);
    return Number.isFinite(number) ? number : null;
  }
  return null;
}
const textHeader = (values: unknown[]) =>
  values.some(
    (value) => typeof value === "string" && value.trim() !== "" && numeric(value) === null,
  ) &&
  values.every(
    (value) =>
      value === null ||
      value === undefined ||
      (typeof value === "string" && numeric(value) === null),
  );

export function detectHeaders(values: unknown[][]) {
  const firstRow = values[0] ?? [];
  const row = textHeader(firstRow);
  return { row, column: textHeader((row ? values.slice(1) : values).map((cells) => cells[0])) };
}
export interface ChartSeries {
  name: string;
  values: (number | null)[];
}
export function chartData(spec: ChartSpec, input: unknown[][]) {
  const width = Math.max(0, ...input.map((row) => row.length));
  let values: unknown[][] = input.map((row) =>
    Array.from({ length: width }, (_, i) => row[i] ?? null),
  );
  if (spec.series === "rows")
    values = Array.from({ length: width }, (_, i) => values.map((row) => row[i]));
  const headers = detectHeaders(values);
  const names = headers.row ? (values.shift() as unknown[]) : [];
  const offset = headers.column ? 1 : 0;
  const labels = values.map((row, i) => (headers.column ? String(row[0] ?? "") : `Item ${i + 1}`));
  const count = Math.max(0, (values[0]?.length ?? names.length) - offset);
  const series: ChartSeries[] = Array.from({ length: count }, (_, i) => ({
    name: String(names[i + offset] ?? `Series ${i + 1}`),
    values: values.map((row) => numeric(row[i + offset])),
  }));
  return { labels, series };
}

const numericSeries = (series: ChartSeries[]) =>
  series.filter((item) => item.values.some((value) => value !== null));

/** Headers, blank series and labels do not supply either part of a combined chart. */
export function combinedRangeHint(spec: ChartSpec, values: unknown[][]) {
  if (spec.type !== "combo" || numericSeries(chartData(spec, values).series).length >= 2) return "";
  return spec.series === "rows"
    ? "Choose at least two rows with numbers."
    : "Choose at least two columns with numbers.";
}

export type ChartMark = (
  | { kind: "rect"; x: number; y: number; width: number; height: number; colour: string }
  | { kind: "circle"; x: number; y: number; radius: number; colour: string }
  | {
      kind: "path";
      d: string;
      fill: boolean;
      colour: string;
      /** How solid the fill of an area is. It has no outline of its own. */
      opacity?: number;
      dashed?: true;
    }
) & {
  /** What this part shows, for whoever points at it; a line between points shows nothing more. */
  says?: string;
};
export interface ChartLine {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}
export interface ChartLabel {
  x: number;
  y: number;
  text: string;
}
export interface SvgChartModel {
  title: string;
  description: string;
  /** Behind the marks, one for each number on an axis. */
  grid: ChartLine[];
  marks: ChartMark[];
  labels: ChartLabel[];
  legend: { name: string; colour: string }[];
  empty: boolean;
}
export const seriesColour = (index: number) => `var(--chart-${(index % 5) + 1})`;

/** The next of 1, 2, 2.5, 5 and 10 times a power of ten. */
function roundStep(least: number): number {
  const power = 10 ** Math.floor(Math.log10(least));
  return ([1, 2, 2.5, 5].find((step) => step * power >= least * 0.999) ?? 10) * power;
}
/** An axis from nought or below to nought or above, with round numbers along it. */
function scale(numbers: number[], unit = 1) {
  const largest = Math.max(0, ...numbers.map(Math.abs));
  // Worked out on small numbers, because the largest ones overflow when they are added up.
  const divisor = largest === 0 ? 1 : 10 ** Math.floor(Math.log10(largest)) || Number.MIN_VALUE;
  const low = Math.min(0, ...numbers.map((v) => v / divisor));
  const high = Math.max(0, ...numbers.map((v) => v / divisor));
  const step = high === low ? 1 : roundStep((high - low) / 4);
  const first = Math.floor(low / step + 1e-9);
  const last = Math.max(first + 1, Math.ceil(high / step - 1e-9));
  const min = first * step;
  const max = last * step;
  return {
    ratio: (v: number) => (v / divisor - min) / (max - min),
    ticks: Array.from({ length: last - first + 1 }, (_, i) => {
      // Without this, three steps of 0.1 make 0.30000000000000004.
      const at = Number(((first + i) * step).toPrecision(12)) || 0;
      const v = at * divisor * unit;
      // A round boundary can be beyond the largest representable number.
      let text: string;
      if (Number.isFinite(v)) text = axisNumber(v);
      else {
        const [mantissa, exponent] = (unit === 1 ? at : at * divisor).toExponential(2).split("e");
        text = `${Number(mantissa)}E${Number(exponent) + 308}`;
      }
      return { text, at: i / (last - first) };
    }),
  };
}

/** A name for a chart of these cells, from their headings, such as "Sales by Month". */
export function suggestTitle(spec: ChartSpec, values: unknown[][]): string {
  const { series } = chartData(spec, values);
  const names = series
    .filter((one) => one.values.some((value) => value !== null))
    .map(({ name }) => name)
    .filter((name) => !/^Series \d+$/.test(name));
  const corner = values[0]?.[0];
  const by = typeof corner === "string" && corner.trim() && !names.includes(corner) ? corner : "";
  if (!names.length || names.length > 3) return "";
  const what =
    names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
  return `${what}${by ? ` by ${by.trim()}` : ""}`.slice(0, 200);
}

/** The width of one letter of a chart's text (`.sht-chart-svg text`), in viewBox units. */
const LETTER = 9;
function shorten(text: string, room: number) {
  const letters = Math.max(2, Math.floor(room / LETTER));
  return text.length <= letters ? text : `${text.slice(0, letters - 1).trimEnd()}…`;
}
/** An axis has room for about five characters: 1235, 12.3K, 1.2E20. */
function axisNumber(value: number) {
  const size = Math.abs(value);
  return new Intl.NumberFormat("en-GB", {
    notation:
      size >= 1e15 || (size > 0 && size < 0.001)
        ? "scientific"
        : size >= 10_000
          ? "compact"
          : "standard",
    maximumSignificantDigits: size >= 10_000 ? 3 : 4,
    useGrouping: false,
  }).format(value);
}

/** The value itself, as far as anyone reads it. */
const exactly = (value: number) =>
  new Intl.NumberFormat("en-GB", { maximumSignificantDigits: 12 }).format(value);

/**
 * What each part of a column, bar or area stands on: nought, or the parts under it when stacked.
 * Columns and bars pile what is below nought downwards; areas are one running total.
 */
function stackBases(series: ChartSeries[], stacked: boolean, running: boolean): number[][] {
  const up: number[] = [];
  const down: number[] = [];
  return series.map(({ values }) =>
    values.map((v, i) => {
      if (!stacked) return 0;
      const pile = !running && v !== null && v < 0 ? down : up;
      const base = pile[i] ?? 0;
      pile[i] = base + (v ?? 0);
      return base;
    }),
  );
}

interface Trend {
  from: { x: number; y: number };
  to: { x: number; y: number };
}
/** The straight line nearest to some points (least squares), from the first to the last of them. */
function trendOf(xs: (number | null)[], ys: (number | null)[]): Trend | undefined {
  const points = ys.flatMap((y, i) => {
    const x = xs[i] ?? null;
    return x === null || y === null ? [] : [{ x, y }];
  });
  // Worked out on small numbers, as for an axis.
  const most = (numbers: number[]) => Math.max(...numbers.map(Math.abs)) || 1;
  const wide = most(points.map(({ x }) => x));
  const high = most(points.map(({ y }) => y));
  const mean = (numbers: number[]) => numbers.reduce((sum, v) => sum + v / numbers.length, 0);
  const middleX = mean(points.map(({ x }) => x / wide));
  const middleY = mean(points.map(({ y }) => y / high));
  let spread = 0;
  let together = 0;
  for (const { x, y } of points) {
    spread += (x / wide - middleX) ** 2;
    together += (x / wide - middleX) * (y / high - middleY);
  }
  const first = Math.min(...points.map(({ x }) => x));
  const last = Math.max(...points.map(({ x }) => x));
  if (points.length < 2 || first === last || spread === 0) return undefined;
  const at = (x: number) => {
    const y = middleY + (together / spread) * (x / wide - middleX);
    const tidy = (Math.round(y * 1e12) / 1e12) * high || 0;
    return { x, y: Math.max(-Number.MAX_VALUE, Math.min(Number.MAX_VALUE, tidy)) };
  };
  return { from: at(first), to: at(last) };
}
const roughly = (value: number) =>
  new Intl.NumberFormat("en-GB", { maximumSignificantDigits: 4 }).format(value);
const trendText = (name: string, { from, to }: Trend) =>
  `Trend of ${name}: ${roughly(from.y)} to ${roughly(to.y)}`;

/** Fixed SVG viewBox 480 × 280; layout has no DOM, theme or engine dependency. */
export function chartModel(spec: ChartSpec, values: unknown[][]): SvgChartModel {
  const data = chartData(spec, values);
  // A column of text beside the numbers has nothing to draw, so it is no series.
  const numbered = numericSeries(data.series);
  if (numbered.length) data.series = numbered;
  const model: SvgChartModel = {
    title: spec.title.trim() || `${chartTypeName(spec.type).toLowerCase()} chart`,
    description: data.series
      .map((series) => {
        const numbers = series.values.filter((value): value is number => value !== null);
        return `${series.name}: ${numbers.length} values, ${Math.min(...numbers)} to ${Math.max(...numbers)}.`;
      })
      .join(" "),
    grid: [],
    marks: [],
    labels: [],
    legend: [],
    empty: true,
  };
  const all = data.series.flatMap((series) => series.values).filter((v): v is number => v !== null);
  if (!all.length) {
    model.description = "No numeric data to display.";
    return model;
  }
  // Nonempty numeric data guarantees a first series and matching category labels.
  const first = data.series[0] as ChartSeries;
  model.legend = spec.legend
    ? data.series.map((series, i) => ({ name: series.name, colour: seriesColour(i) }))
    : [];
  if (spec.type === "pie") {
    const positive = first.values.map((v) => Math.max(0, v ?? 0));
    const divisor = Math.max(...positive);
    const scaled = positive.map((v) => (divisor === 0 ? 0 : v / divisor));
    const total = scaled.reduce((sum, v) => sum + v, 0);
    let angle = -Math.PI / 2;
    model.legend = [];
    scaled.forEach((v, i) => {
      if (v === 0) return;
      const sweep = (v / total) * Math.PI * 2;
      const colour = seriesColour(i);
      const share = Math.round((v / total) * 1000) / 10;
      const says = `${data.labels[i]}: ${exactly(first.values[i] as number)} (${share}%)`;
      if (sweep === Math.PI * 2)
        model.marks.push({ kind: "circle", x: 240, y: 130, radius: 100, colour, says });
      else {
        const end = angle + sweep;
        model.marks.push({
          kind: "path",
          d: `M240 130 L${240 + Math.cos(angle) * 100} ${130 + Math.sin(angle) * 100} A100 100 0 ${sweep > Math.PI ? 1 : 0} 1 ${240 + Math.cos(end) * 100} ${130 + Math.sin(end) * 100} Z`,
          fill: true,
          colour,
          says,
        });
      }
      if (spec.legend) model.legend.push({ name: data.labels[i] as string, colour });
      angle += sweep;
    });
    model.description += " Pie uses the first series; zero and negative values are omitted.";
  } else {
    const stacked = spec.stacked === true && canStack(spec.type);
    // Add in units small enough to hold the entire stack. Keep the original
    // numbers for a point's label and the accessible description.
    const unit =
      stacked && all.some((v) => Math.abs(v) > Number.MAX_VALUE / data.series.length) ? 1e308 : 1;
    const parts =
      unit === 1
        ? data.series
        : data.series.map((series) => ({
            ...series,
            values: series.values.map((v) => (v === null ? null : v / unit)),
          }));
    const bases = stackBases(parts, stacked, spec.type === "area");
    // The last series of a combined chart is its line; a series alone is columns.
    const lineAt =
      spec.type === "combo" && data.series.length > 1 ? data.series.length - 1 : undefined;
    const trends = (spec.type === "scatter" ? data.series.slice(1) : data.series).map((series) =>
      spec.trend && canTrend(spec.type)
        ? trendOf(
            spec.type === "scatter" ? first.values : series.values.map((_, i) => i),
            series.values,
          )
        : undefined,
    );
    const trendEnds = trends.flatMap((trend) => (trend ? [trend.from.y, trend.to.y] : []));
    const verticalValues =
      spec.type === "scatter"
        ? data.series
            .slice(1)
            .flatMap((s) => s.values)
            .filter((v): v is number => v !== null)
        : stacked
          ? parts.flatMap((s, i) =>
              s.values.map((v, item) => (bases[i]?.[item] as number) + (v ?? 0)),
            )
          : all;
    const { ratio, ticks } = scale([...verticalValues, ...trendEnds], unit);
    const y = (v: number) => 230 - ratio(v) * 200;
    // Bars have their names, which are longer than numbers, beside them.
    const left = spec.type === "bar" ? 130 : 50;
    const x = (i: number) => 50 + ((i + 0.5) * 400) / data.labels.length;
    for (const { text, at } of ticks) {
      const across = left + at * (450 - left);
      const up = 230 - at * 200;
      if (spec.type === "bar") {
        model.grid.push({ x1: across, y1: 30, x2: across, y2: 230 });
        model.labels.push({ x: across, y: 255, text });
      } else {
        model.grid.push({ x1: left, y1: up, x2: 450, y2: up });
        model.labels.push({ x: 24, y: up + 5, text });
      }
    }
    /** The trend lines, over everything else. */
    const drawTrends = (series: ChartSeries[], across: (x: number) => number) => {
      series.forEach(({ name }, s) => {
        const trend = trends[s];
        if (!trend) return;
        const { from, to } = trend;
        const says = trendText(name, trend);
        model.marks.push({
          kind: "path",
          d: `M${across(from.x)} ${y(from.y)} L${across(to.x)} ${y(to.y)}`,
          fill: false,
          colour: seriesColour(s),
          dashed: true,
          says,
        });
        model.description += ` ${says}.`;
      });
    };
    if (spec.type === "scatter") {
      const xs = first.values;
      const ys = data.series.slice(1);
      const horizontal = scale(xs.filter((v): v is number => v !== null));
      model.legend = spec.legend
        ? ys.map((s, i) => ({ name: s.name, colour: seriesColour(i) }))
        : [];
      ys.forEach((series, s) => {
        series.values.forEach((v, i) => {
          if (v !== null && xs[i] !== null)
            model.marks.push({
              kind: "circle",
              x: 50 + horizontal.ratio(xs[i] as number) * 400,
              y: y(v),
              radius: 4,
              colour: seriesColour(s),
              says: `${series.name}: ${exactly(xs[i] as number)}, ${exactly(v)}`,
            });
        });
      });
      for (const { text, at } of horizontal.ticks)
        model.labels.push({ x: 50 + at * 400, y: 255, text });
      model.description += " Scatter uses the first numeric series for x coordinates.";
      drawTrends(ys, (v) => 50 + horizontal.ratio(v) * 400);
    } else {
      const count = data.labels.length;
      // Name every item while there is room, then every second, every third…
      const step = Math.ceil(count / (spec.type === "bar" ? 9 : 6));
      data.labels.forEach((label, i) => {
        if (i % step) return;
        model.labels.push(
          spec.type === "bar"
            ? {
                x: left / 2,
                y: 35 + ((i + 0.5) * 200) / count,
                text: shorten(label, left - LETTER),
              }
            : { x: x(i), y: 255, text: shorten(label, (400 * step) / count - LETTER) },
        );
      });
      const top = (s: number, i: number) => (bases[s]?.[i] as number) + (parts[s]?.values[i] ?? 0);
      // Every area lies under every line and point, so that each point can be pointed at.
      if (spec.type === "area")
        data.series.forEach(({ values: areas }, s) => {
          let run: number[] = [];
          const close = () => {
            if (run.length > 1) {
              const over = run.map((i) => `${x(i)} ${y(top(s, i))}`);
              const under = run.map((i) => `${x(i)} ${y(bases[s]?.[i] as number)}`).reverse();
              model.marks.push({
                kind: "path",
                d: `M${[...over, ...under].join(" L")} Z`,
                fill: true,
                colour: seriesColour(s),
                opacity: 0.3,
              });
            }
            run = [];
          };
          areas.forEach((v, i) => {
            if (v === null && !stacked) close();
            else run.push(i);
          });
          close();
        });
      data.series.forEach((series, s) => {
        let path = "";
        let connected = false;
        series.values.forEach((v, i) => {
          const line = spec.type === "line" || spec.type === "area" || s === lineAt;
          // A missing part of a pile is nothing thick; anywhere else it is a gap.
          if (v === null && !(line && stacked)) {
            connected = false;
            return;
          }
          if (line) {
            path += `${connected ? " L" : " M"}${x(i)} ${y(top(s, i))}`;
            connected = true;
          }
          if (v === null) return;
          const colour = seriesColour(s);
          const says = `${data.labels[i]}, ${series.name}: ${exactly(v)}`;
          const from = bases[s]?.[i] as number;
          const to = from + v / unit;
          if (line) {
            model.marks.push({ kind: "circle", x: x(i), y: y(to), radius: 3, colour, says });
          } else {
            const band = 400 / data.labels.length;
            const side = stacked ? 1 : (lineAt ?? data.series.length);
            const beside = stacked ? 0 : s;
            const thickness = (band * 0.8) / side;
            if (spec.type !== "bar")
              model.marks.push({
                kind: "rect",
                x: x(i) - band * 0.4 + beside * thickness,
                y: Math.min(y(from), y(to)),
                width: thickness,
                height: Math.abs(y(to) - y(from)),
                colour,
                says,
              });
            else {
              const start = left + ratio(from) * (450 - left);
              const end = left + ratio(to) * (450 - left);
              model.marks.push({
                kind: "rect",
                x: Math.min(start, end),
                y: 30 + ((i + (beside + 0.1) / side) * 200) / data.labels.length,
                width: Math.abs(end - start),
                height: 160 / data.labels.length / side,
                colour,
                says,
              });
            }
          }
        });
        if (path)
          model.marks.push({ kind: "path", d: path.trim(), fill: false, colour: seriesColour(s) });
      });
      if (stacked) model.description += " Series are stacked.";
      if (lineAt !== undefined)
        model.description += ` ${data.series[lineAt]?.name} is a line; the rest are columns.`;
      else if (spec.type === "combo")
        model.description += " Only one series has numbers, so the chart shows columns.";
      drawTrends(data.series, x);
    }
  }
  model.empty = model.marks.length === 0;
  return model;
}
