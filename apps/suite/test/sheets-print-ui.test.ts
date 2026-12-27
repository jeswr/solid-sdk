// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
import { createRef } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { SheetEngine, Snapshot } from "../src/apps/sheets/lib/contract";
import type { ShownSheet } from "../src/apps/sheets/lib/print/source";
import { act, click, h, mount } from "./drive-ui-dom";

const print = vi.fn();
beforeEach(() => {
  vi.stubGlobal("print", print);
  window.print = print;
  // Text sizes are guessed: there is no drawing here.
  window.HTMLCanvasElement.prototype.getContext = () => null;
  // The preview draws only what its window has room for.
  vi.spyOn(window.HTMLElement.prototype, "clientWidth", "get").mockReturnValue(900);
  vi.spyOn(window.HTMLElement.prototype, "clientHeight", "get").mockReturnValue(700);
});
afterEach(() => {
  vi.resetModules();
  vi.unstubAllEnvs();
  vi.useRealTimers();
  print.mockClear();
});

/** One column of numbers, `rows` long. */
function fixture(rows: number) {
  const state = { rows, selected: "A1", broken: false };
  const listeners = new Set<() => void>();
  const shown = (id: string): ShownSheet => {
    if (state.broken) throw new Error("Not now");
    return {
      id,
      name: id,
      rows: Array.from({ length: Math.max(1, state.rows) }, (_, index) => (index + 1) * 20),
      columns: [100, 200],
      gridlines: true,
      merges: [],
      ...(state.rows && { used: { row: state.rows - 1, column: 0 } }),
      lastText: new Map(),
      cell: (row, column) =>
        column === 0 && row < state.rows ? { data: { v: row + 1, t: 2 }, style: {} } : undefined,
    };
  };
  const engine = {
    snapshot: () =>
      ({ sheetOrder: ["Costs", "Notes"], sheets: { Costs: {}, Notes: {} } }) as unknown as Snapshot,
    shown: vi.fn(shown),
    activeSheet: () => ({ id: "Costs", name: "Costs" }),
    selection: () => ({ sheetId: "Costs", range: state.selected }),
    onChange: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    commitEdit: vi.fn(() => false),
    focus: vi.fn(),
  } as unknown as SheetEngine & { commitEdit: ReturnType<typeof vi.fn> };
  return {
    engine,
    state,
    change: () =>
      act(() => {
        for (const listener of listeners) listener();
      }),
  };
}
const settle = (ms = 20) => act(() => new Promise<void>((resolve) => setTimeout(resolve, ms)));
const named = (name: string) =>
  [...document.querySelectorAll("button")].find((button) => button.textContent === name) as
    | HTMLButtonElement
    | undefined;
const status = () => document.querySelector('.sht-print-bar [role="status"]')?.textContent;
const labelled = <T extends Element>(name: string) => {
  const label = [...document.querySelectorAll("label")].find(
    (each) => each.textContent?.trim() === name,
  ) as HTMLLabelElement;
  return (label.htmlFor ? document.getElementById(label.htmlFor) : label.control) as unknown as T;
};
async function choose(name: string, value: string) {
  const select = labelled<HTMLSelectElement>(name);
  await act(() => {
    select.value = value;
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
}
async function type(name: string, value: string) {
  const input = labelled<HTMLInputElement>(name);
  await act(() => {
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set?.call(
      input,
      value,
    );
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const keys = (key: string, more: KeyboardEventInit = {}) => {
  const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...more });
  return act(() => {
    document.body.dispatchEvent(event);
  }).then(() => event.defaultPrevented);
};

async function workbook(rows: number) {
  const { PrintWorkbook } = await import("../src/apps/sheets/components/print-workbook");
  const actions = createRef<import("../src/apps/sheets/components/print-workbook").PrintActions>();
  const book = fixture(rows);
  const view = await mount(h(PrintWorkbook, { engine: book.engine, title: "Budget", actions }));
  const open = async () => {
    await act(() => actions.current?.open());
    await settle();
  };
  return { ...book, view, open };
}

it("opens with Ctrl+P, takes in what is being typed, and prints every page", async () => {
  const { engine } = await workbook(100);
  expect(await keys("p")).toBe(false);
  expect(await keys("p", { ctrlKey: true, shiftKey: true })).toBe(false);
  expect(await keys("P", { ctrlKey: true })).toBe(true);
  await settle();
  expect(engine.commitEdit).toHaveBeenCalledTimes(1);
  expect(status()).toBe("3 pages");
  // Again, with the window open already: neither a second window nor the browser's own.
  expect(await keys("p", { metaKey: true })).toBe(true);
  expect(document.querySelectorAll('[role="dialog"]')).toHaveLength(1);

  await click(named("Print") as Element);
  await settle(60);
  expect(print).toHaveBeenCalledTimes(1);
  expect(document.querySelectorAll(".sht-print > .sht-paper")).toHaveLength(3);
  // The same pages again need no new ones.
  await click(named("Print") as Element);
  expect(print).toHaveBeenCalledTimes(2);
  await click(named("Cancel") as Element);
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(document.querySelector(".sht-print")).toBeNull();
  expect(engine.focus).toHaveBeenCalled();
});

it("keeps the choices for the next time, but not cells that were selected then", async () => {
  const { open, state } = await workbook(100);
  await open();
  expect(labelled<HTMLSelectElement>("What to print").textContent).not.toContain("Selected");
  await click(named("Cancel") as Element);
  state.selected = "A1:A10";
  await open();
  await choose("What to print", "selection");
  expect(status()).toBe("1 page");
  await choose("Margins", "wide");
  await click(named("Cancel") as Element);
  state.selected = "B1";
  await open();
  expect(labelled<HTMLSelectElement>("What to print").value).toBe("sheet");
  expect(labelled<HTMLSelectElement>("Margins").value).toBe("wide");
  await choose("What to print", "workbook");
  await click(named("Cancel") as Element);
  await open();
  expect(labelled<HTMLSelectElement>("What to print").value).toBe("workbook");
});

it("checks the margins after a turn and remembers the last printable sizes", async () => {
  const { open } = await workbook(5);
  await open();
  await choose("Margins", "custom");
  await type("Left (mm)", "7,5");
  await type("Top (mm)", "200");
  expect(status()).toBe("1 page");
  await click(labelled<HTMLInputElement>("Landscape"));
  expect(named("Print")?.disabled).toBe(true);
  expect(document.querySelector('[role="alert"]')?.textContent).toContain("top and bottom");
  await type("Top (mm)", "");
  expect(labelled<HTMLInputElement>("Top (mm)").getAttribute("aria-invalid")).toBe("true");
  expect(document.querySelector('[role="alert"]')?.textContent).toContain("millimetres");
  await type("Top (mm)", "12");
  expect(named("Print")?.disabled).toBe(false);
  await type("Left (mm)", "290");
  expect(document.querySelector('[role="alert"]')?.textContent).toContain("left and right");
  await click(named("Cancel") as Element);
  await open();
  expect(labelled<HTMLInputElement>("Top (mm)").value).toBe("12");
  expect(labelled<HTMLInputElement>("Left (mm)").value).toBe("7,5");
  expect(named("Print")?.disabled).toBe(false);
});

it("identifies both dimensions when the margins leave too little space", async () => {
  const { open } = await workbook(5);
  await open();
  await choose("Margins", "custom");
  await type("Left (mm)", "310");
  await type("Bottom (mm)", "310");
  for (const side of ["Left", "Right", "Top", "Bottom"])
    expect(labelled<HTMLInputElement>(`${side} (mm)`).getAttribute("aria-invalid")).toBe("true");
  expect(named("Print")?.disabled).toBe(true);
  await type("Left (mm)", "10");
  expect(labelled<HTMLInputElement>("Right (mm)").getAttribute("aria-invalid")).toBe("false");
  expect(labelled<HTMLInputElement>("Top (mm)").getAttribute("aria-invalid")).toBe("true");
});

it("says which percentages it takes, and keeps to the last good one", async () => {
  const { open } = await workbook(100);
  await open();
  await choose("Scale", "custom");
  await type("Percentage of normal size", "50");
  expect(status()).toBe("2 pages");
  await type("Percentage of normal size", "5");
  expect(document.querySelector('[role="alert"]')?.textContent).toBe(
    "Enter a number from 10 to 400.",
  );
  expect(named("Print")?.disabled).toBe(true);
  expect(status()).toBe("2 pages");
});

it("follows changes that arrive while it is open", async () => {
  const { open, state, change } = await workbook(10);
  await open();
  expect(status()).toBe("1 page");
  state.rows = 100;
  await change();
  await change();
  await settle(450);
  expect(status()).toBe("3 pages");
});

it("has nothing to print of an empty sheet", async () => {
  const { open } = await workbook(0);
  await open();
  expect(status()).toBe("Nothing to print");
  expect(named("Print")?.disabled).toBe(true);
  expect(document.body.textContent).toContain("There is nothing on this sheet to print yet.");
});

it("warns about a long print, which can be stopped, and refuses an endless one", async () => {
  const { open, state, change } = await workbook(6000);
  await open();
  expect(status()).toBe("134 pages");
  expect(document.body.textContent).toContain("This is a long print");
  // Only the pages in sight are made.
  expect(document.querySelectorAll(".sht-print-sheet").length).toBeLessThan(5);
  // Stopped after the first few pages, which nothing else can tell the time of.
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  await click(named("Print") as Element);
  expect(status()).toBe("Preparing page 5 of 134…");
  await click(named("Stop") as Element);
  vi.useRealTimers();
  await settle(60);
  expect(print).not.toHaveBeenCalled();
  expect(status()).toBe("134 pages");
  state.rows = 80_000;
  await change();
  await settle(700);
  expect(document.body.textContent).toContain("more than can be printed at once");
  expect(named("Print")?.disabled).toBe(true);
});

it("says so when the sheet can't be read", async () => {
  const { open, state } = await workbook(10);
  state.broken = true;
  await open();
  await settle();
  expect(document.querySelector('[role="alert"]')?.textContent).toContain("Couldn't prepare");
  expect(named("Print")?.disabled).toBe(true);
});

it("gives the browser's own Print the sheet's first pages, and says when there are more", async () => {
  const { view } = await workbook(6000);
  await act(() => {
    window.dispatchEvent(new Event("beforeprint"));
  });
  expect(document.querySelectorAll(".sht-print > .sht-paper")).toHaveLength(26);
  expect(document.querySelector(".sht-print-cut")?.textContent).toContain("first 25 of 134 pages");
  await act(() => {
    window.dispatchEvent(new Event("afterprint"));
  });
  expect(document.querySelector(".sht-print")).toBeNull();
  await view.unmount();
  window.dispatchEvent(new Event("beforeprint"));
  expect(document.querySelector(".sht-print")).toBeNull();
});

it("shows the preview in the phone app, and says where to print", async () => {
  vi.stubEnv("NEXT_PUBLIC_SUITE_TARGET", "native");
  const { open } = await workbook(10);
  await open();
  expect(status()).toBe("1 page");
  expect(named("Print")?.disabled).toBe(true);
  expect(document.body.textContent).toContain("Open this spreadsheet in your browser");
});
