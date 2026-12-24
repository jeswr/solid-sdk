// AUTHORED-BY Claude Opus 5.6
// @vitest-environment node
import type { IWorkbookData } from "@univerjs/core";
import { describe, expect, it } from "vitest";
import { type ChartSpec, readCharts, withCharts } from "../src/apps/sheets/lib/charts/spec";
import type { Snapshot } from "../src/apps/sheets/lib/contract";
import { combineExtras, renameNames } from "../src/apps/sheets/lib/xlsx/combine";

type Book = IWorkbookData & Partial<Snapshot>;
const NAMES = "SHEET_DEFINED_NAME_PLUGIN";
const FILTERS = "SHEET_FILTER_PLUGIN";
const FORMATS = "SHEET_CONDITIONAL_FORMATTING_PLUGIN";
const VALIDATIONS = "SHEET_DATA_VALIDATION_PLUGIN";
const book = (resources?: Record<string, unknown>, charts?: ChartSpec[]): Book =>
  ({
    sheets: {},
    ...(resources && {
      resources: Object.entries(resources).map(([name, value]) => ({
        name,
        data: typeof value === "string" ? value : JSON.stringify(value),
      })),
    }),
    ...(charts && { charts: withCharts({}, charts).charts }),
  }) as unknown as Book;
const defined = (...names: [string, string, string?][]) =>
  Object.fromEntries(
    names.map(([name, formulaOrRefString, localSheetId], i) => [
      `n${i}`,
      { id: `n${i}`, name, formulaOrRefString, ...(localSheetId && { localSheetId }) },
    ]),
  );
const read = (data: Book, name: string) =>
  JSON.parse(data.resources?.find((item) => item.name === name)?.data ?? "{}");
const placed = {
  ids: new Map([["s1", "new"]]),
  renames: new Map([["data", "Data (2)"]]),
};
const chart: ChartSpec = {
  id: "c",
  sheetId: "s1",
  range: "A1:B2",
  type: "line",
  title: "",
  legend: true,
  series: "columns",
};

// All of these were dropped when an Excel file was added to an open spreadsheet.
describe("adding an Excel file's sheets to an open spreadsheet", () => {
  it("brings its rules, filters and charts, for the sheets that are added", () => {
    const data = book({ [FILTERS]: { mine: { ref: 1 } }, [FORMATS]: "damaged", [NAMES]: "5" });
    const incoming = book(
      {
        [FILTERS]: { s1: { ref: 2 }, gone: { ref: 3 } },
        [FORMATS]: { s1: [{ rule: { value: "=Data!A1>Rate", text: "Data!A1", limit: 5 } }] },
        [VALIDATIONS]: { gone: [] },
        [NAMES]: defined(["Rate", "Data!$A$1", "s1"], ["Vat", "=0.2", "AllDefaultWorkbook"]),
      },
      [chart, { ...chart, id: "d", sheetId: "gone" }],
    );
    const { leftOut } = combineExtras(data, incoming, placed);
    expect(read(data, FILTERS)).toEqual({ mine: { ref: 1 }, new: { ref: 2 } });
    expect(read(data, FORMATS)).toEqual({
      new: [{ rule: { value: "='Data (2)'!A1>Rate", text: "Data!A1", limit: 5 } }],
    });
    expect(data.resources?.some(({ name }) => name === VALIDATIONS)).toBe(false);
    expect(Object.values(read(data, NAMES))).toEqual([
      expect.objectContaining({
        name: "Rate",
        formulaOrRefString: "'Data (2)'!$A$1",
        localSheetId: "new",
      }),
      expect.objectContaining({ name: "Vat", localSheetId: "AllDefaultWorkbook" }),
    ]);
    const charts = readCharts(data as Snapshot).charts;
    expect(charts).toEqual([{ ...chart, id: expect.any(String), sheetId: "new" }]);
    expect(charts[0]?.id).not.toBe("c");
    expect(leftOut).toEqual([]);
  });

  it("gives a name that means something else here a number, in the added formulas too", () => {
    const data = book({ [NAMES]: defined(["Rate", "=1"], ["Vat", "=0.2"], ["RATE_2", "=3"]) });
    const incoming = book({
      [NAMES]: defined(["rate", "=2"], ["Vat", "=0.2"], ["Rate_3", "=Rate*2"], ["RATE", "=2"]),
    });
    const { formula } = combineExtras(data, incoming, placed);
    expect(
      Object.values<{ name: string; formulaOrRefString: string }>(read(data, NAMES)).map(
        ({ name, formulaOrRefString }) => [name, formulaOrRefString],
      ),
    ).toEqual([
      ["Rate", "=1"],
      ["Vat", "=0.2"],
      ["RATE_2", "=3"],
      ["rate_4", "=2"],
      ["Rate_3", "=rate_4*2"],
      ["rate_4", "=2"],
    ]);
    const empty = book();
    combineExtras(empty, incoming, placed);
    expect(Object.keys(read(empty, NAMES))).toHaveLength(4);
    expect(formula('=Rate+Data!A1&"Rate"')).toBe(`=rate_4+'Data (2)'!A1&"Rate"`);
    expect(renameNames("=RATE(1)+my.Rate+'Rate'!A1+$Rate", new Map([["rate", "x"]]))).toBe(
      "=RATE(1)+my.Rate+'Rate'!A1+$Rate",
    );
    expect(renameNames("=Rate", new Map())).toBe("=Rate");
  });

  it("stops at the charts a spreadsheet can hold, and says so", () => {
    const many = (count: number, at: string) =>
      Array.from({ length: count }, (_, i) => ({ ...chart, id: `${at}${i}` }));
    const data = book(undefined, many(99, "a"));
    const { leftOut } = combineExtras(data, book(undefined, many(3, "b")), placed);
    expect(readCharts(data as Snapshot).charts).toHaveLength(100);
    expect(leftOut).toEqual(["Charts past the 100 a spreadsheet can hold (2)"]);
    expect(data.resources).toEqual([]);
  });
});
