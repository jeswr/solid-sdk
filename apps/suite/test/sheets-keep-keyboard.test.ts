// AUTHORED-BY Claude Opus 5.6
import "./drive-ui-dom";
import { afterEach, beforeEach, expect, it } from "vitest";
import { keepKeyboard } from "../src/apps/sheets/lib/engine/keep-keyboard";
import { CELL_EDITOR } from "../src/apps/sheets/lib/engine/names";

let keep: ReturnType<typeof keepKeyboard>;
const find = (selector: string) => document.querySelector(selector) as HTMLElement;
const cells = () => document.getElementById(CELL_EDITOR) as HTMLElement;
const press = (selector: string) =>
  find(selector).dispatchEvent(new Event("pointerdown", { bubbles: true }));

beforeEach(() => {
  document.body.innerHTML = `
    <div id="grid"><canvas></canvas><input id="name-box" />
      <div id="${CELL_EDITOR}" tabindex="-1"></div></div>
    <div role="menu" tabindex="-1"><button id="item" role="menuitem">New</button></div>
    <textarea></textarea><button id="bold">Bold</button>
    <div data-u-comp="filter"><input id="filter" /></div>
    <div id="__editor_bar" contenteditable="true" tabindex="-1"></div>`;
  keep = keepKeyboard(find("#grid"));
});
afterEach(() => {
  keep.dispose();
  document.body.innerHTML = "";
});

it("leaves the keyboard in an open menu and in what is being written", () => {
  for (const selector of ["#item", '[role="menu"]', "textarea"]) {
    find(selector).focus();
    cells().focus();
    expect(document.activeElement).toBe(find(selector));
  }
});

it("lets the engine take it from the page, a button, its own fields and its own lists", () => {
  cells().focus();
  expect(document.activeElement).toBe(cells());
  for (const selector of ["#bold", "#name-box", "#filter", "#__editor_bar"]) {
    find(selector).focus();
    cells().focus();
    expect(document.activeElement).toBe(cells());
  }
});

it("gives it to the cells when the grid is pressed, until something else is reached", () => {
  find("textarea").focus();
  press("canvas");
  cells().focus();
  expect(document.activeElement).toBe(cells());
  find("textarea").focus();
  cells().focus();
  expect(document.activeElement).toBe(find("textarea"));
  press("canvas");
  press("#bold");
  cells().focus();
  expect(document.activeElement).toBe(find("textarea"));
});

it("gives it to the cells when the app says so, also if that fails", () => {
  find("#item").focus();
  keep.allow(() => cells().focus());
  expect(document.activeElement).toBe(cells());
  find("#item").focus();
  expect(() =>
    keep.allow(() => {
      throw new Error("no sheet");
    }),
  ).toThrow("no sheet");
  cells().focus();
  expect(document.activeElement).toBe(find("#item"));
});

it("follows the editor when the engine draws it again, and lets go at the end", async () => {
  cells().remove();
  await new Promise((resolve) => setTimeout(resolve));
  const again = document.createElement("div");
  again.id = CELL_EDITOR;
  again.tabIndex = -1;
  find("#grid").append(again);
  await new Promise((resolve) => setTimeout(resolve));
  find("textarea").focus();
  again.focus();
  expect(document.activeElement).toBe(find("textarea"));
  keep.dispose();
  again.focus();
  expect(document.activeElement).toBe(again);
});
