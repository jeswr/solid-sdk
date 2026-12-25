// AUTHORED-BY Claude Opus 5.6
import "./drive-ui-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { gridKeyboard } from "../src/apps/sheets/lib/engine/keyboard";
import { CELL_EDITOR, nameButtons } from "../src/apps/sheets/lib/engine/names";

const grid = {
  editing: vi.fn(() => false),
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
  window.removeEventListener("keydown", engine, true);
  window.removeEventListener("focusin", bounce);
  container.remove();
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
