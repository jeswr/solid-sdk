// AUTHORED-BY GPT-6.3 Astra
import "./drive-ui-dom";
import { createRef } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { FilterViews, type ViewActions } from "../src/apps/sheets/components/filter-views";
import type { SheetEngine } from "../src/apps/sheets/lib/contract";
import { saveView, viewList } from "../src/apps/sheets/lib/data/filter-views";
import { act, click, h, mount } from "./drive-ui-dom";

function button(label: string) {
  const match = [...document.querySelectorAll("button")].find(
    (el) => (el.getAttribute("aria-label") ?? el.textContent?.trim()) === label,
  );
  if (!match) throw new Error(`No button ${label}`);
  return match;
}
const field = (id: string) => document.getElementById(`sht-view-${id}`) as HTMLInputElement;
async function fill(id: string, value: string) {
  await act(() => {
    const input = field(id);
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), "value")?.set?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

const scope = { account: "one", book: "book", sheet: "s" };
beforeEach(() => localStorage.clear());
async function open(selected?: string, alreadyHidden = new Set<number>()) {
  const data = [
    ["Name", "Value"],
    ["A", 2],
    ["B", 6],
    ["A", 8],
  ];
  let values = () => {};
  let structure = (_edit: { sheet: string }) => {};
  const filterView = vi.fn();
  const selectCell = vi.fn();
  const engine = {
    focus: vi.fn(),
    commitEdit: vi.fn(),
    activeSheet: () => ({ id: "s", name: "Sheet 1" }),
    selectedCell: () => (selected ? { sheetId: "s", cell: selected, deleted: false } : undefined),
    selectCell,
    sortChoices: () => [{ range: "A1:B4", header: true, column: 0 }],
    filterCells: () => ({
      rows: 10,
      columns: 5,
      visible: (r: number) => !alreadyHidden.has(r),
      cell: (r: number, c: number) => data[r]?.[c] ?? "",
    }),
    filterView,
    onValuesChange: (cb: typeof values) => {
      values = cb;
      return () => {};
    },
    onStructure: (cb: typeof structure) => {
      structure = cb;
      return () => {};
    },
  } as unknown as SheetEngine;
  const actions = createRef<ViewActions>();
  await mount(h(FilterViews, { engine, account: scope.account, book: scope.book, actions }));
  const show = () => act(() => actions.current?.open());
  await show();
  return {
    filterView,
    selectCell,
    show,
    update: () =>
      act(() => {
        data[2] = ["A", 7];
        values();
      }),
    change: () => act(() => structure({ sheet: "s" })),
  };
}
it("tries several conditions without saving and follows changes to the cells", async () => {
  const f = await open();
  await fill("value-0", "A");
  await click(button("Add condition"));
  await fill("column-1", "1");
  await fill("test-1", "greater");
  await fill("value-1", "3");
  expect(document.body.textContent).toContain("1 of 3 rows");
  await click(button("Apply"));
  expect(f.filterView).toHaveBeenLastCalledWith("s", new Set([1, 2]));
  expect(viewList(scope)).toEqual([]);
  await f.update();
  await vi.waitFor(() => expect(f.filterView).toHaveBeenLastCalledWith("s", new Set([1])));
  await f.change();
  expect(f.filterView).toHaveBeenLastCalledWith("s", new Set());
  expect(document.querySelector(".sht-view-bar")).toBeNull();
});
it("saves, reopens and deletes a personal view on this device", async () => {
  const f = await open();
  await fill("value-0", "A");
  await click(field("save"));
  await fill("name", "First");
  await click(button("Save and apply"));
  expect(viewList(scope)).toHaveLength(1);
  await click(button("Close filter view"));
  expect(f.filterView).toHaveBeenLastCalledWith("s", new Set());
  await f.show();
  const first = viewList(scope)[0];
  if (!first) throw new Error("Missing saved view");
  await fill("saved", first.id);
  expect(field("value-0").value).toBe("A");
  await click(button("Delete saved view"));
  await click(button("Delete"));
  expect(viewList(scope)).toHaveLength(0);
});

it("moves the selection to a visible cell for a range pasted with spaces", async () => {
  const f = await open("B3");
  await fill("range", " A1:B4 ");
  await fill("value-0", "A");
  await click(button("Apply"));
  expect(f.selectCell).toHaveBeenCalledWith({ sheetId: "s", cell: "B1", deleted: false });
  expect(f.filterView).toHaveBeenCalledWith("s", new Set([2]));
});

it("keeps the selection on a row shown by both filters", async () => {
  const f = await open("B3", new Set([0, 1, 4, 5]));
  await fill("value-0", "A");
  expect(document.body.textContent).toContain("1 of 3 rows");
  await click(button("Apply"));
  expect(f.selectCell).toHaveBeenCalledWith({ sheetId: "s", cell: "B4", deleted: false });
  expect(f.filterView).toHaveBeenCalledWith("s", new Set([2]));
});

it("keeps the draft and selection when the view would hide every row", async () => {
  const f = await open("B3", new Set([0, 4, 5, 6, 7, 8, 9]));
  await fill("value-0", "None");
  await click(button("Apply"));
  expect(document.querySelector('[role="alert"]')?.textContent).toContain("hide every row");
  expect(f.selectCell).not.toHaveBeenCalled();
  expect(f.filterView).not.toHaveBeenCalled();
  expect(field("value-0").value).toBe("None");
  expect(document.activeElement).toBe(field("range"));
  await fill("value-0", "B");
  await click(button("Apply"));
  expect(f.filterView).toHaveBeenCalledWith("s", new Set([1, 3]));
});

it("keeps a draft available when storage is full", async () => {
  const f = await open();
  await fill("value-0", "B");
  await click(field("save"));
  await fill("name", "Second");
  const full = vi.spyOn(Object.getPrototypeOf(localStorage), "setItem").mockImplementation(() => {
    throw new Error("full");
  });
  try {
    await click(button("Save and apply"));
    expect(document.querySelector('[role="alert"]')?.textContent).toContain("save");
    expect(field("name").value).toBe("Second");
    expect(f.filterView).not.toHaveBeenCalled();
    await click(field("save"));
    await click(button("Apply"));
    expect(f.filterView).toHaveBeenCalledWith("s", new Set([1, 3]));
  } finally {
    full.mockRestore();
  }
});

it("keeps the new filter and its name while trying or deleting a saved view", async () => {
  const saved = saveView(scope, {
    name: "Larger",
    range: "A1:B4",
    header: true,
    rules: [{ column: 1, test: "greater", value: "4" }],
  });
  await open();
  await fill("value-0", "A");
  await click(field("save"));
  await fill("name", "Another view");
  await fill("saved", saved.id);
  expect(field("value-0").value).toBe("4");
  await fill("saved", "");
  expect(field("value-0").value).toBe("A");
  expect(field("name").value).toBe("Another view");
  await fill("saved", saved.id);
  await click(button("Delete saved view"));
  expect(document.activeElement).toBe(button("Cancel"));
  await click(button("Cancel"));
  expect(document.activeElement).toBe(button("Delete saved view"));
  await click(button("Delete saved view"));
  await click(button("Delete"));
  expect(document.activeElement).toBe(field("range"));
  expect(field("name").value).toBe("Another view");
  expect(field("value-0").value).toBe("A");
  expect(viewList(scope)).toHaveLength(0);
});

it("focuses and describes the first invalid filter condition", async () => {
  const f = await open();
  await fill("value-0", "A");
  await click(button("Add condition"));
  await fill("test-1", "greater");
  await fill("value-1", "£4");
  await click(button("Apply"));
  const value = field("value-1");
  expect(document.activeElement).toBe(value);
  expect(value.getAttribute("aria-invalid")).toBe("true");
  const help = value.getAttribute("aria-describedby");
  expect(document.getElementById(String(help))?.textContent).toContain("Enter a number");
  await fill("value-1", "5");
  expect(field("value-1").getAttribute("aria-invalid")).not.toBe("true");
  await fill("range", "A1:A4");
  await click(button("Apply"));
  expect(document.activeElement).toBe(field("column-1"));
  expect(field("column-1").getAttribute("aria-invalid")).toBe("true");
  expect(f.filterView).not.toHaveBeenCalled();
});
