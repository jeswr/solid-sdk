// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
import { Button } from "@jeswr/suite-ui";
import { expect, it, vi } from "vitest";
import { ChartSvg, ChartWorkspace } from "../src/apps/sheets/components/chart-workspace";
import { chartValues } from "../src/apps/sheets/lib/charts/range";
import {
  type ChartSpec,
  chartTypes,
  readCharts,
  withCharts,
} from "../src/apps/sheets/lib/charts/spec";
import type { SheetEngine, Snapshot } from "../src/apps/sheets/lib/contract";
import { act, click, h, mount } from "./drive-ui-dom";

// Keep the real controls and expose their callbacks for defensive permission checks.
vi.mock("@jeswr/suite-ui", async (importOriginal) => {
  const original = await importOriginal<typeof import("@jeswr/suite-ui")>();
  return { ...original, Button: vi.fn(original.Button) };
});

const spec: ChartSpec = {
  id: "chart",
  sheetId: "data",
  range: "A1:B3",
  type: "column",
  title: "Revenue",
  legend: true,
  series: "columns",
};
function source(): Snapshot {
  return {
    sheets: {
      data: {
        name: "Data",
        rowCount: 10,
        columnCount: 5,
        cellData: {
          0: { 0: { v: "Month" }, 1: { v: "Value" } },
          1: { 0: { v: "Jan" }, 1: { v: 10 } },
          2: { 0: { v: "Feb" }, 1: { v: 20 } },
        },
      },
    },
  };
}
function fixture(initial = source(), background = true) {
  let data = initial;
  const listeners = new Set<() => void>();
  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  };
  const engine: SheetEngine = {
    load: (next) => {
      data = next;
    },
    snapshot: () => data,
    onChange: subscribe,
    ...(background ? { onValuesChange: subscribe } : {}),
    setCharts: vi.fn((charts) => {
      data = { ...data, charts };
      for (const listener of listeners) listener();
    }),
    selection: () => ({ sheetId: "data", range: "A1:B3" }),
    activeSheet: () => ({ id: "data", name: "Data" }),
    importCsv: vi.fn(),
    exportCsv: () => "",
    setDark: vi.fn(),
    setReadOnly: vi.fn(),
    dispose: vi.fn(),
  };
  return {
    engine,
    changed: async (next: Snapshot) =>
      act(() => {
        data = next;
        for (const listener of listeners) listener();
      }),
    listeners,
  };
}
function button(text: string) {
  const node = [...document.querySelectorAll<HTMLButtonElement>("button")].find(
    (node) => node.textContent === text,
  );
  if (!node) throw new Error(`Missing ${text}`);
  return node;
}
function field(label: string) {
  const node = [...document.querySelectorAll("label")].find((node) => node.textContent === label);
  const input = document.getElementById(node?.htmlFor ?? "") as
    | HTMLInputElement
    | HTMLSelectElement
    | null;
  if (!input) throw new Error(`Missing ${label}`);
  return input;
}
async function fill(label: string, value: string) {
  const input = field(label);
  await act(() => {
    const prototype =
      input.tagName === "SELECT"
        ? window.HTMLSelectElement.prototype
        : window.HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(prototype, "value")?.set?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
}
async function submit() {
  await act(() => {
    document
      .querySelector("form")
      ?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
}

it("inserts, validates, edits and deletes charts with native controls and focus restoration", async () => {
  const f = fixture(withCharts(source(), [{ ...spec, id: "other", title: "Other" }]));
  const ui = await mount(h(ChartWorkspace, { engine: f.engine, snapshot: source() }));
  await click(button("Insert chart"));
  expect(document.activeElement).toBe(field("Chart title"));
  expect(field("Data range (A1)").value).toBe("A1:B3");
  await fill("Chart title", "New revenue");
  await fill("Chart type", "line");
  await fill("Data range (A1)", "A:A");
  await submit();
  expect(document.querySelector('[role="alert"]')?.textContent).toContain("rectangular A1");
  await fill("Data range (A1)", "A1:Z10");
  await submit();
  expect(document.querySelector('[role="alert"]')?.textContent).toContain("beyond this sheet");
  await fill("Data range (A1)", "Other!A1:B3");
  await submit();
  expect(document.querySelector('[role="alert"]')?.textContent).toContain("this chart's sheet");
  await fill("Data range (A1)", "'Data'!A1:B3");
  await fill("Series from", "rows");
  await click(document.querySelector('input[type="checkbox"]') as Element);
  await submit();
  const inserted = readCharts(f.engine.snapshot()).charts;
  expect(inserted).toHaveLength(2);
  expect(inserted[1]).toMatchObject({
    title: "New revenue",
    type: "line",
    series: "rows",
    legend: false,
    range: "A1:B3",
  });
  expect(document.activeElement).toBe(button("Insert chart"));
  const edits = document.querySelectorAll<HTMLButtonElement>(".sht-chart-heading button");
  await click(edits[1] as Element);
  await fill("Chart title", "Edited revenue");
  await fill("Chart type", "pie");
  await fill("Data range (A1)", "'Data'!$A$1:$B$3");
  await submit();
  expect(readCharts(f.engine.snapshot()).charts[1]?.title).toBe("Edited revenue");
  expect(readCharts(f.engine.snapshot()).charts[1]?.range).toBe("$A$1:$B$3");
  await click(document.querySelectorAll(".sht-chart-heading button")[1] as Element);
  await click(button("Delete chart"));
  expect(readCharts(f.engine.snapshot()).charts.map((s) => s.id)).toEqual(["other"]);
  await click(button("Insert chart"));
  await click(button("Cancel"));
  expect(document.querySelector('aside[aria-label="Chart editor"]')).toBeNull();
  await ui.unmount();
  expect(f.listeners.size).toBe(0);
});

it("rerenders source values and formula results without closing the editor draft", async () => {
  const f = fixture(withCharts(source(), [spec]));
  const ui = await mount(h(ChartWorkspace, { engine: f.engine, snapshot: source() }));
  expect(document.querySelector("svg desc")?.textContent).toContain("10 to 20");
  await click(button("Edit chart"));
  await fill("Chart title", "Unsaved draft");
  const next = withCharts(source(), [spec]);
  const sheet = (next.sheets as Record<string, Snapshot>).data as Snapshot;
  sheet.cellData = {
    0: { 0: { v: "Month" }, 1: { v: "Value" } },
    1: { 0: { v: "Jan" }, 1: { v: 50 } },
  };
  await f.changed(next);
  expect(document.querySelector("svg desc")?.textContent).toContain("50 to 50");
  expect(field("Chart title").value).toBe("Unsaved draft");
  await ui.render(h(ChartWorkspace, { engine: f.engine, snapshot: next }));
  expect(field("Chart title").value).toBe("Unsaved draft");
  await ui.unmount();
});

it.each([
  false,
  true,
])("rebases an open chart editor after a row insertion unless its range was edited (%s)", async (editRange) => {
  const initial = withCharts(source(), [{ ...spec, range: "A1:B4" }]);
  const sheet = (initial.sheets as Record<string, Snapshot>).data as Snapshot;
  sheet.cellData = {
    ...(sheet.cellData as object),
    3: { 0: { v: "Mar" }, 1: { v: 30 } },
  };
  const expectedValues = chartValues(initial, "data", "A1:B4");
  const f = fixture(initial);
  const ui = await mount(h(ChartWorkspace, { engine: f.engine, snapshot: initial }));
  await click(button("Edit chart"));
  const shifted = withCharts(source(), [{ ...spec, range: "A2:B5" }]);
  const shiftedSheet = (shifted.sheets as Record<string, Snapshot>).data as Snapshot;
  shiftedSheet.cellData = Object.fromEntries(
    Object.entries(sheet.cellData as object).map(([row, cells]) => [Number(row) + 1, cells]),
  );
  await f.changed(shifted);
  expect(field("Data range (A1)").value).toBe("A1:B4");
  await fill("Chart title", "After insertion");
  if (editRange) await fill("Data range (A1)", "A3:B5");
  await submit();
  const saved = f.engine.snapshot();
  const chart = readCharts(saved).charts[0] as ChartSpec;
  expect(chart).toMatchObject({
    title: "After insertion",
    range: editRange ? "A3:B5" : "A2:B5",
  });
  expect(chartValues(saved, chart.sheetId, chart.range)).toEqual(
    editRange ? expectedValues.slice(1) : expectedValues,
  );
  expect(document.querySelector("svg title")?.textContent).toBe("After insertion");
  expect(document.querySelector("svg desc")?.textContent).toContain("10 to 30");
  await ui.unmount();
});

it.each([
  "deleted",
  "moved",
  "removed",
] as const)("uses the live source when it is %s before the editor receives a refresh", async (change) => {
  const initial = withCharts(source(), [spec]);
  const f = fixture(initial);
  const ui = await mount(h(ChartWorkspace, { engine: f.engine, snapshot: initial }));
  await click(button("Edit chart"));
  const live = {
    ...spec,
    sheetId: change === "moved" ? "other" : "data",
    range: change === "deleted" ? null : spec.range,
  };
  const next = withCharts(source(), change === "removed" ? [] : [live]);
  const sheets = next.sheets as Record<string, Snapshot>;
  sheets.other = sheets.data as Snapshot;
  f.engine.load(next);
  await fill("Chart title", "Latest source");
  await submit();
  const saved = f.engine.snapshot();
  if (change === "removed") {
    expect(readCharts(saved).charts).toEqual([]);
    expect(document.querySelector("article")).toBeNull();
  } else {
    expect(readCharts(saved).charts).toEqual([{ ...live, title: "Latest source" }]);
    if (change === "deleted") {
      expect(() => chartValues(saved, live.sheetId, live.range)).toThrow("Data range deleted");
      expect(document.querySelector('[role="status"]')?.textContent).toContain(
        "Data range deleted",
      );
    } else {
      expect(chartValues(saved, live.sheetId, live.range)).toEqual(
        chartValues(initial, spec.sheetId, spec.range),
      );
      expect(document.querySelector("svg desc")?.textContent).toContain("10 to 20");
    }
  }
  await ui.unmount();
});

it("renders view-only charts and blocks insert, edit and delete after write access is lost", async () => {
  const initial = withCharts(source(), [spec]);
  const f = fixture(initial);
  const ui = await mount(
    h(ChartWorkspace, { engine: f.engine, snapshot: initial, readOnly: true }),
  );
  const expectViewOnly = async () => {
    expect(document.querySelector('[aria-label="Workbook charts"] svg')).not.toBeNull();
    expect(document.querySelector("svg title")?.textContent).toBe("Revenue");
    expect(button("Insert chart").disabled).toBe(true);
    expect(button("Edit chart").disabled).toBe(true);
    await click(button("Insert chart"));
    await click(button("Edit chart"));
    const insertHandler = vi
      .mocked(Button)
      .mock.calls.findLast(([props]) => props.children === "Insert chart")?.[0].onClick;
    await act(() => insertHandler?.(new MouseEvent("click") as never));
    expect(document.querySelector('aside[aria-label="Chart editor"]')).toBeNull();
    expect(f.engine.setCharts).not.toHaveBeenCalled();
    expect(f.engine.snapshot()).toEqual(initial);
  };
  await expectViewOnly();
  await ui.render(h(ChartWorkspace, { engine: f.engine, snapshot: initial, readOnly: false }));
  await click(button("Edit chart"));
  await fill("Chart title", "Local draft");
  expect(button("Apply").disabled).toBe(false);
  expect(button("Delete chart").disabled).toBe(false);
  const pendingForm = document.querySelector("form");
  const pendingDelete = button("Delete chart");
  await ui.render(h(ChartWorkspace, { engine: f.engine, snapshot: initial, readOnly: true }));
  await act(() => {
    pendingForm?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    pendingDelete.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
  await expectViewOnly();
  await ui.unmount();
});

it("shows unavailable source charts and permits deletion, including untitled charts", async () => {
  const f = fixture(withCharts({ sheets: {} }, [{ ...spec, title: "" }]));
  await mount(h(ChartWorkspace, { engine: f.engine, snapshot: source() }));
  expect(document.querySelector("article")?.getAttribute("aria-label")).toBe("Untitled chart");
  expect(document.querySelector('[role="status"]')?.textContent).toContain("no longer available");
  expect(document.querySelector("svg title")?.textContent).toBe("column chart");
  await click(button("Edit chart"));
  await submit();
  expect(document.querySelector('[role="alert"]')?.textContent).toContain("existing sheet");
  await click(button("Delete chart"));
  expect(document.querySelector("article")).toBeNull();
});

it("shows explicit deleted and oversized source states and lets the editor repair them", async () => {
  const data = withCharts(source(), [{ ...spec, range: null }]);
  const f = fixture(data);
  const ui = await mount(h(ChartWorkspace, { engine: f.engine, snapshot: data }));
  expect(document.querySelector('[role="status"]')?.textContent).toContain("Data range deleted");
  await click(button("Edit chart"));
  expect(field("Data range (A1)").value).toBe("");
  await fill("Data range (A1)", "A1:B3");
  await submit();
  expect(document.querySelector('[role="status"]')).toBeNull();
  expect(document.querySelector("svg desc")?.textContent).toContain("10 to 20");
  const oversized = withCharts(source(), [{ ...spec, range: "A1:T501" }]);
  const sheet = (oversized.sheets as Record<string, Snapshot>).data as Snapshot;
  sheet.rowCount = 1000;
  sheet.columnCount = 26;
  await f.changed(oversized);
  expect(document.querySelector('[role="status"]')?.textContent).toContain(
    "Range too large to chart",
  );
  expect(readCharts(f.engine.snapshot()).charts[0]?.range).toBe("A1:T501");
  await click(button("Edit chart"));
  await fill("Chart title", "Still saved");
  await submit();
  expect(readCharts(f.engine.snapshot()).charts[0]).toMatchObject({
    title: "Still saved",
    range: "A1:T501",
  });
  expect(document.querySelector('[role="status"]')?.textContent).toContain(
    "Range too large to chart",
  );
  await ui.unmount();
});

it("handles a loading engine, no selection, fallback subscriptions and the chart limit", async () => {
  const ui = await mount(h(ChartWorkspace, { engine: null, snapshot: source() }));
  expect(button("Insert chart").disabled).toBe(true);
  const f = fixture(source(), false);
  delete f.engine.selection;
  await ui.render(h(ChartWorkspace, { engine: f.engine, snapshot: source() }));
  await click(button("Insert chart"));
  expect(document.querySelector('[role="alert"]')?.textContent).toContain("Select cells");
  await f.changed(withCharts(source(), [spec]));
  expect(document.querySelector("svg")).not.toBeNull();
  const many = fixture(
    withCharts(
      source(),
      Array.from({ length: 100 }, (_, i) => ({ ...spec, id: `c${i}` })),
    ),
  );
  await ui.render(h(ChartWorkspace, { engine: many.engine, snapshot: many.engine.snapshot() }));
  expect(button("Insert chart").disabled).toBe(true);
});

it.each(chartTypes)("renders accessible %s SVG geometry and descriptions", async (type) => {
  const ui = await mount(
    h(ChartSvg, {
      spec: { ...spec, type },
      values: [
        [1, 2],
        [3, 4],
      ],
    }),
  );
  const svg = document.querySelector('svg[role="img"]') as SVGSVGElement;
  const ids = svg.getAttribute("aria-labelledby")?.split(" ") ?? [];
  expect(ids).toHaveLength(2);
  expect(document.getElementById(ids[0] as string)?.textContent).toBe("Revenue");
  expect(document.getElementById(ids[1] as string)?.textContent).toContain("Series");
  expect(svg.querySelectorAll("rect,circle,path").length).toBeGreaterThan(0);
  await ui.unmount();
});

it("keeps the chart when an engine closes while the editor is open", async () => {
  const initial = withCharts(source(), [spec]);
  const f = fixture(initial);
  const ui = await mount(h(ChartWorkspace, { engine: f.engine, snapshot: initial }));
  await click(button("Edit chart"));
  await ui.render(h(ChartWorkspace, { engine: null, snapshot: initial }));
  await submit();
  await click(button("Delete chart"));
  expect(readCharts(f.engine.snapshot()).charts).toEqual([spec]);
  const missingSetter = { ...f.engine };
  delete missingSetter.setCharts;
  await ui.render(h(ChartWorkspace, { engine: missingSetter, snapshot: initial }));
  await submit();
  expect(readCharts(f.engine.snapshot()).charts).toEqual([spec]);
});

it("refuses to insert a chart of cells with no numbers, and says why", async () => {
  const f = fixture();
  const ui = await mount(h(ChartWorkspace, { engine: f.engine, snapshot: source() }));
  await click(button("Insert chart"));
  await fill("Data range (A1)", "A1:A3");
  await submit();
  expect(document.querySelector('[role="alert"]')?.textContent).toBe(
    "Those cells have no numbers. Choose a range with numbers.",
  );
  expect(f.engine.setCharts).not.toHaveBeenCalled();
  await fill("Data range (A1)", "A1:B3");
  await submit();
  expect(readCharts(f.engine.snapshot()).charts).toHaveLength(1);
  await ui.unmount();
});

it("opens as a side panel on request, and starts a chart from the menu", async () => {
  const f = fixture();
  const onClose = vi.fn();
  const actions = { current: null as { start(): void } | null };
  const props = { engine: f.engine, snapshot: source(), onClose, actions };
  const ui = await mount(h(ChartWorkspace, { ...props, open: false }));
  expect(document.querySelector('[aria-label="Charts"]')).toBeNull();
  await ui.render(h(ChartWorkspace, { ...props, open: true }));
  expect(document.body.textContent).toContain("Select the cells to plot");
  await act(() => actions.current?.start());
  expect(document.activeElement).toBe(field("Chart title"));
  await fill("Chart title", "From the menu");
  await submit();
  expect(readCharts(f.engine.snapshot()).charts).toHaveLength(1);
  await click(document.querySelector('[aria-label="Close charts"]') as HTMLButtonElement);
  expect(onClose).toHaveBeenCalledOnce();
  await ui.unmount();
  const reader = await mount(
    h(ChartWorkspace, { engine: null, snapshot: source(), readOnly: true }),
  );
  expect(document.body.textContent).toContain("This spreadsheet has no charts.");
  await reader.unmount();
});

it("starts from the whole table around one cell, with its name and a look at the chart", async () => {
  const f = fixture();
  f.engine.selection = () => ({ sheetId: "data", range: "B2" });
  f.engine.table = () => ({ range: "A1:B3" }) as ReturnType<NonNullable<SheetEngine["table"]>>;
  const ui = await mount(h(ChartWorkspace, { engine: f.engine, snapshot: source() }));
  await click(button("Insert chart"));
  expect(field("Data range (A1)").value).toBe("A1:B3");
  const title = field("Chart title") as HTMLInputElement;
  expect(title.value).toBe("Value by Month");
  expect(document.activeElement).toBe(title);
  // The first letter typed takes the place of the suggestion.
  expect([title.selectionStart, title.selectionEnd]).toEqual([0, title.value.length]);
  const sketch = () => document.querySelectorAll(".sht-chart-sketch rect").length;
  expect(sketch()).toBe(2);
  const stack = () =>
    [...document.querySelectorAll("label")]
      .find((label) => label.textContent?.startsWith("Stack"))
      ?.querySelector("input") as HTMLInputElement;
  await fill("Chart type", "bar");
  expect(stack().closest("label")?.textContent).toContain("Stack the bars");
  await fill("Chart type", "column");
  await click(stack());
  expect(stack().checked).toBe(true);
  await click(stack());
  await click(stack());
  await fill("Data range (A1)", "nonsense");
  expect(sketch()).toBe(0);
  await fill("Data range (A1)", "A1:B3");
  await submit();
  expect(readCharts(f.engine.snapshot()).charts).toMatchObject([
    { title: "Value by Month", stacked: true, range: "A1:B3" },
  ]);
  delete f.engine.table;
  await click(button("Insert chart"));
  expect(field("Data range (A1)").value).toBe("B2");
  await ui.unmount();
});

it.each([
  "Insert",
  "Apply",
])("requires two numeric series for a combined chart on %s", async (save) => {
  const data = withCharts(source(), save === "Insert" ? [] : [spec]);
  const f = fixture(data);
  const ui = await mount(h(ChartWorkspace, { engine: f.engine, snapshot: data }));
  await click(button(save === "Insert" ? "Insert chart" : "Edit chart"));
  await fill("Chart type", "combo");
  const range = field("Data range (A1)");
  expect(button(save).disabled).toBe(true);
  expect(
    document.getElementById(range.getAttribute("aria-describedby") ?? "")?.textContent,
  ).toContain("Choose at least two columns with numbers.");
  expect(document.querySelector(".sht-chart-sketch")).toBeNull();
  await fill("Data range (A1)", "A1:C3");
  expect(button(save).disabled).toBe(true);
  await submit();
  expect(f.engine.setCharts).not.toHaveBeenCalled();
  await fill("Series from", "rows");
  await fill("Data range (A1)", "A1:B2");
  expect(button(save).disabled).toBe(true);
  expect(document.body.textContent).toContain("Choose at least two rows with numbers.");
  await fill("Data range (A1)", "A1:B3");
  expect(button(save).disabled).toBe(false);
  expect(document.querySelector(".sht-chart-sketch circle")).not.toBeNull();
  await submit();
  expect(readCharts(f.engine.snapshot()).charts).toMatchObject([{ type: "combo", series: "rows" }]);
  await ui.unmount();
});

it("rechecks both series against the current cells before saving a combined chart", async () => {
  const f = fixture();
  const ui = await mount(h(ChartWorkspace, { engine: f.engine, snapshot: source() }));
  await click(button("Insert chart"));
  await fill("Chart type", "combo");
  await fill("Series from", "rows");
  expect(button("Insert").disabled).toBe(false);
  const data = source();
  const { data: sheet } = data.sheets as Record<string, Snapshot>;
  if (!sheet) throw new Error("Expected sheet");
  sheet.cellData = { 0: { 0: { v: "Month" } }, 1: { 1: { v: 32 } } };
  f.engine.load(data);
  await submit();
  expect(f.engine.setCharts).not.toHaveBeenCalled();
  expect(document.querySelector('[role="alert"]')?.textContent).toContain("two rows with numbers");
  await fill("Chart type", "column");
  expect(document.querySelector('[role="alert"]')).toBeNull();
  await ui.unmount();
});

it("offers stacking, trend lines and the combined kind where they apply", async () => {
  const f = fixture(withCharts(source(), [spec]));
  const ui = await mount(h(ChartWorkspace, { engine: f.engine, snapshot: source() }));
  await click(button("Edit chart"));
  const box = (text: string) =>
    [...document.querySelectorAll("label")]
      .find((label) => label.textContent === text)
      ?.querySelector("input") as HTMLInputElement | undefined;
  await fill("Chart type", "area");
  expect(box("Stack the areas")).toBeDefined();
  expect(box("Show trend line")).toBeUndefined();
  await fill("Chart type", "combo");
  expect(box("Stack the columns")).toBeUndefined();
  const type = field("Chart type");
  expect(type.querySelector("option:checked")?.textContent).toBe("Column and line");
  expect(document.getElementById(type.getAttribute("aria-describedby") ?? "")?.textContent).toBe(
    "The last series is the line.",
  );
  await fill("Chart type", "line");
  expect(type.getAttribute("aria-describedby")).toBeNull();
  await click(box("Show trend line") as Element);
  expect(box("Show trend line")?.checked).toBe(true);
  await click(box("Show trend line") as Element);
  expect(box("Show trend line")?.checked).toBe(false);
  await click(box("Show trend line") as Element);
  await submit();
  expect(readCharts(f.engine.snapshot()).charts).toEqual([{ ...spec, type: "line", trend: true }]);
  expect(document.querySelector("desc")?.textContent).toContain("Trend of Value: 10 to 20.");
  expect(document.querySelectorAll("path[stroke-dasharray]")).toHaveLength(1);
  await ui.unmount();
});

it("draws an area without an outline of its own", async () => {
  const values = chartValues(source(), "data", "A1:B3");
  const ui = await mount(h(ChartSvg, { spec: { ...spec, type: "area" }, values }));
  const area = document.querySelector("path[data-mark]") as Element;
  expect([area.getAttribute("stroke"), area.getAttribute("fill-opacity")]).toEqual(["none", "0.3"]);
  await ui.unmount();
});

it("says what is under the pointer", async () => {
  const ui = await mount(h(ChartSvg, { spec, values: chartValues(source(), "data", "A1:B3") }));
  const svg = document.querySelector("svg") as SVGSVGElement;
  const point = (target: Element) =>
    act(() => {
      target.dispatchEvent(
        new window.PointerEvent("pointermove", { bubbles: true, clientX: 10, clientY: 90 }),
      );
    });
  const bar = document.querySelector("[data-mark]") as Element;
  // Nothing is measured before it is on screen.
  svg.getScreenCTM = () => null;
  await point(bar);
  expect(document.querySelector(".sht-chart-tip")).toBeNull();
  svg.getScreenCTM = () => ({ inverse: () => ({ a: 1, d: 1, e: 0, f: 0 }) }) as DOMMatrix;
  await point(bar);
  expect(document.querySelector(".sht-chart-tip")?.textContent).toBe("Jan, Value: 10");
  await point(svg);
  expect(document.querySelector(".sht-chart-tip")).toBeNull();
  await point(bar);
  await act(() => {
    svg.dispatchEvent(new window.PointerEvent("pointerout", { bubbles: true }));
  });
  expect(document.querySelector(".sht-chart-tip")).toBeNull();
  await ui.unmount();
});

it("identifies each chart that needs a newer reader beside the ones it can draw", async () => {
  const data = {
    ...source(),
    charts: {
      version: 1,
      entries: [
        spec,
        { ...spec, id: "a", title: "By region", type: "radar" },
        { ...spec, id: "b", title: "Forecast", type: "line", trend: { kind: "curve" } },
        { ...spec, id: "c", title: "Totals", series: "pivot" },
        { ...spec, id: "d", title: "Overview", palette: ["blue"] },
        { ...spec, id: "e", title: "", place: { anchor: "below" } },
      ],
    },
  };
  const f = fixture(data);
  const ui = await mount(h(ChartWorkspace, { engine: f.engine, snapshot: data }));
  for (const title of ["By region", "Forecast", "Totals", "Overview", "Untitled chart"]) {
    const card = document.querySelector(`article[aria-label="${title}"]`);
    expect(card?.textContent).toContain("This version of Sheets can’t draw this chart.");
    expect(card?.querySelector("svg, button")).toBeNull();
  }
  expect(document.querySelector('article[aria-label="Revenue"] svg')).not.toBeNull();
  await click(button("Edit chart"));
  await fill("Chart title", "Income");
  await submit();
  expect(f.engine.snapshot().charts).toEqual({
    version: 1,
    entries: [{ ...spec, title: "Income" }, ...data.charts.entries.slice(1)],
  });
  await ui.unmount();
});

it("leaves a chart collection from a newer version untouched and explains it", async () => {
  const data = { ...source(), charts: { version: 2, content: [spec] } };
  const f = fixture(data);
  const ui = await mount(h(ChartWorkspace, { engine: f.engine, snapshot: data }));
  expect(button("Insert chart").disabled).toBe(true);
  expect(document.body.textContent).toContain("newer version");
  await ui.unmount();
});

it("checks the chart limit again before saving a draft", async () => {
  const f = fixture(source());
  const ui = await mount(h(ChartWorkspace, { engine: f.engine, snapshot: source() }));
  await click(button("Insert chart"));
  const full = withCharts(
    source(),
    Array.from({ length: 100 }, (_, i) => ({ ...spec, id: String(i) })),
  );
  f.engine.load(full);
  await submit();
  expect(f.engine.snapshot()).toEqual(full);
  expect(document.querySelector('[role="alert"]')?.textContent).toContain("100");
  await ui.unmount();
});

it("preserves newer settings received during a chart edit on apply and delete", async () => {
  const initial = withCharts(source(), [spec]);
  const f = fixture(initial);
  const ui = await mount(h(ChartWorkspace, { engine: f.engine, snapshot: initial }));
  await click(button("Edit chart"));
  await fill("Chart title", "My draft");
  const newer = { ...source(), charts: { version: 1, entries: [{ ...spec, axis: "log" }] } };
  f.engine.load(newer);
  await submit();
  expect(document.querySelector('[role="alert"]')?.textContent).toContain("can’t draw");
  await click(button("Delete chart"));
  expect(f.engine.setCharts).not.toHaveBeenCalled();
  expect(f.engine.snapshot()).toEqual(newer);
  expect(field("Chart title").value).toBe("My draft");
  await ui.unmount();
});

it("keeps a chart draft open when its title was changed elsewhere", async () => {
  const f = fixture(withCharts(source(), [spec]));
  const ui = await mount(h(ChartWorkspace, { engine: f.engine, snapshot: source() }));
  await click(button("Edit chart"));
  await fill("Chart title", "My title");
  const newer = withCharts(source(), [{ ...spec, title: "Their title" }]);
  f.engine.load(newer);
  await submit();
  expect(f.engine.snapshot()).toEqual(newer);
  expect(field("Chart title").value).toBe("My title");
  expect(document.querySelector('[role="alert"]')?.textContent).toContain("changed");
  await ui.unmount();
});

it("keeps a draft title and range available to copy beside the latest read-only chart", async () => {
  const initial = withCharts(source(), [spec]);
  const f = fixture(initial);
  const ui = await mount(h(ChartWorkspace, { engine: f.engine, snapshot: initial }));
  await click(button("Edit chart"));
  await fill("Chart title", "Draft title");
  await fill("Data range (A1)", "A1:B2");
  const latest = withCharts(source(), [{ ...spec, title: "Revised title" }]);
  const reader = fixture(latest);
  await ui.render(h(ChartWorkspace, { engine: reader.engine, snapshot: latest, readOnly: true }));
  expect(document.querySelector("svg title")?.textContent).toBe("Revised title");
  expect(field("Draft title").value).toBe("Draft title");
  expect(field("Draft data range").value).toBe("A1:B2");
  expect(field("Draft title").hasAttribute("readonly")).toBe(true);
  expect(field("Draft data range").hasAttribute("readonly")).toBe(true);
  await reader.changed(withCharts(source(), []));
  expect(field("Draft title").value).toBe("Draft title");
  expect(document.querySelector('[aria-label="Chart editor"]')).toBeNull();
  expect(reader.engine.setCharts).not.toHaveBeenCalled();
  await ui.unmount();
});

it("keeps a chart title available when the original range has gone", async () => {
  const initial = withCharts(source(), [{ ...spec, range: null }]);
  const f = fixture(initial);
  const ui = await mount(h(ChartWorkspace, { engine: f.engine, snapshot: initial }));
  await click(button("Edit chart"));
  await fill("Chart title", "Kept title");
  await ui.render(h(ChartWorkspace, { engine: f.engine, snapshot: initial, readOnly: true }));
  expect(field("Draft title").value).toBe("Kept title");
  expect(field("Draft data range").value).toBe("");
  await ui.unmount();
});

it.each([
  "Edit chart",
  "Insert chart",
])("keeps a draft with its original workbook when editing resumes after a restore from %s", async (action) => {
  const initial = withCharts({ ...source(), id: "earlier" }, [spec]);
  const f = fixture(initial);
  const ui = await mount(h(ChartWorkspace, { engine: f.engine, snapshot: initial }));
  await click(button(action));
  await fill("Chart title", "Still to check");
  await fill("Data range (A1)", "A1:B2");
  const next = { ...initial, id: "replacement" };
  const reader = fixture(next);
  const props = { engine: reader.engine, snapshot: next };
  await ui.render(h(ChartWorkspace, { ...props, readOnly: true }));
  await ui.render(h(ChartWorkspace, props));
  expect(document.querySelector("form")).toBeNull();
  expect(document.querySelector('[role="status"]')?.textContent).toContain("earlier version");
  expect(field("Draft title").value).toBe("Still to check");
  expect(field("Draft data range").value).toBe("A1:B2");
  await click(button("Dismiss draft"));
  expect(document.activeElement).toBe(button("Insert chart"));
  await click(button("Edit chart"));
  expect(field("Chart title").value).toBe(spec.title);
  expect(reader.engine.setCharts).not.toHaveBeenCalled();
  await ui.unmount();
});

it.each([
  "Apply",
  "Delete chart",
])("checks the workbook identity again on %s even if chart identifiers match", async (action) => {
  const initial = withCharts({ ...source(), id: "earlier" }, [spec]);
  const f = fixture(initial);
  const ui = await mount(h(ChartWorkspace, { engine: f.engine, snapshot: initial }));
  await click(button("Edit chart"));
  await fill("Chart title", "Local draft");
  const restored = { ...initial, id: "replacement" };
  f.engine.load(restored);
  if (action === "Apply") await submit();
  else await click(button(action));
  expect(f.engine.setCharts).not.toHaveBeenCalled();
  expect(f.engine.snapshot()).toEqual(restored);
  expect(field("Draft title").value).toBe("Local draft");
  await ui.unmount();
});

it("keeps the draft available when another tab removes the chart", async () => {
  const initial = withCharts(source(), [spec]);
  const f = fixture(initial);
  const ui = await mount(h(ChartWorkspace, { engine: f.engine, snapshot: initial }));
  await click(button("Edit chart"));
  await fill("Chart title", "My new title");
  f.engine.load(withCharts(source(), []));
  await submit();
  expect(document.querySelector('[role="alert"]')?.textContent).toContain("removed");
  expect(document.querySelector<HTMLInputElement>('input[value="My new title"]')).not.toBeNull();
  expect(f.engine.setCharts).not.toHaveBeenCalled();
  await ui.unmount();
});

it("checks the live chart before deleting it from the editor", async () => {
  const initial = withCharts(source(), [spec]);
  const f = fixture(initial);
  await mount(h(ChartWorkspace, { engine: f.engine, snapshot: initial }));
  await click(button("Edit chart"));
  await fill("Chart title", "Working title");
  const incoming = { ...spec, title: "Revised title" };
  f.engine.load(withCharts(source(), [incoming]));
  await click(button("Delete chart"));
  expect(readCharts(f.engine.snapshot()).charts).toEqual([incoming]);
  expect(field("Chart title").value).toBe("Working title");
  expect(document.querySelector('[role="alert"]')?.textContent).toContain("chart changed");
});

it("allows deletion after changing a draft that still has the same source", async () => {
  const initial = withCharts(source(), [spec]);
  const f = fixture(initial);
  await mount(h(ChartWorkspace, { engine: f.engine, snapshot: initial }));
  await click(button("Edit chart"));
  await fill("Chart title", "Draft");
  await click(button("Delete chart"));
  expect(readCharts(f.engine.snapshot()).charts).toEqual([]);
});

it.each([
  "range",
  "sheet",
])("keeps both chart ranges when the %s moves after typing starts", async (change) => {
  const initial = withCharts(source(), [spec]);
  const f = fixture(initial);
  await mount(h(ChartWorkspace, { engine: f.engine, snapshot: initial }));
  await click(button("Edit chart"));
  await fill("Data range (A1)", "A1:B");
  const live = withCharts(source(), [
    { ...spec, range: "A1:B7", sheetId: change === "range" ? "data" : "other" },
  ]);
  await f.changed(live);
  await fill("Data range (A1)", "A1:B5");
  await submit();
  expect(f.engine.snapshot()).toEqual(live);
  expect(field("Data range (A1)").value).toBe("A1:B5");
  expect(document.querySelector('[role="alert"]')?.textContent).toContain("changed");
});
