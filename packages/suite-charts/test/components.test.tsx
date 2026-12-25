// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  BarChart,
  Legend,
  LineChart,
  ScatterChart,
  Sparkline,
  StatTile,
  TimelineChart,
} from "../src/index.js";
import type { Series } from "../src/types.js";

const series: Series[] = [
  {
    id: "a",
    label: "Morning",
    points: [
      { x: 1, y: 10, label: "First reading" },
      { x: 2, y: 20 },
      { x: 3, y: 15 },
    ],
  },
];
const other: Series = { id: "b", label: "Evening", points: [{ x: 1, y: 12 }] };
const bars = [
  { id: "a", label: "Income", value: 12 },
  { id: "b", label: "Spending", value: -8 },
  { id: "c", label: "Neither", value: 0 },
];
const scatter = [
  { id: "a", x: 1, y: 2, label: "Monday" },
  { id: "b", x: 2, y: 4 },
  { id: "c", x: 3, y: 6 },
];
const lanes = [
  {
    id: "med",
    label: "Medication",
    items: [
      { id: "active", start: "2026-01-01", label: "Current course", tone: "active" as const },
      { id: "visit", start: "2026-01-02", label: "Doctor visit" },
      {
        id: "past",
        start: "2025-12-01",
        end: "2025-12-15",
        label: "Past course",
        tone: "past" as const,
      },
    ],
  },
];
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
function chartPoints(container: HTMLElement) {
  return Array.from(container.querySelectorAll<SVGGElement>('[role="button"]'));
}

describe("shared chart contract", () => {
  const cases = [
    {
      name: "Line",
      chart: <LineChart title="Line" description="Daily values" series={series} unit="bpm" />,
      count: 3,
    },
    { name: "Bar", chart: <BarChart title="Bar" data={bars} unit="GBP" />, count: 3 },
    {
      name: "Scatter",
      chart: <ScatterChart title="Scatter" points={scatter} xLabel="Sleep" yLabel="Energy" />,
      count: 3,
    },
    {
      name: "Timeline",
      chart: <TimelineChart title="Timeline" lanes={lanes} now="2026-01-10" />,
      count: 3,
    },
  ];
  it.each(cases)("renders $name's title, labelled frame, description and every table row", ({
    name,
    chart,
    count,
  }) => {
    const { container } = render(chart);
    expect(screen.getByRole("figure", { name })).toBeTruthy();
    expect(screen.getByRole("heading", { name })).toBeTruthy();
    expect(container.querySelector("figcaption")?.textContent).toContain("Use arrow keys");
    if (name === "Line")
      expect(container.querySelector("figcaption")?.textContent).toContain("Daily values");
    const toggle = screen.getByRole("button", { name: `Show table for ${name}` });
    expect(toggle.hasAttribute("aria-pressed")).toBe(false);
    fireEvent.click(toggle);
    expect(screen.getByRole("table").querySelectorAll("tbody tr")).toHaveLength(count);
    expect(container.querySelector("svg[role='group']")).toBeNull();
    expect(screen.getByRole("button", { name: `Show chart for ${name}` })).toBe(toggle);
    expect(toggle.hasAttribute("aria-pressed")).toBe(false);
    fireEvent.click(toggle);
    expect(container.querySelector("svg[role='group']")).toBeTruthy();
  });
  it.each(cases)("provides one point tab stop, navigation and a tooltip for $name", ({ chart }) => {
    const { container } = render(chart);
    const points = chartPoints(container);
    expect(points.filter((p) => p.tabIndex === 0)).toHaveLength(1);
    act(() => points[0]?.focus());
    expect(document.activeElement).toBe(points[0]);
    expect(screen.getByRole("tooltip").textContent).toBe(points[0]?.getAttribute("aria-label"));
    expect(points[0]?.hasAttribute("aria-describedby")).toBe(false);
    if (points[0]) fireEvent.keyDown(points[0], { key: "ArrowRight" });
    expect(document.activeElement).toBe(points[1]);
    expect(screen.getByRole("tooltip").textContent).toBe(points[1]?.getAttribute("aria-label"));
    if (points[1]) fireEvent.keyDown(points[1], { key: "End" });
    expect(document.activeElement).toBe(points.at(-1));
    const last = points.at(-1);
    if (last) fireEvent.keyDown(last, { key: "Home" });
    expect(document.activeElement).toBe(points[0]);
    if (points[0]) fireEvent.keyDown(points[0], { key: "ArrowLeft" });
    expect(document.activeElement).toBe(last);
    expect(chartPoints(container).filter((p) => p.tabIndex === 0)).toHaveLength(1);
    if (last) fireEvent.keyDown(last, { key: "Escape" });
    expect(screen.queryByRole("tooltip")).toBeNull();
    if (last) fireEvent.keyDown(last, { key: "Enter" });
    expect(screen.getByRole("tooltip")).toBeTruthy();
    if (last) fireEvent.keyDown(last, { key: "ArrowDown" });
    expect(document.activeElement).toBe(points[0]);
    if (points[0]) fireEvent.keyDown(points[0], { key: "ArrowUp" });
    expect(document.activeElement).toBe(last);
    if (last) fireEvent.keyDown(last, { key: "Escape" });
    expect(screen.queryByRole("tooltip")).toBeNull();
    if (last) expect(fireEvent.keyDown(last, { key: " " })).toBe(false);
    expect(screen.getByRole("tooltip").textContent).toBe(last?.getAttribute("aria-label"));
  });
  it.each([
    <LineChart key="line" title="Empty" series={[]} unit="" />,
    <BarChart key="bar" title="Empty" data={[]} unit="" />,
    <ScatterChart key="scatter" title="Empty" points={[]} xLabel="X" yLabel="Y" />,
    <TimelineChart key="timeline" title="Empty" lanes={[]} now="2026-01-01" />,
  ])("handles empty input", (chart) => {
    render(chart);
    expect(screen.getByRole("figure", { name: "Empty" })).toBeTruthy();
    expect(screen.getByText("No data yet")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /^Show table for .+$/ }));
    expect(screen.getByRole("table")).toBeTruthy();
  });
  it("tells scatter values in the caller's words on the axes, the marks and in the table", () => {
    render(
      <ScatterChart
        title="Walks"
        points={[
          { id: "a", x: 1000, y: 420 },
          { id: "b", x: 3000, y: 480 },
        ]}
        xLabel="Steps"
        yLabel="Sleep"
        formatX={(v) => `${v / 1000}k`}
        formatY={(v) => `${v / 60} h`}
      />,
    );
    expect(screen.getByRole("button", { name: /Steps: 1k, Sleep: 7 h/ })).toBeTruthy();
    expect(screen.getByText("2k")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /^Show table/ }));
    expect(screen.getByRole("cell", { name: "8 h" })).toBeTruthy();
  });
  it("can hide the visible title without hiding the accessible name", () => {
    render(
      <LineChart
        title="Hidden title"
        series={series}
        unit="bpm"
        showTitle={false}
        className="caller"
        height={200}
      />,
    );
    expect(screen.queryByRole("heading")).toBeNull();
    expect(screen.getByRole("figure", { name: "Hidden title" }).classList.contains("caller")).toBe(
      true,
    );
    expect(screen.getByRole("group").getAttribute("height")).toBe("200");
  });
  it("recomputes the tab stop when a selected point is removed", () => {
    const { container, rerender } = render(<BarChart title="Changing" data={bars} unit="" />);
    act(() => chartPoints(container)[1]?.focus());
    rerender(<BarChart title="Changing" data={bars.slice(2)} unit="" />);
    expect(chartPoints(container).filter((p) => p.tabIndex === 0)).toHaveLength(1);
  });
  it.each(cases)("dismisses hovered $name tooltips with document Escape only while open", ({
    chart,
  }) => {
    const { container, unmount } = render(chart);
    const point = chartPoints(container)[0];
    if (point) fireEvent.mouseEnter(point);
    expect(screen.getByRole("tooltip")).toBeTruthy();
    const escapeKey = new KeyboardEvent("keydown", { key: "Escape", bubbles: true });
    const stop = vi.spyOn(escapeKey, "stopPropagation");
    fireEvent(document, escapeKey);
    expect(screen.queryByRole("tooltip")).toBeNull();
    expect(stop).toHaveBeenCalledOnce();
    stop.mockClear();
    fireEvent(document, escapeKey);
    expect(stop).not.toHaveBeenCalled();
    if (point) fireEvent.mouseEnter(point);
    expect(screen.getByRole("tooltip")).toBeTruthy();
    unmount();
    fireEvent(document, escapeKey);
    expect(stop).not.toHaveBeenCalled();
  });
  it("lets Escape reach a parent only when it did not close a tooltip", () => {
    const parentKeyDown = vi.fn();
    const { container } = render(
      // biome-ignore lint/a11y/noStaticElementInteractions: this ancestor only observes bubbled Escape events in a regression test.
      <div onKeyDown={parentKeyDown}>
        <BarChart title="Nested" data={bars} unit="" />
      </div>,
    );
    const point = chartPoints(container)[0];
    act(() => point?.focus());
    if (point) fireEvent.keyDown(point, { key: "Escape" });
    expect(screen.queryByRole("tooltip")).toBeNull();
    expect(parentKeyDown).not.toHaveBeenCalled();
    if (point) fireEvent.keyDown(point, { key: "Escape" });
    expect(parentKeyDown).toHaveBeenCalledOnce();
  });
});

describe("LineChart and Legend", () => {
  it.each([
    { items: [] },
    { items: [other] },
  ])("omits a standalone legend for fewer than two series (%j)", ({ items }) => {
    const { container } = render(<Legend series={items} />);
    expect(container.innerHTML).toBe("");
  });
  it("has no single-series legend and gives additional series stable slots and dashes", () => {
    const { container, rerender } = render(<LineChart title="Pulse" series={series} unit="bpm" />);
    expect(screen.queryByRole("list", { name: "Legend" })).toBeNull();
    rerender(<LineChart title="Pulse" series={[...series, other]} unit="bpm" />);
    expect(
      within(screen.getByRole("list", { name: "Legend" })).getAllByRole("listitem"),
    ).toHaveLength(2);
    expect(
      container.querySelector("polyline.sc-series-1")?.getAttribute("stroke-dasharray"),
    ).toBeNull();
    expect(container.querySelector("polyline.sc-series-2")?.getAttribute("stroke-dasharray")).toBe(
      "8 4",
    );
    rerender(<LineChart title="Pulse" series={[other, ...series]} unit="bpm" />);
    expect(chartPoints(container)[0]?.classList.contains("sc-series-1")).toBe(true);
    expect(chartPoints(container)[0]?.getAttribute("aria-label")).toContain("Evening");
  });
  it("assigns a unique dash pattern to each of five slots", () => {
    const five = Array.from({ length: 5 }, (_, i) => ({
      ...other,
      id: String(i),
      label: String(i),
    }));
    const { container } = render(<LineChart title="Five" series={five} unit="" />);
    expect(
      new Set(
        Array.from(container.querySelectorAll("polyline")).map((p) =>
          p.getAttribute("stroke-dasharray"),
        ),
      ).size,
    ).toBe(5);
  });
  it("rejects a sixth series and tells the caller to fold into Other", () => {
    const six = Array.from({ length: 6 }, (_, i) => ({ ...other, id: String(i) }));
    expect(() => render(<LineChart title="Many" series={six} unit="" />)).toThrow(RangeError);
    expect(() => render(<Legend series={six} />)).toThrow(/Other/);
  });
  it("skips nonfinite x/y values, counts them and keeps all rows in the table", () => {
    const { container } = render(
      <LineChart
        title="Partial"
        unit="bpm"
        series={[
          {
            id: "a",
            label: "Pulse",
            points: [
              { x: 1, y: 10 },
              { x: 2, y: NaN },
              { x: Infinity, y: 20 },
            ],
          },
        ]}
      />,
    );
    expect(chartPoints(container)).toHaveLength(1);
    expect(screen.getByText(/2 values could not be plotted/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /^Show table for .+$/ }));
    expect(screen.getByRole("table").querySelectorAll("tbody tr")).toHaveLength(3);
    expect(within(screen.getByRole("table")).getByText("NaN")).toBeTruthy();
  });
  it("supports time values, explicit domains, events, bands and custom formatting", () => {
    const { container } = render(
      <LineChart
        title="Health"
        unit="bpm"
        series={[
          {
            id: "a",
            label: "Pulse",
            points: [
              { x: "2026-01-01", y: 65 },
              { x: new Date("2026-01-02"), y: 70 },
            ],
          },
        ]}
        yDomain={[50, 100]}
        band={{ from: 60, to: 80, label: "Reference" }}
        events={[{ x: "2026-01-02", label: "Started medication" }]}
        formatX={(t) => new Date(t).toISOString().slice(0, 10)}
        formatY={(v) => `${v.toFixed(1)}`}
      />,
    );
    expect(container.querySelector(".sc-band")).toBeTruthy();
    expect(screen.getByText("Reference")).toBeTruthy();
    expect(screen.getByText("Started medication")).toBeTruthy();
    const point = screen.getByRole("button", { name: "Pulse, 2026-01-01: 65.0 bpm" });
    if (point) fireEvent.mouseEnter(point);
    expect(screen.getByRole("tooltip").textContent).toContain("Pulse, 2026-01-01: 65.0 bpm");
    const second = screen.getByRole("button", { name: "Pulse, 2026-01-02: 70.0 bpm" });
    act(() => second.focus());
    fireEvent.keyDown(second, { key: "ArrowRight" });
    const event = screen.getByRole("button", { name: "2026-01-02: Started medication" });
    expect(document.activeElement).toBe(event);
    expect(screen.getByRole("tooltip").textContent).toBe("2026-01-02: Started medication");
    expect(event.hasAttribute("aria-describedby")).toBe(false);
    expect(chartPoints(container).filter((p) => p.tabIndex === 0)).toEqual([event]);
    fireEvent.keyDown(event, { key: "ArrowRight" });
    expect(document.activeElement).toBe(point);
    fireEvent.click(screen.getByRole("button", { name: "Show table for Health" }));
    expect(screen.getByText("Reference range: 60.0–80.0 bpm (Reference)")).toBeTruthy();
    const eventsTable = screen.getByRole("table", { name: "Health events — chart data" });
    expect(within(eventsTable).getByText("2026-01-02")).toBeTruthy();
    expect(within(eventsTable).getByText("Started medication")).toBeTruthy();
    expect(eventsTable.querySelectorAll("tbody tr")).toHaveLength(1);
  });
  it("rejects mixed numeric/time x inputs", () => {
    expect(() =>
      render(
        <LineChart
          title="Mixed"
          unit=""
          series={[
            {
              id: "a",
              label: "A",
              points: [
                { x: 1, y: 1 },
                { x: "2026-01-01", y: 2 },
              ],
            },
          ]}
        />,
      ),
    ).toThrow(TypeError);
  });
  it("snaps the crosshair to the nearest x on plot hover", () => {
    const { container } = render(<LineChart title="Pulse" series={series} unit="bpm" />);
    fireEvent.mouseMove(screen.getByRole("group"), { clientX: 65, clientY: 80 });
    expect(container.querySelector(".sc-crosshair")?.getAttribute("x1")).toBe("62");
    expect(screen.getByRole("tooltip").textContent).toContain("Morning, 1: 10 bpm");
    fireEvent.mouseLeave(screen.getByRole("group"));
    expect(screen.queryByRole("tooltip")).toBeNull();
  });
  it.each([
    [0.3, 0.1 + 0.2],
    [1, 1 + 2.2e-16],
    [1e20, 1e20 + 1e6],
  ])("keeps a nearly flat series flat between %s and %s, with unique ticks", (a, b) => {
    const error = vi.spyOn(console, "error");
    const { container } = render(
      <LineChart
        title="Flat"
        unit=""
        series={[
          {
            id: "flat",
            label: "Flat",
            points: [
              { x: 0, y: a },
              { x: 1, y: b },
            ],
          },
        ]}
      />,
    );
    const points = container.querySelectorAll("circle.sc-mark");
    expect(Number(points[0]?.getAttribute("cy"))).toBeCloseTo(
      Number(points[1]?.getAttribute("cy")),
      6,
    );
    const labels = Array.from(
      container.querySelector(".sc-axis")?.querySelectorAll("g text") ?? [],
    ).map((node) => node.textContent);
    expect(labels.length).toBeGreaterThan(1);
    expect(new Set(labels).size).toBe(labels.length);
    expect(error).not.toHaveBeenCalled();
  });
  it("omits an invalid reference band from the table", () => {
    render(
      <LineChart
        title="Bad band"
        unit="bpm"
        series={series}
        band={{ from: Number.NaN, to: 10, label: "Normal" }}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Show table for Bad band" }));
    expect(screen.queryByText(/Reference range/)).toBeNull();
  });
  it("counts observations outside yDomain separately and retains them in the table", () => {
    const { container } = render(
      <LineChart title="Clipped" series={series} unit="bpm" yDomain={[12, 18]} />,
    );
    expect(chartPoints(container)).toHaveLength(1);
    expect(screen.getByText("2 values are outside the shown range.")).toBeTruthy();
    expect(screen.queryByText("No data yet")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Show table for Clipped" }));
    expect(screen.getByRole("table").querySelectorAll("tbody tr")).toHaveLength(3);
  });
  it("shows the empty state when no observations are within yDomain", () => {
    const { container } = render(
      <LineChart
        title="Outside"
        unit="bpm"
        yDomain={[100, 200]}
        series={[
          {
            id: "pulse",
            label: "Pulse",
            points: [
              { x: 1, y: 10 },
              { x: 2, y: NaN },
            ],
          },
        ]}
      />,
    );
    expect(chartPoints(container)).toHaveLength(0);
    expect(screen.getByText("No values in the shown range")).toBeTruthy();
    expect(screen.getByText(/1 value is outside the shown range/)).toBeTruthy();
    expect(screen.getByText(/1 value could not be plotted/)).toBeTruthy();
  });
});

describe("BarChart", () => {
  it("keeps the full category name for a narrow horizontal chart with shortened labels", () => {
    let resize: ResizeObserverCallback | undefined;
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(callback: ResizeObserverCallback) {
          resize = callback;
        }
        observe() {}
        disconnect() {}
      },
    );
    const label = "Average daily steps";
    const { container } = render(
      <BarChart
        title="Steps"
        orientation="horizontal"
        unit=""
        data={[{ id: "steps", label, value: 9511 }]}
        roundDomain
      />,
    );
    act(() =>
      resize?.([{ contentRect: { width: 320 } } as ResizeObserverEntry], {} as ResizeObserver),
    );
    expect(screen.getByRole("group").getAttribute("width")).toBe("320");
    expect(chartPoints(container)[0]?.getAttribute("aria-label")).toContain(label);
    expect(container.querySelector(".sc-point text")?.textContent).toBe(`${label.slice(0, 15)}…`);
  });
  it("can label both ends of the value axis when all bars exceed the last inner tick", () => {
    const data = [7000, 8000, 9500].map((value, i) => ({ id: String(i), label: "Day", value }));
    const { container, rerender } = render(
      <BarChart title="Steps" unit="" data={data} roundDomain formatY={String} />,
    );
    const values = () =>
      [...container.querySelectorAll(".sc-axis g text")].map((t) => Number(t.textContent));
    expect(values()).toContain(10000);
    expect(values()).toContain(0);
    expect(values().length).toBeGreaterThanOrEqual(4);
    rerender(
      <BarChart
        title="Balance"
        unit=""
        data={[...data, { id: "loss", label: "Loss", value: -1200 }]}
        roundDomain
        formatY={String}
      />,
    );
    expect(Math.min(...values())).toBeLessThanOrEqual(-1200);
    expect(Math.max(...values())).toBeGreaterThanOrEqual(9500);
  });
  it.each([
    "vertical",
    "horizontal",
  ] as const)("starts positive and negative %s bars at zero", (orientation) => {
    const { container } = render(
      <BarChart title="Money" data={bars} unit="GBP" orientation={orientation} />,
    );
    const baseline = container.querySelector(".sc-baseline");
    const marks = container.querySelectorAll("rect.sc-bar");
    const positive = marks[0],
      negative = marks[1];
    if (orientation === "vertical") {
      const zero = Number(baseline?.getAttribute("y1"));
      expect(
        Number(positive?.getAttribute("y")) + Number(positive?.getAttribute("height")),
      ).toBeCloseTo(zero);
      expect(Number(negative?.getAttribute("y"))).toBeCloseTo(zero);
      expect(Number(negative?.getAttribute("height"))).toBeGreaterThan(0);
    } else {
      const zero = Number(baseline?.getAttribute("x1"));
      expect(Number(positive?.getAttribute("x"))).toBeCloseTo(zero);
      expect(
        Number(negative?.getAttribute("x")) + Number(negative?.getAttribute("width")),
      ).toBeCloseTo(zero);
    }
  });
  it("counts NaN and Infinity without creating invalid SVG coordinates", () => {
    const { container } = render(
      <BarChart
        title="Invalid"
        data={[
          { id: "a", label: "A", value: NaN },
          { id: "b", label: "B", value: Infinity },
        ]}
        unit=""
      />,
    );
    expect(screen.getByText("No data yet")).toBeTruthy();
    expect(screen.getByText(/2 values could not be plotted/)).toBeTruthy();
    expect(container.querySelector("svg")?.outerHTML).not.toMatch(/NaN|Infinity/);
  });
  it.each([
    "vertical",
    "horizontal",
  ] as const)("keeps all-zero %s bars on a nonnegative axis", (orientation) => {
    const { container, rerender } = render(
      <BarChart
        title="Zeros"
        data={[{ id: "zero", label: "Zero", value: 0 }]}
        unit=""
        orientation={orientation}
      />,
    );
    const labels = Array.from(container.querySelectorAll(".sc-axis text")).map(
      (text) => text.textContent,
    );
    expect(labels).toContain("0");
    expect(labels).toContain("1");
    expect(labels.some((text) => text?.startsWith("-"))).toBe(false);
    expect(
      container
        .querySelector(".sc-baseline")
        ?.getAttribute(orientation === "vertical" ? "y1" : "x1"),
    ).toBe(orientation === "vertical" ? "216" : "120");
    rerender(
      <BarChart
        title="Tiny"
        data={[{ id: "tiny", label: "Tiny", value: 1e-10 }]}
        unit=""
        orientation={orientation}
      />,
    );
    expect(
      container
        .querySelector(".sc-baseline")
        ?.getAttribute(orientation === "vertical" ? "y1" : "x1"),
    ).toBe(orientation === "vertical" ? "216" : "120");
  });
});
describe("ScatterChart", () => {
  it("labels at least two values along a narrow plot, so that it has a scale", () => {
    const points = [6000, 8000, 10_500].map((x, i) => ({ id: String(i), x, y: i }));
    const { container } = render(
      <ScatterChart title="Narrow" points={points} xLabel="Steps" yLabel="Sleep" />,
    );
    const labels = [...container.querySelectorAll("svg text")].map((text) => text.textContent);
    expect(labels).toEqual(expect.arrayContaining(["6,000", "10,000"]));
  });
  it("draws the least-squares line and states r and n", () => {
    const { container } = render(
      <ScatterChart
        title="Association"
        points={scatter}
        xLabel="Sleep"
        yLabel="Energy"
        xUnit="h"
        yUnit="points"
        trend
      />,
    );
    expect(screen.getByText(/r = 1.00 \(n = 3\)/)).toBeTruthy();
    expect(container.querySelector(".sc-trend")).toBeTruthy();
    act(() => chartPoints(container)[0]?.focus());
    expect(screen.getByRole("tooltip").textContent).toContain("Sleep: 1 h, Energy: 2 points");
  });
  it.each([
    { points: scatter.slice(0, 2) },
    { points: scatter.map((p) => ({ ...p, x: 1 })) },
    { points: scatter.map((p) => ({ ...p, y: 1 })) },
  ])("draws no trend without enough data and both variances", ({ points }) => {
    const { container } = render(
      <ScatterChart title="Sparse" points={points} xLabel="X" yLabel="Y" trend />,
    );
    expect(screen.getByText(/Not enough data for a trend/)).toBeTruthy();
    expect(container.querySelector(".sc-trend")).toBeNull();
  });
  it("reports a negative correlation using only finite observations", () => {
    const { container } = render(
      <ScatterChart
        title="Inverse"
        points={[...scatter.map((p) => ({ ...p, y: -p.y })), { id: "bad", x: NaN, y: 1 }]}
        xLabel="X"
        yLabel="Y"
        trend
      />,
    );
    expect(screen.getByText(/r = -1.00 \(n = 3\)/)).toBeTruthy();
    expect(screen.getByText(/1 value could not be plotted/)).toBeTruthy();
    expect(chartPoints(container)).toHaveLength(3);
  });
});
describe("TimelineChart", () => {
  it("distinguishes colon-delimited lane and item IDs during keyboard navigation", () => {
    const { container } = render(
      <TimelineChart
        title="Events"
        now="2026-01-10"
        lanes={[
          {
            id: "a:b",
            label: "First",
            items: [{ id: "c", start: "2026-01-01", label: "Morning" }],
          },
          {
            id: "a",
            label: "Second",
            items: [{ id: "b:c", start: "2026-01-02", label: "Evening" }],
          },
        ]}
      />,
    );
    const points = chartPoints(container);
    const [first, second] = points;
    if (!first || !second) throw new Error("Missing timeline points");
    expect(points.filter((p) => p.tabIndex === 0)).toEqual([first]);
    act(() => first.focus());
    fireEvent.keyDown(first, { key: "ArrowRight" });
    expect(document.activeElement).toBe(second);
    expect(screen.getByRole("tooltip").textContent).toContain("Evening");
  });
  it("applies an optional UTC formatter to axes, tooltip labels and all table bounds", () => {
    const formatX = (time: number) =>
      new Date(time).toLocaleDateString("en-GB", {
        day: "numeric",
        month: "short",
        year: "numeric",
        timeZone: "UTC",
      });
    const { container } = render(
      <TimelineChart title="Local dates" lanes={lanes} now="2026-01-10" formatX={formatX} />,
    );
    expect(container.querySelector(".sc-svg")?.textContent).toContain("10 Jan 2026");
    const active = screen.getByRole("button", { name: /Current course/ });
    expect(active.getAttribute("aria-label")).toContain("1 Jan 2026, ongoing through 10 Jan 2026");
    fireEvent.focus(active);
    expect(screen.getByRole("tooltip").textContent).toContain("10 Jan 2026");
    fireEvent.click(screen.getByRole("button", { name: "Show table for Local dates" }));
    expect(screen.getByRole("table").textContent).toContain("Ongoing (through 10 Jan 2026)");
    expect(screen.getByRole("table").textContent).toContain("2 Jan 2026");
    expect(screen.getByRole("table").textContent).not.toContain("T00:00");
  });
  it("renders a rounded interval, an active open end through now and a point diamond", () => {
    const { container } = render(
      <TimelineChart title="Treatment" lanes={lanes} now="2026-01-10" />,
    );
    expect(container.querySelector(".sc-interval[rx='4']")).toBeTruthy();
    expect(container.querySelector("[data-open-end='true']")).toBeTruthy();
    expect(container.querySelectorAll(".sc-diamond")).toHaveLength(1);
    const active = screen.getByRole("button", { name: /Current course/ });
    fireEvent.focus(active);
    expect(screen.getByRole("tooltip").textContent).toContain(
      "ongoing through 2026-01-10T00:00:00.000Z",
    );
  });
  it("uses the clock for an active item's omitted now, and reflects an updated now prop", () => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.UTC(2026, 0, 8));
    const { rerender } = render(<TimelineChart title="Treatment" lanes={lanes} />);
    expect(
      screen.getByRole("button", { name: /Current course/ }).getAttribute("aria-label"),
    ).toContain("2026-01-08");
    fireEvent.click(screen.getByRole("button", { name: "Show table for Treatment" }));
    expect(screen.getByText("Ongoing (through 2026-01-08T00:00:00.000Z)")).toBeTruthy();
    vi.setSystemTime(Date.UTC(2026, 0, 9));
    fireEvent.click(screen.getByRole("button", { name: "Show chart for Treatment" }));
    expect(
      screen.getByRole("button", { name: /Current course/ }).getAttribute("aria-label"),
    ).toContain("ongoing through 2026-01-08");
    rerender(<TimelineChart title="Treatment" lanes={lanes} now="2026-01-09" />);
    expect(
      screen.getByRole("button", { name: /Current course/ }).getAttribute("aria-label"),
    ).toContain("2026-01-09");
  });
  it("formats numeric, Date and offset inputs as UTC in every table time cell", () => {
    render(
      <TimelineChart
        title="UTC"
        now="2026-01-04T02:00:00+02:00"
        lanes={[
          {
            id: "l",
            label: "Lane",
            items: [
              { id: "n", label: "Numbers", start: Date.UTC(2026, 0, 1), end: Date.UTC(2026, 0, 2) },
              {
                id: "o",
                label: "Offsets",
                start: "2026-01-02T03:00:00+03:00",
                end: "2026-01-02T19:00:00-05:00",
              },
              {
                id: "d",
                label: "Dates",
                start: new Date("2026-01-03"),
                end: new Date("2026-01-04"),
              },
              { id: "a", label: "Active", start: Date.UTC(2026, 0, 3), tone: "active" },
            ],
          },
        ]}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Show table for UTC" }));
    const rows = Array.from(screen.getByRole("table").querySelectorAll("tbody tr"));
    const times = rows.map((row) =>
      Array.from(row.children)
        .slice(2, 4)
        .map((cell) => cell.textContent),
    );
    expect(times).toEqual([
      ["2026-01-01T00:00:00.000Z", "2026-01-02T00:00:00.000Z"],
      ["2026-01-02T00:00:00.000Z", "2026-01-03T00:00:00.000Z"],
      ["2026-01-03T00:00:00.000Z", "2026-01-04T00:00:00.000Z"],
      ["2026-01-03T00:00:00.000Z", "Ongoing (through 2026-01-04T00:00:00.000Z)"],
    ]);
  });
  it("hydrates without a clock mismatch before extending active intervals in an effect", () => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.UTC(2026, 0, 8));
    const chart = <TimelineChart title="Hydrated" lanes={lanes} />;
    const markup = renderToString(chart);
    expect(markup).not.toContain('data-open-end="true"');
    vi.setSystemTime(Date.UTC(2026, 0, 9));
    const container = document.createElement("div");
    container.innerHTML = markup;
    document.body.appendChild(container);
    const error = vi.spyOn(console, "error");
    render(chart, { container, hydrate: true });
    expect(error).not.toHaveBeenCalled();
    expect(container.querySelector('[data-open-end="true"]')).toBeTruthy();
    expect(
      screen.getByRole("button", { name: /Current course/ }).getAttribute("aria-label"),
    ).toContain("ongoing through 2026-01-09");
  });
  it("pads a single timeline instant by one day on each side", () => {
    render(
      <TimelineChart
        title="Instant"
        lanes={[
          { id: "l", label: "Lane", items: [{ id: "i", label: "Visit", start: "2026-11-11" }] },
        ]}
      />,
    );
    expect(screen.getByText("2026-11-10")).toBeTruthy();
    expect(screen.getByText("2026-11-12")).toBeTruthy();
  });
  it("treats end-less neutral and past items as points and clips to the supplied range", () => {
    const { container } = render(
      <TimelineChart
        title="Events"
        lanes={[
          {
            id: "l",
            label: "Visits",
            items: [
              { id: "n", start: "2026-01-01", label: "Neutral" },
              { id: "p", start: "2026-01-02", label: "Past", tone: "past" },
              { id: "outside", start: "2025-01-01", label: "Outside" },
            ],
          },
        ]}
        range={["2026-01-01", "2026-01-03"]}
      />,
    );
    expect(container.querySelectorAll(".sc-diamond")).toHaveLength(2);
    fireEvent.click(screen.getByRole("button", { name: /^Show table for .+$/ }));
    expect(within(screen.getByRole("table")).getByText("Outside")).toBeTruthy();
  });
  it("counts nonfinite endpoints and reversed intervals", () => {
    render(
      <TimelineChart
        title="Invalid"
        lanes={[
          {
            id: "l",
            label: "Lane",
            items: [
              { id: "a", label: "A", start: NaN },
              { id: "b", label: "B", start: 2, end: 1 },
            ],
          },
        ]}
      />,
    );
    expect(screen.getByText(/2 values could not be plotted/)).toBeTruthy();
    expect(screen.getByText("No data yet")).toBeTruthy();
  });
});
describe("responsive sizing", () => {
  it("falls back to 640 without ResizeObserver", () => {
    vi.stubGlobal("ResizeObserver", undefined);
    render(<BarChart title="Fallback" data={bars} unit="" />);
    expect(screen.getByRole("group").getAttribute("width")).toBe("640");
    expect(screen.getByRole("group").hasAttribute("viewBox")).toBe(false);
  });
  it("measures 320px, puts lane labels above rows and cleans up observation", () => {
    let resize: ResizeObserverCallback | undefined;
    const disconnect = vi.fn();
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(callback: ResizeObserverCallback) {
          resize = callback;
        }
        observe() {}
        disconnect = disconnect;
      },
    );
    const { container, unmount } = render(
      <TimelineChart title="Narrow" lanes={lanes} now="2026-01-10" />,
    );
    act(() =>
      resize?.([{ contentRect: { width: 320 } } as ResizeObserverEntry], {} as ResizeObserver),
    );
    expect(screen.getByRole("group").getAttribute("width")).toBe("320");
    expect(screen.getByRole("group").hasAttribute("viewBox")).toBe(false);
    const label = container.querySelector(".sc-lane-label");
    expect(label?.getAttribute("text-anchor")).toBe("start");
    expect(Number(label?.getAttribute("y"))).toBeLessThan(
      Number(container.querySelector(".sc-hit")?.getAttribute("cy")),
    );
    unmount();
    expect(disconnect).toHaveBeenCalledOnce();
  });
});
describe("Sparkline and StatTile", () => {
  it("describes first, last, min, max and skipped values", () => {
    render(<Sparkline label="Pulse history" values={[10, NaN, 20, 5, 15]} />);
    expect(screen.getByRole("img").getAttribute("aria-label")).toBe(
      "Pulse history: First 10, last 15, min 5, max 20. 1 value could not be plotted",
    );
  });
  it("handles empty and single-value sparklines", () => {
    const { container, rerender } = render(<Sparkline label="Empty" values={[]} />);
    expect(screen.getByRole("img").getAttribute("aria-label")).toContain("No data yet");
    rerender(<Sparkline label="One" values={[4]} />);
    expect(container.querySelector("circle")).toBeTruthy();
    expect(container.querySelector("svg")?.outerHTML).not.toContain("NaN");
  });
  it.each([
    { values: [4, NaN, Infinity], x: 4 },
    { values: [NaN, 4, Infinity], x: 80 },
    { values: [NaN, Infinity, 4], x: 156 },
  ])("places a lone finite sparkline value at its original index ($x)", ({ values, x }) => {
    const { container } = render(<Sparkline label="Sparse" values={values} />);
    expect(container.querySelector("circle")?.getAttribute("cx")).toBe(String(x));
    expect(container.querySelector("polyline")?.getAttribute("points")).toBe(`${x},24`);
  });
  it.each([
    "up",
    "down",
    "flat",
  ] as const)("renders the %s delta with text and an arrow icon", (direction) => {
    const { container } = render(
      <StatTile
        label="Resting pulse"
        value={64}
        unit="bpm"
        delta={{ direction, value: "2 bpm", good: true }}
        sparkline={[70, 66, 64]}
        footnote="Past week"
      />,
    );
    expect(screen.getByRole("group", { name: "Resting pulse" })).toBeTruthy();
    expect(screen.queryByRole("region")).toBeNull();
    expect(
      screen.getByText(
        `${direction === "flat" ? "No change" : direction === "up" ? "Up" : "Down"}: 2 bpm`,
      ),
    ).toBeTruthy();
    expect(container.querySelector(".sc-delta-icon path")?.getAttribute("d")).toBeTruthy();
    expect(screen.getByText("Past week")).toBeTruthy();
    expect(screen.getByRole("img")).toBeTruthy();
  });
});

// AUTHORED-BY Claude Opus 5.5
// sst-hlka: overlap pruning applies to every x-axis; typical axes keep their middle labels.
describe("x-axis labels at the default width", () => {
  const axisLabels = (container: HTMLElement) =>
    Array.from(container.querySelectorAll(".sc-axis")).at(-1)?.querySelectorAll(":scope > text") ??
    [];
  it("keeps first, middle and last labels of a line chart", () => {
    const points = Array.from({ length: 30 }, (_, i) => ({ x: i + 1, y: i % 7 }));
    const { container } = render(
      <LineChart title="Month" series={[{ id: "m", label: "Month", points }]} unit="" />,
    );
    expect(Array.from(axisLabels(container), (t) => t.textContent)).toEqual(["1", "15", "30"]);
  });
  it("keeps every nice tick of a scatter chart", () => {
    const points = Array.from({ length: 11 }, (_, i) => ({ id: `${i}`, x: i * 10, y: i }));
    const { container } = render(
      <ScatterChart title="Spread" points={points} xLabel="X" yLabel="Y" />,
    );
    // Every nice tick (0, 50, 100 for this domain) plus the axis title; none is pruned.
    expect(Array.from(axisLabels(container), (t) => t.textContent)).toEqual([
      "0",
      "50",
      "100",
      "X",
    ]);
  });
});

// AUTHORED-BY Claude Opus 5.6
describe("reading a value", () => {
  /** 90 days three pixels apart, as three months on a phone are. */
  const daily = [
    {
      id: "steps",
      label: "7-day average",
      points: Array.from({ length: 90 }, (_, i) => ({
        x: new Date(Date.UTC(2026, 8, 1 + i)).toISOString().slice(0, 10),
        y: 7_100 + i * 20,
        label: `${i} that day`,
      })),
    },
  ];
  const line = (onSelect = vi.fn()) => (
    <LineChart
      title="Steps"
      unit=""
      series={daily}
      onSelect={onSelect}
      formatX={(t) => new Date(t).toISOString().slice(0, 10)}
      formatValue={(v) => `${v} steps`}
      columns={["Day", "Average", "That day"]}
    />
  );
  it("shows and chooses the same day, the one nearest the pointer, where points overlap", () => {
    const onSelect = vi.fn();
    const { container } = render(line(onSelect));
    const plot = screen.getByRole("group");
    const target = Number(container.querySelectorAll(".sc-point .sc-mark")[40]?.getAttribute("cx"));
    fireEvent.mouseMove(plot, { clientX: target + 1, clientY: 100 });
    const lit = container.querySelectorAll(".sc-active");
    expect(lit).toHaveLength(1);
    expect(lit[0]?.getAttribute("aria-label")).toBe(screen.getByRole("tooltip").textContent);
    expect(lit[0]?.getAttribute("aria-label")).toBe(
      "7-day average, 2026-10-11: 7900 steps, 40 that day",
    );
    fireEvent.click(plot, { clientX: target + 1, clientY: 100 });
    expect(document.activeElement).toBe(lit[0]);
    expect(onSelect).toHaveBeenLastCalledWith("steps", 40);
    fireEvent.keyDown(lit[0] as Element, { key: "ArrowRight" });
    expect(onSelect).toHaveBeenLastCalledWith("steps", 41);
    // Outside the plot nothing is read.
    onSelect.mockClear();
    fireEvent.click(plot, { clientX: target, clientY: 5 });
    expect(onSelect).not.toHaveBeenCalled();
  });
  it("reads along the line under a finger, and keeps the day it lifts from", () => {
    const { container } = render(line());
    const plot = screen.getByRole("group");
    const at = (index: number) =>
      Number(container.querySelectorAll(".sc-point .sc-mark")[index]?.getAttribute("cx"));
    const touch = (index: number) => ({ pointerType: "touch", clientX: at(index), clientY: 100 });
    fireEvent.pointerMove(plot, touch(10));
    expect(screen.getByRole("tooltip").textContent).toContain("10 that day");
    fireEvent.pointerMove(plot, touch(20));
    expect(screen.getByRole("tooltip").textContent).toContain("20 that day");
    fireEvent.pointerUp(plot, touch(20));
    expect(document.activeElement?.getAttribute("aria-label")).toContain("20 that day");
    // The browser takes the finger back to scroll the page.
    fireEvent.pointerMove(plot, touch(30));
    fireEvent.pointerCancel(plot);
    expect(screen.getByRole("tooltip").textContent).toContain("20 that day");
    // A mouse is read as it moves, not twice.
    fireEvent.pointerUp(plot, { pointerType: "mouse", clientX: at(5), clientY: 100 });
    expect(document.activeElement?.getAttribute("aria-label")).toContain("20 that day");
  });
  it("labels both ends of the scale and says when it doesn't start at zero", () => {
    const { container } = render(line());
    const labels = [...container.querySelectorAll(".sc-axis g text")].map((t) => t.textContent);
    expect(labels[0]).toBe("7,000");
    expect(labels.at(-1)).toBe("9,000");
    expect(container.querySelector(".sc-note")?.textContent).toContain(
      "The scale starts at 7,000, not at zero.",
    );
    cleanup();
    render(<LineChart title="Low" unit="" series={[{ ...other, points: [{ x: 1, y: 0 }] }]} />);
    expect(screen.queryByText(/The scale starts/)).toBeNull();
  });
  describe("with labels rounded more than the scale", () => {
    const whole = (v: number) => v.toLocaleString("en", { maximumFractionDigits: 0 });
    const ticks = (container: HTMLElement) =>
      [...container.querySelectorAll(".sc-axis g text")].map((t) => t.textContent);
    const rate = (points: number[], yDomain?: [number, number]) => (
      <LineChart
        title="Rate"
        unit="bpm"
        formatY={whole}
        {...(yDomain && { yDomain })}
        series={[{ id: "r", label: "Rate", points: points.map((y, x) => ({ x, y })) }]}
      />
    );
    it("labels each line once, and tells truly where the scale starts", () => {
      const { container } = render(rate([58.6, 58.8, 60.1]));
      expect(ticks(container)).toEqual(["58", "59", "60", "61"]);
      expect(screen.getByText(/The scale starts at 58 bpm/)).toBeTruthy();
    });
    it("does so within a caller's own range, without changing it", () => {
      const { container } = render(rate([58.6, 60.1], [58, 60.5]));
      expect(ticks(container)).toEqual(["58", "59", "60"]);
    });
    it("labels bars once, and gives them a second label to be read by", () => {
      const week = (...values: number[]) => (
        <BarChart
          title="Tasks"
          unit=""
          formatY={whole}
          data={values.map((value, i) => ({ id: `${i}`, label: `Day ${i}`, value }))}
        />
      );
      const { container, rerender } = render(week(0.4, 2.2));
      expect(ticks(container)).toEqual(["0", "1", "2"]);
      rerender(week(0.1, 0.3));
      expect(ticks(container)).toEqual(["0", "1"]);
    });
    it("labels sideways bars once", () => {
      const { container } = render(
        <BarChart
          title="Tasks"
          unit=""
          orientation="horizontal"
          formatY={whole}
          data={[{ id: "a", label: "A", value: 1.8 }]}
        />,
      );
      const labels = [...container.querySelectorAll("g.sc-axis > text")].map((t) => t.textContent);
      expect(labels).toEqual(["0", "1"]);
      expect(container.querySelectorAll("line.sc-grid")).toHaveLength(2);
    });
    it("labels both ways of a scatter once", () => {
      const { container } = render(
        <ScatterChart
          title="Both"
          xLabel="X"
          yLabel="Y"
          formatX={whole}
          formatY={whole}
          points={[
            { id: "a", x: 1.2, y: 58.2 },
            { id: "b", x: 2.6, y: 60.1 },
          ]}
        />,
      );
      expect(ticks(container)).toEqual(["58", "59", "60", "61"]);
      const across = [...container.querySelectorAll("g.sc-axis > text[text-anchor]")];
      expect(across.map((t) => t.textContent)).toEqual(["1", "2", "3", "X"]);
    });
  });
  it("names the table's columns in the caller's words", () => {
    render(line());
    fireEvent.click(screen.getByRole("button", { name: "Show table for Steps" }));
    expect(screen.getAllByRole("columnheader").map((th) => th.textContent)).toEqual([
      "Day",
      "Average",
      "That day",
    ]);
    expect(screen.getByRole("cell", { name: "7100 steps" })).toBeTruthy();
    cleanup();
    render(
      <BarChart
        title="Week"
        data={bars}
        unit=""
        columns={["Weekday", "Average"]}
        formatValue={(v) => `${v} pounds`}
      />,
    );
    expect(screen.getByRole("button", { name: "Income: 12 pounds" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Show table for Week" }));
    expect(screen.getByRole("columnheader", { name: "Weekday" })).toBeTruthy();
    expect(screen.getByRole("cell", { name: "12 pounds" })).toBeTruthy();
  });
  it("chooses the nearest dot of a crowded scatter, and leaves the statistics out when asked", () => {
    const onSelect = vi.fn();
    const { container } = render(
      <ScatterChart
        title="Walks"
        points={[
          { id: "a", x: 1000, y: 420, label: "Monday" },
          { id: "b", x: 1010, y: 421, label: "Tuesday" },
          { id: "c", x: 3000, y: 480, label: "Friday" },
        ]}
        xLabel="Steps"
        yLabel="Sleep"
        formatXValue={(v) => `${v} steps`}
        formatYValue={(v) => `${v} min`}
        labelColumn="Day"
        trend
        statistics={false}
        onSelect={onSelect}
      />,
    );
    const dot = container.querySelectorAll(".sc-point .sc-mark")[0];
    const at = {
      clientX: Number(dot?.getAttribute("cx")) - 1,
      clientY: Number(dot?.getAttribute("cy")),
    };
    fireEvent.click(screen.getByRole("group"), at);
    expect(onSelect).toHaveBeenLastCalledWith("a");
    expect(screen.getByRole("tooltip").textContent).toBe(
      "Monday, Steps: 1000 steps, Sleep: 420 min",
    );
    fireEvent.mouseMove(screen.getByRole("group"), { clientX: 340, clientY: 40 });
    expect(container.querySelector(".sc-trend")).toBeTruthy();
    expect(screen.queryByText(/r = /)).toBeNull();
    // The name of the x axis sits under its middle, clear of the first value.
    const name = [...container.querySelectorAll("text")].find((t) => t.textContent === "Steps");
    expect(name?.getAttribute("text-anchor")).toBe("middle");
    expect(name?.getAttribute("x")).toBe("343");
    fireEvent.click(screen.getByRole("button", { name: "Show table for Walks" }));
    expect(screen.getByRole("columnheader", { name: "Day" })).toBeTruthy();
  });
  it("tells a sparkline's values in the caller's words", () => {
    render(<Sparkline label="Sleep" values={[420, 480]} format={(v) => `${v / 60} h`} />);
    expect(screen.getByRole("img").getAttribute("aria-label")).toBe(
      "Sleep: First 7 h, last 8 h, min 7 h, max 8 h",
    );
  });
});

it("marks what was chosen before, and starts the keyboard there", () => {
  const { container, rerender } = render(
    <LineChart title="T" series={series} unit="" chosen={{ series: "a", index: 1 }} />,
  );
  const marked = () => container.querySelectorAll(".sc-chosen");
  expect(marked()).toHaveLength(1);
  expect(marked()[0]?.getAttribute("tabindex")).toBe("0");
  expect(container.querySelectorAll('[tabindex="0"].sc-point')).toHaveLength(1);
  // Looking at it lights it as any other point.
  fireEvent.focus(marked()[0] as Element);
  expect(marked()).toHaveLength(0);
  expect(container.querySelectorAll(".sc-active")).toHaveLength(1);
  rerender(
    <ScatterChart title="T" points={scatter} xLabel="X" yLabel="Y" xUnit="" yUnit="" chosen="c" />,
  );
  expect(container.querySelector(".sc-chosen")?.getAttribute("aria-label")).toContain("3");
});
