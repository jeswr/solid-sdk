// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
import "./drive-ui-dom";
import { DropdownMenuItem } from "@jeswr/suite-ui";
import type { ComponentProps } from "react";
import { expect, it, vi } from "vitest";
import type { MenuEntry } from "../src/apps/sheets/components/menu-bar";
import { DataMenus } from "../src/apps/sheets/components/sheet-data-menus";
import { commandMenus } from "../src/apps/sheets/lib/command-menus";
import type {
  SheetEngine,
  SortChoice,
  SortNotes,
  SortRequest,
  SortResult,
  SortScope,
} from "../src/apps/sheets/lib/contract";
import type { CellLook } from "../src/apps/sheets/lib/engine/bar";
import { act, click, h, key, mount } from "./drive-ui-dom";

vi.mock("@jeswr/suite-ui", async (original) => {
  const ui = await original<typeof import("@jeswr/suite-ui")>();
  const { createElement } = await import("react");
  return {
    ...ui,
    DropdownMenuItem: vi.fn((props: ComponentProps<typeof ui.DropdownMenuItem>) =>
      createElement(ui.DropdownMenuItem, props),
    ),
  };
});
function button(text: string) {
  const element = [...document.querySelectorAll<HTMLButtonElement>("button")].find(
    (item) => (item.getAttribute("aria-label") ?? item.textContent?.trim()) === text,
  );
  if (!element) throw new Error(`Missing button ${text}`);
  return element;
}
function item(text: string) {
  const element = [...document.querySelectorAll('[role^="menuitem"]')].find(
    (item) =>
      item.textContent === text || [...item.childNodes].some((node) => node.nodeValue === text),
  );
  if (!element) throw new Error(`Missing menu item ${text}`);
  return element;
}
async function open() {
  await key(button("Data"), "ArrowDown");
}
async function fill(id: string, value: string) {
  const element = document.getElementById(id) as HTMLSelectElement;
  await act(() => {
    Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, "value")?.set?.call(
      element,
      value,
    );
    element.dispatchEvent(new Event("input", { bubbles: true }));
    element.dispatchEvent(new Event("change", { bubbles: true }));
  });
}
async function submit() {
  await act(() => {
    document
      .querySelector("form")
      ?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
}
const quiet: SortNotes = { totals: 0, unsettled: 0 };
function sortChoice(scope: SortScope, range: string, more: Partial<SortChoice> = {}): SortChoice {
  return {
    scope,
    range,
    narrow: false,
    column: 0,
    columns: [
      { index: 0, letter: "A", heading: "Item" },
      { index: 1, letter: "B", heading: "" },
      { index: 2, letter: "C", heading: "Amount" },
    ],
    header: true,
    withHeader: quiet,
    withoutHeader: quiet,
    ...more,
  };
}
async function scope(value: SortScope) {
  const radio = document.querySelector(`input[name="sht-sort-scope"][value="${value}"]`);
  if (!radio) throw new Error(`Missing choice ${value}`);
  await click(radio);
}
const dialogText = () => document.querySelector('[role="dialog"]')?.textContent ?? "";
function fixture() {
  let filtered = false;
  let changed = () => {};
  const unsubscribe = vi.fn();
  const engine: SheetEngine = {
    snapshot: () => ({}),
    load: vi.fn(),
    onChange: () => () => {},
    activeSheet: () => ({ id: "data", name: "Data" }),
    importCsv: vi.fn(),
    exportCsv: () => "",
    setDark: vi.fn(),
    setReadOnly: vi.fn(),
    dispose: vi.fn(),
    sortChoices: vi.fn(() => [
      sortChoice("table", "A1:C6"),
      sortChoice("range", "C2:C4", { narrow: true, column: 2 }),
      sortChoice("sheet", "A1:C9"),
    ]),
    sortRange: vi.fn((): SortResult => ({ status: "sorted" })),
    findReplace: vi.fn(async () => {}),
    editLink: vi.fn(async () => {}),
    look: () => ({ filtered, groups: 1, hiddenSheets: [] }) as unknown as CellLook,
    onLook: (listener) => {
      changed = listener;
      return unsubscribe;
    },
    toggleFilter: vi.fn(async () => {
      filtered = !filtered;
      changed();
      return true;
    }),
    clearFilter: vi.fn(async () => true),
  };
  return { engine, unsubscribe };
}

it("wires sorting, filter create/clear/remove and find to the engine", async () => {
  const f = fixture();
  const ui = await mount(h(DataMenus, { engine: f.engine, locked: false }));
  await open();
  expect(item("Clear filter").getAttribute("aria-disabled")).toBe("true");
  await click(item("Create a filter"));
  await open();
  await click(item("Clear filter"));
  expect(f.engine.clearFilter).toHaveBeenCalledOnce();
  await open();
  await click(item("Remove filter"));
  expect(f.engine.toggleFilter).toHaveBeenCalledTimes(2);
  await open();
  await click(item("Sort range"));
  await scope("sheet");
  await fill("sht-sort-column", "1");
  await fill("sht-sort-direction", "desc");
  const checkbox = document.querySelector('input[type="checkbox"]');
  if (!checkbox) throw new Error("Missing header checkbox");
  await click(checkbox);
  await submit();
  expect(f.engine.sortRange).toHaveBeenCalledWith({
    scope: "sheet",
    column: 1,
    ascending: false,
    header: false,
  });
  await open();
  await click(item("Sort range"));
  // Each time it opens on the safe choice, in the usual order.
  await scope("range");
  await submit();
  expect(f.engine.sortRange).toHaveBeenLastCalledWith({
    scope: "range",
    column: 2,
    ascending: true,
    header: true,
  });
  await key(button("Edit"), "ArrowDown");
  await click(item("Find and replace"));
  await closed();
  expect(f.engine.findReplace).toHaveBeenCalledOnce();
  await ui.unmount();
  expect(f.unsubscribe).toHaveBeenCalledOnce();
});

it("says so when there is nothing to sort, and respects a lock that arrives while the dialog is open", async () => {
  const f = fixture();
  f.engine.sortChoices = () => [];
  if (!f.engine.sortRange) throw new Error("Missing sort method");
  vi.mocked(f.engine.sortRange).mockReturnValue({
    status: "blocked",
    reason: "Select a range with data to sort.",
  });
  const ui = await mount(h(DataMenus, { engine: f.engine, locked: false }));
  await open();
  await click(item("Sort range"));
  expect(document.querySelector("fieldset")).toBeNull();
  await submit();
  expect(document.querySelector('[role="alert"]')?.textContent).toBe(
    "Select a range with data to sort.",
  );
  await ui.render(h(DataMenus, { engine: f.engine, locked: true }));
  expect(button("Sort").disabled).toBe(true);
  vi.mocked(f.engine.sortRange).mockClear();
  await submit();
  expect(f.engine.sortRange).not.toHaveBeenCalled();
  await ui.unmount();
  const locked = await mount(h(DataMenus, { engine: f.engine, locked: true }));
  await open();
  expect(item("Sort range").getAttribute("aria-disabled")).toBe("true");
  expect(item("Create a filter").getAttribute("aria-disabled")).toBeNull();
  await key(item("Sort range"), "Escape");
  await key(button("Edit"), "ArrowDown");
  expect(item("Paste").getAttribute("aria-disabled")).toBe("true");
  expect(item("Find and replace").getAttribute("aria-disabled")).toBeNull();
  await locked.unmount();
});

it("keeps the sort dialog open and shows the engine's validation reason, then allows retry", async () => {
  const f = fixture();
  if (!f.engine.sortRange) throw new Error("Missing sort method");
  vi.mocked(f.engine.sortRange).mockReturnValueOnce({
    status: "blocked",
    reason: "Merged cells must be the same size to sort this range.",
  });
  const ui = await mount(h(DataMenus, { engine: f.engine, locked: false }));
  await open();
  await click(item("Sort range"));
  await submit();
  expect(document.querySelector('[role="alert"]')?.textContent).toBe(
    "Merged cells must be the same size to sort this range.",
  );
  expect(document.querySelector('[role="dialog"]')).not.toBeNull();
  expect(button("Sort").disabled).toBe(false);
  await submit();
  expect(f.engine.sortRange).toHaveBeenCalledTimes(2);
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  await ui.unmount();
});

it("handles Ctrl+H and grid Find while preserving browser Find elsewhere and cleaning up", async () => {
  const f = fixture();
  const ui = await mount(h(DataMenus, { engine: f.engine, locked: true }));
  const grid = document.createElement("div");
  grid.className = "sht-univer";
  document.body.append(grid);
  async function shortcut(target: EventTarget, key: string, options: KeyboardEventInit = {}) {
    const event = new KeyboardEvent("keydown", {
      key,
      bubbles: true,
      cancelable: true,
      ...options,
    });
    await act(() => {
      target.dispatchEvent(event);
    });
    return event;
  }
  expect((await shortcut(document, "h")).defaultPrevented).toBe(false);
  for (const options of [
    { ctrlKey: true, altKey: true },
    { metaKey: true, shiftKey: true },
  ])
    expect((await shortcut(grid, "h", options)).defaultPrevented).toBe(false);
  expect((await shortcut(grid, "x", { ctrlKey: true })).defaultPrevented).toBe(false);
  expect((await shortcut(document, "f", { ctrlKey: true })).defaultPrevented).toBe(false);
  expect((await shortcut(button("Edit"), "f", { ctrlKey: true })).defaultPrevented).toBe(false);
  expect((await shortcut(document, "H", { ctrlKey: true })).defaultPrevented).toBe(true);
  expect((await shortcut(grid, "F", { ctrlKey: true })).defaultPrevented).toBe(true);
  expect(f.engine.findReplace).toHaveBeenCalledTimes(2);
  // It opened behind another window. The engine's own window for finding is not in the way.
  const window = document.createElement("div");
  window.setAttribute("role", "alertdialog");
  document.body.append(window);
  expect((await shortcut(document, "h", { ctrlKey: true })).defaultPrevented).toBe(true);
  expect(f.engine.findReplace).toHaveBeenCalledTimes(2);
  window.setAttribute("role", "dialog");
  window.className = "univer-fixed";
  await shortcut(document, "h", { ctrlKey: true });
  expect(f.engine.findReplace).toHaveBeenCalledTimes(3);
  window.remove();
  // Command+H hides the window on a Mac.
  await ui.unmount();
  const mac = vi.spyOn(navigator, "platform", "get").mockReturnValue("MacIntel");
  const again = await mount(h(DataMenus, { engine: f.engine, locked: true }));
  expect((await shortcut(grid, "h", { metaKey: true })).defaultPrevented).toBe(false);
  expect((await shortcut(grid, "h", { ctrlKey: true })).defaultPrevented).toBe(true);
  expect((await shortcut(grid, "f", { metaKey: true })).defaultPrevented).toBe(true);
  expect(f.engine.findReplace).toHaveBeenCalledTimes(5);
  await key(button("Edit"), "ArrowDown");
  expect(item("Find and replace").getAttribute("data-keys")).toBe("⌃H");
  expect(item("Undo").getAttribute("data-keys")).toBe("⌘Z");
  await again.unmount();
  mac.mockRestore();
  expect((await shortcut(grid, "h", { ctrlKey: true })).defaultPrevented).toBe(false);
  grid.remove();
});

it("handles unavailable engines and optional capabilities during loading and reload", async () => {
  const f = fixture();
  delete f.engine.look;
  delete f.engine.onLook;
  delete f.engine.toggleFilter;
  delete f.engine.clearFilter;
  delete f.engine.findReplace;
  delete f.engine.editLink;
  delete f.engine.sortRange;
  delete f.engine.sortChoices;
  const ui = await mount(h(DataMenus, { engine: null, locked: true }));
  expect(button("Data").disabled).toBe(true);
  expect(button("Edit").disabled).toBe(true);
  await ui.render(h(DataMenus, { engine: f.engine, locked: false }));
  await open();
  await click(item("Create a filter"));
  await key(button("Edit"), "ArrowDown");
  await click(item("Find and replace"));
  await act(() => {
    document.dispatchEvent(
      new KeyboardEvent("keydown", { key: "h", ctrlKey: true, bubbles: true }),
    );
  });
  await open();
  await click(item("Sort range"));
  await submit();
  expect(document.querySelector('[role="alert"]')).not.toBeNull();
  await ui.render(h(DataMenus, { engine: null, locked: false }));
  await submit();
  await ui.unmount();
});

it("guards menu callbacks when an engine disappears while a menu is open", async () => {
  const f = fixture();
  const ui = await mount(h(DataMenus, { engine: f.engine, locked: false }));
  await open();
  await ui.render(h(DataMenus, { engine: null, locked: false }));
  const callbacks = vi
    .mocked(DropdownMenuItem)
    .mock.calls.map(([props]) => props as ComponentProps<typeof DropdownMenuItem>);
  for (const label of ["Create a filter", "Clear filter"]) {
    const props = callbacks.filter((props) => props.children === label).at(-1);
    if (!props) throw new Error(`Missing callback ${label}`);
    await act(async () => {
      await props.onSelect?.(new Event("select"));
    });
  }
  await key(item("Sort range"), "Escape");
  await ui.render(h(DataMenus, { engine: f.engine, locked: false }));
  await key(button("Edit"), "ArrowDown");
  await ui.render(h(DataMenus, { engine: null, locked: false }));
  const props = vi
    .mocked(DropdownMenuItem)
    .mock.calls.map(([props]) => props)
    .filter((props) => props.children === "Find and replace")
    .at(-1);
  if (!props) throw new Error("Missing find callback");
  await act(() => props.onSelect?.(new Event("select")));
  await ui.unmount();
});

it("routes Ctrl+K from the grid to cell links and blocks it while locked", async () => {
  const f = fixture();
  const ui = await mount(h(DataMenus, { engine: f.engine, locked: false }));
  const grid = document.createElement("div");
  grid.className = "sht-univer";
  document.body.append(grid);
  const box = document.createElement("input");
  grid.append(box);
  async function shortcut(target: EventTarget) {
    const event = new KeyboardEvent("keydown", {
      key: "k",
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    });
    await act(() => target.dispatchEvent(event));
    return event;
  }
  expect((await shortcut(document)).defaultPrevented).toBe(false);
  // A field in one of the engine's own panels is not a cell.
  expect((await shortcut(box)).defaultPrevented).toBe(false);
  expect((await shortcut(grid)).defaultPrevented).toBe(true);
  expect(f.engine.editLink).toHaveBeenCalledOnce();
  await ui.render(h(DataMenus, { engine: f.engine, locked: true }));
  expect((await shortcut(grid)).defaultPrevented).toBe(true);
  expect(f.engine.editLink).toHaveBeenCalledOnce();
  await ui.render(h(DataMenus, { engine: f.engine, locked: false }));
  delete f.engine.editLink;
  expect((await shortcut(grid)).defaultPrevented).toBe(true);
  await ui.unmount();
  grid.remove();
});

/** Radix gives focus back in a timer, which must not steal the next keystroke. */
const closed = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 20)));

it.each([
  false,
  true,
])("accepts Space in the grid immediately after inserting checkboxes (compact %s)", async (compact) => {
  const f = fixture();
  const grid = document.createElement("button");
  document.body.append(grid);
  const run = vi.fn(() => {
    expect(document.activeElement).toBe(grid);
  });
  const tick = vi.fn();
  grid.addEventListener("keydown", (event) => {
    if (event.key === " " && run.mock.calls.length === 1) tick();
  });
  f.engine.focus = () => grid.focus();
  const ui = await mount(
    h(DataMenus, {
      engine: f.engine,
      locked: false,
      compact,
      insert: [{ label: "Checkbox", inGrid: true, run }],
    }),
  );
  try {
    await key(button(compact ? "Menu" : "Insert"), "ArrowDown");
    if (compact) await click(item("Insert"));
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    await key(item("Checkbox"), "Enter");
    await key(document.activeElement as Element, " ");
    expect(tick).toHaveBeenCalledOnce();
    await act(() => vi.advanceTimersByTimeAsync(100).then(() => undefined));
    expect(document.activeElement).toBe(grid);
    expect(run).toHaveBeenCalledOnce();
  } finally {
    vi.useRealTimers();
    await ui.unmount();
    grid.remove();
  }
});

it("gives the keyboard back to the cells before a command runs on them", async () => {
  const f = fixture();
  const order: string[] = [];
  Object.assign(f.engine, {
    focus: vi.fn(() => order.push("focus")),
    run: vi.fn(async (action: string) => order.push(action) > 0),
    setZoom: vi.fn(async (ratio: number) => order.push(`zoom ${ratio}`) > 0),
    setNumberFormat: vi.fn(async (format: string) => order.push(format) > 0),
  });
  const start = vi.fn();
  const hide = vi.fn();
  const stats = vi.fn();
  const ui = await mount(
    h(DataMenus, {
      engine: f.engine,
      locked: false,
      file: [{ label: "New spreadsheet", href: "/sheets/new" }],
      view: [{ label: "Show charts", run: hide }],
      insert: [{ label: "Chart", run: start, after: true }],
      data: [{ label: "Column stats", run: stats, after: true }],
    }),
  );
  const choose = async (menu: string, label: string, inside?: string) => {
    await key(button(menu), "ArrowDown");
    if (inside) await key(item(inside), "ArrowRight");
    await click(item(label));
    await closed();
  };
  await choose("Format", "Bold", "Text");
  await choose("View", "150%", "Zoom");
  await choose("Format", "Percent", "Number format");
  expect(order).toEqual(["focus", "bold", "focus", "zoom 1.5", "focus", "0.00%"]);
  // A chart or comment moves the keyboard itself, so the cells don't take it first.
  await choose("Insert", "Chart");
  expect(start).toHaveBeenCalledOnce();
  await choose("View", "Show charts");
  expect(hide).toHaveBeenCalledOnce();
  await choose("Data", "Column stats");
  expect(stats).toHaveBeenCalledOnce();
  expect(order).toHaveLength(6);
  await key(button("File"), "ArrowDown");
  expect(item("New spreadsheet").getAttribute("href")).toBe("/sheets/new");
  // Escape chooses nothing and returns to the menu's own button.
  await key(item("New spreadsheet"), "Escape");
  await closed();
  expect(document.activeElement).toBe(button("File"));
  expect(order).toHaveLength(6);
  await ui.unmount();
});

it("keeps every menu behind one button on a phone, a section at a time", async () => {
  const f = fixture();
  const ui = await mount(h(DataMenus, { engine: f.engine, locked: true, compact: true }));
  await key(button("Menu"), "ArrowDown");
  const names = () =>
    [...document.querySelectorAll('[role="menuitem"]')].map((node) => node.textContent);
  // File has nothing in it here, so it isn't offered.
  expect(names()).toEqual(["Edit", "View", "Insert", "Format", "Data", "Help"]);
  await click(item("Data"));
  expect(document.activeElement).toBe(item("All menus"));
  expect(item("Sort range").getAttribute("aria-disabled")).toBe("true");
  await click(item("All menus"));
  expect(document.activeElement).toBe(item("Edit"));
  // A submenu takes the menu's place too: there is no room beside it.
  await click(item("Edit"));
  expect(item("Paste special").getAttribute("aria-disabled")).toBe("true");
  await click(item("All menus"));
  await ui.render(h(DataMenus, { engine: f.engine, locked: false, compact: true }));
  await click(item("Edit"));
  await click(item("Paste special"));
  expect(names()).toEqual([
    "Edit",
    "Values only",
    "Formatting only",
    "Formulas only",
    "Column widths only",
  ]);
  await click(item("Edit"));
  expect(names()[0]).toBe("All menus");
  await click(item("All menus"));
  await click(item("Edit"));
  await click(item("Find and replace"));
  // Once the menu is gone, so the search box keeps the keyboard.
  await closed();
  expect(f.engine.findReplace).toHaveBeenCalledOnce();
  await ui.unmount();
});

it("does nothing when the engine goes away while its menu is open", async () => {
  const f = fixture();
  const ui = await mount(h(DataMenus, { engine: f.engine, locked: false }));
  for (const [menu, label, inside] of [
    ["Edit", "Undo"],
    ["View", "50%", "Zoom"],
    ["Format", "Number", "Number format"],
  ] as const) {
    await key(button(menu), "ArrowDown");
    if (inside) await key(item(inside), "ArrowRight");
    const chosen = item(label);
    await click(chosen);
    await ui.render(h(DataMenus, { engine: null, locked: false }));
    await closed();
    await ui.render(h(DataMenus, { engine: f.engine, locked: false }));
  }
  await ui.unmount();
});

it("offers the whole table first and warns before sorting only some of its cells", async () => {
  const f = fixture();
  const ui = await mount(h(DataMenus, { engine: f.engine, locked: false }));
  await open();
  await click(item("Sort range"));
  const labels = () =>
    [...document.querySelectorAll("fieldset label")].map((label) => label.textContent);
  expect(labels()).toEqual([
    "Sort the whole table (A1:C6)",
    "Only these cells (C2:C4)",
    "Sort the whole sheet (A1:C9)",
  ]);
  expect(document.querySelector<HTMLInputElement>("fieldset input:checked")?.value).toBe("table");
  const columns = () =>
    [...document.querySelectorAll("#sht-sort-column option")].map((option) => option.textContent);
  expect(columns()).toEqual(["Item (column A)", "Column B", "Amount (column C)"]);
  expect(dialogText()).not.toContain("won't move");
  await scope("range");
  expect(dialogText()).toContain("The cells beside these won't move");
  const header = document.querySelector(".sht-sort-header input");
  if (!header) throw new Error("Missing header tick");
  await click(header);
  expect(columns()).toEqual(["Column A", "Column B", "Column C"]);
  await ui.unmount();

  // Whole rows chosen: nothing beside them is left behind.
  f.engine.sortChoices = () => [sortChoice("table", "A1:C6"), sortChoice("range", "A2:C4")];
  const rows = await mount(h(DataMenus, { engine: f.engine, locked: false }));
  await open();
  await click(item("Sort range"));
  expect(labels()[1]).toBe("Only the selected rows (A2:C4)");
  await rows.unmount();
});

it("sorts by further columns, each used once, with an order of its own", async () => {
  const f = fixture();
  const choices = [
    sortChoice("table", "A1:C6"),
    sortChoice("range", "B2:C4", {
      narrow: true,
      column: 1,
      columns: [
        { index: 1, letter: "B", heading: "Who" },
        { index: 2, letter: "C", heading: "Amount" },
      ],
    }),
  ];
  f.engine.sortChoices = () => choices;
  const ui = await mount(h(DataMenus, { engine: f.engine, locked: false }));
  await open();
  await click(item("Sort range"));
  const names = (id: string) =>
    [...document.querySelectorAll(`#${id} option`)].map((option) => option.textContent);
  await click(button("Add another column"));
  expect(document.activeElement?.id).toBe("sht-sort-column-2");
  expect(names("sht-sort-column")).toEqual(["Item (column A)", "Amount (column C)"]);
  expect(names("sht-sort-column-2")).toEqual(["Column B", "Amount (column C)"]);
  await fill("sht-sort-column-2", "2");
  await fill("sht-sort-direction-2", "desc");
  await click(button("Add another column"));
  await fill("sht-sort-direction-3", "desc");
  // Every column is used now.
  expect(() => button("Add another column")).toThrow();
  await submit();
  expect(f.engine.sortRange).toHaveBeenLastCalledWith({
    scope: "table",
    column: 0,
    ascending: true,
    header: true,
    thenBy: [
      { column: 2, ascending: false },
      { column: 1, ascending: false },
    ],
  });

  // It starts afresh, and one taken out is free again.
  await open();
  await click(item("Sort range"));
  expect(document.querySelector("#sht-sort-column-2")).toBeNull();
  await click(button("Add another column"));
  await click(button("Add another column"));
  await click(button("Remove column 2"));
  expect(document.activeElement).toBe(button("Add another column"));
  expect(names("sht-sort-column-2")).toEqual(["Column B", "Amount (column C)"]);
  await click(button("Add another column"));
  // Fewer cells to sort: only the columns among them stay, and none twice.
  await scope("range");
  await submit();
  expect(f.engine.sortRange).toHaveBeenLastCalledWith({
    scope: "range",
    column: 1,
    ascending: true,
    header: true,
    thenBy: [{ column: 2, ascending: true }],
  });
  await ui.unmount();
});

it("says which rows of totals stay and which formulas may change", async () => {
  const f = fixture();
  f.engine.sortChoices = () => [
    sortChoice("table", "A1:C6", {
      withHeader: { totals: 1, unsettled: 1 },
      withoutHeader: { totals: 2, unsettled: 3 },
    }),
  ];
  const ui = await mount(h(DataMenus, { engine: f.engine, locked: false }));
  await open();
  await click(item("Sort range"));
  expect(dialogText()).toContain(
    "The last row adds up the rows above it, so it stays at the bottom.",
  );
  expect(dialogText()).toContain("1 formula uses a row that will move");
  const header = document.querySelector(".sht-sort-header input");
  if (!header) throw new Error("Missing header tick");
  await click(header);
  expect(dialogText()).toContain("The last 2 rows add up the rows above them");
  expect(dialogText()).toContain("3 formulas use rows that will move");
  await ui.unmount();
});

// Ctrl+Z after a sort did nothing: the keyboard stayed on the Data button.
it("gives the keyboard back to the cells when the sort dialog closes", async () => {
  const f = fixture();
  f.engine.focus = vi.fn();
  const ui = await mount(h(DataMenus, { engine: f.engine, locked: false }));
  await open();
  await click(item("Sort range"));
  await closed();
  expect(f.engine.focus).not.toHaveBeenCalled();
  await submit();
  await closed();
  expect(f.engine.focus).toHaveBeenCalledOnce();
  await ui.unmount();
});

it("opens the same dialog when a sort is chosen in the cells' own menu", async () => {
  const f = fixture();
  let request = (_: SortRequest) => {};
  const stop = vi.fn();
  f.engine.onSortRequest = (listener) => {
    request = listener;
    return stop;
  };
  const ui = await mount(h(DataMenus, { engine: f.engine, locked: false }));
  await act(() => request({ ascending: false }));
  expect(f.engine.sortRange).not.toHaveBeenCalled();
  expect(document.querySelector<HTMLSelectElement>("#sht-sort-direction")?.value).toBe("desc");
  await submit();
  expect(f.engine.sortRange).toHaveBeenLastCalledWith({
    scope: "table",
    column: 0,
    ascending: false,
    header: true,
  });
  await act(() => request({}));
  expect(document.querySelector<HTMLSelectElement>("#sht-sort-direction")?.value).toBe("asc");
  await ui.unmount();
  expect(stop).toHaveBeenCalledOnce();
});

it("runs every command on the cells by name, and names how many rows and columns it acts on", async () => {
  const f = fixture();
  const said: unknown[] = [];
  const note =
    (name: string) =>
    async (...args: unknown[]) =>
      said.push([name, ...args]) > 0;
  Object.assign(f.engine, {
    run: note("run"),
    change: note("change"),
    insertNow: note("now"),
    setZoom: note("zoom"),
    setNumberFormat: note("format"),
    focus: vi.fn(),
    look: () => ({
      rows: 3,
      columns: 2,
      hiddenSheets: [{ id: "old", name: "Last year" }],
      degrees: 0,
    }),
    onLook: () => () => {},
  });
  Object.defineProperty(document, "fullscreenEnabled", { configurable: true, value: true });
  const ui = await mount(h(DataMenus, { engine: f.engine, locked: false }));
  const choose = async (menu: string, inside: string | undefined, label: string) => {
    said.length = 0;
    await key(button(menu), "ArrowDown");
    if (inside) await key(item(inside), "ArrowRight");
    await click(item(label));
    await closed();
    return said[0];
  };
  // Each entry on its own, without a menu around it: opening them all is slow.
  const opened: string[] = [];
  const menus = commandMenus({
    engine: f.engine,
    look: f.engine.look?.(),
    locked: false,
    view: [],
    insert: [],
    format: (name) => opened.push(name),
    help: () => opened.push("help"),
  });
  const each = async (entries: MenuEntry[], path: string): Promise<void> => {
    for (const entry of entries) {
      if (!entry) continue;
      if (entry.entries) await each(entry.entries, `${path}, ${entry.label}`);
      else if (!["Find and replace", "Full screen"].includes(entry.label)) {
        said.length = opened.length = 0;
        await entry.run?.();
        expect(said.length + opened.length, `${path}, ${entry.label}`).toBe(1);
      }
    }
  };
  for (const { name, entries } of menus) await each(entries, name);
  expect(await choose("Insert", undefined, "3 rows above")).toEqual([
    "change",
    { kind: "insertRows", side: "above", count: 3 },
  ]);
  expect(await choose("Edit", "Delete", "2 columns")).toEqual(["run", "deleteColumns"]);
  expect(await choose("Format", "Rows", "Hide 3 rows")).toEqual(["run", "hideRows"]);
  expect(await choose("View", "Hidden sheets", "Last year")).toEqual([
    "change",
    { kind: "showSheet", id: "old" },
  ]);
  expect(await choose("Data", undefined, "Data validation…")).toEqual(["run", "dataValidation"]);
  for (const [inside, label, title] of [
    [undefined, "Text colour…", "Text colour"],
    [undefined, "Fill colour…", "Fill colour"],
    [undefined, "Borders…", "Borders"],
    ["Rows", "Row height…", "Row height"],
    ["Columns", "Column width…", "Column width"],
  ] as const) {
    await choose("Format", inside, label);
    expect(document.querySelector('[role="dialog"] h2')?.textContent).toBe(title);
    await key(document.querySelector('[role="dialog"]') as Element, "Escape");
    await closed();
  }
  await choose("Help", undefined, "Keyboard shortcuts");
  expect(dialogText()).toContain("Keyboard shortcuts");
  await key(document.querySelector('[role="dialog"]') as Element, "Escape");
  await closed();
  await act(() => {
    document.dispatchEvent(
      new KeyboardEvent("keydown", { key: "/", ctrlKey: true, bubbles: true, cancelable: true }),
    );
  });
  expect(dialogText()).toContain("Keyboard shortcuts");
  await ui.unmount();
});

/** Radix's own pointer events, which jsdom has not got. */
const point = (element: Element, type: string, pointerType = "mouse") =>
  act(() => {
    const event = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0 });
    Object.defineProperty(event, "pointerType", { value: pointerType });
    element.dispatchEvent(event);
  });
const shownMenu = () => {
  const lists = [...document.querySelectorAll('[role="menu"]')].filter(
    (each) => (each as HTMLElement).dataset.state === "open",
  );
  const button = document.getElementById(lists[0]?.getAttribute("aria-labelledby") ?? "");
  return lists.length === 1 ? button?.textContent : lists.length;
};

// Each menu was a Tab stop, and only closing one let another open.
it("moves between the menus with the arrow keys, as one Tab stop", async () => {
  const f = fixture();
  const file = [{ label: "New spreadsheet", href: "/sheets/new" }];
  const menus = (fileDisabled: boolean) =>
    h(DataMenus, { engine: f.engine, locked: false, file, fileDisabled });
  const ui = await mount(menus(false));
  const stops = () =>
    [...document.querySelectorAll<HTMLElement>("nav button")]
      .filter((each) => each.tabIndex === 0)
      .map((each) => each.textContent);
  expect(stops()).toEqual(["File"]);
  await act(() => button("File").focus());
  await key(button("File"), "ArrowRight");
  expect(document.activeElement).toBe(button("Edit"));
  expect(stops()).toEqual(["Edit"]);
  await key(button("Edit"), "End");
  expect(document.activeElement).toBe(button("Help"));
  await key(button("Help"), "ArrowRight");
  expect(document.activeElement).toBe(button("File"));
  await key(button("File"), "ArrowLeft");
  await key(button("Help"), "Home");
  await key(button("File"), "x");
  expect(document.activeElement).toBe(button("File"));
  expect(shownMenu()).toBe(0);
  // Open, they change which menu is open.
  await key(button("File"), "ArrowDown");
  expect(shownMenu()).toBe("File");
  await key(item("New spreadsheet"), "ArrowRight");
  await closed();
  expect(shownMenu()).toBe("Edit");
  expect(document.activeElement).toBe(item("Undo"));
  await key(item("Undo"), "ArrowLeft");
  await key(item("New spreadsheet"), "ArrowLeft");
  await closed();
  expect(shownMenu()).toBe("Help");
  await key(item("Keyboard shortcuts"), "Escape");
  await closed();
  expect(shownMenu()).toBe(0);
  expect(document.activeElement).toBe(button("Help"));
  // While File can't be used, the others can still be reached.
  await act(() => button("File").focus());
  await ui.render(menus(true));
  expect(stops()).toEqual(["Edit"]);
  await ui.unmount();
});

it("uses the arrow keys for the smaller menus first", async () => {
  const f = fixture();
  const ui = await mount(h(DataMenus, { engine: f.engine, locked: false }));
  await key(button("Edit"), "ArrowDown");
  await key(item("Delete"), "ArrowRight");
  await closed();
  await key(item("Values"), "ArrowLeft");
  expect(button("Edit").dataset.state).toBe("open");
  await key(item("Delete"), "ArrowRight");
  await closed();
  await key(item("Values"), "ArrowRight");
  await closed();
  expect(shownMenu()).toBe("View");
  await ui.unmount();
});

// Pressing Edit with File open only closed File.
it("moves an open menu to the one that the mouse is on or presses", async () => {
  const f = fixture();
  const ui = await mount(h(DataMenus, { engine: f.engine, locked: false }));
  await point(button("Edit"), "pointerover");
  expect(shownMenu()).toBe(0);
  await point(button("Edit"), "pointerdown");
  await closed();
  expect(shownMenu()).toBe("Edit");
  await point(button("Edit"), "pointerout");
  await point(button("View"), "pointerover");
  await closed();
  expect(shownMenu()).toBe("View");
  // A press right after the mouse came is not a press to close it. The next one is.
  await point(button("View"), "pointerdown");
  await closed();
  expect(shownMenu()).toBe("View");
  await point(button("View"), "pointerdown");
  await closed();
  expect(shownMenu()).toBe(0);
  // A finger is over a button only as it presses it.
  await point(button("View"), "pointerout");
  await point(button("View"), "pointerdown", "touch");
  await closed();
  await point(button("Data"), "pointerover", "touch");
  expect(shownMenu()).toBe("View");
  await point(button("Data"), "pointerdown", "touch");
  await closed();
  expect(shownMenu()).toBe("Data");
  await point(document.body, "pointerdown");
  await closed();
  expect(shownMenu()).toBe(0);
  await ui.unmount();
});

it("switches off what can't be done, and says why", async () => {
  const f = fixture();
  const start = vi.fn();
  f.engine.look = () => ({ rows: 2, columns: 1, groups: 2, hiddenSheets: [] }) as never;
  const ui = await mount(
    h(DataMenus, {
      engine: f.engine,
      locked: false,
      insert: [
        { label: "Comment", run: start, after: true, disabled: true, reason: "Reconnect first." },
      ],
    }),
  );
  await key(button("Insert"), "ArrowDown");
  const comment = document.querySelector('[role="menuitem"][aria-label="Comment"]') as Element;
  expect(comment.getAttribute("aria-disabled")).toBe("true");
  expect(comment.getAttribute("aria-description")).toBe("Reconnect first.");
  expect(comment.textContent).toContain("Reconnect first.");
  await click(comment);
  await closed();
  expect(start).not.toHaveBeenCalled();
  // The engine inserts beside one group of cells only.
  for (const label of ["2 rows above", "2 rows below", "Column left", "Column right"])
    expect(
      document
        .querySelector(`[role="menuitem"][aria-label="${label}"]`)
        ?.getAttribute("aria-description"),
    ).toBe("Select one group of cells first.");
  await ui.unmount();
});

it("treats whole columns as one row, so nobody inserts or deletes them all again", async () => {
  const f = fixture();
  f.engine.look = () =>
    ({ rows: 1000, columns: 1, whole: "columns", hiddenSheets: [] }) as unknown as ReturnType<
      NonNullable<SheetEngine["look"]>
    >;
  const ui = await mount(h(DataMenus, { engine: f.engine, locked: false }));
  await key(button("Insert"), "ArrowDown");
  item("Row above");
  item("Column left");
  await key(item("Row above"), "Escape");
  await key(button("Edit"), "ArrowDown");
  await key(item("Delete"), "ArrowRight");
  expect(item("Row").getAttribute("aria-disabled")).toBe("true");
  expect(item("Column").getAttribute("aria-disabled")).toBeNull();
  await ui.unmount();
});

it("asks for a fresh sort choice when a table grows or moves while the dialog is open", async () => {
  const { engine } = fixture();
  const ui = await mount(h(DataMenus, { engine, locked: false }));
  await open();
  await click(item("Sort range"));
  await click(button("Add another column"));
  engine.sortChoices = () => [sortChoice("table", "A1:C9")];
  await submit();
  expect(engine.sortRange).not.toHaveBeenCalled();
  expect(document.querySelector('[role="alert"]')?.textContent).toContain("range has changed");
  expect(button("Sort").disabled).toBe(true);
  await ui.unmount();
});
