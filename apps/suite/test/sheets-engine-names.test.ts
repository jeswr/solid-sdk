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
