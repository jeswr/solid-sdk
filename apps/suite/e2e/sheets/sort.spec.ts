// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
import { expect, type Page } from "@playwright/test";
import { accessible, chooseFrom, test, waitForEngine } from "./fixtures";

const TABLE = [
  ["What", "Who", "Amount"],
  ["Flights", "Alice", "408"],
  ["Flat", "Alice", "330"],
  ["Train", "Maya", "13.5"],
  ["Total", "", "=SUM(C2:C4)"],
];
const BEFORE = "What,Who,Amount|Flights,Alice,408|Flat,Alice,330|Train,Maya,13.5|Total,,751.5";
const SORTED = "What,Who,Amount|Train,Maya,13.5|Flat,Alice,330|Flights,Alice,408|Total,,751.5";

const rows = (page: Page) =>
  page.evaluate(() => window.__sheetsEngine?.exportCsv().trim().replaceAll("\r\n", "|"));
const canvas = (page: Page) =>
  page
    .getByTestId("univer-container")
    .locator('canvas[data-u-comp="render-canvas"][id^="univer-sheet-main-canvas"]')
    .first();
async function select(page: Page, cell: string) {
  await page.evaluate((address) => {
    const engine = window.__sheetsEngine;
    const sheetId = engine?.activeSheet().id;
    if (sheetId) engine?.selectCell?.({ sheetId, cell: address, deleted: false });
  }, cell);
}
async function costs(page: Page) {
  await page.goto("/sheets/new");
  await waitForEngine(page);
  await canvas(page).click({ position: { x: 80, y: 32 } });
  for (const [index, row] of TABLE.entries()) {
    await select(page, `A${index + 1}`);
    for (const value of row) {
      await page.keyboard.type(value);
      await page.keyboard.press("Tab");
    }
  }
  // The total is worked out again a few times before the save.
  await expect(page.getByText("Saved to your pod", { exact: true })).toBeVisible();
  await expect.poll(() => rows(page)).toBe(BEFORE);
}
/** Select C2:C4 from the keyboard. */
async function amounts(page: Page) {
  await select(page, "C2");
  await page.evaluate(() => window.__sheetsEngine?.focus?.());
  await page.keyboard.press("Shift+ArrowDown");
  await page.keyboard.press("Shift+ArrowDown");
  await expect
    .poll(() => page.evaluate(() => window.__sheetsEngine?.selection?.().range))
    .toBe("C2:C4");
}

// Sorting one selected column used to move its amounts away from what they were for.
test("sorts the whole table around a selected column, and Ctrl+Z puts it back", async ({
  page,
}, info) => {
  await costs(page);
  await amounts(page);
  await chooseFrom(page, "Data", "Sort range");
  const dialog = page.getByRole("dialog", { name: "Sort range" });
  await expect(dialog.getByRole("radio", { name: "Sort the whole table (A1:C5)" })).toBeChecked();
  await expect(dialog.getByLabel("Sort by")).toHaveValue("2");
  await expect(dialog).toContainText("The last row adds up the rows above it, so it stays");
  // The tick sits beside its words.
  const tick = dialog.getByRole("checkbox", { name: "Data has a header row" });
  const [box, label] = await Promise.all([
    tick.boundingBox(),
    dialog.locator("label").filter({ hasText: "Data has a header row" }).boundingBox(),
  ]);
  if (!box || !label) throw new Error("The header tick is not on the page");
  expect(Math.abs(box.y + box.height / 2 - (label.y + label.height / 2))).toBeLessThan(3);
  expect(label.height).toBeLessThan(40);
  await accessible(page, info, "sort-range");
  await dialog.getByRole("button", { name: "Sort", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect.poll(() => rows(page)).toBe(SORTED);
  // The keyboard is back on the cells.
  await page.keyboard.press("Control+z");
  await expect.poll(() => rows(page)).toBe(BEFORE);
  await chooseFrom(page, "Edit", "Redo");
  await expect.poll(() => rows(page)).toBe(SORTED);
  await chooseFrom(page, "Edit", "Undo");
  await expect.poll(() => rows(page)).toBe(BEFORE);
});

test("sorts only the selected cells when asked, after saying what that does", async ({ page }) => {
  await costs(page);
  await amounts(page);
  await chooseFrom(page, "Data", "Sort range");
  const dialog = page.getByRole("dialog", { name: "Sort range" });
  await expect(dialog).not.toContainText("won't move");
  await dialog.getByRole("radio", { name: "Only these cells (C2:C4)" }).check();
  await expect(dialog).toContainText("The cells beside these won't move");
  await dialog.getByRole("button", { name: "Sort", exact: true }).click();
  await expect
    .poll(() => rows(page))
    .toBe("What,Who,Amount|Flights,Alice,13.5|Flat,Alice,330|Train,Maya,408|Total,,751.5");
  await page.keyboard.press("Control+z");
  await expect.poll(() => rows(page)).toBe(BEFORE);
});

test("the quick sort in the cells' own menu asks in the same dialog", async ({ page }) => {
  await costs(page);
  await select(page, "B2");
  await canvas(page).click({ position: { x: 150, y: 60 }, button: "right" });
  await page.getByText("Sort", { exact: true }).last().hover();
  // On a phone the engine opens this list past the edge of the screen.
  await page.getByText("Z to A…", { exact: true }).dispatchEvent("click");
  const dialog = page.getByRole("dialog", { name: "Sort range" });
  await expect(dialog).toContainText("Puts the rows of A1:C5 in order.");
  await expect(dialog.getByLabel("Order")).toHaveValue("desc");
  expect(await rows(page)).toBe(BEFORE);
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  expect(await rows(page)).toBe(BEFORE);
});

test("sorts by several columns, and Ctrl+Z puts them all back at once", async ({ page }, info) => {
  await costs(page);
  await select(page, "A2");
  await chooseFrom(page, "Data", "Sort range");
  const dialog = page.getByRole("dialog", { name: "Sort range" });
  await dialog.getByLabel("Sort by", { exact: true }).selectOption({ label: "Who (column B)" });
  await dialog.getByRole("button", { name: "Add another column" }).click();
  const second = dialog.getByRole("combobox", { name: "Column 2 to sort by" });
  await expect(second).toBeFocused();
  await second.selectOption({ label: "Amount (column C)" });
  await accessible(page, info, "sort-several-columns");
  // Nothing runs past the edge of the dialog.
  const [edge, order] = await Promise.all([
    dialog.boundingBox(),
    dialog.getByRole("combobox", { name: "Direction for column 2" }).boundingBox(),
  ]);
  if (!edge || !order) throw new Error("The second column is not on the page");
  expect(order.x + order.width).toBeLessThanOrEqual(edge.x + edge.width);
  await dialog.getByRole("button", { name: "Sort", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect
    .poll(() => rows(page))
    .toBe("What,Who,Amount|Flat,Alice,330|Flights,Alice,408|Train,Maya,13.5|Total,,751.5");
  await page.keyboard.press("Control+z");
  await expect.poll(() => rows(page)).toBe(BEFORE);
  await chooseFrom(page, "Data", "Sort range");
  await dialog.getByRole("button", { name: "Add another column" }).click();
  await dialog.getByRole("button", { name: "Remove column 2" }).click();
  await expect(second).toHaveCount(0);
  await expect(dialog.getByRole("button", { name: "Add another column" })).toBeFocused();
});

test("a named filter view changes just one grid and reopens on this device", async ({
  page,
  context,
}, info) => {
  await costs(page);
  await select(page, "A1");
  const other = await context.newPage();
  await other.goto(page.url());
  await waitForEngine(other);
  const hiddenRows = (page: Page) =>
    page.evaluate(() => {
      const ends = window.__sheetsEngine?.view?.().layout()?.rows;
      if (!ends) return [];
      return [1, 2, 3, 4].filter((row) => ends[row] === ends[row - 1]);
    });
  await page.bringToFront();
  await chooseFrom(page, "Data", "Filter views…");
  const dialog = page.getByRole("dialog", { name: "Filter views" });
  await expect(dialog.getByLabel("Range", { exact: true })).toHaveValue("A1:C5");
  await dialog.getByLabel("Column 1", { exact: true }).selectOption("0");
  await dialog.getByLabel("Condition 1", { exact: true }).selectOption("contains");
  await dialog.getByLabel("Value 1", { exact: true }).fill("Fl");
  await dialog.getByRole("button", { name: "Add condition" }).click();
  await expect(dialog.getByLabel("Column 2", { exact: true })).toBeFocused();
  await dialog.getByLabel("Column 2", { exact: true }).selectOption("2");
  await dialog.getByLabel("Condition 2", { exact: true }).selectOption("greater");
  await dialog.getByLabel("Value 2", { exact: true }).fill("400");
  await expect(dialog.getByRole("status")).toHaveText("1 of 4 rows match");
  await dialog.getByLabel("Save as a new view on this device").check();
  await dialog.getByLabel("View name").fill("Travel over 400");
  await accessible(page, info, "filter-views");
  await dialog.getByRole("button", { name: "Save and apply" }).click();
  await expect(dialog).toHaveCount(0);
  await expect.poll(() => hiddenRows(page)).toEqual([2, 3, 4]);
  await expect(page.locator(".sht-view-bar")).toContainText("Travel over 400");
  await expect(other.locator(".sht-view-bar")).toHaveCount(0);
  expect(await hiddenRows(other)).toEqual([]);
  expect(await rows(page)).toBe(BEFORE);
  expect(await rows(other)).toBe(BEFORE);
  expect(
    await page.evaluate(() => JSON.stringify(window.__sheetsEngine?.snapshot())),
  ).not.toContain("Travel over 400");
  await accessible(page, info, "filter-view-active");
  await page.getByRole("button", { name: "Close filter view" }).click();
  await expect.poll(() => hiddenRows(page)).toEqual([]);
  await other.close();
  await page.reload();
  await waitForEngine(page);
  await chooseFrom(page, "Data", "Filter views…");
  await dialog.getByLabel("Saved views").selectOption({ label: "Travel over 400" });
  await dialog.getByRole("button", { name: "Apply", exact: true }).click();
  await expect.poll(() => hiddenRows(page)).toEqual([2, 3, 4]);
  await page.getByRole("button", { name: "Edit view", exact: true }).click();
  await expect(dialog.getByLabel("Value 2", { exact: true })).toHaveValue("400");
  await dialog.getByLabel("Saved views").selectOption({ label: "Travel over 400" });
  await dialog.getByRole("button", { name: "Delete saved view" }).click();
  const confirmation = dialog.locator(".sht-view-confirm");
  await expect(confirmation.getByRole("button")).toHaveCount(2);
  const tops = await confirmation
    .getByRole("button")
    .evaluateAll((buttons) =>
      buttons.map((button) => Math.round(button.getBoundingClientRect().top)),
    );
  expect(tops[0]).toBe(tops[1]);
  await accessible(page, info, "filter-view-delete");
  await dialog.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(dialog.getByLabel("Range", { exact: true })).toBeFocused();
  await expect(dialog.getByLabel("Saved views")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Close filter view" }).click();
  await expect.poll(() => hiddenRows(page)).toEqual([]);
  expect(await rows(page)).toBe(BEFORE);
});
