// AUTHORED-BY Claude Opus 5.6
// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  cellsRect,
  freePlace,
  onScreen,
  placeAt,
  type Rect,
  rectOf,
} from "../src/apps/sheets/lib/charts/place";
import { shiftChartRanges } from "../src/apps/sheets/lib/charts/range";
import {
  type ChartPlace,
  type ChartSpec,
  readCharts,
  withCharts,
} from "../src/apps/sheets/lib/charts/spec";
import type { GridLayout, Snapshot } from "../src/apps/sheets/lib/contract";

const ends = (count: number, size: number) =>
  Array.from({ length: count }, (_, i) => (i + 1) * size);
const layout: GridLayout = {
  sheetId: "data",
  scale: 1,
  rows: ends(100, 20),
  columns: ends(20, 100),
  cells: { left: 40, top: 20, width: 1000, height: 600 },
  frozen: { left: 0, top: 0, width: 0, height: 0 },
  scroll: { left: 0, top: 0 },
};
const place: ChartPlace = { row: 2, column: 3, dx: 10, dy: 5, width: 480, height: 300 };
const spec: ChartSpec = {
  id: "a",
  sheetId: "data",
  range: "A1:B3",
  type: "column",
  title: "Rent",
  legend: true,
  series: "columns",
  place,
};
const book = (cells: Record<string, Record<string, unknown> | null> = {}): Snapshot =>
  ({
    sheets: { data: { name: "Data", rowCount: 100, columnCount: 20, cellData: cells } },
  }) as unknown as Snapshot;

describe("a chart's place", () => {
  it("is a cell and how far into it", () => {
    const rect = rectOf(place, layout);
    expect(rect).toEqual({ left: 310, top: 45, width: 480, height: 300 });
    expect(placeAt(rect, layout)).toEqual(place);
    expect(cellsRect({ startRow: 1, endRow: 2, startColumn: 0, endColumn: 1 }, layout)).toEqual({
      left: 0,
      top: 20,
      width: 200,
      height: 40,
    });
  });

  it("stays on the sheet and big enough to read", () => {
    expect(placeAt({ left: -50, top: -9, width: 5, height: 5 }, layout)).toEqual({
      row: 0,
      column: 0,
      dx: 0,
      dy: 0,
      width: 160,
      height: 120,
    });
    const end = rectOf(placeAt({ left: 9e9, top: 9e9, width: 400, height: 200 }, layout), layout);
    expect(end).toEqual({ left: 1600, top: 1800, width: 400, height: 200 });
    // A sheet with no rows or columns has only its corner.
    expect(
      rectOf(
        placeAt({ left: 5, top: 5, width: 200, height: 200 }, { ...layout, rows: [], columns: [] }),
        { ...layout, rows: [], columns: [] },
      ),
    ).toMatchObject({ left: 0, top: 0 });
  });
});

describe("where a chart is drawn", () => {
  const rect: Rect = { left: 300, top: 40, width: 200, height: 120 };
  it("follows the scrolling and the zoom, under the headings", () => {
    expect(onScreen(rect, layout)).toEqual({ left: 340, top: 60, hidden: { left: 0, top: 0 } });
    const scrolled = { ...layout, scale: 0.5, scroll: { left: 0, top: 100 } };
    expect(onScreen(rect, scrolled)).toEqual({ left: 190, top: -10, hidden: { left: 0, top: 60 } });
  });
  it("goes under frozen rows, stays with them when it is wholly in them, and is whole at first", () => {
    const frozen = { left: 0, top: 0, width: 0, height: 20 };
    const down = { ...layout, frozen, scroll: { left: 0, top: 50 } };
    expect(onScreen(rect, down)).toEqual({ left: 340, top: 10, hidden: { left: 0, top: 30 } });
    const tall = { ...down, frozen: { ...frozen, height: 200 } };
    expect(onScreen(rect, tall).top).toBe(60);
    // Starting in the frozen rows and going on below them: nothing of it is cut off.
    expect(
      onScreen({ ...rect, top: 0 }, { ...layout, frozen, scroll: { left: 0, top: 0 } }),
    ).toEqual({ left: 340, top: 20, hidden: { left: 0, top: 0 } });
  });
});

describe("a place for a new chart", () => {
  const cells = { 0: { 0: { v: "Month" }, 1: { v: "Rent" } }, 1: { 0: { v: "Jan" }, 1: { v: 1 } } };
  it("is beside its cells", () => {
    expect(rectOf(freePlace(spec, book(cells), layout, []), layout)).toEqual({
      left: 224,
      top: 0,
      width: 480,
      height: 300,
    });
  });
  it("is below them on a narrow screen, and fits it", () => {
    const phone = { ...layout, cells: { ...layout.cells, width: 324 } };
    expect(rectOf(freePlace(spec, book(cells), phone, []), phone)).toEqual({
      left: 0,
      top: 84,
      width: 300,
      height: 188,
    });
  });
  it("covers no cells and no other chart", () => {
    const busy = {
      ...cells,
      4: { 6: { v: 0 } },
      6: { 9: { f: "=1" }, 10: { v: "" }, 11: null },
      10: { 1: { v: 5 } },
    };
    const beyond = freePlace(spec, book({ ...busy, 7: null }), layout, []);
    expect(rectOf(beyond, layout)).toMatchObject({ left: 1024, top: 0 });
    const taken = [rectOf(beyond, layout)];
    const under = freePlace(spec, book(busy), layout, taken);
    expect(rectOf(under, layout)).toMatchObject({ left: 0, top: 244 });
    taken.push(rectOf(under, layout));
    const last = freePlace(spec, book(busy), layout, taken);
    expect(rectOf(last, layout)).toMatchObject({ left: 0, top: 568 });
  });
  it("is found even when its cells or its sheet are gone, or nothing is free", () => {
    expect(freePlace({ ...spec, range: null }, book(), layout, [])).toMatchObject({ row: 0 });
    expect(freePlace(spec, {} as Snapshot, layout, [])).toMatchObject({ row: 0 });
    const all = { left: 0, top: 0, width: 9999, height: 9999 };
    expect(freePlace(spec, book(cells), layout, [all])).toMatchObject({ column: 0 });
  });
});

describe("rows and columns that change under a chart", () => {
  const changed = (kind: "insert" | "delete" | "reorder", index: number, count: number) =>
    shiftChartRanges([spec], "data", { axis: "row", kind, index, count, destination: 9 })[0]?.place;
  it("take it with them", () => {
    expect(changed("insert", 1, 2)).toEqual({ ...place, row: 4 });
    expect(changed("insert", 4, 2)).toEqual(place);
    expect(changed("delete", 1, 1)).toEqual({ ...place, row: 1 });
    expect(changed("delete", 2, 5)).toEqual({ ...place, row: 1, dy: 0 });
    expect(changed("reorder", 1, 1)).toEqual(place);
    const [across] = shiftChartRanges([{ ...spec, range: null }], "data", {
      axis: "column",
      kind: "delete",
      index: 4,
      count: 1,
    });
    expect(across).toEqual({ ...spec, range: null, place: { ...place, dx: 0 } });
  });
  it("leave charts on other sheets alone", () => {
    const edit = { axis: "row", kind: "insert", index: 1, count: 1 } as const;
    expect(shiftChartRanges([spec], "other", edit)).toEqual([spec]);
  });
});

it("keeps a chart whose place is damaged, without the place", () => {
  const { place: _, ...unplaced } = spec;
  const saved = withCharts({}, [spec, { ...spec, id: "b", place: { ...place, row: -1 } }]);
  expect(readCharts(saved)).toEqual({ charts: [spec, { ...unplaced, id: "b" }], issues: [] });
});

// A chart drawn bigger than this used to be saved with a place that no reader accepts, so it
// jumped back to where it began.
it("holds a chart to the largest size that is read back", () => {
  const { width, height } = placeAt({ left: 0, top: 0, width: 9000, height: 9000 }, layout);
  expect([width, height]).toEqual([4000, 4000]);
});
