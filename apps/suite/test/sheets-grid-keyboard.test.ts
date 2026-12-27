// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
import "./drive-ui-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Caret } from "../src/apps/sheets/lib/engine/caret";
import { gridKeyboard } from "../src/apps/sheets/lib/engine/keyboard";
import { BAR_EDITOR, CELL_EDITOR, nameButtons } from "../src/apps/sheets/lib/engine/names";

const grid = {
  editing: vi.fn(() => false),
  caret: vi.fn<() => Caret | undefined>(),
  say: vi.fn(),
  heading: vi.fn((axis: string) => `the ${axis}`),
  moved: vi.fn(),
  typesInCells: vi.fn(),
};
let container: HTMLElement;
let keys: { dispose(): void };
const engine = vi.fn();
/** The engine's focus listener, which gives the keyboard back to the cells. */
const bounce = vi.fn();
const find = <T extends HTMLElement>(selector: string) => document.querySelector(selector) as T;
const editor = () => document.getElementById(CELL_EDITOR) as HTMLElement;
const press = (key: string, more: KeyboardEventInit = {}, target = editor()) => {
  const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...more });
  target.dispatchEvent(event);
  return event;
};

beforeEach(() => {
  vi.clearAllMocks();
  grid.editing.mockReturnValue(false);
  container = document.createElement("div");
  container.innerHTML = `
    <button data-u-comp="button">Bold</button><button id="plain">Plain</button>
    <canvas id="univer-sheet-main-canvas_1" tabindex="1"></canvas>
    <canvas id="univer-doc-main-canvas" tabindex="1"></canvas>
    <div id="${CELL_EDITOR}" contenteditable="true" tabindex="-1"></div>`;
  document.body.append(container);
  nameButtons(container).dispose();
  keys = gridKeyboard(container, grid);
  window.addEventListener("keydown", engine, true);
  window.addEventListener("focusin", bounce);
});
afterEach(() => {
  keys.dispose();
  vi.useRealTimers();
  window.removeEventListener("keydown", engine, true);
  window.removeEventListener("focusin", bounce);
  container.remove();
});

it("follows the caret in the formula bar too, without taking the keys or speaking ordinary typing", () => {
  vi.useFakeTimers();
  const bar = document.createElement("div");
  bar.id = BAR_EDITOR;
  bar.tabIndex = -1;
  document.body.append(bar);
  try {
    bar.focus();
    press("Escape", {}, bar);
    expect(grid.say).not.toHaveBeenCalled();
    grid.editing.mockReturnValue(true);
    const set = (start: number, end = start) =>
      grid.caret.mockReturnValue({ text: "New", start, end });
    set(3);
    press("w", {}, bar);
    press("ArrowLeft", { isComposing: true }, bar);
    expect(grid.caret).not.toHaveBeenCalled();
    expect(press("ArrowLeft", {}, bar).defaultPrevented).toBe(false);
    set(2);
    vi.advanceTimersByTime(200);
    expect(grid.say).toHaveBeenCalledExactlyOnceWith("w");
    press("a", { metaKey: true }, bar);
    set(0, 3);
    vi.advanceTimersByTime(200);
    expect(grid.say).toHaveBeenLastCalledWith("New selected");
    press("x", { ctrlKey: true }, bar);
    grid.caret.mockReturnValue({ text: "", start: 0, end: 0 });
    vi.advanceTimersByTime(200);
    expect(grid.say).toHaveBeenLastCalledWith("Deleted New");
    expect(engine).toHaveBeenCalledTimes(6);
  } finally {
    bar.remove();
  }
});

it("drops pending caret speech on another key, a click, focus loss, a lost editor or disposal", () => {
  vi.useFakeTimers();
  editor().focus();
  grid.editing.mockReturnValue(true);
  const set = (at: number) => grid.caret.mockReturnValue({ text: "Hello", start: at, end: at });
  const move = () => {
    set(5);
    press("ArrowLeft");
    set(4);
  };
  move();
  press("a");
  vi.advanceTimersByTime(200);
  move();
  editor().dispatchEvent(new Event("pointerdown", { bubbles: true }));
  vi.advanceTimersByTime(200);
  move();
  find("#plain").focus();
  vi.advanceTimersByTime(200);
  editor().focus();
  move();
  grid.caret.mockReturnValue(undefined);
  vi.advanceTimersByTime(200);
  press("ArrowRight");
  vi.advanceTimersByTime(200);
  move();
  keys.dispose();
  vi.advanceTimersByTime(200);
  expect(grid.say.mock.calls.filter(([text]) => text)).toEqual([]);
});

it("puts the cells in the page's Tab order once, with a name and what to do there", () => {
  expect([...container.querySelectorAll("canvas")].map((canvas) => canvas.tabIndex)).toEqual([
    0, -1,
  ]);
  expect(editor().getAttribute("role")).toBe("textbox");
  expect(editor().getAttribute("aria-label")).toBe("Spreadsheet cells");
  expect(editor().getAttribute("aria-describedby")).toBe("sht-grid-cell sht-grid-note");
});

it("leaves Tab to the cells until Escape, and then passes one Tab to the page", () => {
  editor().focus();
  bounce.mockClear();
  press("Tab");
  expect(engine).toHaveBeenCalledTimes(1);
  press("Escape");
  expect(grid.say).toHaveBeenCalledExactlyOnceWith("Press Tab to leave the grid");
  expect(container.hasAttribute("data-leaving")).toBe(true);
  expect(container.hasAttribute("data-keyboard")).toBe(true);
  engine.mockClear();
  // Shift goes down before Tab does.
  press("Shift", { shiftKey: true });
  const tab = press("Tab", { shiftKey: true });
  expect(tab.defaultPrevented).toBe(false);
  expect(engine).toHaveBeenCalledTimes(1);
  // The browser moves on from the canvas, which the engine has not heard of.
  expect(document.activeElement).toBe(find("canvas"));
  expect(bounce).not.toHaveBeenCalled();
  expect(container.hasAttribute("data-leaving")).toBe(false);
  // Nor is the instruction left behind for someone reading the page.
  expect(grid.say).toHaveBeenLastCalledWith("");
  // Coming back to it, it has.
  find("#plain").focus();
  bounce.mockClear();
  find("canvas").focus();
  expect(bounce).toHaveBeenCalledTimes(1);
});

it("forgets Escape after another key, a press or leaving, and while a cell is edited", () => {
  const stays = () => {
    engine.mockClear();
    press("Tab");
    return engine.mock.calls.length === 1 && document.activeElement === editor();
  };
  editor().focus();
  press("Escape");
  press("ArrowDown");
  expect(stays()).toBe(true);
  press("Escape");
  document.body.dispatchEvent(new Event("pointerdown", { bubbles: true }));
  expect(stays()).toBe(true);
  press("Escape");
  find("#plain").focus();
  editor().focus();
  expect(stays()).toBe(true);
  press("Escape");
  engine.mockClear();
  press("Tab", { ctrlKey: true });
  expect(engine).toHaveBeenCalledTimes(1);
  grid.editing.mockReturnValue(true);
  grid.say.mockClear();
  press("Escape");
  press("Escape", { isComposing: true });
  expect(grid.say).not.toHaveBeenCalled();
  expect(stays()).toBe(true);
  // Nothing to leave while the engine draws another workbook.
  grid.editing.mockReturnValue(false);
  press("Escape");
  find("canvas").remove();
  expect(stays()).toBe(true);
});

it("reads a column's or row's heading, and leaves other keys and places alone", () => {
  editor().focus();
  const held = { ctrlKey: true, altKey: true, shiftKey: true };
  expect(press("C", { ...held, code: "KeyC" }).defaultPrevented).toBe(true);
  expect(
    press("®", { ...held, ctrlKey: false, metaKey: true, code: "KeyR" }).defaultPrevented,
  ).toBe(true);
  expect(grid.say.mock.calls).toEqual([["the column"], ["the row"]]);
  expect(engine).not.toHaveBeenCalled();
  expect(press("X", { ...held, code: "KeyX" }).defaultPrevented).toBe(false);
  expect(press("c", { ctrlKey: true, code: "KeyC" }).defaultPrevented).toBe(false);
  press("Escape", {}, find("#plain"));
  expect(grid.say).toHaveBeenCalledTimes(2);
});

it("shows focus that came by keyboard, and lets the engine's own buttons have it", () => {
  find("canvas").dispatchEvent(new Event("pointerdown", { bubbles: true }));
  editor().focus();
  expect(container.hasAttribute("data-keyboard")).toBe(false);
  bounce.mockClear();
  // Pressed with a mouse, a button still hands the keyboard back.
  find('[data-u-comp="button"]').focus();
  expect(bounce).toHaveBeenCalledTimes(1);
  expect(grid.typesInCells).not.toHaveBeenCalled();
  press("Tab", {}, find("#plain"));
  editor().focus();
  expect(container.hasAttribute("data-keyboard")).toBe(true);
  bounce.mockClear();
  find('[data-u-comp="button"]').focus();
  expect(bounce).not.toHaveBeenCalled();
  expect(grid.typesInCells).toHaveBeenCalledExactlyOnceWith(false);
  expect(container.hasAttribute("data-keyboard")).toBe(false);
  expect(grid.moved).toHaveBeenCalledTimes(4);
  find("#plain").focus();
  expect(bounce).toHaveBeenCalledTimes(1);
});
