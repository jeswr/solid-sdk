// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.6
import "./drive-ui-dom";
import { afterEach, expect, it, vi } from "vitest";
import { FormatDialog, type FormatDialogName } from "../src/apps/sheets/components/format-panels";
import { SheetToolbar } from "../src/apps/sheets/components/sheet-toolbar";
import { ShortcutsDialog } from "../src/apps/sheets/components/shortcuts-dialog";
import { useSheetShortcuts } from "../src/apps/sheets/hooks/use-shortcuts";
import { fullScreen } from "../src/apps/sheets/lib/command-menus";
import type { SheetEngine } from "../src/apps/sheets/lib/contract";
import type { CellLook } from "../src/apps/sheets/lib/engine/bar";
import { paste } from "../src/apps/sheets/lib/shortcuts";
import { act, click, h, key, mount } from "./drive-ui-dom";

const written = (digits: string) => `#${digits}`;

const toast = vi.hoisted(() => Object.assign(vi.fn(), { error: vi.fn() }));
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
  groups: 1,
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
  filtered: false,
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
  toast.mockClear();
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

// It still said "Create a filter", unpressed, over a filter.
it("shows whether the sheet has a filter as soon as that changes", async () => {
  const f = fake();
  await mount(h(SheetToolbar, { ...props, engine: f.engine }));
  expect(named("Create a filter").getAttribute("aria-pressed")).toBe("false");
  await f.show({ filtered: true });
  expect(named("Remove filter").getAttribute("aria-pressed")).toBe("true");
  // Ctrl+Shift+L aligns left, as in Google Sheets.
  expect(named("Remove filter").getAttribute("aria-keyshortcuts")).toBeNull();
});

// It showed "left" for a number, which is drawn on the right.
it("claims no side for a cell that was given none", async () => {
  const f = fake();
  await mount(h(SheetToolbar, { ...props, engine: f.engine }));
  const picture = () => named("Align").querySelector("svg")?.innerHTML;
  const none = picture();
  const sides = new Set([none]);
  for (const align of ["left", "centre", "right"] as const) {
    await f.show({ align });
    sides.add(picture());
  }
  expect(sides.size).toBe(4);
});

// A swipe along a phone's bar opened whichever list the finger landed on.
it("opens a list by touch when the finger lifts, and by mouse when it presses", async () => {
  const f = fake();
  await mount(h(SheetToolbar, { ...props, phone: true, engine: f.engine }));
  const press = (type: string, pointerType: string) =>
    act(() => {
      const event = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0 });
      Object.defineProperty(event, "pointerType", { value: pointerType });
      named("Align").dispatchEvent(event);
    });
  const list = () => document.querySelector('[role="menu"]');
  await press("pointerdown", "touch");
  expect(list()).toBeNull();
  await press("click", "touch");
  expect(list()).not.toBeNull();
  await key(named("Left"), "Escape");
  await closed();
  await press("pointerdown", "mouse");
  expect(list()).not.toBeNull();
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
  // It gave no form and no reason.
  comment.mockClear();
  await ui.render(
    h(SheetToolbar, {
      ...props,
      engine: f.engine,
      locked: true,
      viewOnly: true,
      comment,
      commentOff: "Reconnect to comment.",
    }),
  );
  expect(named("Add comment").getAttribute("aria-disabled")).toBe("true");
  expect(named("Add comment").getAttribute("aria-description")).toBe("Reconnect to comment.");
  await click(named("Add comment"));
  expect(comment).not.toHaveBeenCalled();
  expect(toast).toHaveBeenCalledWith("Reconnect to comment.");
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

it("keeps common formatting together on a tablet with room for More", async () => {
  const width = vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(712);
  try {
    await mount(h(SheetToolbar, { ...props, engine: fake().engine, print: vi.fn() }));
    const names = tools().map((tool) => tool.getAttribute("aria-label"));
    expect(names).toContain("Number format: Automatic");
    expect(names).toContain("Font: Arial");
    expect(names).toContain("Bold");
    expect(names[names.indexOf("Bold") + 1]).toBe("Italic");
    expect(names.at(-1)).toBe("More tools");
    await click(named("More tools"));
    for (const name of ["Fewer decimal places", "More decimal places", "Show as a percentage"])
      expect(named(name)).toBeDefined();
  } finally {
    width.mockRestore();
  }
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
    // The right arrow closed the panel and went to Undo, and up and down did nothing.
    await act(() => named("Bold").focus());
    await key(named("Bold"), "ArrowRight");
    expect(document.activeElement).toBe(named("Bold"));
    await key(named("Bold"), "ArrowDown");
    expect(document.activeElement).toBe(named("Italic"));
    await key(named("Italic"), "ArrowUp");
    // Over the box for the size, where these keys change the size.
    await key(named("Bold"), "ArrowUp");
    await key(named("Bigger text"), "ArrowUp");
    expect(document.activeElement).toBe(named("Smaller text"));
    // On a button that opens a list, down goes on to the next one too.
    await act(() => named("Align").focus());
    await key(named("Align"), "ArrowDown");
    expect(document.activeElement).toBe(named("Align up or down"));
    await key(named("Align up or down"), "End");
    expect(document.activeElement).toBe(named("Functions"));
    await key(named("Functions"), "Home");
    expect(document.activeElement).not.toBe(named("Functions"));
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
  const ui = await mount(
    h(ShortcutsDialog, { open: true, onOpenChange, onClosed, viewOnly: false, comments: true }),
  );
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
  await ui.render(
    h(ShortcutsDialog, { open: false, onOpenChange, onClosed, viewOnly: false, comments: true }),
  );
  await closed();
  expect(onClosed).toHaveBeenCalledOnce();
});

it("lists printing, itself and ticking, and for a reader only what a reader can use", async () => {
  const dialog = (viewOnly: boolean, comments: boolean) =>
    h(ShortcutsDialog, { open: true, onOpenChange() {}, onClosed() {}, viewOnly, comments });
  const ui = await mount(dialog(false, true));
  const found = () => [...document.querySelectorAll("dt")].map((each) => each.textContent);
  for (const label of ["Print", "Show this list", "Tick or clear a checkbox"])
    expect(found()).toContain(label);
  await ui.render(dialog(true, true));
  for (const label of ["Copy", "Find", "Comment", "Print", "Show this list", "Zoom in", "Go right"])
    expect(found()).toContain(label);
  for (const label of ["Undo", "Paste", "Bold", "Delete values", "Edit what the cell holds"])
    expect(found()).not.toContain(label);
  await ui.render(dialog(true, false));
  expect(found()).not.toContain("Comment");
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

// Shift+Space, easily pressed while typing capitals, typed no space and selected the whole row.
it("leaves its keys to text fields, charts and open windows", async () => {
  const f = fake();
  Object.assign(f.engine, { selectWhole: (part: string) => f.said.push(["select", part]) });
  const help = vi.fn();
  function Host() {
    useSheetShortcuts(f.engine, { locked: false, help });
    return null;
  }
  await mount(h(Host));
  const place = document.createElement("div");
  place.innerHTML = `<div class="sht-univer">
    <input id="box"><textarea id="area"></textarea><select id="choice"></select>
    <span id="tab" contenteditable="true"></span>
    <div id="__editor_range" data-u-comp="editor" contenteditable="true"></div>
    <div class="sht-chart-layer"><div id="chart" tabindex="0"></div></div>
    <div id="__editor___INTERNAL_EDITOR__DOCS_NORMAL" data-u-comp="editor" contenteditable="true"></div>
    <button id="plain"></button>
  </div><div class="sht-toolbar"><input id="size"></div>`;
  document.body.append(place);
  const send = async (id: string, init: KeyboardEventInit) => {
    const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
    await act(() => {
      document.getElementById(id)?.dispatchEvent(event);
    });
    return event.defaultPrevented;
  };
  const space = { key: " ", code: "Space", shiftKey: true };
  try {
    for (const id of ["box", "area", "choice", "tab", "__editor_range", "chart", "size"]) {
      expect(await send(id, space), id).toBe(false);
      expect(await send(id, { key: "V", ctrlKey: true, shiftKey: true }), id).toBe(false);
    }
    expect(f.said).toEqual([]);
    expect(await send("__editor___INTERNAL_EDITOR__DOCS_NORMAL", space)).toBe(true);
    expect(await send("plain", space)).toBe(true);
    expect(f.said).toHaveLength(2);
    // The list of shortcuts doesn't open over another window.
    const slash = { key: "/", ctrlKey: true };
    expect(await send("box", slash)).toBe(true);
    expect(help).toHaveBeenCalledOnce();
    place.insertAdjacentHTML("beforeend", '<div role="dialog"></div>');
    expect(await send("box", slash)).toBe(true);
    expect(help).toHaveBeenCalledOnce();
  } finally {
    place.remove();
  }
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
  const refused = "Your browser didn't let Sheets read what you copied. Press Ctrl+V to paste";
  expect(toast.error.mock.calls).toEqual([
    [`${refused}.`],
    [`${refused} all of it, formatting included.`],
  ]);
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
