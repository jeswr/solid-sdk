// AUTHORED-BY Claude Opus 5.6
import "./drive-ui-dom";
import { expect, it } from "vitest";
import { nameButtons } from "../src/apps/sheets/lib/engine/names";

const ADD = '<button data-u-comp="sheet-bar-append-button"><svg></svg></button>';
const ALL = `<div aria-haspopup="menu">${ADD}</div>`;
const popover = (text: string) =>
  `<button aria-haspopup="dialog" data-slot="popover-trigger">${text}</button>`;

it("names the buttons Univer draws as bare icons, and those it draws later", async () => {
  const container = document.createElement("div");
  container.innerHTML = `${ADD}${ALL}${popover("Sum: 3")}`;
  const names = () =>
    [...container.querySelectorAll("button")].map((button) => button.getAttribute("aria-label"));
  const naming = nameButtons(container);
  // A button that already says something keeps its own words.
  expect(names()).toEqual(["Add sheet", "All sheets", null]);
  container.insertAdjacentHTML("beforeend", popover("<svg></svg>"));
  await Promise.resolve();
  expect(names()).toEqual(["Add sheet", "All sheets", null, "More tools"]);
  container.insertAdjacentHTML("beforeend", '<button aria-label="Menu"></button>');
  await Promise.resolve();
  expect(names().at(-1)).toBe("Zoom levels");
  naming.dispose();
  container.insertAdjacentHTML("beforeend", ADD);
  await Promise.resolve();
  expect(names().at(-1)).toBeNull();
});

it("names the fields, and takes away what a wrapper or a slider claims to be", async () => {
  const container = document.createElement("div");
  container.innerHTML = `
    <div type="button" aria-haspopup="menu" aria-expanded="false"
      data-u-command="sheet.command.set-range-font-family"><input value="Arial"></div>
    <div data-u-command="sheet.command.set-range-fontsize"><input value="11"></div>
    <div data-u-comp="defined-name"><input value="A1"></div>
    <div role="button" tabindex="0" aria-expanded="false">Sort</div>
    <div role="track"></div>`;
  const naming = nameButtons(container);
  expect(
    [...container.querySelectorAll("input")].map((input) => input.getAttribute("aria-label")),
  ).toEqual(["Font", "Font size", "Go to a cell or range"]);
  const wrapper = container.firstElementChild as Element;
  expect(wrapper.hasAttribute("aria-haspopup")).toBe(false);
  expect(container.querySelectorAll("[aria-expanded]")).toHaveLength(1);
  expect(container.querySelector('[role="track"]')).toBeNull();
  // The menu opens, and the engine says so on the wrapper again.
  wrapper.setAttribute("aria-expanded", "true");
  await Promise.resolve();
  expect(wrapper.hasAttribute("aria-expanded")).toBe(false);
  naming.dispose();
});

it("names the formula bar's editor, which is added to the page itself", async () => {
  const container = document.createElement("div");
  const naming = nameButtons(container);
  const bar = document.createElement("div");
  bar.id = "__editor___INTERNAL_EDITOR__DOCS_FORMULA_BAR";
  document.body.append(bar);
  await Promise.resolve();
  expect(bar.getAttribute("aria-label")).toBe("Formula bar");
  expect(bar.hasAttribute("aria-describedby")).toBe(false);
  expect(bar.tabIndex).toBe(-1);
  naming.dispose();
  bar.remove();
});

// The boxes in a filter's list had no name at all.
it("names the box of a filter's value after the words beside it", () => {
  const panel = document.createElement("div");
  document.body.append(panel);
  const box = (inside: string, beside: string) =>
    `<div><label><input type="checkbox">${inside}</label>${beside}</div>`;
  panel.innerHTML = `<div data-u-comp="sheets-filter-panel">${box("", "<div>South</div><div>(2)</div>")}${box("Select all", "")}${box("", "")}</div>`;
  nameButtons(document.createElement("div")).dispose();
  expect(
    [...panel.querySelectorAll("input")].map((input) => input.getAttribute("aria-label")),
  ).toEqual(["South", null, null]);
});
