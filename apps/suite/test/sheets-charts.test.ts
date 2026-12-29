// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex GPT-6.1-Sol
import { describe, expect, it, vi } from "vitest";
import {
  chartData,
  chartModel,
  detectHeaders,
  numeric,
  type SvgChartModel,
  seriesColour,
  suggestTitle,
} from "../src/apps/sheets/lib/charts/model";
import {
  chartSource,
  chartValues,
  parseChartRange,
  specValues,
} from "../src/apps/sheets/lib/charts/range";
import {
  type ChartSpec,
  chartRoom,
  chartSpecSchema,
  chartStored,
  chartTypeName,
  chartTypes,
  chartViews,
  readCharts,
  validateChartSnapshot,
  withCharts,
} from "../src/apps/sheets/lib/charts/spec";
import type { Snapshot } from "../src/apps/sheets/lib/contract";
import { harness, snapshot } from "./sheets-workbook-helpers";

const spec: ChartSpec = {
  id: "chart1",
  sheetId: "data",
  type: "column",
  range: "A1:C4",
  title: "Sales",
  legend: true,
  series: "columns",
};
const values = [
  ["Month", "Sales", "Costs"],
  ["Jan", 10, -5],
  ["Feb", "20", null],
  ["Mar", -10, "missing"],
];
const source = (): Snapshot => ({
  sheets: {
    data: {
      name: "Data",
      rowCount: 20,
      columnCount: 10,
      cellData: { 0: { 0: { v: "Header" } }, 1: { 0: { f: "=1+1", v: 2 } } },
    },
  },
});

function expectFiniteGeometry(model: SvgChartModel) {
  for (const item of [...model.marks, ...model.labels]) {
    for (const value of Object.values(item)) {
      if (typeof value === "number") expect(Number.isFinite(value)).toBe(true);
    }
  }
  for (const mark of model.marks) {
    if (mark.kind === "path") expect(mark.d).not.toMatch(/NaN|Infinity/);
  }
}

describe("chart A1 sources", () => {
  it("parses absolute cells and sheet-qualified rectangles", () => {
    expect(parseChartRange(" $b$2:C4 ")).toMatchObject({
      startRow: 1,
      endRow: 3,
      startColumn: 1,
      endColumn: 2,
      a1: "$B$2:C4",
    });
    expect(parseChartRange("A1")).toMatchObject({ startRow: 0, endRow: 0 });
    expect(chartSource(source(), "data", "'Data'!A1:B2").range.sheet).toBe("Data");
    expect(parseChartRange("A1:CV100").endColumn).toBe(99);
  });
  it.each([
    "",
    "A0",
    "B2:A1",
    "B1:A2",
    "A1,B2",
    "A:A",
    "1:2",
    "A1:B2:C3",
    "A9007199254740992",
  ])("rejects invalid or unbounded range %s", (range) => {
    expect(() => parseChartRange(range)).toThrow();
    expect(chartSpecSchema.safeParse({ ...spec, range }).success).toBe(false);
  });
  it("validates identity, qualifiers, dimensions and cached values", () => {
    expect(() => chartSource(source(), "missing", "A1")).toThrow("existing sheet");
    expect(() => chartSource(source(), "__proto__", "A1")).toThrow("existing sheet");
    expect(() => chartSource({}, "missing", "A1")).toThrow("existing sheet");
    expect(() => chartSource(source(), "data", "Other!A1")).toThrow("this chart's sheet");
    expect(() => chartSource(source(), "data", "A21")).toThrow("beyond");
    expect(() => chartSource(source(), "data", "K1")).toThrow("beyond");
    expect(chartValues(source(), "data", "A1:B3")).toEqual([
      ["Header", null],
      [2, null],
      [null, null],
    ]);
    const empty = source();
    delete (empty.sheets as Record<string, Snapshot>).data?.cellData;
    expect(chartValues(empty, "data", "A1")).toEqual([[null]]);
  });
  it("separates persisted source validity from the rendering limit and retains deleted sources", () => {
    const data = source();
    const sheet = (data.sheets as Record<string, Snapshot>).data as Snapshot;
    sheet.rowCount = 10001;
    expect(parseChartRange("A1:A10001").endRow).toBe(10000);
    expect(readCharts(withCharts(data, [{ ...spec, range: "A1:A10001" }]), true)).toEqual({
      charts: [{ ...spec, range: "A1:A10001" }],
      issues: [],
    });
    expect(() => chartValues(data, "data", "A1:A10001")).toThrow("Range too large to chart");
    expect(chartValues(data, "data", "A1:A10000")).toHaveLength(10000);
    expect(() => chartValues(data, "data", null)).toThrow("Data range deleted");
    const deleted = withCharts(data, [{ ...spec, range: null }]);
    expect(readCharts(deleted, true)).toEqual({ charts: [{ ...spec, range: null }], issues: [] });
    expect(readCharts({ ...deleted, sheets: {} }, true).charts).toEqual([]);
  });
});

// A column of dates used to be drawn as amounts of 46,034.
it("reads dates as their text, except along a scatter chart", () => {
  const cell = (v: unknown, pattern?: string) => ({ v, ...(pattern && { s: { n: { pattern } } }) });
  const book = {
    styles: { day: { n: { pattern: "dd/mm/yyyy" } } },
    sheets: {
      data: {
        name: "Data",
        rowCount: 9,
        columnCount: 9,
        cellData: {
          0: { 0: { v: 46_034, s: "day" }, 1: cell(46_034, "mmm yyyy"), 2: cell(5, "0.0") },
          1: { 0: cell(0.5, "hh:mm"), 1: cell(1e20, "d/m"), 2: cell("x", "d/m") },
        },
      },
    },
  } as unknown as Snapshot;
  const all = { ...spec, range: "A1:C2" };
  expect(specValues(book, all)).toEqual([
    ["12 Jan 2026", "Jan 2026", 5],
    [0.5, 1e20, "x"],
  ]);
  expect(specValues(book, { ...all, type: "scatter" })[0]?.[0]).toBe(46_034);
});

describe("headers and numeric data", () => {
  it("recognises either text edge, both, blank corners and numeric text", () => {
    expect(detectHeaders(values)).toEqual({ row: true, column: true });
    expect(
      detectHeaders([
        ["x", "y"],
        [1, 2],
      ]),
    ).toEqual({ row: true, column: false });
    expect(
      detectHeaders([
        ["Jan", 1],
        ["Feb", 2],
      ]),
    ).toEqual({ row: false, column: true });
    expect(
      detectHeaders([
        [1, 2],
        [3, 4],
      ]),
    ).toEqual({ row: false, column: false });
    expect(
      detectHeaders([
        [null, "Sales"],
        ["Jan", 1],
      ]),
    ).toEqual({ row: true, column: true });
    expect(detectHeaders([])).toEqual({ row: false, column: false });
    expect(detectHeaders([["Value"], [1]])).toEqual({ row: true, column: false });
    expect(detectHeaders([["1", "2"]])).toEqual({ row: false, column: false });
    expect(
      detectHeaders([
        [false, "text", 1],
        [undefined, 2],
      ]),
    ).toEqual({ row: false, column: false });
    expect(
      detectHeaders([
        [null, "name", undefined, null],
        [null, 1],
      ]),
    ).toEqual({ row: true, column: false });
    expect(detectHeaders([["", "name", false]])).toEqual({ row: false, column: false });
    expect(
      [null, undefined, true, {}, "", " ", "text", Infinity, "Infinity", NaN].map(numeric),
    ).toEqual(Array(10).fill(null));
    expect([0, -2, " 3.5 ", "1e2"].map(numeric)).toEqual([0, -2, 3.5, 100]);
    expect(seriesColour(5)).toBe("var(--chart-1)");
  });
  it("transposes row series and pads ragged cells without mutating inputs", () => {
    expect(chartData(spec, values)).toEqual({
      labels: ["Jan", "Feb", "Mar"],
      series: [
        { name: "Sales", values: [10, 20, -10] },
        { name: "Costs", values: [-5, null, null] },
      ],
    });
    const transposed = (values[0] as unknown[]).map((_, i) => values.map((row) => row[i]));
    expect(chartData({ ...spec, series: "rows" }, transposed)).toEqual(chartData(spec, values));
    expect(chartData(spec, [[1, 2], [3]])).toEqual({
      labels: ["Item 1", "Item 2"],
      series: [
        { name: "Series 1", values: [1, 3] },
        { name: "Series 2", values: [2, null] },
      ],
    });
    expect(chartData(spec, [["Header", "Second"]]).series).toHaveLength(2);
    expect(
      chartData(spec, [
        ["", 1],
        ["Label", 2],
        [null, 3],
      ]).labels,
    ).toEqual(["", "Label", ""]);
    expect(chartData(spec, [])).toEqual({ labels: [], series: [] });
    expect(values[0]).toEqual(["Month", "Sales", "Costs"]);
  });
});

describe("pure SVG models", () => {
  it.each([NaN, Infinity, -Infinity])("detects non-finite numeric geometry %s directly", (x) => {
    const model = chartModel(spec, values);
    model.marks.push({ kind: "circle", x, y: 1, radius: 1, colour: seriesColour(0) });
    expect(() => expectFiniteGeometry(model)).toThrow();
    model.marks.pop();
    model.labels.push({ x: 1, y: x, text: "Bad geometry" });
    expect(() => expectFiniteGeometry(model)).toThrow();
  });
  it("detects non-finite coordinates in generated path strings separately", () => {
    const model = chartModel(spec, values);
    model.marks.push({ kind: "path", d: "MNaN Infinity", fill: false, colour: seriesColour(0) });
    expect(() => expectFiniteGeometry(model)).toThrow();
  });
  it.each(chartTypes)("renders %s, empty, nonnumeric, zero and negative sources", (type) => {
    const chart = { ...spec, type };
    const model = chartModel(chart, values);
    expect(model.title).toBe("Sales");
    expect(model.description).toContain("Sales: 3 values, -10 to 20.");
    expect(model.marks.length).toBeGreaterThan(0);
    expectFiniteGeometry(model);
    expect(chartModel(chart, []).empty).toBe(true);
    expect(
      chartModel(chart, [
        [null, false],
        ["text", "?"],
      ]).empty,
    ).toBe(true);
    const zero = chartModel({ ...chart, title: "", legend: false }, [
      [0, 0],
      [0, 0],
    ]);
    expect(zero.title).toBe(`${chartTypeName(type).toLowerCase()} chart`);
    expect(zero.legend).toEqual([]);
    expectFiniteGeometry(zero);
    const negatives = chartModel(chart, [
      [-1, -2],
      [-3, -4],
    ]);
    expect(negatives.empty).toBe(type === "pie");
    expectFiniteGeometry(negatives);
    expect(
      chartModel({ ...chart, legend: false }, [
        [2, 10],
        [1, null],
      ]).legend,
    ).toEqual([]);
    expectFiniteGeometry(
      chartModel(chart, [
        [Number.MAX_VALUE, -Number.MAX_VALUE],
        [1, 0],
      ]),
    );
  });
  it("leaves a text column out of the series and the legend", () => {
    const rows = [
      ["Item", "Paid by", "Cost"],
      ["Flights", "Ada", 420],
      ["Hotel", "Sam", 380],
    ];
    for (const type of ["column", "line", "bar"] as const) {
      const model = chartModel({ ...spec, type, legend: true }, rows);
      expect(model.legend.map(({ name }) => name)).toEqual(["Cost"]);
      expect(model.description).not.toContain("Paid by");
    }
    expect(chartModel({ ...spec, type: "pie" }, rows).marks).toHaveLength(2);
  });

  it("keeps axis text readable: short numbers, and names that never overlap", () => {
    const rows = Array.from({ length: 40 }, (_, i) => [`Accommodation ${i}`, i * 12_345]);
    const texts = (type: "column" | "bar") =>
      chartModel({ ...spec, type }, rows).labels.map(({ text }) => text);
    const named = (type: "column" | "bar") => texts(type).filter((text) => /^A/.test(text));
    expect(named("column")).toHaveLength(6);
    expect(texts("column").slice(0, 4)).toEqual(["0", "200k", "400k", "600k"]);
    expect(texts("column")).toContain("Accom…");
    expect(named("bar")).toHaveLength(8);
    expect(texts("bar")).toContain("Accommodatio…");
    const numbers = (value: number) => chartModel({ ...spec, type: "line" }, [["a", value]]);
    const axis = (value: number) =>
      numbers(value)
        .labels.map(({ text }) => text)
        .filter((text) => text !== "a");
    expect(axis(1234.567)).toEqual(["0", "500", "1000", "1500"]);
    expect(axis(0.3)).toEqual(["0", "0.1", "0.2", "0.3"]);
    expect(axis(-7)).toEqual(["-8", "-6", "-4", "-2", "0"]);
    expect(axis(1.234e20)).toEqual(["0", "5E19", "1E20", "1.5E20"]);
    expect(axis(0)).toEqual(["0", "1"]);
  });

  it("draws columns and bars across zero and retains independent series", () => {
    const columns = chartModel(spec, values);
    const rects = columns.marks.filter((m) => m.kind === "rect");
    expect(rects).toHaveLength(4);
    expect(rects[0]?.y).toBeCloseTo(30 + 200 / 3);
    expect(rects[0]?.height).toBeCloseTo(200 / 3);
    expect(rects[2]?.y).toBeGreaterThan(rects[0]?.y as number);
    const bars = chartModel({ ...spec, type: "bar" }, values);
    expect(bars.marks.every((m) => m.kind === "rect" && m.width >= 0 && m.height > 0)).toBe(true);
    expect(bars.labels.map((l) => l.text)).toContain("Jan");
    expect(columns.legend.map((l) => l.name)).toEqual(["Sales", "Costs"]);
    const smallest = chartModel(spec, [
      ["", "Sales"],
      ["Jan", Number.MIN_VALUE],
    ]);
    expect(smallest.marks).toHaveLength(1);
    expect(smallest.grid.every(({ y1 }) => Number.isFinite(y1))).toBe(true);
  });
  it("stacks columns and bars, up and down from zero", () => {
    const rows = [
      ["Month", "A", "B", "C"],
      ["Jan", 10, 20, -5],
      ["Feb", null, 5, -5],
    ];
    const rects = (type: "column" | "bar") => {
      const model = chartModel({ ...spec, type, stacked: true }, rows);
      expectFiniteGeometry(model);
      return model.marks.filter((mark) => mark.kind === "rect");
    };
    const [a, b, c] = rects("column").filter(({ says }) => says?.startsWith("Jan"));
    if (!a || !b || !c) throw new Error("missing parts");
    expect([b.x, b.width]).toEqual([a.x, a.width]);
    expect(b.y + b.height).toBeCloseTo(a.y);
    expect(b.height).toBeCloseTo(2 * a.height);
    expect(c.y).toBeCloseTo(a.y + a.height);
    const [left, right] = rects("bar").filter(({ says }) => says?.startsWith("Jan"));
    expect(right?.x).toBeCloseTo((left?.x ?? 0) + (left?.width ?? 0));
    // Lines are never stacked.
    expect(chartModel({ ...spec, type: "line", stacked: true }, rows).marks).toEqual(
      chartModel({ ...spec, type: "line" }, rows).marks,
    );
  });

  const paths = (model: SvgChartModel) =>
    model.marks.flatMap((mark) => (mark.kind === "path" ? [mark] : []));
  it("fills the area under each line, and leaves a gap where a number is missing", () => {
    const rows = [
      ["Day", "A", "B"],
      ["Mon", 10, 5],
      ["Tue", 20, null],
      ["Wed", 10, 5],
      ["Thu", 0, 10],
    ];
    const model = chartModel({ ...spec, type: "area" }, rows);
    expectFiniteGeometry(model);
    const [a, b, ...lines] = paths(model);
    expect(a?.d).toBe("M100 130 L200 30 L300 130 L400 230 L400 230 L300 230 L200 230 L100 230 Z");
    // Monday stands alone beside the gap: a point, with nothing to fill.
    expect(b?.d).toBe("M300 180 L400 130 L400 230 L300 230 Z");
    expect([a?.fill, a?.opacity, a?.says]).toEqual([true, 0.3, undefined]);
    expect(lines.map(({ d }) => d)).toEqual([
      "M100 130 L200 30 L300 130 L400 230",
      "M100 180 M300 180 L400 130",
    ]);
    const points = model.marks.filter(({ kind }) => kind === "circle");
    expect(points.map(({ says }) => says)).toContain("Thu, B: 10");
    expect(points).toHaveLength(7);
    // Every area is under every point, which can then be pointed at.
    expect(model.marks.slice(0, 2)).toEqual([a, b]);
  });

  it("stacks areas on a running total, with nothing where a number is missing", () => {
    const rows = [
      ["Day", "A", "B"],
      ["Mon", 10, 10],
      ["Tue", 20, null],
      ["Wed", 20, -10],
    ];
    const model = chartModel({ ...spec, type: "area", stacked: true }, rows);
    const [, b, , top] = paths(model);
    const x = [0.5, 1.5, 2.5].map((i) => 50 + (i * 400) / 3);
    expect(b?.d).toBe(
      `M${x[0]} 30 L${x[1]} 30 L${x[2]} 130 L${x[2]} 30 L${x[1]} 30 L${x[0]} 130 Z`,
    );
    expect(top?.d).toBe(`M${x[0]} 30 L${x[1]} 30 L${x[2]} 130`);
    expect(model.marks.filter(({ kind }) => kind === "circle")).toHaveLength(5);
    expect(model.marks.map(({ says }) => says)).toContain("Wed, B: -10");
    expect(model.description).toContain("Series are stacked.");
    expect(chartModel({ ...spec, type: "area" }, rows).description).not.toContain("stacked");
  });

  it("draws the last series of a combined chart as a line over the columns", () => {
    const rows = [
      ["Month", "Rent", "Food", "Target"],
      ["Jan", 10, 20, 15],
      ["Feb", 20, 10, 15],
    ];
    const model = chartModel({ ...spec, type: "combo" }, rows);
    const columns = chartModel(
      spec,
      rows.map((row) => row.slice(0, 3)),
    );
    expect(model.marks.slice(0, 4)).toEqual(columns.marks);
    expect(model.marks.slice(4).map(({ kind }) => kind)).toEqual(["circle", "circle", "path"]);
    expect(model.marks[4]).toMatchObject({ x: 150, y: 80, says: "Jan, Target: 15" });
    expect(model.legend.map(({ name }) => name)).toEqual(["Rent", "Food", "Target"]);
    expect(model.description).toContain("Target is a line; the rest are columns.");
    // One series alone is columns.
    const alone = chartModel(
      { ...spec, type: "combo" },
      rows.map((row) => row.slice(0, 2)),
    );
    expect(alone.marks.map(({ kind }) => kind)).toEqual(["rect", "rect"]);
    expect(alone.description).not.toContain("line");
  });

  it("explains the columns in a saved combined chart with one numeric series", () => {
    const model = chartModel({ ...spec, type: "combo" }, [
      ["Month", "Sales", "Notes"],
      ["Jan", 10, "text"],
      ["Feb", 12, null],
    ]);
    expect(model.marks.map(({ kind }) => kind)).toEqual(["rect", "rect"]);
    expect(model.description).toContain("Only one series has numbers, so the chart shows columns.");
  });

  it("draws a straight trend line through the points of a line chart, and says where it goes", () => {
    const rows = [
      ["Month", "Up", "Flat", "One"],
      ["Jan", 0, 0.1, 3],
      ["Feb", 0, 0.1, null],
      ["Mar", 30, 0.1, null],
    ];
    const model = chartModel({ ...spec, type: "line", trend: true }, rows);
    const trends = paths(model).filter(({ dashed }) => dashed);
    expect(trends.map(({ says }) => says)).toEqual([
      "Trend of Up: -5 to 25",
      "Trend of Flat: 0.1 to 0.1",
    ]);
    expect(trends[0]).toMatchObject({ fill: false, colour: seriesColour(0) });
    expect(model.description).toContain("Trend of Up: -5 to 25. Trend of Flat: 0.1 to 0.1.");
    // The axis reaches as far as the line does.
    expect(model.labels[0]?.text).toBe("-10");
    // Other kinds have none, and neither has a chart that did not ask.
    for (const other of [{ type: "column", trend: true }, { type: "line" }] as const)
      expect(paths(chartModel({ ...spec, ...other }, rows)).some(({ dashed }) => dashed)).toBe(
        false,
      );
  });

  it("draws a scatter chart's trend against its x values", () => {
    const trend = (rows: unknown[][]) => {
      const model = chartModel({ ...spec, type: "scatter", trend: true }, rows);
      expectFiniteGeometry(model);
      return paths(model);
    };
    expect(
      trend([
        ["x", "y"],
        [10, 20],
        [0, 0],
        [null, 99],
        [5, 10],
      ]),
    ).toMatchObject([{ says: "Trend of y: 0 to 20", dashed: true }]);
    // Points straight above one another, or a single one, have no trend.
    expect(
      trend([
        [1, 1],
        [1, 5],
      ]),
    ).toEqual([]);
    expect(trend([[1, 1]])).toEqual([]);
    const huge = trend([
      [1, -Number.MAX_VALUE],
      [2, -Number.MAX_VALUE],
      [3, Number.MAX_VALUE],
    ]);
    expect(huge[0]?.d).not.toMatch(/NaN|Infinity/);
  });

  it("opens a chart whose trend setting it does not know, without the trend", () => {
    const place = { row: 1, column: 1, dx: 0, dy: 0, width: 300, height: 200 };
    const read = (more: object) =>
      readCharts({ ...source(), charts: { version: 1, entries: [{ ...spec, ...more }] } });
    expect(read({ trend: true, place }).charts).toEqual([{ ...spec, trend: true, place }]);
    expect(read({ trend: "curve", place }).charts).toEqual([{ ...spec, place }]);
    expect(read({ trend: true, place: 1 }).charts).toEqual([{ ...spec, trend: true }]);
    expect(read({ trend: "curve", place: 1 }).charts).toEqual([spec]);
  });

  it("has a line for each number on an axis, and says what every part shows", () => {
    const columns = chartModel(spec, values);
    expect(columns.grid.map(({ y1 }) => y1)).toEqual(
      columns.labels.filter(({ text }) => /\d/.test(text)).map(({ y }) => y - 5),
    );
    expect(columns.marks.map(({ says }) => says)).toContain("Feb, Sales: 20");
    const bars = chartModel({ ...spec, type: "bar" }, values);
    expect(bars.grid.every(({ x1, x2 }) => x1 === x2)).toBe(true);
    const pie = chartModel({ ...spec, type: "pie" }, [
      ["Rent", 1234.5],
      ["Food", 1234.5],
    ]);
    expect(pie.marks[0]?.says).toBe("Rent: 1,234.5 (50%)");
    expect(chartModel({ ...spec, type: "pie" }, [["All", 1]]).marks[0]?.says).toBe("All: 1 (100%)");
    const dots = chartModel({ ...spec, type: "scatter" }, [
      ["X", "Y"],
      [1, 10],
      [2, 20],
    ]);
    expect(dots.marks[1]?.says).toBe("Y: 2, 20");
  });

  it("names a chart after its headings", () => {
    const named = (rows: unknown[][]) => suggestTitle({ ...spec, title: "" }, rows);
    expect(named(values)).toBe("Sales and Costs by Month");
    expect(
      named([
        ["", "Sales"],
        ["Jan", 1],
      ]),
    ).toBe("Sales");
    expect(
      named([
        ["M", "A", "B", "C"],
        ["Jan", 1, 2, 3],
      ]),
    ).toBe("A, B and C by M");
    expect(
      named([
        ["M", "A", "B", "C", "D"],
        ["Jan", 1, 2, 3, 4],
      ]),
    ).toBe("");
    expect(
      named([
        [1, 2],
        [3, 4],
      ]),
    ).toBe("");
  });

  it("breaks lines at missing values and keeps isolated points visible", () => {
    const model = chartModel({ ...spec, type: "line" }, [[1], [null], [2], [3]]);
    expect(model.marks.filter((m) => m.kind === "circle")).toHaveLength(3);
    const path = model.marks.find((m) => m.kind === "path");
    expect(path?.kind === "path" && path.d.match(/M/g)).toHaveLength(2);
    expect(path?.kind === "path" && path.d.match(/L/g)).toHaveLength(1);
    expect(chartModel(spec, [[1, "bad"]]).legend).toHaveLength(1);
  });
  it("uses only positive first-series pie slices, including a full circle", () => {
    const pie = chartModel({ ...spec, type: "pie" }, [
      ["Label", "Value"],
      ["A", 3],
      ["B", 1],
      ["C", -2],
      ["D", null],
    ]);
    expect(pie.legend.map((l) => l.name)).toEqual(["A", "B"]);
    expect(pie.marks).toHaveLength(2);
    expect(pie.marks[0]).toMatchObject({ kind: "path", fill: true });
    expect(pie.marks[0]?.kind === "path" && pie.marks[0].d).toContain("A100 100 0 1 1");
    expect(chartModel({ ...spec, type: "pie" }, [[2]]).marks[0]).toMatchObject({
      kind: "circle",
      radius: 100,
    });
  });
  it("pairs numeric scatter x/y values and omits unpaired cells", () => {
    const model = chartModel({ ...spec, type: "scatter" }, [
      ["X", "Y", "Z"],
      [1, 10, 5],
      [2, null, 6],
      [null, 3, 4],
      [3, 15, null],
    ]);
    expect(model.marks).toHaveLength(4);
    expect(model.legend.map((l) => l.name)).toEqual(["Y", "Z"]);
    expect(chartModel({ ...spec, type: "scatter" }, [[1], [2]]).empty).toBe(true);
  });
});

it("validates versioned specs through the real workbook create/save/open path", async () => {
  const h = await harness();
  const book = await h.service.create({
    title: "Charts",
    snapshot: withCharts(snapshot(), [spec]),
  });
  expect(readCharts(book.snapshot)).toEqual({ charts: [spec], issues: [] });
  expect(readCharts((await h.service.open(book.container)).snapshot).charts).toEqual([spec]);
  const changed = {
    ...spec,
    type: "pie" as const,
    title: "Updated",
    legend: false,
    series: "rows" as const,
  };
  await h.service.save(book.container, withCharts(book.snapshot, [changed]), book.version);
  const opened = await h.service.open(book.container);
  expect(readCharts(opened.snapshot).charts).toEqual([changed]);
  expect(
    h.calls.find((c) => c.method === "PUT" && c.url.endsWith("workbook.json"))?.init.body,
  ).toContain('"version":1');
  const copy = await h.service.copy(book.container, "Copied chart");
  expect(readCharts(copy.snapshot).charts).toEqual([changed]);
  await h.service.save(book.container, withCharts(opened.snapshot, []), opened.version);
  expect(readCharts((await h.service.open(book.container)).snapshot).charts).toEqual([]);
});

it("normalizes a qualified source before a sheet rename, save and reopen", async () => {
  const h = await harness();
  const book = await h.service.create({
    title: "Stable chart source",
    snapshot: withCharts(snapshot(), [{ ...spec, range: "'Data'!A1:B3" }]),
  });
  expect(readCharts(book.snapshot).charts[0]?.range).toBe("A1:B3");
  const renamed = structuredClone(book.snapshot);
  const sheet = (renamed.sheets as Record<string, Snapshot>).data as Snapshot;
  sheet.name = "Renamed data";
  await h.service.save(book.container, renamed, book.version);
  const reopened = await h.service.open(book.container);
  expect(readCharts(reopened.snapshot).charts).toEqual([{ ...spec, range: "A1:B3" }]);
  expect(chartValues(reopened.snapshot, "data", "A1:B3")).toEqual(
    chartValues(book.snapshot, "data", "A1:B3"),
  );
});

it.each([
  '{"version":1,"entries":[{"title":1e309}]}',
  '{"version":1e309,"entries":[]}',
  '{"version":1,"entries":[],"extra":1e309}',
])("discards malformed chart metadata %s before strict workbook validation", async (metadata) => {
  const h = await harness();
  const book = await h.service.create({ title: "Existing cells", snapshot: snapshot() });
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  try {
    await h.fetch(`${book.container}workbook.json`, {
      method: "PUT",
      body: JSON.stringify(book.snapshot).replace(/}$/, `,"charts":${metadata}}`),
    });
    const opened = await h.service.open(book.container);
    expect(readCharts(opened.snapshot).charts).toEqual([]);
    expect(chartValues(opened.snapshot, "data", "A1:B2")).toEqual([
      ["Label", "Amount"],
      ["Text, quoted", "42.5"],
    ]);
    expect(opened.snapshot.sheets).toEqual(book.snapshot.sheets);
  } finally {
    warn.mockRestore();
  }
});

it("retains valid charts beside overflowing metadata and rejects non-finite workbook cells", async () => {
  const h = await harness();
  const book = await h.service.create({ title: "Strict cells", snapshot: snapshot() });
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  try {
    const stored = JSON.stringify(withCharts(book.snapshot, [spec])).replace(
      '"entries":[',
      '"entries":[{"title":1e309},',
    );
    await h.fetch(`${book.container}workbook.json`, { method: "PUT", body: stored });
    expect(readCharts((await h.service.open(book.container)).snapshot).charts).toEqual([spec]);
    await h.fetch(`${book.container}workbook.json`, {
      method: "PUT",
      body: stored.replace('"v":"42.5"', '"v":1e309'),
    });
    await expect(h.storage.loadSnapshot(book.container)).rejects.toThrow("JSON");
    for (const json of ["null", "[]", "1", "{"]) {
      await h.fetch(`${book.container}workbook.json`, { method: "PUT", body: json });
      await expect(h.storage.loadSnapshot(book.container)).rejects.toThrow();
    }
  } finally {
    warn.mockRestore();
  }
});

it("ignores and reports invalid entries without losing valid charts or the sheet", async () => {
  const h = await harness();
  const book = await h.service.create({ title: "Tolerant", snapshot: snapshot() });
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  try {
    const bad = {
      ...book.snapshot,
      charts: {
        version: 1,
        entries: [
          spec,
          { ...spec, id: "invalid", type: "unknown" },
          spec,
          { ...spec, id: "gone", sheetId: "missing" },
          { ...spec, id: "bounds", range: "ZZZ1" },
        ],
      },
    };
    // Write deliberately malformed stored JSON, bypassing the storage validator.
    await h.fetch(`${book.container}workbook.json`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(bad),
    });
    const opened = await h.service.open(book.container);
    expect(readCharts(opened.snapshot).charts).toEqual([spec]);
    expect(opened.snapshot.sheets).toEqual(book.snapshot.sheets);
    expect(warn).toHaveBeenCalledTimes(4);
    expect(warn).toHaveBeenCalledWith("Sheets: Ignored invalid chart entry 2");
    await h.service.save(book.container, bad, opened.version);
    expect(readCharts((await h.service.open(book.container)).snapshot).charts).toEqual([spec]);
    const invalidCreate = await h.service.create({ title: "Invalid create", snapshot: bad });
    expect(readCharts(invalidCreate.snapshot).charts).toEqual([spec]);
    for (const charts of [
      { version: 2, entries: [spec] },
      { version: 1, entries: "invalid" },
      null,
    ]) {
      await h.fetch(`${book.container}workbook.json`, {
        method: "PUT",
        body: JSON.stringify({ ...book.snapshot, charts }),
      });
      expect(readCharts((await h.service.open(book.container)).snapshot).charts).toEqual([]);
    }
    expect(readCharts(snapshot())).toEqual({ charts: [], issues: [] });
    expect(readCharts(validateChartSnapshot(snapshot())).charts).toEqual([]);
  } finally {
    warn.mockRestore();
  }
});

it("plots finite stacked values and labels even when their totals need a larger exponent", () => {
  for (const type of ["column", "area", "bar"] as const) {
    const huge = Number.MAX_VALUE;
    const model = chartModel({ ...spec, type, stacked: true }, [
      [huge, huge],
      [-huge, -huge],
    ]);
    expectFiniteGeometry(model);
    expect(model.labels.every(({ text }) => !/∞|NaN|Infinity/.test(text))).toBe(true);
    expect(model.labels.map(({ text }) => text)).toContain("4E308");
    expectFiniteGeometry(
      chartModel({ ...spec, type, stacked: true }, [
        [huge, null],
        [huge, huge],
      ]),
    );
  }
});

it("keeps newer chart options and chart kinds through a cell save and an edit to a known chart", () => {
  const newer = { ...spec, id: "new", type: "future", format: { colours: ["blue"] } };
  const old = {
    ...spec,
    palette: "cool",
    place: { row: 0, column: 0, width: 200, height: 200, dx: 1, dy: 2, align: "right" },
  };
  const saved = { ...source(), charts: { version: 1, style: "theme", entries: [old, newer] } };
  const opened = validateChartSnapshot(saved);
  expect(opened).toEqual(saved);
  const next = withCharts(
    opened,
    readCharts(opened).charts.map((chart) => ({ ...chart, title: "Updated" })),
  );
  expect(next.charts).toEqual({ ...saved.charts, entries: [{ ...old, title: "Updated" }, newer] });
  expect(withCharts(next, []).charts).toEqual({ ...saved.charts, entries: [newer] });
  const future = { ...saved, charts: { version: 2, data: [newer] } };
  expect(validateChartSnapshot(future)).toEqual(future);
  expect(withCharts(future, [])).toEqual(future);
});

it("keeps an unfamiliar chart position and its settings through validation and an unrelated chart edit", () => {
  const future = {
    ...spec,
    id: "new",
    place: { anchor: "below", offset: { x: 1, y: 2 } },
    trend: { kind: "curve" },
  };
  const saved = { ...source(), charts: { version: 1, entries: [spec, future] } };
  expect(validateChartSnapshot(saved)).toEqual(saved);
  const rest = readCharts(saved).charts.filter((chart) => chart.id !== spec.id);
  expect(withCharts(saved, rest).charts).toEqual({ version: 1, entries: [future] });
});

it("preserves chart data above the drawing limit without adding entries", () => {
  const entries = Array.from({ length: 101 }, (_, i) => ({ ...spec, id: String(i) }));
  const full = { ...source(), charts: { version: 1, entries } };
  expect(readCharts(full).charts).toEqual([]);
  expect(chartRoom(full)).toBe(0);
  expect(withCharts(full, [])).toEqual(full);
});

it("keeps unfamiliar trend and series options until the person changes them", () => {
  const old = { ...spec, type: "line", trend: "curve" };
  const newer = { ...spec, id: "next", series: "pivot" };
  const book = { ...source(), charts: { version: 1, entries: [old, newer] } };
  const { charts } = readCharts(book, true);
  expect(charts).toEqual([{ ...spec, type: "line" }]);
  expect(withCharts(book, charts)).toEqual(book);
  expect(
    withCharts(
      book,
      charts.map((chart) => ({ ...chart, trend: true })),
    ).charts,
  ).toEqual({
    version: 1,
    entries: [{ ...old, trend: true }, newer],
  });
});

it("shows at most one placeholder per chart and takes only safe labels and positions", () => {
  const chart = { ...spec, type: "future", title: { text: "Title" }, place: -1 };
  const book = { charts: { version: 1, entries: [null, chart, chart] } };
  expect(chartViews(book)).toMatchObject([{ id: spec.id, title: "", unavailable: true }]);
  expect(chartViews(book)[0]).not.toHaveProperty("place");
});

it("recognises a chart identity separately from the options it can draw", () => {
  const book = { charts: { version: 1, entries: [null, { id: "x", type: "new" }] } };
  expect(chartStored(book, "x")).toBe(true);
  expect(chartStored(book, "other")).toBeFalsy();
  expect(chartStored({}, "x")).toBeFalsy();
});
