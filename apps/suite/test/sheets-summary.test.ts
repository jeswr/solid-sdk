// AUTHORED-BY Claude Opus 5.6
import "./drive-ui-dom";
import { CELL_FILLS, CELL_INKS } from "@jeswr/solid-sheets";
import { beforeEach, describe, expect, it, vi } from "vitest";

const toast = vi.hoisted(() => vi.fn());
vi.mock("@jeswr/suite-ui", async (original) => ({
  ...(await original<typeof import("@jeswr/suite-ui")>()),
  toast,
}));

import { DataMenus } from "../src/apps/sheets/components/sheet-data-menus";
import type { SheetEngine } from "../src/apps/sheets/lib/contract";
import {
  MAX_ACROSS,
  MAX_GROUPS,
  type SummarySource,
  suggestSummary,
  summarySheet,
} from "../src/apps/sheets/lib/summary";
import { act, click, h, key, mount } from "./drive-ui-dom";

const table = (
  headings: string[],
  rows: unknown[][],
  patterns: (string | undefined)[] = [],
): SummarySource & { range: string } => ({
  sheet: "Bob's",
  startRow: 1,
  startColumn: 0,
  headings,
  range: "A1:C9",
  rows: rows.map((row) => row.map((v, i) => ({ v, pattern: patterns[i] }))),
});
const sales = table(
  ["Region", "", "Sales"],
  [
    ["North", 46_034, 1],
    ["south", 46_035, 2],
    ["north", 46_035, 3],
    ["", 46_036, 4],
  ],
  [undefined, "dd/mm/yyyy", '"£"0'],
);

describe("a summary", () => {
  it("suggests the column that repeats most and the last amount, never a date", () => {
    expect(suggestSummary(sales)).toEqual({ by: 0, kind: "sum", value: 2 });
    expect(suggestSummary(table(["Name"], [["a"], ["b"]]))).toEqual({
      by: 0,
      kind: "count",
      value: 0,
    });
    expect(suggestSummary(table(["Number"], [[1], [2]]))).toMatchObject({ by: 0, kind: "count" });
    expect(suggestSummary(table([], []))).toEqual({ by: 0, kind: "count", value: 0 });
  });

  it("puts one row for each value, whatever its capitals, and counts the rows with none", () => {
    const { name, cells, leftOut } = summarySheet(sales, { by: 0, kind: "sum", value: 2 });
    expect([name, leftOut]).toEqual(["Region summary", 1]);
    expect(Object.values(cells).map((row) => row[0]?.v)).toEqual([
      "Region",
      "North",
      "south",
      "Total",
    ]);
    expect(cells[1]?.[1]).toEqual({
      f: `=SUMIFS('Bob''s'!$C$2:$C$5,'Bob''s'!$A$2:$A$5,$A2)`,
      s: { n: { pattern: '"£"0' } },
    });
    expect(cells[3]?.[1]).toMatchObject({ f: "=SUM(B2:B3)", s: { bl: 1 } });
  });

  it("names a column without a heading by its letter, and keeps dates as dates", () => {
    const choice = { by: 1, across: 0, kind: "average", value: 2 } as const;
    const { name, cells, leftOut } = summarySheet(sales, choice);
    expect([name, leftOut]).toEqual(["Column B summary", 1]);
    expect(cells[1]?.[0]).toEqual({ v: 46_034, s: { n: { pattern: "dd/mm/yyyy" } } });
    expect(cells[0]?.[3]?.v).toBe("Total");
    // An average of averages is not the average.
    expect(cells[3]?.[3]?.f).toContain("AVERAGEIFS(");
    const plain = summarySheet(table(["A", "B"], [["x", 1]]), { by: 0, kind: "average", value: 1 });
    expect(plain.cells[1]?.[1]?.s).toEqual({ n: { pattern: "#,##0.00" } });
  });

  // To SUMIF the codes "01" and "1" are one, and "Q1" is only itself.
  it("compares labels exactly in a column where one reads as something else", () => {
    const formula = (...labels: string[]) => {
      const rows = labels.map((label) => [label, "x", 1]);
      const choice = { by: 0, across: 1, kind: "count", value: 2 } as const;
      return summarySheet(table(["A", "B", "C"], rows), choice).cells[1];
    };
    expect(formula("a", "Q1", "May", "octopus", "true north")?.[1]?.f).toContain("=COUNTIFS(");
    for (const label of ["01", "10%", "£5", "-3", "1/2/2026", "Jan 5", "TRUE", "a*", ">b"])
      expect(formula("a", label)?.[1]?.f).toContain("EXACT(");
    expect(formula("01")?.[0]).toMatchObject({ v: "01", t: 1 });
  });

  it("says why it can't be made", () => {
    const many = (count: number) => Array.from({ length: count }, (_, i) => [`v${i}`, i]);
    const sum = { by: 0, kind: "sum", value: 1 } as const;
    expect(() => summarySheet(table(["A", "B"], [["", 1]]), sum)).toThrow(
      "There is nothing in A to group by.",
    );
    expect(() => summarySheet(table(["A", "B"], many(MAX_GROUPS + 1)), sum)).toThrow(
      "A has 1,001 different values. Choose a column with at most 1,000.",
    );
    expect(() =>
      summarySheet(table(["A", "B"], many(MAX_ACROSS + 1)), { ...sum, by: 1, across: 0 }),
    ).toThrow("A has 51 different values. Choose a column with at most 50 for the columns.");
  });
});

const button = (text: string) =>
  [...document.querySelectorAll<HTMLButtonElement>("button")].find(
    (item) => (item.getAttribute("aria-label") ?? item.textContent?.trim()) === text,
  ) as HTMLButtonElement;
const item = (text: string) =>
  [...document.querySelectorAll('[role="menuitem"]')].find((node) =>
    node.textContent?.startsWith(text),
  ) as Element;
const closed = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 20)));
async function choose(label: string, value: string) {
  const id = [...document.querySelectorAll("label")].find((node) => node.textContent === label);
  const select = document.getElementById(id?.getAttribute("for") ?? "") as HTMLSelectElement;
  await act(() => {
    select.value = value;
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
}
const submit = () =>
  act(() => {
    document
      .querySelector("form")
      ?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
const dialog = () => document.querySelector('[role="dialog"]')?.textContent;
function engine(more: Partial<SheetEngine> = {}) {
  return {
    table: () => sales,
    addSheet: vi.fn(() => true),
    insertToday: vi.fn(() => true),
    commitEdit: vi.fn(() => false),
    run: vi.fn(async () => true),
    focus: vi.fn(),
    ...more,
  } as unknown as SheetEngine;
}

describe("the Data menu's Summarise", () => {
  beforeEach(() => toast.mockClear());
  const open = async (given: SheetEngine) => {
    const ui = await mount(h(DataMenus, { engine: given, locked: false }));
    await key(button("Data"), "ArrowDown");
    await click(item("Summarise…"));
    await closed();
    return ui;
  };

  it("adds the sheet that was asked for and says what it left out", async () => {
    const given = engine();
    const ui = await open(given);
    expect(dialog()).toContain("Adds a sheet with the totals of A1:C9.");
    await choose("One column for each", "1");
    await choose("One column for each", "none");
    await choose("One row for each", "1");
    await choose("One row for each", "0");
    await choose("Of", "1");
    await choose("Show", "count");
    expect(dialog()).not.toContain("Of");
    await submit();
    await closed();
    expect(given.addSheet).toHaveBeenCalledWith(
      "Region summary",
      summarySheet(sales, { by: 0, kind: "count", value: 1 }).cells,
    );
    expect(dialog()).toBeUndefined();
    expect(given.focus).toHaveBeenCalled();
    expect(toast).toHaveBeenLastCalledWith("1 row had nothing to group it by, so it was left out.");
    await ui.unmount();
  });

  it("keeps the question open while there is something wrong", async () => {
    const empty = table(
      ["A", "B"],
      [
        ["", 1],
        ["", 2],
        ["x", 3],
      ],
    );
    const given = engine({ table: () => empty, addSheet: vi.fn(() => false) });
    const ui = await open(given);
    await choose("One row for each", "0");
    await submit();
    expect(dialog()).toContain("This spreadsheet can't be changed right now.");
    await choose("One row for each", "0");
    expect(document.querySelector('[role="alert"]')).toBeNull();
    vi.mocked(given.addSheet as NonNullable<SheetEngine["addSheet"]>).mockReturnValue(true);
    await submit();
    expect(toast).toHaveBeenLastCalledWith(
      "2 rows had nothing to group them by, so they were left out.",
    );
    await ui.unmount();
    const nothing = engine({ table: () => table(["A"], [[""]]) });
    const second = await open(nothing);
    await submit();
    expect(dialog()).toContain("There is nothing in A to group by.");
    await second.unmount();
  });

  it("asks for a table when there is none around the cell", async () => {
    const ui = await open(engine({ table: () => undefined }));
    expect(dialog()).toContain("Select a cell in the table to summarise, then try again.");
    expect(document.querySelector("form")).toBeNull();
    await click(button("Close"));
    await closed();
    expect(dialog()).toBeUndefined();
    await ui.unmount();
  });
});

describe("the menus and buttons for everyday edits", () => {
  it("run on the cells, and only copying works in a sheet that is locked", async () => {
    const given = engine();
    const ui = await mount(h(DataMenus, { engine: given, locked: false }));
    for (const [label, action] of [
      ["Cut", "cut"],
      ["Copy", "copy"],
      ["Paste", "paste"],
      ["Delete selected rows", "deleteRows"],
      ["Delete selected columns", "deleteColumns"],
    ] as const) {
      await key(button("Edit"), "ArrowDown");
      await click(item(label));
      await closed();
      expect(given.run).toHaveBeenLastCalledWith(action);
    }
    await key(button("Insert"), "ArrowDown");
    await click(item("Today's date"));
    await closed();
    expect(given.insertToday).toHaveBeenCalledOnce();
    await ui.render(h(DataMenus, { engine: given, locked: true }));
    await key(button("Edit"), "ArrowDown");
    expect(item("Cut").getAttribute("aria-disabled")).toBe("true");
    expect(item("Copy").getAttribute("aria-disabled")).toBeNull();
    await ui.unmount();
  });

  it("puts today in the cell with Ctrl+;, but not while one is being typed in", async () => {
    const given = engine();
    const ui = await mount(h(DataMenus, { engine: given, locked: false }));
    const grid = document.createElement("div");
    grid.className = "sht-univer";
    document.body.append(grid);
    const press = (target: Element) => {
      const event = new KeyboardEvent("keydown", {
        key: ";",
        ctrlKey: true,
        bubbles: true,
        cancelable: true,
      });
      target.dispatchEvent(event);
      return event.defaultPrevented;
    };
    expect(press(grid)).toBe(true);
    expect(press(document.body)).toBe(false);
    vi.mocked(given.insertToday as () => boolean).mockReturnValue(false);
    expect(press(grid)).toBe(false);
    await ui.unmount();
    grid.remove();
  });

  // A phone has no toolbar, so a cell there could not be given a colour at all.
  it("gives cells a colour or a size from the Format menu", async () => {
    const given = { ...engine(), setLook: vi.fn(async () => true) };
    const ui = await mount(h(DataMenus, { engine: given, locked: false }));
    for (const [group, name, look] of [
      ["Fill", "Yellow", { fill: CELL_FILLS.Yellow }],
      ["Fill", "No fill", { fill: null }],
      ["Text", "Red", { text: CELL_INKS.Red }],
      ["Text", "Automatic", { text: null }],
      ["Text size", "18", { size: 18 }],
    ] as const) {
      await key(button("Format"), "ArrowDown");
      await click(item("Colours and size…"));
      await closed();
      const part = [...document.querySelectorAll("fieldset")].find(
        (one) => one.querySelector("legend")?.textContent === group,
      );
      const choice = [...(part?.querySelectorAll("button") ?? [])].find(
        (one) => (one.getAttribute("aria-label") ?? one.textContent) === name,
      );
      await click(choice as Element);
      expect(given.setLook).toHaveBeenLastCalledWith(look);
      expect(document.querySelector('[role="dialog"]')).toBeNull();
    }
    await ui.unmount();
  });

  // On a phone there was no way to take anything back.
  it("has undo and redo as buttons where there is no toolbar", async () => {
    const given = engine();
    const ui = await mount(
      h(DataMenus, { engine: given, locked: false, compact: true, history: true }),
    );
    await click(button("Undo"));
    await click(button("Redo"));
    expect(vi.mocked(given.run as () => unknown).mock.calls).toEqual([["undo"], ["redo"]]);
    expect(given.commitEdit).toHaveBeenCalledTimes(2);
    await ui.render(h(DataMenus, { engine: null, locked: true, compact: true, history: true }));
    vi.mocked(given.run as () => unknown).mockClear();
    await click(button("Undo"));
    expect(given.run).not.toHaveBeenCalled();
    await ui.unmount();
  });
});
