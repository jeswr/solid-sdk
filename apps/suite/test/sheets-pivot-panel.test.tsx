// AUTHORED-BY Claude Opus 5.6
// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
} from "../../../packages/suite-ui/node_modules/@testing-library/react";
import { PivotPanel } from "../src/apps/sheets/components/pivot-panel";
import type { SheetEngine } from "../src/apps/sheets/lib/contract";
import type { ChosenPivot, DataTools } from "../src/apps/sheets/lib/data/contract";
import type { PivotSettings } from "../src/apps/sheets/lib/pivot/model";

afterEach(cleanup);

const source = { sheet: "Data", startRow: 0, endRow: 300, startColumn: 0, endColumn: 1 };
const settings = {
  source,
  header: true,
  rows: [{ column: 0 }],
  columns: [],
  values: [{ column: 1, summary: "sum" }],
  filters: [],
  totals: "grand",
  rowOrder: { by: "label", descending: false },
  columnOrder: { by: "label", descending: false },
} satisfies PivotSettings;
const columns = [
  { index: 0, letter: "A", heading: "Who", kind: "text", filled: 300, distinct: 300 },
  { index: 1, letter: "B", heading: "Cost", kind: "number", filled: 300, distinct: 3 },
];
const values = Array.from({ length: 300 }, (_, at) => ({ value: `P${at}`, shown: `P${at}` }));

function open(more: Partial<ChosenPivot> = {}) {
  let pivot = {
    sheetId: "p",
    row: 0,
    column: 0,
    formula: "=PIVOTBY()",
    settings,
    error: undefined,
    ...more,
  } as ChosenPivot;
  const changePivot = vi.fn((_: ChosenPivot, next: PivotSettings) => {
    pivot = { ...pivot, settings: next, formula: JSON.stringify(next) };
    return { status: "done" as const };
  });
  const data = {
    chosenPivot: () => pivot,
    pivotData: () => ({ source, header: true, columns }),
    pivotValues: () => values,
    changePivot,
  } as unknown as DataTools;
  render(
    <PivotPanel
      engine={{} as SheetEngine}
      data={data}
      readOnly={false}
      onClose={() => undefined}
    />,
  );
  return () => changePivot.mock.lastCall?.[1].filters;
}
const tick = (name: string) => fireEvent.click(screen.getByRole("checkbox", { name }));
const addFilter = () =>
  fireEvent.change(screen.getByLabelText("Add to filters"), { target: { value: "0" } });

it("leaves out what is unticked, and nothing else", () => {
  const filters = open();
  addFilter();
  tick("P7");
  expect(filters()).toEqual([{ column: 0, values: ["P7"], except: true }]);
  // The list is long: the others are found by their name.
  expect(screen.queryByRole("checkbox", { name: "P250" })).toBeNull();
  expect(screen.getByText(/the first 200 of 300 values/)).toBeTruthy();
  fireEvent.change(screen.getByRole("searchbox"), { target: { value: "p25" } });
  tick("All that were found");
  expect(filters()?.[0]?.values).toHaveLength(12);
  tick("All that were found");
  fireEvent.change(screen.getByRole("searchbox"), { target: { value: "" } });
  tick("P7");
  expect(filters()).toEqual([]);
});

// Unticking "All" used to do nothing, so choosing 2 of 300 took 298 clicks.
it("starts from nothing after All is unticked", () => {
  const filters = open();
  addFilter();
  tick("All");
  expect(filters()).toBeUndefined();
  expect(screen.getByRole("status").textContent).toContain("Tick at least one value");
  tick("P3");
  tick("P4");
  expect(filters()).toEqual([{ column: 0, values: ["P3", "P4"] }]);
  tick("All");
  expect(filters()).toEqual([]);
});

// It used to say that the formula was written by hand.
it("says that the data is gone when the table's columns were deleted", () => {
  open({ formula: "=PIVOTBY(#REF!,,#REF!,SUM)", settings: undefined, error: "#REF!" });
  expect(screen.getByText(/The data it used is gone/)).toBeTruthy();
  cleanup();
  open({ formula: "=PIVOTBY(A1:A9,,B1:B9,MEDIAN)", settings: undefined });
  expect(screen.getByText(/written by hand/)).toBeTruthy();
});
