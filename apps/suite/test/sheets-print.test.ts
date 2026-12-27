// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
import type { IStyleData } from "@univerjs/core";
import { afterEach, describe, expect, it, vi } from "vitest";
import { selectedArea, sheetArea } from "../src/apps/sheets/lib/print/area";
import {
  fitNumber,
  type Measure,
  type PrintCell,
  printCell,
  type TextLook,
} from "../src/apps/sheets/lib/print/cell";
import { plainColour } from "../src/apps/sheets/lib/print/colour";
import { printJob, printSource, readRange } from "../src/apps/sheets/lib/print/job";
import { fontFamily, textMeasure } from "../src/apps/sheets/lib/print/measure";
import {
  defaultOptions,
  localPaper,
  type PrintOptions,
  readPercent,
} from "../src/apps/sheets/lib/print/options";
import { planPages, split } from "../src/apps/sheets/lib/print/pages";
import {
  cellReader,
  crop,
  type Line,
  overflow,
  paintPage,
} from "../src/apps/sheets/lib/print/paint";
import type { CellRange, ShownCell, ShownSheet } from "../src/apps/sheets/lib/print/source";

const hex = (digits: string) => `#${digits}`;
/** Ten pixels to a letter, whatever the look, and lines of 20. */
const measure: Measure = (text) => ({ width: text.length * 10, height: 20 });
const ends = (sizes: number[]) => {
  let total = 0;
  return sizes.map((size) => {
    total += size;
    return total;
  });
};
const range = (
  startRow: number,
  startColumn: number,
  endRow = startRow,
  endColumn = startColumn,
): CellRange => ({ startRow, startColumn, endRow, endColumn });

type Cells = Record<string, ShownCell | string | number>;
/** Six columns of 50 by eight rows of 20; `cells` by "row,column". */
function sheetOf(cells: Cells = {}, over: Partial<ShownSheet> = {}): ShownSheet {
  const shown = (row: number, column: number): ShownCell | undefined => {
    const cell = cells[`${row},${column}`];
    if (typeof cell === "string") return { data: { v: cell }, style: {} };
    if (typeof cell === "number") return { data: { v: cell, t: 2 }, style: {} };
    return cell;
  };
  let used: ShownSheet["used"];
  const lastText = new Map<number, number>();
  for (const at of Object.keys(cells)) {
    const [row = 0, column = 0] = at.split(",").map(Number);
    used = { row: Math.max(used?.row ?? 0, row), column: Math.max(used?.column ?? 0, column) };
    lastText.set(row, Math.max(lastText.get(row) ?? 0, column));
  }
  return {
    id: "s",
    name: "Sheet",
    rows: ends(Array(8).fill(20)),
    columns: ends(Array(6).fill(50)),
    gridlines: true,
    merges: [],
    ...(used && { used }),
    lastText,
    cell: shown,
    ...over,
  };
}
const options = (over: Partial<PrintOptions> = {}): PrintOptions => ({
  ...defaultOptions("en-GB"),
  ...over,
});
/** The sheet painted as one page of the cells in `area`. */
function paint(
  sheet: ShownSheet,
  area = range(0, 0, 7, 5),
  charts: {
    place: { row: number; column: number; dx: number; dy: number; width: number; height: number };
  }[] = [],
  gridlines = true,
  over: Partial<PrintOptions> = {},
) {
  const plan = planPages([{ sheet, area }], options(over));
  const read = cellReader(sheet, measure);
  return plan.pages.map((page) => paintPage(page, read, measure, charts, gridlines));
}
const styled = (
  v: string | number,
  style: IStyleData,
  more: Partial<ShownCell> = {},
): ShownCell => ({
  data: { v, t: typeof v === "number" ? 2 : 1 },
  style,
  ...more,
});

describe("choices", () => {
  it("starts with the paper of the reader's region", () => {
    expect(localPaper("en-US")).toBe("letter");
    expect(localPaper("en")).toBe("letter");
    expect(localPaper("es-MX")).toBe("letter");
    expect(localPaper("en-GB")).toBe("a4");
    expect(localPaper("fr")).toBe("a4");
    // A language with no region that is known.
    expect(localPaper("tlh")).toBe("a4");
    expect(["a4", "letter"]).toContain(localPaper(undefined));
    expect(defaultOptions("de")).toMatchObject({ paper: "a4", what: "sheet", landscape: false });
  });

  it("takes whole percentages from 10 to 400", () => {
    expect(readPercent("75")).toBe(75);
    expect(readPercent(" 120 % ")).toBe(120);
    for (const text of ["", "9", "401", "7.5", "ten"]) expect(readPercent(text)).toBeUndefined();
  });
});

describe("page breaks", () => {
  it("breaks between rows and starts the next page with the one that didn't fit", () => {
    const { pages, tooBig } = split(ends([40, 40, 40, 40]), 0, 3, 100);
    expect(pages).toEqual([
      [{ from: 0, to: 1, start: 0, at: 0, size: 80, repeated: false }],
      [{ from: 2, to: 3, start: 80, at: 0, size: 80, repeated: false }],
    ]);
    expect(tooBig).toBe(false);
  });

  it("fills the page to the last pixel, and passes over hidden rows", () => {
    expect(split(ends([50, 50, 0, 0]), 0, 3, 100).pages).toHaveLength(1);
    const { pages } = split(ends([50, 0, 50, 50]), 0, 3, 100);
    expect(pages.map(([band]) => [band?.from, band?.to])).toEqual([
      [0, 2],
      [3, 3],
    ]);
  });

  it("repeats frozen rows from the second page on", () => {
    const { pages } = split(ends([20, 40, 40, 40]), 0, 3, 100, { start: 0, end: 1 });
    expect(pages[0]).toHaveLength(1);
    expect(pages[1]).toEqual([
      { from: 0, to: 0, start: 0, at: 0, size: 20, repeated: true },
      { from: 3, to: 3, start: 100, at: 20, size: 40, repeated: false },
    ]);
  });

  it("prints frozen rows once where they leave no room, and says so", () => {
    const { pages, tooBig } = split(ends([60, 40, 40, 40]), 0, 3, 100, { start: 0, end: 1 });
    expect(tooBig).toBe(true);
    expect(pages.every((bands) => bands.length === 1)).toBe(true);
    // On one page there is nothing to repeat.
    expect(split(ends([60, 40]), 0, 1, 100, { start: 0, end: 1 }).tooBig).toBe(false);
  });

  it("ignores frozen rows that are not printed", () => {
    const { pages } = split(ends([20, 40, 40, 40, 40]), 2, 4, 90, { start: 0, end: 1 });
    expect(pages.map((bands) => bands.length)).toEqual([1, 1]);
  });

  it("carries a row that is longer than a page over to the next", () => {
    const { pages } = split(ends([250, 10]), 0, 1, 100);
    expect(pages.map(([band]) => band?.size)).toEqual([100, 100, 60]);
    expect(pages[2]?.[0]).toMatchObject({ from: 0, to: 1, start: 200 });
  });

  it("goes down the sheet first, then across, sheet after sheet", () => {
    const sheet = sheetOf(
      {},
      { rows: ends(Array(60).fill(20)), columns: ends(Array(10).fill(100)) },
    );
    const area = range(0, 0, 59, 9);
    const other = sheetOf({}, { id: "t" });
    const plan = planPages(
      [
        { sheet, area },
        { sheet, area: undefined },
        { sheet: other, area: range(0, 0) },
      ],
      options(),
    );
    expect(
      plan.pages.map(({ sheet, rows, columns }) => [
        sheet.sheet.id,
        rows[0]?.from,
        columns[0]?.from,
      ]),
    ).toEqual([
      ["s", 0, 0],
      ["s", 48, 0],
      ["s", 0, 6],
      ["s", 48, 6],
      ["t", 0, 0],
    ]);
    expect(plan.paper).toEqual({ width: 793, height: 1122 });
    expect(planPages([{ sheet, area }], options({ landscape: true })).paper).toEqual({
      width: 1122,
      height: 793,
    });
  });

  it("places all four margins in millimetres and reserves space for page labels", () => {
    const optionsFor = (pageNumbers: boolean) =>
      options({
        margins: "custom",
        customMargins: { top: "25.4", right: "12,7", bottom: "0", left: " 50.8 " },
        pageNumbers,
      });
    const sheets = [{ sheet: sheetOf(), area: range(0, 0, 7, 5) }];
    const plan = planPages(sheets, optionsFor(true));
    expect(plan.pages).toHaveLength(1);
    expect(plan.body).toEqual({ left: 192, top: 96, width: 553, height: 986 });
    expect(planPages(sheets, optionsFor(false)).body.height).toBe(1026);
  });

  it("needs valid measurements and enough space on the chosen paper", () => {
    const sheets = [{ sheet: sheetOf(), area: range(0, 0, 7, 5) }];
    const custom = (top: string, left = "0", landscape = false) =>
      planPages(
        sheets,
        options({
          margins: "custom",
          customMargins: { top, right: "0", bottom: "0", left },
          landscape,
        }),
      );
    for (const value of [
      "",
      ".",
      "-1",
      "0x10",
      "2mm",
      "1.1.1",
      "1e5",
      "Infinity",
      "9".repeat(400),
    ]) {
      expect(custom(value).pages).toHaveLength(0);
    }
    expect(custom("200").pages).toHaveLength(1);
    expect(custom("200", "0", true).pages).toHaveLength(0);
    expect(custom(".5", "185").pages).toHaveLength(0);
    expect(custom(".5", "184.6").pages.length).toBeGreaterThan(0);
    expect(custom(".5", "184.61").pages).toHaveLength(0);
    expect(custom("300", "3").pages).toHaveLength(0);
    expect(custom("0", ",5").pages).toHaveLength(1);
  });

  it("prints nothing of cells that are all hidden", () => {
    const sheet = sheetOf({}, { rows: ends([0, 0]) });
    expect(planPages([{ sheet, area: range(0, 0, 1, 1) }], options()).pages).toEqual([]);
  });

  it("scales to the width, to one page, or by a percentage, and never makes a small sheet bigger", () => {
    const sheet = sheetOf(
      {},
      { rows: ends(Array(200).fill(20)), columns: ends(Array(20).fill(100)) },
    );
    const scaled = (over: Partial<PrintOptions>, area = range(0, 0, 199, 19)) => {
      const { pages } = planPages([{ sheet, area }], options(over));
      return { count: pages.length, scale: pages[0]?.sheet.scale };
    };
    const width = scaled({ scale: "width" });
    expect(width.scale).toBeCloseTo((793 - 144) / 2000, 5);
    expect(width.count).toBe(2);
    expect(scaled({ scale: "page" }).count).toBe(1);
    expect(scaled({ scale: "custom", percent: 50 }).scale).toBe(0.5);
    expect(scaled({ scale: "width" }, range(0, 0, 0, 0)).scale).toBe(1);
    expect(scaled({ scale: "page" }, range(0, 0, 0, 0)).scale).toBe(1);
  });

  it("leaves room for the lines above and below, and repeats nothing when asked not to", () => {
    const sheet = sheetOf(
      {},
      { rows: ends(Array(100).fill(20)), frozenRows: { start: 0, end: 1 } },
    );
    const area = range(0, 0, 99, 0);
    const narrow = planPages(
      [{ sheet, area }],
      options({ margins: "narrow", workbookName: true, repeatFrozen: false }),
    );
    expect(narrow.body).toEqual({ left: 24, top: 40, width: 745, height: 1042 });
    expect(narrow.pages[1]?.rows).toHaveLength(1);
    const bare = planPages([{ sheet, area }], options({ margins: "narrow", pageNumbers: false }));
    expect(bare.body).toMatchObject({ top: 24, height: 1074 });
    expect(bare.pages[1]?.rows).toHaveLength(2);
  });
});

describe("what there is to print", () => {
  const area = (sheet: ShownSheet, charts: Parameters<typeof sheetArea>[3] = undefined) =>
    sheetArea(sheet, cellReader(sheet, measure), measure, charts);

  it("goes from A1 to the last cell, with merged cells and texts that run on", () => {
    expect(area(sheetOf())).toBeUndefined();
    expect(area(sheetOf({ "2,3": 5 }))).toEqual(range(0, 0, 2, 3));
    expect(
      area(sheetOf({ "2,1": "Merged" }, { merges: [range(2, 1, 4, 2), range(6, 5)] })),
    ).toEqual(range(0, 0, 4, 2));
    expect(area(sheetOf({ "1,0": "Twelve chars" }))).toEqual(range(0, 0, 1, 2));
    // Not where its row is hidden.
    expect(area(sheetOf({ "1,0": "Twelve chars", "2,0": 1 }, { rows: ends([20, 0, 20]) }))).toEqual(
      range(0, 0, 2, 0),
    );
  });

  it("adds no columns for a long text in a hidden one", () => {
    const columns = ends([50, 0, 50, 50, 50, 50]);
    expect(area(sheetOf({ "0,0": 1, "1,1": "Twelve chars" }, { columns }))).toEqual(
      range(0, 0, 1, 1),
    );
  });

  it("goes to the far corner of the charts", () => {
    const place = { row: 1, column: 1, dx: 10, dy: 10, width: 120, height: 50 };
    expect(area(sheetOf(), [{ place }])).toEqual(range(0, 0, 3, 3));
    expect(area(sheetOf(), [{ place: { ...place, width: 4000, height: 4000 } }])).toEqual(
      range(0, 0, 7, 5),
    );
  });

  it("holds a selection of whole rows or columns to what is used", () => {
    const sheet = sheetOf({ "3,2": 1 });
    const whole = Number.MAX_SAFE_INTEGER;
    expect(selectedArea(sheet, range(1, 1, 2, 2))).toEqual(range(1, 1, 2, 2));
    expect(selectedArea(sheet, range(0, 1, whole, 1))).toEqual(range(0, 1, 3, 1));
    expect(selectedArea(sheet, range(1, 0, 1, whole))).toEqual(range(1, 0, 1, 2));
    expect(selectedArea(sheetOf(), range(0, 0, whole, 1))).toBeUndefined();
    expect(selectedArea(sheetOf(), range(0, 0, 1, whole))).toBeUndefined();
  });
});

describe("a cell", () => {
  it("has the engine's look where its style says nothing", () => {
    const cell = printCell({ data: { v: "Text" }, style: {} });
    expect(cell).toMatchObject({
      text: "Text",
      look: { font: "Arial", size: 11, bold: false, colour: hex("000000") },
      align: "left",
      valign: "bottom",
      wrap: "overflow",
      padding: { t: 0, r: 2, b: 2, l: 2 },
      blocks: true,
      value: false,
    });
    expect(cell).not.toHaveProperty("fill");
    expect(printCell({ data: {}, style: {} })).toMatchObject({ runs: [], blocks: false });
  });

  it("has the fonts, colours and lines of its style", () => {
    const cell = printCell(
      styled("x", {
        ff: "Georgia",
        fs: 14,
        bl: 1,
        it: 1,
        ul: { s: 1 },
        st: { s: 1 },
        va: 2,
        cl: { rgb: hex("112233") },
        bg: { rgb: hex("445566") },
        pd: { t: 1, r: 3, b: 4, l: 5 },
        vt: 1,
        tb: 3,
      }),
    );
    expect(cell).toMatchObject({
      look: {
        font: "Georgia",
        size: 14,
        bold: true,
        italic: true,
        underline: true,
        strike: true,
        raised: "sub",
        colour: hex("112233"),
      },
      fill: hex("445566"),
      padding: { t: 1, r: 3, b: 4, l: 5 },
      valign: "top",
      wrap: "wrap",
    });
    expect(printCell(styled("x", { va: 3, vt: 2, tb: 2 }))).toMatchObject({
      look: { raised: "super" },
      valign: "middle",
      wrap: "clip",
    });
  });

  it("lines up as its kind of value does, unless it says otherwise", () => {
    const align = (cell: ShownCell) => printCell(cell).align;
    expect(align(styled(1, {}))).toBe("right");
    expect(align({ data: { v: 1 }, style: {} })).toBe("right");
    expect(align({ data: { v: 1, t: 3 }, style: {} })).toBe("center");
    expect(align(styled(1, { ht: 1 }))).toBe("left");
    expect(align(styled("a", { ht: 2 }))).toBe("center");
    expect(align(styled("a", { ht: 3 }))).toBe("right");
    expect(align(styled("a", { ht: 4 }))).toBe("justify");
    expect(align(styled("a", { tr: { a: 45 } }))).toBe("right");
    expect(align(styled("a", { tr: { a: -90 } }))).toBe("right");
    expect(align(styled("a", { tr: { a: 90 } }))).toBe("left");
    expect(printCell(styled("a", { tr: { a: 0, v: 1 } }))).toMatchObject({
      align: "center",
      stacked: true,
      angle: 0,
    });
    const box = { checkbox: true, hideValue: true };
    expect(printCell({ data: { v: 1 }, style: {}, ...box })).toMatchObject({
      align: "center",
      valign: "middle",
      runs: [],
      checkbox: true,
    });
    expect(printCell({ data: { v: 1 }, style: { vt: 3 }, ...box }).valign).toBe("bottom");
  });

  it("writes true and false as the sheet does", () => {
    const text = (v: string | number | boolean, t?: number) =>
      printCell({ data: { v, ...(t && { t }) } as ShownCell["data"], style: {} }).text;
    expect(text(true)).toBe("TRUE");
    expect(text(0, 3)).toBe("FALSE");
    expect(text("true", 3)).toBe("TRUE");
  });

  it("keeps links that are safe to open", () => {
    const link = (linkUrl: string) =>
      printCell({ data: { v: "Site", linkUrl }, style: {} }).runs[0];
    expect(link("https://example.org/")).toMatchObject({
      link: "https://example.org/",
      look: { underline: true, colour: "var(--info)" },
    });
    expect(link("javascript:alert(1)")).not.toHaveProperty("link");
  });

  it("reads rich text run by run, with links and pictures", () => {
    const document = {
      id: "d",
      documentStyle: {},
      body: {
        dataStream: "Big \u001flink\u001e\rend\r\n",
        textRuns: [{ st: 0, ed: 3, ts: { bl: 1 } }],
        customRanges: [
          {
            startIndex: 4,
            endIndex: 9,
            rangeId: "a",
            rangeType: 0,
            properties: { url: "https://example.org/" },
          },
          { startIndex: 0, endIndex: 3, rangeId: "b", rangeType: 0, properties: {} },
          { startIndex: 0, endIndex: 3, rangeId: "c", rangeType: 1 },
        ],
      },
      drawings: {
        here: {
          source: "data:image/png;base64,AAAA",
          docTransform: { size: { width: 30, height: 20 } },
        },
        web: {
          source: "https://example.org/a.png",
          docTransform: { size: { width: 30, height: 20 } },
        },
        flat: { source: "data:image/png;base64,AAAA" },
      },
    } as unknown as NonNullable<ShownCell["data"]["p"]>;
    const cell = printCell({ data: { p: document }, style: {} });
    expect(cell.runs.map(({ text, link, look }) => [text, link, look.bold])).toEqual([
      ["Big", undefined, true],
      [" ", undefined, false],
      ["link", "https://example.org/", false],
      ["\nend", undefined, false],
    ]);
    expect(cell.pictures).toEqual([
      { source: "data:image/png;base64,AAAA", width: 30, height: 20 },
    ]);
    const empty = { id: "e", documentStyle: {} } as NonNullable<ShownCell["data"]["p"]>;
    expect(printCell({ data: { p: empty }, style: {} })).toMatchObject({ runs: [], blocks: false });
  });

  it("carries the marks of conditional formats and lists", () => {
    const bar = { color: hex("00ff00"), value: 5, startPoint: 0, isGradient: false };
    expect(printCell(styled(5, {}, { bar, icon: "data:,", chip: hex("eee") }))).toMatchObject({
      bar,
      icon: "data:,",
      chip: hex("eee"),
    });
  });

  it("shortens a number that has no room, or shows # as the sheet does", () => {
    const look = {} as TextLook;
    const fitted = (cell: ShownCell, width: number) => fitNumber(cell, look, width, measure);
    expect(fitted(styled(1234, {}), 60)).toBe("1234");
    expect(fitted(styled(123_456_789, {}), 80)).toBe("1.2E+08");
    expect(fitted(styled(123_456_789, {}), 30)).toBe("###");
    expect(fitted(styled(123_456_789, {}), 5)).toBe("#");
    expect(fitted(styled(0.000_012_3, {}), 30)).toBe("0");
    expect(fitted(styled(1e15, { n: { pattern: "General" } }), 170)).toBe("1000000000000000");
    const money = { n: { pattern: "#,##0.00" } };
    expect(fitted({ data: { v: "1,234.50", t: 2 }, style: money }, 80)).toBe("1,234.50");
    expect(fitted({ data: { v: "1,234.50", t: 2 }, style: money }, 70)).toBe("#######");
    expect(fitted(styled(5, {}), 0)).toBe("5");
  });
});

describe("a page", () => {
  const texts = (page: ReturnType<typeof paint>[number] | undefined) =>
    page?.contents.map(({ cell, clip }) => [cell.text, clip.left, clip.width]);

  it("lets a text run over empty cells, up to one that is taken", () => {
    const [page] = paint(sheetOf({ "0,0": "Twelve chars", "1,0": "Twelve chars", "1,1": 7 }));
    expect(texts(page)).toEqual([
      ["Twelve chars", 0, 150],
      ["Twelve chars", 0, 50],
      ["7", 50, 50],
    ]);
  });

  it("leaves out hidden rows and columns, and closes up around them", () => {
    const sheet = sheetOf(
      { "0,0": 1, "1,0": 2, "2,0": 3, "0,1": 4, "0,2": 5 },
      { rows: ends([20, 0, 20]), columns: ends([50, 0, 50]) },
    );
    const [page] = paint(sheet, range(0, 0, 2, 2));
    expect(page?.contents.map(({ cell, box }) => [cell.text, box.left, box.top])).toEqual([
      ["1", 0, 0],
      ["5", 50, 0],
      ["3", 0, 20],
    ]);
    expect(page?.size).toEqual({ width: 100, height: 40 });
  });

  it("runs to the left from the right, and both ways from the middle", () => {
    const [page] = paint(
      sheetOf({
        "0,3": styled("Twelve chars", { ht: 3 }),
        "1,3": styled("Twelve chars", { ht: 2 }),
      }),
    );
    expect(texts(page)).toEqual([
      ["Twelve chars", 50, 150],
      ["Twelve chars", 100, 150],
    ]);
  });

  it.each([
    ["numbers", 123_456_789_012, {}, {}],
    ["wrapped text", "Twelve chars", { tb: 3 }, {}],
    ["clipped text", "Twelve chars", { tb: 2 }, {}],
    ["justified text", "Twelve chars", { ht: 4 }, {}],
    ["stacked text", "Twelve chars", { tr: { a: 0, v: 1 } }, {}],
    ["a list's value", "Twelve chars", {}, { chip: hex("eee") }],
    ["a value with an icon", "Twelve chars", {}, { icon: "data:," }],
  ] as [
    string,
    string | number,
    IStyleData,
    Partial<ShownCell>,
  ][])("keeps %s in its own cell", (_, value, style, more) => {
    const [page] = paint(sheetOf({ "0,0": styled(value, style, more) }));
    expect(page?.contents[0]?.clip.width).toBe(50);
  });

  it("stops a text at the edge of the cells that are printed", () => {
    const [page] = paint(
      sheetOf({ "0,5": "Twelve chars", "1,0": styled("Twelve chars", { ht: 3 }) }),
    );
    expect(texts(page)).toEqual([
      ["Twelve chars", 250, 50],
      ["Twelve chars", 0, 50],
    ]);
  });

  it("measures how far turned text reaches", () => {
    const sheet = sheetOf({ "0,0": styled("Twelve chars", { tr: { a: -45 }, ht: 1 }) });
    const read = cellReader(sheet, measure);
    const reach = overflow(read, sheet, () => undefined, 0, 0, { from: 0, to: 5 }, measure);
    expect(reach).toEqual({ from: 0, to: 2 });
    const [page] = paint(sheet);
    expect(page?.contents[0]?.turned).toEqual({ width: 120, height: 20 });
    // Wrapped, it is as long as its cell is high.
    const [wrapped] = paint(sheetOf({ "0,0": styled("Twelve chars", { tr: { a: -90 }, tb: 3 }) }));
    const picture = {
      id: "p",
      documentStyle: {},
      drawings: {
        here: {
          source: "data:image/png;base64,AAAA",
          docTransform: { size: { width: 30, height: 20 } },
        },
      },
    } as unknown as NonNullable<ShownCell["data"]["p"]>;
    const [drawn] = paint(sheetOf({ "0,0": { data: { p: picture }, style: { tr: { a: 45 } } } }));
    expect(drawn?.contents[0]?.turned).toEqual({ width: 0, height: 20 });
    expect(wrapped?.contents[0]?.turned).toEqual({ width: 20, height: 120 });
  });

  it("shows the part of a text that began on the page before", () => {
    const sheet = sheetOf(
      { "0,0": "A text of thirty letters......" },
      { columns: ends([600, 100, 100]) },
    );
    const area = range(0, 0, 0, 2);
    // Not wide enough to leave its column.
    expect(paint(sheet, area)[1]?.contents).toEqual([]);
    const long = sheetOf({ "0,0": "x".repeat(75) }, { columns: ends([600, 100, 100]) });
    const [first, second] = paint(long, area);
    expect(first?.contents[0]).toMatchObject({ clip: { left: 0, width: 600 } });
    expect(second?.contents[0]).toMatchObject({
      box: { left: -600, width: 600 },
      clip: { left: 0, width: 200 },
    });
    // From a cell that comes after, too, but not from a hidden one or over a merged one.
    const right = { ht: 3 };
    const back = sheetOf(
      { "0,2": styled("x".repeat(75), right) },
      { columns: ends([500, 100, 700]) },
    );
    expect(paint(back, area)[0]?.contents).toHaveLength(1);
    const hidden = sheetOf(
      { "0,2": styled("x".repeat(75), right), "0,3": 1 },
      { columns: ends([500, 100, 0, 700]) },
    );
    expect(paint(hidden, range(0, 0, 0, 3))[0]?.contents).toEqual([]);
    const blocked = sheetOf(
      { "0,0": "x".repeat(75), "0,2": 1 },
      { columns: ends([600, 100, 100]), merges: [range(0, 1, 1, 1)] },
    );
    expect(paint(blocked, area)[1]?.contents).toHaveLength(1);
  });

  it("puts a merged cell once, over all its cells, with no lines inside", () => {
    const sheet = sheetOf(
      { "0,0": styled("Merged", { bg: { rgb: hex("ff0000") } }) },
      { merges: [range(0, 0, 1, 1)] },
    );
    const [page] = paint(sheet, range(0, 0, 2, 2));
    expect(page?.contents).toHaveLength(1);
    expect(page?.contents[0]?.box).toEqual({ left: 0, top: 0, width: 100, height: 40 });
    expect(page?.fills).toEqual([
      { left: 0, top: 0, width: 100, height: 40, colour: hex("ff0000") },
    ]);
    expect(page?.grid).toBe("M0 60V0H150M100 20H150M0 40H150M0 60H150M50 40V60M100 0V60M150 0V60");
  });

  it("joins fills of one colour that touch", () => {
    const red = styled("", { bg: { rgb: hex("ff0000") } });
    const blue = styled("", { bg: { rgb: hex("0000ff") } });
    const [page] = paint(
      sheetOf({ "0,0": red, "0,1": red, "1,0": red, "1,1": red, "3,0": red, "3,1": blue }),
    );
    expect(page?.fills).toEqual([
      { left: 0, top: 0, width: 100, height: 40, colour: hex("ff0000") },
      { left: 0, top: 60, width: 50, height: 20, colour: hex("ff0000") },
      { left: 50, top: 60, width: 50, height: 20, colour: hex("0000ff") },
    ]);
  });

  it("draws no gridlines when asked, nor behind a text that runs on", () => {
    expect(paint(sheetOf({ "0,0": 1 }), undefined, [], false)[0]?.grid).toBe("");
    const [page] = paint(sheetOf({ "0,0": "Twelve chars" }), range(0, 0, 1, 2));
    expect(page?.grid).toBe("M0 40V0H150M0 20H150M0 40H150M50 20V40M100 20V40M150 0V40");
  });

  it("draws every kind of border, and those the next page's cells have on the edge", () => {
    const side = (s: number, rgb?: string) => ({ s, ...(rgb && { cl: { rgb } }) }) as never;
    const lines = (style: IStyleData) =>
      paint(sheetOf({ "1,1": styled("x", style) }), range(0, 0, 2, 2))[0]?.lines;
    const line = (x1: number, y1: number, x2: number, y2: number, more: Partial<Line> = {}) => ({
      x1,
      y1,
      x2,
      y2,
      width: 1,
      colour: hex("000000"),
      ...more,
    });
    expect(
      lines({
        bd: { t: side(1), b: side(8, hex("ff0000")), l: side(4), r: side(7), tl_br: side(1) },
      }),
    ).toEqual([
      line(50, 20, 100, 20),
      line(50, 40, 100, 40, { width: 2, colour: hex("ff0000") }),
      line(50, 20, 50, 40, { dash: "3 3" }),
      line(99, 20, 99, 40),
      line(101, 20, 101, 40),
      line(50, 20, 100, 40),
    ]);
    expect(lines({ bd: { b: side(7), bl_tr: side(1), t: side(0), l: null as never } })).toEqual([
      line(50, 39, 100, 39),
      line(50, 41, 100, 41),
      line(50, 40, 100, 20),
    ]);
    // The cell below the last row of the page, and one beyond hidden rows.
    const below = sheetOf(
      { "3,0": styled("x", { bd: { t: side(1) } }), "1,1": styled("x", { bd: { b: side(1) } }) },
      { rows: ends([20, 20, 0, 20]) },
    );
    expect(paint(below, range(0, 0, 1, 1))[0]?.lines).toEqual([
      line(50, 40, 100, 40),
      line(0, 40, 50, 40),
    ]);
  });

  it("draws the outside borders of merged cells only", () => {
    const all = { s: 1, cl: { rgb: hex("000000") } } as never;
    const cell = styled("x", { bd: { t: all, b: all, l: all, r: all, tl_br: all } });
    const sheet = sheetOf(
      { "0,0": cell, "0,1": cell, "1,0": cell, "1,1": cell },
      { merges: [range(0, 0, 1, 1)] },
    );
    const drawn = paint(sheet)[0]?.lines ?? [];
    expect(drawn).toHaveLength(8);
    expect(drawn.every(({ x1, x2, y1 }) => (x1 === x2 ? x1 % 100 === 0 : y1 % 40 === 0))).toBe(
      true,
    );
    expect(drawn.some(({ y2 }) => y2 > 40)).toBe(false);
  });

  it("draws the bars of a conditional format from where zero is", () => {
    const bar = (over: object) => {
      const cell = {
        ...styled(5, {}),
        bar: { color: hex("00ff00"), value: 50, startPoint: 0, isGradient: false, ...over },
      };
      return paint(sheetOf({ "0,0": cell }))[0]?.bars;
    };
    expect(bar({})).toEqual([{ left: 2, top: 2, width: 23, height: 16, colour: hex("00ff00") }]);
    expect(bar({ value: -100, startPoint: 50, isGradient: true })).toEqual([
      { left: 2, top: 2, width: 23, height: 16, colour: hex("00ff00"), fades: "left" },
    ]);
    expect(bar({ value: 100, startPoint: 50, isGradient: true })?.[0]).toMatchObject({
      left: 25,
      fades: "right",
    });
    const low = {
      ...styled(5, {}),
      bar: { color: hex("0f0"), value: 5, startPoint: 0, isGradient: false },
    };
    expect(paint(sheetOf({ "0,0": low }, { rows: ends([3]) }), range(0, 0))[0]?.bars).toEqual([]);
  });

  it("shrinks a text to fit, and shortens numbers", () => {
    const sheet = sheetOf({
      "0,0": styled("Twelve chars", { stf: 1 }),
      "1,0": styled("Fits", { stf: 1 }),
      "2,0": styled(123_456_789, {}),
      "3,0": { ...styled(123_456_789, {}), icon: "data:," },
      "4,0": { data: { v: 1, t: 3 }, style: {} },
    });
    const read = cellReader(sheet, measure);
    expect(read(0, 0)?.look.size).toBeCloseTo((11 * 46) / 120, 5);
    expect(read(1, 0)?.look.size).toBe(11);
    expect(read(2, 0)?.text).toBe("####");
    expect(read(3, 0)?.text).toBe("##");
    expect(read(4, 0)?.text).toBe("TRUE");
    expect(read(7, 5)).toBeUndefined();
    expect(read(7, 5)).toBeUndefined();
    // A merged cell has the room of all its cells.
    const merged = sheetOf({ "0,0": 123_456_789 }, { merges: [range(0, 0, 0, 2)] });
    expect(cellReader(merged, measure)(0, 0)?.text).toBe("123456789");
  });

  it("puts charts where they lie, cut at the page's edge and repeated only with frozen cells", () => {
    const sheet = sheetOf(
      { "0,0": 1 },
      { rows: ends(Array(80).fill(20)), frozenRows: { start: 0, end: 10 } },
    );
    const chart = (row: number, height: number) => ({
      place: { row, column: 0, dx: 0, dy: 0, width: 200, height },
    });
    const small = chart(1, 120);
    const big = chart(5, 1000);
    const pages = paint(sheet, range(0, 0, 79, 5), [small, big]);
    expect(pages[0]?.charts.map(({ chart }) => chart)).toEqual([small, big]);
    expect(pages[1]?.charts.map(({ chart, clip }) => [chart, clip.top])).toEqual([
      [small, 20],
      [big, 200],
    ]);
  });

  it("repeats a chart beside the frozen columns only where it lies in them", () => {
    const sheet = sheetOf(
      { "0,0": 1 },
      { columns: ends(Array(30).fill(50)), frozenColumns: { start: 0, end: 5 } },
    );
    const chart = (width: number) => ({
      place: { row: 0, column: 0, dx: 0, dy: 0, width, height: 120 },
    });
    const [inside, across] = [chart(200), chart(400)];
    const pages = paint(sheet, range(0, 0, 7, 29), [inside, across]);
    expect(pages[1]?.charts.map(({ chart }) => chart)).toEqual([inside]);
  });

  it("finds what two rectangles share", () => {
    const a = { left: 0, top: 0, width: 10, height: 10 };
    expect(crop(a, { left: 5, top: 5, width: 10, height: 10 })).toEqual({
      left: 5,
      top: 5,
      width: 5,
      height: 5,
    });
    expect(crop(a, { left: 10, top: 0, width: 10, height: 10 })).toBeUndefined();
  });
});

describe("text sizes", () => {
  afterEach(() => vi.unstubAllGlobals());
  const look: TextLook = {
    font: "Arial",
    size: 12,
    bold: true,
    italic: true,
    underline: false,
    strike: false,
    colour: hex("000000"),
  };

  it("asks the browser once for each text and look", () => {
    const context = {
      font: "",
      measureText: vi.fn(() => ({
        width: 42,
        fontBoundingBoxAscent: 12,
        fontBoundingBoxDescent: 3,
      })),
    };
    vi.stubGlobal("document", { createElement: () => ({ getContext: () => context }) });
    const size = textMeasure();
    expect(size("One", look)).toEqual({ width: 42, height: 15 });
    expect(context.font).toBe('italic bold 12pt "Arial"');
    size("One", look);
    expect(context.measureText).toHaveBeenCalledTimes(1);
    size("One", { ...look, bold: false, italic: false });
    expect(context.font).toBe('12pt "Arial"');
    for (let index = 0; index < 20_001; index++) size(String(index), look);
    size("One", look);
    expect(context.measureText).toHaveBeenCalledTimes(20_004);
  });

  it("guesses where there is nothing to measure with", () => {
    vi.stubGlobal("document", { createElement: () => ({ getContext: () => null }) });
    expect(textMeasure()("Four", look)).toEqual({ width: 32, height: expect.closeTo(18.4) });
    expect(fontFamily("Georgia, serif")).toBe("Georgia, serif");
  });
});

describe("a workbook as a print", () => {
  const book = {
    sheetOrder: ["a", "b", "c", "gone"],
    sheets: {
      a: { id: "a", name: "One", cellData: { 0: { 0: { v: "x" }, 1: { v: 3 } } } },
      b: { id: "b", name: "Two", hidden: 1 },
      c: { id: "c", name: "Three" },
    },
    charts: {
      version: 1,
      entries: [
        {
          id: "placed",
          sheetId: "a",
          type: "column",
          range: "A1:B1",
          title: "",
          legend: false,
          series: "columns",
          place: { row: 0, column: 0, dx: 0, dy: 0, width: 160, height: 120 },
        },
        {
          id: "loose",
          sheetId: "a",
          type: "column",
          range: "A1:B1",
          title: "",
          legend: false,
          series: "columns",
        },
      ],
    },
  };
  const engine = (selected?: string, peek = true) => ({
    ...(peek && { peek: () => book as never }),
    snapshot: () => book as never,
    shown: (id: string) =>
      id === "missing"
        ? undefined
        : sheetOf(id === "a" ? { "0,0": "x", "0,1": 3 } : { "0,0": id }, {
            id,
            rows: ends(Array(100).fill(20)),
            columns: ends(Array(30).fill(50)),
          }),
    activeSheet: () => ({ id: "a", name: "One" }),
    ...(selected && { selection: () => ({ sheetId: "a", range: selected }) }),
  });

  it("reads a selection of cells, rows or columns", () => {
    expect(readRange("B2:C4")).toEqual(range(1, 1, 3, 2));
    expect(readRange("2:3")).toEqual(range(1, 0, 2, Number.MAX_SAFE_INTEGER));
    expect(readRange("B:C")).toEqual(range(0, 1, Number.MAX_SAFE_INTEGER, 2));
    expect(readRange("nothing!")).toBeUndefined();
  });

  it("offers the visible sheets, and a selection of more than one cell", () => {
    const source = printSource(engine("A1:B2"), measure);
    expect(source.sheets).toEqual(["a", "c"]);
    expect(source.selection).toEqual({ range: range(0, 0, 1, 1), label: "A1:B2" });
    expect(source.sheet("a")).toBe(source.sheet("a"));
    expect(source.sheet("missing")).toBeUndefined();
    expect(printSource(engine("A1"), measure).selection).toBeUndefined();
    expect(printSource(engine(undefined, false), measure).selection).toBeUndefined();
    expect(
      printSource({ ...engine(), shown: undefined as never }, measure).sheet("a"),
    ).toBeUndefined();
  });

  it("prints only charts whose settings this reader can draw", () => {
    const latest = {
      ...book,
      charts: {
        version: 1,
        entries: [...book.charts.entries, { ...book.charts.entries[0], id: "later", scale: "log" }],
      },
    };
    const result = printSource({ ...engine(), peek: () => latest as never }, measure);
    expect(result.sheet("a")?.charts.map((chart) => chart.id)).toEqual(["placed", "loose"]);
  });

  it("puts a chart that has no place beside its cells", () => {
    const [placed, loose] = printSource(engine(), measure).sheet("a")?.charts ?? [];
    expect(placed?.place).toMatchObject({ row: 0, column: 0 });
    expect(loose?.place).toMatchObject({ width: 480, height: 300 });
  });

  it("plans and paints the sheet, the workbook or the selection", () => {
    const source = printSource(engine("A1:B2"), measure);
    const sheet = printJob(source, options());
    expect(sheet.plan.pages.every((page) => page.sheet.sheet.id === "a")).toBe(true);
    expect(sheet.paint(0).charts).toHaveLength(2);
    expect(sheet.paint(0).contents.map(({ cell }: { cell: PrintCell }) => cell.text)).toEqual([
      "x",
      "3",
    ]);
    const all = printJob(source, options({ what: "workbook", gridlines: false }));
    expect(new Set(all.plan.pages.map((page) => page.sheet.sheet.id))).toEqual(new Set(["a", "c"]));
    expect(all.paint(0).grid).toBe("");
    const some = printJob(source, options({ what: "selection" }));
    expect(some.plan.pages).toHaveLength(1);
    expect(some.plan.pages[0]?.sheet.area).toEqual(range(0, 0, 1, 1));
    const missing = {
      ...engine(),
      activeSheet: () => ({ id: "missing", name: "" }),
    };
    expect(printJob(printSource(missing, measure), options()).plan.pages).toEqual([]);
  });
});

// The colour of a drop-down's choice is any text that its workbook holds.
it("draws only colours as colours", () => {
  const colours = [hex("abc"), hex("a1b2c3"), `${"rgb"}(1, 2, 3)`, `${"rgba"}(1,2,3,0.5)`];
  expect(colours.map(plainColour)).toEqual(colours);
  expect(
    ["url(https://example.org/a.svg#b)", "var(--ink)", "", undefined].map(plainColour),
  ).toEqual([undefined, undefined, undefined, undefined]);
});
