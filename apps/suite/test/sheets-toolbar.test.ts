// AUTHORED-BY Claude Opus 5.6
import "./drive-ui-dom";
import { afterEach, expect, it, vi } from "vitest";
import { FormatDialog, type FormatDialogName } from "../src/apps/sheets/components/format-panels";
import { SheetToolbar } from "../src/apps/sheets/components/sheet-toolbar";
import { ShortcutsDialog } from "../src/apps/sheets/components/shortcuts-dialog";
import { useSheetShortcuts } from "../src/apps/sheets/hooks/use-shortcuts";
import { fullScreen, paste } from "../src/apps/sheets/lib/command-menus";
import type { SheetEngine } from "../src/apps/sheets/lib/contract";
import type { CellLook } from "../src/apps/sheets/lib/engine/bar";
import { act, click, h, key, mount } from "./drive-ui-dom";

const written = (digits: string) => `#${digits}`;

const toast = vi.hoisted(() => ({ error: vi.fn() }));
vi.mock("@jeswr/suite-ui", async (original) => ({
  ...(await original<typeof import("@jeswr/suite-ui")>()),
  toast,
}));
vi.mock("@/lib/dates", () => ({ dateLocale: () => "en-GB" }));

const PLAIN: CellLook = {
  bold: false,
  italic: false,
  underline: false,
  strikethrough: false,
  font: "Arial",
  size: 11,
  textColour: undefined,
  fillColour: undefined,
  align: undefined,
  vertical: "bottom",
  wrap: "overflow",
  degrees: 0,
  pattern: "",
  merged: false,
  rows: 1,
  columns: 1,
  whole: undefined,
  hiddenRows: false,
  hiddenColumns: false,
  rowHeight: 24,
  columnWidth: 88,
  painting: "off",
  canPaint: true,
  canUndo: true,
  canRedo: false,
  zoom: 100,
  gridlines: true,
  frozen: false,
  hiddenSheets: [],
};
function fake(first: Partial<CellLook> = {}) {
  let look = { ...PLAIN, ...first };
  let told = () => {};
  const said: unknown[] = [];
  const note =
    (name: string) =>
    (...args: unknown[]) => {
      said.push([name, ...args]);
      return Promise.resolve(true);
    };
  const engine = {
    look: () => look,
    onLook: (listener: () => void) => {
      told = listener;
      return () => {};
    },
    focus: () => said.push("focus"),
    hasFilter: () => false,
    run: note("run"),
    change: note("change"),
    setNumberFormat: note("format"),
    setZoom: note("zoom"),
    toggleFilter: note("filter"),
    editLink: note("link"),
  } as unknown as SheetEngine;
  return {
    engine,
    said,
    show: (next: Partial<CellLook>) =>
      act(() => {
        look = { ...look, ...next };
        told();
      }),
  };
}
const props = { locked: false, viewOnly: false, phone: false };
const tools = () => [...document.querySelectorAll<HTMLElement>('[role="toolbar"] [data-tool]')];
const named = (name: string) => {
  const found = [...document.querySelectorAll<HTMLElement>("button, input, [role^=menuitem]")].find(
    (each) => (each.getAttribute("aria-label") ?? each.textContent) === name,
  );
  if (!found) throw new Error(`Missing ${name}`);
  return found;
};
/** Radix gives focus back in a timer, which is when a chosen command runs. */
const closed = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 20)));
async function type(input: HTMLElement, value: string) {
  await act(() => {
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set?.call(
      input,
      value,
    );
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
afterEach(() => {
  localStorage.clear();
  toast.error.mockClear();
});

it("shows how the selected cells look, and follows the selection", async () => {
  const f = fake({ bold: true });
  await mount(h(SheetToolbar, { ...props, engine: f.engine }));
  expect(named("Bold").getAttribute("aria-pressed")).toBe("true");
  expect(named("Italic").getAttribute("aria-pressed")).toBe("false");
  await f.show({
    bold: false,
    italic: true,
    size: 18,
    font: "Georgia",
    pattern: "0.00%",
    zoom: 75,
  });
  expect(named("Bold").getAttribute("aria-pressed")).toBe("false");
  expect(named("Italic").getAttribute("aria-pressed")).toBe("true");
  expect((document.querySelector("input") as HTMLInputElement).value).toBe("18");
  for (const name of ["Font: Georgia", "Number format: Percent", "Zoom: 75%"]) named(name);
  expect(named("Undo").getAttribute("aria-disabled")).toBeNull();
  expect(named("Redo").getAttribute("aria-disabled")).toBe("true");
  await click(named("Redo"));
  await click(named("Undo"));
  await click(named("Bold"));
  await click(named("Show as currency (£)"));
  await click(named("Show as a percentage"));
  await click(named("Create a filter"));
  await click(named("Insert link"));
  expect(f.said).toEqual([
    ["run", "undo"],
    ["run", "bold"],
    ["format", '"£"#,##0.00'],
    ["format", "0.00%"],
    ["filter"],
    ["link"],
  ]);
});

it("is one Tab stop, with arrow keys inside", async () => {
  const f = fake();
  await mount(h(SheetToolbar, { ...props, engine: f.engine }));
  const stops = () => tools().filter((tool) => tool.tabIndex === 0);
  expect(stops()).toEqual([named("Undo")]);
  await act(() => named("Undo").focus());
  await key(named("Undo"), "ArrowRight");
  expect(document.activeElement).toBe(named("Redo"));
  expect(stops()).toEqual([named("Redo")]);
  await key(named("Redo"), "End");
  expect(document.activeElement).toBe(named("Functions"));
  await key(named("Functions"), "Home");
  await key(named("Undo"), "ArrowLeft");
  expect(document.activeElement).toBe(named("Undo"));
  await key(named("Undo"), "Escape");
  expect(f.said).toEqual(["focus"]);
});

it("gives the keyboard back to the cells before a choice from a list changes them", async () => {
  const f = fake({ merged: true });
  await mount(h(SheetToolbar, { ...props, engine: f.engine }));
  const choose = async (tool: string, choice: string) => {
    await key(named(tool), "Enter");
    await click(named(choice));
    await closed();
  };
  await choose("Number format: Automatic", "Whole number");
  await choose("Number format: Automatic", "More number formats…");
  await choose("Font: Arial", "Verdana");
  await choose("Zoom: 100%", "150%");
  await choose("Align", "Centre");
  await choose("Align up or down", "Top");
  await choose("Text that doesn't fit", "Clip");
  await choose("Rotate text", "Tilt up");
  await choose("Rotate text", "Stack letters");
  await choose("Merge cells", "Unmerge");
  await choose("Functions", "Average");
  expect(f.said.filter((each) => each !== "focus")).toEqual([
    ["format", "#,##0"],
    ["run", "numberFormats"],
    ["change", { kind: "font", name: "Verdana" }],
    ["zoom", 1.5],
    ["run", "alignCentre"],
    ["run", "alignTop"],
    ["run", "clipText"],
    ["change", { kind: "rotate", degrees: 45 }],
    ["run", "stackText"],
    ["run", "unmerge"],
    ["run", "average"],
  ]);
  expect(f.said.filter((each) => each === "focus")).toHaveLength(11);
  await key(named("Font: Arial"), "Enter");
  await key(named("Verdana"), "Escape");
  await closed();
  expect(document.activeElement).toBe(named("Font: Arial"));
});

it("takes a typed font size, and ignores one that is no size", async () => {
  const f = fake();
  await mount(h(SheetToolbar, { ...props, engine: f.engine }));
  const size = document.querySelector("input") as HTMLInputElement;
  await type(size, "2x4");
  expect(size.value).toBe("24");
  await key(size, "Enter");
  await key(size, "ArrowUp");
  await key(size, "ArrowDown");
  await type(size, "");
  await key(size, "Enter");
  expect(size.value).toBe("11");
  await type(size, "9");
  await act(() => {
    size.focus();
    size.blur();
  });
  expect(size.value).toBe("11");
  await key(size, "Escape");
  await click(named("Bigger text"));
  await click(named("Smaller text"));
  expect(f.said.filter((each) => each !== "focus")).toEqual([
    ["change", { kind: "fontSize", size: 24 }],
    ["change", { kind: "fontSize", size: 12 }],
    ["change", { kind: "fontSize", size: 10 }],
    ["run", "biggerText"],
    ["run", "smallerText"],
  ]);
});

it("offers colours by name, recent ones, any other and none", async () => {
  const f = fake({ fillColour: written("d92d20") });
  await mount(h(SheetToolbar, { ...props, engine: f.engine }));
  await click(named("Fill colour"));
  expect(named("Red").getAttribute("aria-pressed")).toBe("true");
  expect(named("Red").tabIndex).toBe(0);
  await key(named("Red"), "ArrowRight");
  await key(named("Orange"), "ArrowDown");
  expect(document.activeElement).toBe(named("Very light orange"));
  await key(named("Very light orange"), "Home");
  await click(named("Very light orange"));
  await closed();
  await click(named("Fill colour"));
  expect(document.querySelector('[aria-label="Recent colours"] button')?.ariaLabel).toBe(
    "Very light orange",
  );
  await key(named("Black"), "ArrowUp");
  await click(named("No fill"));
  await closed();
  await click(named("Text colour"));
  const own = document.querySelector('.sht-colour-own [data-slot="input"]') as HTMLInputElement;
  await type(own, "nope");
  expect((named("Use") as HTMLButtonElement).disabled).toBe(true);
  await type(own, written("0F0"));
  await act(() => {
    own.form?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
  await closed();
  await click(named("Text colour"));
  await type(named("Pick your own colour"), written("123456"));
  expect(
    (document.querySelector('.sht-colour-own [data-slot="input"]') as HTMLInputElement).value,
  ).toBe(written("123456"));
  await click(named("Automatic"));
  await closed();
  expect(f.said.filter((each) => each !== "focus")).toEqual([
    ["change", { kind: "fillColour", colour: written("fcead7") }],
    ["run", "noFillColour"],
    ["change", { kind: "textColour", colour: written("00ff00") }],
    ["run", "noTextColour"],
  ]);
});

it("draws borders in the line and colour chosen, and stays open for more", async () => {
  const f = fake();
  await mount(h(SheetToolbar, { ...props, engine: f.engine }));
  await click(named("Borders"));
  await click(named("All borders"));
  const line = document.querySelector(".sht-border-look select") as HTMLSelectElement;
  await act(() => {
    line.value = "Dashed";
    line.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await click(named("Line colour"));
  await click(named("Blue"));
  await click(named("Outer border"));
  expect(f.said).toEqual([
    ["change", { kind: "borders", place: "all", line: "Thin", colour: written("000000") }],
    ["change", { kind: "borders", place: "outside", line: "Dashed", colour: written("2563eb") }],
  ]);
});

it("keeps only what a reader can use in a view-only spreadsheet", async () => {
  const f = fake();
  const comment = vi.fn();
  const ui = await mount(
    h(SheetToolbar, { ...props, engine: f.engine, locked: true, viewOnly: true, comment }),
  );
  const names = () => tools().map((tool) => tool.getAttribute("aria-label"));
  expect(names()).toEqual(["Zoom: 100%", "Add comment", "Create a filter"]);
  await click(named("Add comment"));
  expect(comment).toHaveBeenCalledOnce();
  // Held only for a moment, the buttons stay where they are.
  const print = vi.fn();
  await ui.render(
    h(SheetToolbar, { ...props, engine: f.engine, locked: true, print, chart: print }),
  );
  expect(names()).toContain("Print");
  expect(named("Bold").getAttribute("aria-disabled")).toBe("true");
  await click(named("Bold"));
  await click(named("Borders"));
  await key(named("Align"), "Enter");
  expect(document.querySelector('[role="menu"], [role="dialog"]')).toBeNull();
  expect(f.said).toEqual([]);
  await click(named("Print"));
  expect(print).toHaveBeenCalledOnce();
  await ui.render(h(SheetToolbar, { ...props, engine: null }));
  expect(named("Zoom: 100%").getAttribute("aria-disabled")).toBe("true");
});

it("puts what does not fit behind one button, by name, and everything on a phone's bar", async () => {
  const width = vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(420);
  try {
    const f = fake();
    const ui = await mount(h(SheetToolbar, { ...props, engine: f.engine }));
    const names = () => tools().map((tool) => tool.getAttribute("aria-label"));
    expect(names()).toContain("Undo");
    expect(names()).not.toContain("Bold");
    expect(names().at(-1)).toBe("More tools");
    await click(named("More tools"));
    expect(named("Bold").textContent).toBe("Bold");
    await click(named("Bold"));
    await closed();
    expect(f.said).toEqual(["focus", ["run", "bold"]]);
    await ui.render(h(SheetToolbar, { ...props, engine: f.engine, phone: true }));
    expect(names().slice(0, 4)).toEqual(["Undo", "Redo", "Bold", "Italic"]);
    expect(names()).toContain("Rotate text");
    expect(names()).not.toContain("More tools");
  } finally {
    width.mockRestore();
  }
});

it("finds shortcuts by what they do or by their keys", async () => {
  const onOpenChange = vi.fn();
  const onClosed = vi.fn();
  const ui = await mount(h(ShortcutsDialog, { open: true, onOpenChange, onClosed }));
  const found = () => [...document.querySelectorAll("dt")].map((each) => each.textContent);
  expect(found().length).toBeGreaterThan(40);
  const search = named("Search shortcuts");
  await type(search, "paste val");
  expect(found()).toEqual(["Paste values only"]);
  await type(search, "ctrl+shift+v");
  expect(found()).toEqual(["Paste values only"]);
  await type(search, "teleport");
  expect(document.querySelector('.sht-shortcuts [role="status"]')?.textContent).toBe(
    "No shortcut matches that.",
  );
  await key(search, "Escape");
  expect(onOpenChange).toHaveBeenCalledWith(false);
  await ui.render(h(ShortcutsDialog, { open: false, onOpenChange, onClosed }));
  await closed();
  expect(onClosed).toHaveBeenCalledOnce();
});

it("sets the size of the selected rows and columns, or fits them to what they hold", async () => {
  const f = fake({ rows: 3, rowHeight: 24.2 });
  const onClose = vi.fn();
  const dialog = (open: FormatDialogName | undefined, look = f.engine.look?.()) =>
    h(FormatDialog, { open, onClose, engine: f.engine, look });
  const ui = await mount(dialog("rowHeight"));
  const text = () => document.querySelector('[role="dialog"]')?.textContent ?? "";
  expect(text()).toContain("For the 3 selected rows.");
  const size = () => document.querySelector('[role="dialog"] input') as HTMLInputElement;
  const submit = () =>
    act(() => {
      size().form?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
  expect(size().value).toBe("24");
  await act(() => size().focus());
  await type(size(), "0");
  await submit();
  expect(onClose).not.toHaveBeenCalled();
  await type(size(), "40");
  await submit();
  await ui.render(dialog("columnWidth", undefined));
  expect(text()).toContain("For the selected column.");
  expect(size().value).toBe("88");
  await click(named("Fit to data"));
  await ui.render(dialog("fillColour"));
  await click(named("No fill"));
  await ui.render(dialog("textColour"));
  await click(named("Blue"));
  await ui.render(dialog("borders"));
  await click(named("No borders"));
  await key(named("No borders"), "Escape");
  expect(onClose).toHaveBeenCalledTimes(5);
  await ui.render(dialog(undefined));
  await closed();
  expect(f.said).toEqual([
    ["change", { kind: "rowHeight", pixels: 40 }],
    ["run", "fitColumns"],
    ["run", "noFillColour"],
    ["change", { kind: "textColour", colour: written("2563eb") }],
    ["change", { kind: "borders", place: "none", line: "Thin", colour: written("000000") }],
    "focus",
  ]);
});

it("takes a shortcut in the grid, not while a cell is typed in or outside it, and reads when locked", async () => {
  const f = fake();
  let editing = false;
  Object.assign(f.engine, {
    isEditing: () => editing,
    selectWhole: (part: string) => f.said.push(["select", part]),
  });
  const help = vi.fn();
  function Host({ engine, locked }: { engine: SheetEngine | null; locked: boolean }) {
    useSheetShortcuts(engine, { locked, help });
    return h("div", null, h("div", { className: "sht-univer" }), h("p", null));
  }
  const ui = await mount(h(Host, { engine: f.engine, locked: false }));
  const grid = document.querySelector(".sht-univer") as Element;
  const send = async (target: EventTarget, init: KeyboardEventInit) => {
    const event = new KeyboardEvent("keydown", {
      bubbles: true,
      cancelable: true,
      ctrlKey: true,
      ...init,
    });
    await act(() => {
      target.dispatchEvent(event);
    });
    return event.defaultPrevented;
  };
  const clear = { key: "\\" };
  expect(await send(grid, clear)).toBe(true);
  expect(await send(document.querySelector("p") as Element, clear)).toBe(false);
  expect(await send(grid, { key: "b" })).toBe(false);
  editing = true;
  expect(await send(grid, clear)).toBe(false);
  editing = false;
  await ui.render(h(Host, { engine: f.engine, locked: true }));
  // Taken from the browser all the same, and changes nothing.
  expect(await send(grid, clear)).toBe(true);
  expect(await send(grid, { key: " ", code: "Space" })).toBe(true);
  expect(f.said).toEqual([
    ["run", "clearFormatting"],
    ["select", "columns"],
  ]);
  await ui.render(h(Host, { engine: null, locked: true }));
  expect(await send(grid, clear)).toBe(false);
  expect(await send(document, { key: "/" })).toBe(true);
  expect(help).toHaveBeenCalledOnce();
});

it("says so when the browser keeps the clipboard or the full screen to itself", async () => {
  await paste({ run: async () => true } as unknown as SheetEngine, "paste");
  await paste(null, "paste");
  expect(toast.error).not.toHaveBeenCalled();
  await paste({ run: async () => false } as unknown as SheetEngine, "paste");
  await paste(
    { run: () => Promise.reject(new Error("denied")) } as unknown as SheetEngine,
    "pasteValues",
  );
  expect(toast.error.mock.calls).toEqual(
    Array(2).fill(["Your browser didn't let Sheets read what you copied. Press Ctrl+V to paste."]),
  );
  const root = document.documentElement as unknown as { requestFullscreen: unknown };
  root.requestFullscreen = vi.fn(async () => {});
  await fullScreen();
  expect(root.requestFullscreen).toHaveBeenCalledOnce();
  root.requestFullscreen = vi.fn(async () => Promise.reject(new Error("no")));
  await fullScreen();
  expect(toast.error).toHaveBeenLastCalledWith("Your browser didn't allow full screen.");
  const exit = vi.fn(async () => {});
  Object.assign(document, { exitFullscreen: exit });
  Object.defineProperty(document, "fullscreenElement", {
    configurable: true,
    value: document.body,
  });
  await fullScreen();
  expect(exit).toHaveBeenCalledOnce();
});
