// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
export type XValue = number | Date | string;
export interface Point {
  x: XValue;
  y: number;
  label?: string;
}
export interface Series {
  id: string;
  label: string;
  points: readonly Point[];
}
export interface ChartBase {
  title: string;
  description?: string;
  height?: number;
  className?: string;
  showTitle?: boolean;
}
export interface LineChartProps extends ChartBase {
  series: readonly Series[];
  unit: string;
  yDomain?: [number, number];
  formatX?: (t: number) => string;
  formatY?: (v: number) => string;
  /** The value in full, for a point and the table, where the axis has room only for less. */
  formatValue?: (v: number) => string;
  /** Table headings for the day (or other x), the value and the points' labels. */
  columns?: readonly [x: string, value: string, label: string];
  /** Called with the series' id and the point's place in it when a point is chosen. */
  onSelect?: (seriesId: string, index: number) => void;
  /** The point chosen before, which stays marked and is where the keyboard starts. */
  chosen?: { series: string; index: number } | undefined;
  band?: { from: number; to: number; label: string };
  events?: readonly { x: XValue; label: string }[];
}
export interface BarChartProps extends ChartBase {
  data: readonly { id: string; label: string; value: number }[];
  unit: string;
  orientation?: "vertical" | "horizontal";
  /** Extend the numeric axis to round, labelled bounds that include every bar. */
  roundDomain?: boolean;
  formatY?: (v: number) => string;
  /** The value in full, for a bar and the table. */
  formatValue?: (v: number) => string;
  /** Table headings for the labels and the values. */
  columns?: readonly [label: string, value: string];
}
export interface ScatterChartProps extends ChartBase {
  points: readonly { id: string; x: number; y: number; label?: string }[];
  xLabel: string;
  yLabel: string;
  xUnit?: string;
  yUnit?: string;
  trend?: boolean;
  /** Whether the caption gives the trend's r and n. True unless set. */
  statistics?: boolean;
  formatX?: (v: number) => string;
  formatY?: (v: number) => string;
  /** The values in full, for a dot and the table, where the axes have room only for less. */
  formatXValue?: (v: number) => string;
  formatYValue?: (v: number) => string;
  /** Table heading for the dots' labels. */
  labelColumn?: string;
  /** Called with a dot's id when it is chosen. */
  onSelect?: (id: string) => void;
  /** The dot chosen before, which stays marked and is where the keyboard starts. */
  chosen?: string | undefined;
}
export interface TimelineChartProps extends ChartBase {
  formatX?: (t: number) => string;
  lanes: readonly {
    id: string;
    label: string;
    items: readonly {
      id: string;
      start: XValue;
      end?: XValue;
      label: string;
      tone?: "neutral" | "active" | "past";
    }[];
  }[];
  range?: [XValue, XValue];
  now?: XValue;
}
export interface SparklineProps {
  values: readonly number[];
  label: string;
  /** How its spoken summary tells a value. */
  format?: (v: number) => string;
}
export interface StatTileProps {
  label: string;
  value: string | number;
  unit?: string;
  delta?: { value: string; direction: "up" | "down" | "flat"; good?: boolean };
  sparkline?: readonly number[];
  footnote?: string;
}
export interface LegendProps {
  series: readonly Pick<Series, "id" | "label">[];
}
