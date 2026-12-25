// AUTHORED-BY Claude Opus 5.6
import { describe, expect, it } from "vitest";
import {
  columnName,
  fieldFor,
  orderChoices,
  orderKey,
  passing,
  pivotProblem,
  ticked,
  valueFor,
  withFilter,
  withPart,
  withSource,
} from "../src/apps/sheets/lib/pivot/edit";
import {
  isPivot,
  readPivot,
  readSource,
  sourceText,
  writePivot,
} from "../src/apps/sheets/lib/pivot/formula";
import {
  BY_NAME,
  type PivotFilter,
  type PivotSettings,
  summaryLabel,
} from "../src/apps/sheets/lib/pivot/model";
import { profile, suggestPivot } from "../src/apps/sheets/lib/pivot/suggest";
import {
  elapsed,
  type PivotCell,
  type PivotInput,
  type PivotScalar,
  pivotTable,
  summarise,
} from "../src/apps/sheets/lib/pivot/table";

const cell = (value: PivotScalar): PivotCell => ({ value });
const SALES: PivotScalar[][] = [
  ["What", "Who", "Amount"],
  ["Food", "Maya", 10],
  ["Travel", "Alice", 408.5],
  ["food", "Alice", 20],
  ["Travel", "Maya", 13.5],
  ["Food", "Maya", 5],
];
const table = (
  [rows, columns, values]: [number[], number[], number[]],
  more: Partial<PivotInput> = {},
  source = SALES,
) => {
  const pick = (fields: number[]) => source.map((row) => fields.map((at) => cell(row[at] ?? null)));
  return pivotTable({
    rows: pick(rows),
    columns: pick(columns),
    values: pick(values),
    summaries: values.map(() => "sum"),
    header: true,
    names: true,
    rowTotals: 1,
    columnTotals: 1,
    rowOrder: [],
    columnOrder: [],
    ...more,
  });
};
const plain = ({ cells }: { cells: PivotCell[][] }) =>
  cells.map((row) => row.map(({ value }) => value));

describe("the table", () => {
  it("adds up a column for each word, whatever its case, with a grand total", () => {
    const result = table([[0], [], [2]]);
    expect(plain(result)).toEqual([
      ["What", "Sum of Amount"],
      ["Food", 35],
      ["Travel", 422],
      ["Grand total", 457],
    ]);
    expect(result).toMatchObject({
      headerRows: 1,
      labelColumns: 1,
      totalRows: [3],
      totalColumns: [],
    });
  });

  it("puts a second field across, with totals both ways and nothing where nobody spent", () => {
    const result = table([[0], [1], [2]], {}, [...SALES, ["Rent", "Alice", 900]]);
    expect(plain(result)).toEqual([
      ["Sum of Amount", "Who", "", ""],
      ["What", "Alice", "Maya", "Grand total"],
      ["Food", 20, 15, 35],
      ["Rent", 900, null, 900],
      ["Travel", 408.5, 13.5, 422],
      ["Grand total", 1328.5, 28.5, 1357],
    ]);
    expect(result).toMatchObject({ headerRows: 2, totalRows: [5], totalColumns: [3] });
  });

  it("names each value when there are several, under each group across", () => {
    const result = table([[0], [1], [2, 2]], { summaries: ["count", "average"] });
    expect(plain(result).slice(0, 4)).toEqual([
      ["", "Who", "", "", "", "", ""],
      ["", "Alice", "Alice", "Maya", "Maya", "Grand total", "Grand total"],
      ["What", ...Array(3).fill(["Count of Amount", "Average of Amount"]).flat()],
      ["Food", 1, 20, 2, 7.5, 3, expect.closeTo(11.6667, 4)],
    ]);
    expect(result.totalColumns).toEqual([5, 6]);
    expect(result.cells[3]?.[6]?.pattern).toBe("#,##0.00");
  });

  it("gives subtotals for the outer of two fields", () => {
    const result = table([[1, 0], [], [2]], { rowTotals: 2 });
    expect(plain(result)).toEqual([
      ["Who", "What", "Sum of Amount"],
      ["Alice", "food", 20],
      ["Alice", "Travel", 408.5],
      ["Alice", "Total", 428.5],
      ["Maya", "Food", 15],
      ["Maya", "Travel", 13.5],
      ["Maya", "Total", 28.5],
      ["Grand total", "", 457],
    ]);
    expect(result.totalRows).toEqual([3, 6, 7]);
    expect(plain(table([[1, 0], [], [2]], { rowTotals: -1 }))[1]).toEqual(["Grand total", "", 457]);
    expect(table([[1, 0], [], [2]], { rowTotals: 0 }).totalRows).toEqual([]);
  });

  it("orders by name or by amount, either way round", () => {
    const names = (rowOrder: number[]) =>
      plain(table([[0], [], [2]], { rowOrder, rowTotals: 0 }))
        .slice(1)
        .map(([name]) => name);
    expect(names([])).toEqual(["Food", "Travel"]);
    expect(names([-1])).toEqual(["Travel", "Food"]);
    expect(names([2])).toEqual(["Food", "Travel"]);
    expect(names([-2])).toEqual(["Travel", "Food"]);
    // Equal amounts go by name, and groups without a number go last.
    const more = [
      ["What", "Who", "Amount"],
      ["b", "", 1],
      ["a", "", 1],
      ["c", "", "x"],
      ["d", "", 2],
    ];
    const order = (rowOrder: number[]) =>
      plain(table([[0], [], [2]], { rowOrder, summaries: ["max"], rowTotals: 0 }, more))
        .slice(1)
        .map(([name]) => name);
    expect(order([-2])).toEqual(["d", "a", "b", "c"]);
    expect(order([2])).toEqual(["a", "b", "d", "c"]);
  });

  it("orders numbers, words, yes and no, errors and empty cells, and names the empty group", () => {
    const mixed: PivotScalar[][] = [
      ["K", "", "V"],
      [null, "", 1],
      [true, "", 1],
      ["b10", "", 1],
      ["b2", "", 1],
      [10, "", 1],
      [9, "", 1],
      [{ error: "#N/A" }, "", 1],
    ];
    expect(
      plain(table([[0], [], [2]], { rowTotals: 0 }, mixed))
        .slice(1)
        .map(([name]) => name),
    ).toEqual([9, 10, "b2", "b10", true, { error: "#N/A" }, "(blank)"]);
  });

  it("leaves out rows that a filter drops, and empty rows at the end of the range", () => {
    expect(plain(table([[0], [], [2]], { keep: (row) => SALES[row]?.[1] === "Alice" }))).toEqual([
      ["What", "Sum of Amount"],
      ["food", 20],
      ["Travel", 408.5],
      ["Grand total", 428.5],
    ]);
    expect(plain(table([[0], [], [2]], {}, [...SALES, [null, null, null]]))).toHaveLength(4);
  });

  it("works without rows, without names and without a header", () => {
    expect(plain(table([[], [1], [2]]))).toEqual([
      ["Sum of Amount", "Who", "", ""],
      ["", "Alice", "Maya", "Grand total"],
      ["Total", 428.5, 28.5, 457],
    ]);
    const bare = { header: false, names: false } as const;
    expect(plain(table([[0], [], [2]], bare, SALES.slice(1)))).toEqual([
      ["Food", 35],
      ["Travel", 422],
      ["Grand total", 457],
    ]);
    expect(
      plain(table([[0], [], [2, 2]], { ...bare, summaries: ["min", "max"] }, SALES.slice(1)))[0],
    ).toEqual(["", "Smallest", "Largest"]);
  });

  it("leaves out the name of a column whose heading is an error", () => {
    const source = SALES.map((row, at) => (at ? row : [{ error: "#REF!" }, "Who", "Amount"]));
    expect(plain(table([[0], [], [2]], {}, source))[0]).toEqual(["", "Sum of Amount"]);
  });
  it("orders the columns by what they add up to", () => {
    const wide = table([[0], [1], [2]], { columnOrder: [-2] });
    expect(plain(wide)[1]?.slice(1)).toEqual(["Alice", "Maya", "Grand total"]);
    expect(plain(table([[0], [1], [2]], { columnOrder: [2] }))[1]?.[1]).toBe("Maya");
  });
  it("has one line for a table with nothing left in it", () => {
    expect(plain(table([[0], [], [2]], { keep: () => false }))).toEqual([
      ["What", "Sum of Amount"],
      ["Grand total", null],
    ]);
  });

  it("shows sums as the source shows its amounts, and counts plainly", () => {
    const priced = (summary: "sum" | "count") => {
      const values = SALES.map(([, , value], row): PivotCell[] => [
        row === 0 ? cell("Amount") : { value: value ?? null, pattern: '"£"0.00' },
      ]);
      return pivotTable({
        rows: SALES.map(([name]) => [cell(name ?? null)]),
        columns: SALES.map(() => []),
        values,
        summaries: [summary],
        header: true,
        names: true,
        rowTotals: 1,
        columnTotals: 0,
        rowOrder: [],
        columnOrder: [],
      }).cells.at(-1)?.[1];
    };
    expect(priced("sum")).toEqual({ value: 457, pattern: '"£"0.00' });
    expect(priced("count")).toEqual({ value: 5 });
  });
  // 32 hours and a half used to be shown as 08:30.
  it.each([
    ["hh:mm", "[h]:mm"],
    ["h:mm:ss", "[h]:mm:ss"],
    ["mm:ss", "[m]:ss"],
    ["ss.0", "[s].0"],
    ["[$-809]h:mm AM/PM", "[$-809][h]:mm"],
    ['"hours" h"h"mm', '"hours" [h]"h"mm'],
    ["[h]:mm", "[h]:mm"],
    ["d mmm yyyy hh:mm", "d mmm yyyy hh:mm"],
    ['"h"0.00', '"h"0.00'],
    ["mmm", "mmm"],
  ])("counts the hours of a sum on past a day: %s", (own, total) => {
    expect(elapsed(own)).toBe(total);
  });
  it("shows only sums of times that way", () => {
    const shifts = (summary: "sum" | "max") =>
      pivotTable({
        rows: [[cell("Al")], [cell("Al")]],
        columns: [[], []],
        values: [[{ value: 0.75, pattern: "hh:mm" }], [{ value: 0.5, pattern: "hh:mm" }]],
        summaries: [summary],
        header: false,
        names: false,
        rowTotals: 0,
        columnTotals: 0,
        rowOrder: [],
        columnOrder: [],
      }).cells[0]?.[1];
    expect(shifts("sum")).toEqual({ value: 1.25, pattern: "[h]:mm" });
    expect(shifts("max")).toEqual({ value: 0.75, pattern: "hh:mm" });
  });
});

describe("one number from many", () => {
  it.each([
    ["sum", [0.1, 0.2, "x", null], 0.3],
    ["sum", [], 0],
    ["count", ["a", 0, "", null, false], 3],
    ["distinct", ["a", "A", "b", 1, "1", null, ""], 4],
    ["average", [1, 2, "3"], 1.5],
    ["average", ["x"], null],
    ["min", [3, -1], -1],
    ["max", [3, -1], 3],
    ["sum", [1, { error: "#REF!" }], { error: "#REF!" }],
  ] as const)("%s of %j is %j", (summary, cells, result) => {
    expect(summarise(summary, cells)).toEqual(result);
  });
  it("is named for what it counts", () => {
    expect(summaryLabel("distinct", "Who")).toBe("Distinct count of Who");
    expect(summaryLabel("min", "Price")).toBe("Smallest Price");
    expect(summaryLabel("max", "Price")).toBe("Largest Price");
    expect(summaryLabel("max", "")).toBe("Largest");
  });
});

const settings = (more: Partial<PivotSettings> = {}): PivotSettings => ({
  source: { sheet: "Bob's data", startRow: 0, endRow: 19, startColumn: 0, endColumn: 2 },
  header: true,
  rows: [{ column: 0 }],
  columns: [],
  values: [{ column: 2, summary: "sum" }],
  filters: [],
  totals: "grand",
  rowOrder: BY_NAME,
  columnOrder: BY_NAME,
  ...more,
});

describe("the formula", () => {
  it("is Excel's own", () => {
    expect(writePivot(settings({ source: { ...settings().source, sheet: "Data" } }))).toBe(
      "=PIVOTBY('Data'!$A$1:$A$20,,'Data'!$C$1:$C$20,SUM,3,1,,1)",
    );
  });
  it.each<Partial<PivotSettings>>([
    {},
    { header: false, totals: "none" },
    { columns: [{ column: 1 }], totals: "all", rows: [{ column: 0 }, { column: 2 }] },
    { rows: [], columns: [{ column: 0 }], rowOrder: BY_NAME },
    {
      rows: [
        { column: 0, group: "month" },
        { column: 1, group: "year" },
      ],
      columns: [{ column: 2, group: "quarter" }],
    },
    {
      values: [
        { column: 2, summary: "average" },
        { column: 0, summary: "distinct" },
        { column: 1, summary: "count" },
        { column: 2, summary: "min" },
        { column: 2, summary: "max" },
      ],
    },
    {
      rowOrder: { by: 0, descending: true },
      columns: [{ column: 1 }],
      columnOrder: { by: "label", descending: true },
    },
    { rowOrder: { by: 0, descending: false } },
    {
      filters: [
        { column: 1, values: ['5" nail, long', "a*b", "}", ""] },
        { column: 0, values: ["1"] },
      ],
    },
    { filters: [{ column: 1, values: ["?", "it's", "x".repeat(700)], except: true }] },
  ])("says the same after it is read back: %j", (more) => {
    const written = settings(more);
    const formula = writePivot(written);
    const read = readPivot(formula);
    expect(read).toEqual({
      ...written,
      source: { ...written.source, startColumn: expect.any(Number), endColumn: expect.any(Number) },
    });
    // The engine leaves out quotes it finds needless, and Excel's file adds prefixes.
    expect(
      readPivot(formula.replace("=PIVOTBY", "=_xlfn.PIVOTBY").replace(",SUM", ",_xleta.SUM")),
    ).toEqual(read);
  });
  it("is not read back from anything else", () => {
    expect(readPivot("=SUM(A1:A3)")).toBeUndefined();
    expect(readPivot("=PIVOTBY('S'!A1:A3,,'S'!B1:B3,SUM)+1")).toBeUndefined();
    expect(readPivot("=PIVOTBY('S'!A1:A3,,'S'!B1:B3,MEDIAN)")).toBeUndefined();
    expect(readPivot("=PIVOTBY(A1:A3,,B1:B3,SUM)")).toBeUndefined();
    expect(readPivot("=PIVOTBY(#REF!,,#REF!,SUM)")).toBeUndefined();
    expect(readPivot("=PIVOTBY('S'!A1:B3,,'S'!B1:B3,SUM)")).toBeUndefined();
    expect(readPivot("=PIVOTBY('S'!A:A,,'S'!B:B,SUM)")).toBeUndefined();
    expect(readPivot("=PIVOTBY()")).toBeUndefined();
    const filtered = `=PIVOTBY('S'!$A$1:$A$3,,'S'!$B$1:$B$3,SUM,3,1,,1,,ISNUMBER(XMATCH(x&"",{"a"})))`;
    expect(readPivot(filtered)).toBeUndefined();
    expect(readPivot("=PIVOTBY('S'!$A$1:$A$3,,'S'!$B$1:$B$3,SUM,3,1,,1,,1)")).toBeUndefined();
    expect(isPivot(undefined)).toBe(false);
  });
  // Saved workbooks hold filters that were written with XMATCH.
  it("reads filters as they used to be written", () => {
    const filters = [
      { column: 1, values: ['5" nail, long', "a*b"] },
      { column: 0, values: [""] },
    ];
    const old = `=PIVOTBY('S'!$A$1:$A$9,,'S'!$B$1:$B$9,SUM,3,1,,1,,ISNUMBER(XMATCH(S!$B$1:$B$9&"",{"5"" nail, long","a*b"}))*ISNUMBER(XMATCH('S'!$A$1:$A$9&"",{""})))`;
    expect(readPivot(old)?.filters).toEqual(filters);
  });
  it("takes a range as people write it", () => {
    const source = { sheet: "Data", startRow: 0, endRow: 8, startColumn: 0, endColumn: 2 };
    expect(readSource(" A1:C9 ", "Data")).toEqual(source);
    expect(readSource("Other!A1:C9", "Data")).toEqual({ ...source, sheet: "Other" });
    expect(readSource("A:C", "Data")).toBeUndefined();
    expect(readSource("nonsense", "Data")).toBeUndefined();
    expect(sourceText(source)).toBe("Data!A1:C9");
    expect(sourceText({ ...source, sheet: "My data" })).toBe("'My data'!A1:C9");
  });
});

describe("the first suggestion", () => {
  const source = settings().source;
  const column = (
    index: number,
    heading: string,
    values: (string | number | null)[],
    pattern?: string,
  ) =>
    profile(
      index,
      "ABCDEF"[index] as string,
      heading,
      values.map((value) => ({ value, pattern })),
    );
  it("groups by words that repeat and adds up the amounts", () => {
    const columns = [
      column(0, "Id", [1, 2, 3]),
      column(1, "Note", ["x", "y", "z"]),
      column(2, "Who", ["Al", "Al", "Bo"]),
      column(3, "Amount", [1, 2, 3]),
      column(4, "Year", [2020, 2021, 2022]),
      column(5, "", [null]),
    ];
    expect(columns.map(({ kind }) => kind)).toEqual([
      "number",
      "text",
      "text",
      "number",
      "number",
      "empty",
    ]);
    expect(suggestPivot(source, true, columns)).toMatchObject({
      rows: [{ column: 2 }],
      values: [{ column: 3, summary: "sum" }],
    });
  });
  it("groups dates by month, and counts when there is nothing to add up", () => {
    const dates = column(0, "Day", [46000, 46001], "d mmm yyyy");
    expect(suggestPivot(source, true, [dates, column(1, "What", ["x", "y"])])).toMatchObject({
      rows: [{ column: 0, group: "month" }],
      values: [{ column: 0, summary: "count" }],
    });
    expect(suggestPivot(source, true, [column(1, "What", ["x", "y"])])).toMatchObject({
      rows: [{ column: 1 }],
      values: [{ column: 1, summary: "count" }],
    });
    expect(
      suggestPivot(source, false, [column(0, "", [1, 2]), column(1, "", [1, 2])]),
    ).toMatchObject({ rows: [{ column: 0 }], values: [{ column: 1, summary: "sum" }] });
    expect(suggestPivot(source, false, [])).toMatchObject({ rows: [{ column: 0 }] });
  });
});

describe("changing the settings", () => {
  const columns = [
    { index: 0, letter: "A", heading: "Region", kind: "text", filled: 5, distinct: 2 },
    { index: 1, letter: "B", heading: "", kind: "date", filled: 5, distinct: 5 },
    { index: 2, letter: "C", heading: "Cost", kind: "number", filled: 5, distinct: 4 },
  ] as const;
  const source = { sheet: "Data", startRow: 0, endRow: 5, startColumn: 0, endColumn: 2 };
  const settings = suggestPivot(source, true, columns);
  const cost = { column: 2, summary: "sum" } as const;
  const count = { column: 0, summary: "count" } as const;

  it("names columns by their heading or letter", () => {
    expect([0, 1, 9].map((index) => columnName(columns, index))).toEqual([
      "Region",
      "Column B",
      "Column ?",
    ]);
  });
  it("adds up numbers, counts words and groups dates by month", () => {
    expect(valueFor(columns, 2)).toEqual(cost);
    expect(valueFor(columns, 0)).toEqual(count);
    expect(fieldFor(columns, 1)).toEqual({ column: 1, group: "month" });
    expect(fieldFor(columns, 0)).toEqual({ column: 0 });
  });
  it("says what a table still needs", () => {
    expect(pivotProblem(settings)).toBeUndefined();
    expect(pivotProblem({ ...settings, rows: [] })).toContain("rows or the columns");
    expect(pivotProblem({ ...settings, values: [] })).toContain("value");
  });
  it("keeps an order with its value, and lets it go when the value goes", () => {
    const by = (value: number) => ({ by: value, descending: true });
    const two = withPart(settings, "values", [cost, count]);
    const ordered = { ...two, rowOrder: by(1), columnOrder: by(0) };
    const left = withPart(ordered, "values", [ordered.values[1] as typeof count]);
    expect(left.rowOrder).toEqual(by(0));
    expect(left.columnOrder).toEqual({ by: "label", descending: false });
    // Another summary for the same value.
    const changed = withPart(ordered, "values", [cost, { ...count, summary: "distinct" }]);
    expect(changed.rowOrder).toEqual(by(1));
    expect(withPart({ ...ordered, values: [] }, "values", []).rowOrder.by).toBe("label");
  });
  it("has subtotals only with more than one row field", () => {
    const deep = withPart(settings, "rows", [{ column: 0 }, { column: 1 }]);
    const all = { ...deep, totals: "all" as const };
    expect(withPart(all, "columns", []).totals).toBe("all");
    expect(withPart(all, "rows", [{ column: 0 }]).totals).toBe("grand");
  });
  it("keeps what it can when the range changes", () => {
    const wider = { ...source, endRow: 9 };
    expect(withSource(settings, wider, true, columns)).toEqual({ ...settings, source: wider });
    expect(withSource(settings, wider, true, columns.slice(0, 1)).values).toEqual([count]);
    expect(withSource(settings, { ...source, sheet: "Other" }, true, columns).rows).toEqual([
      { column: 0 },
    ]);
    expect(withSource(undefined, source, true, columns)).toEqual(settings);
  });
  it("has no filter that lets everything through", () => {
    const all = ["North", "South"];
    const some = withFilter(settings, { column: 0, values: ["North"] }, all);
    expect(some.filters).toEqual([{ column: 0, values: ["North"] }]);
    expect(withFilter(some, { column: 0, values: all }, all).filters).toEqual([]);
  });
  // Unticking one of 1,500 used to list 999 others, and the rest were left out without a word.
  it("keeps all but what was unticked, and lists what was ticked from nothing", () => {
    const none: PivotFilter = { column: 0, values: [], except: true };
    const but = ticked(none, ["North"], false);
    expect(but).toEqual({ column: 0, values: ["North"], except: true });
    expect(["north", "South", "new"].map(passing(but))).toEqual([false, true, true]);
    expect(ticked(but, ["NORTH"], true)).toEqual(none);
    expect(withFilter(settings, ticked(but, ["North"], true), ["North"]).filters).toEqual([]);
    const only = ticked({ column: 0, values: [] }, ["North", "South"], true);
    expect(only).toEqual({ column: 0, values: ["North", "South"] });
    expect(ticked(only, ["South"], false).values).toEqual(["North"]);
    expect(["North", "new"].map(passing(only))).toEqual([true, false]);
    expect(passing(undefined)("anything")).toBe(true);
  });
  it("offers an order by name and by each value", () => {
    const choices = orderChoices(settings, columns);
    expect(choices.map(({ name }) => name)).toEqual([
      "By name, A to Z",
      "By name, Z to A",
      "Sum of Cost, largest first",
      "Sum of Cost, smallest first",
    ]);
    expect(choices.map(({ order }) => orderKey(order))).toEqual(["label+", "label-", "0-", "0+"]);
  });
});
