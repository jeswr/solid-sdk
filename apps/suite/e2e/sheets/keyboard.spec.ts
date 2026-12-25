// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page } from "@playwright/test";
import { decodeRef } from "../../src/lib/refs";
import { chooseFrom, test, waitForEngine } from "./fixtures";

/**
 * The cells are drawn on a canvas. A screen reader heard nothing about any of them, and Tab, which
 * moves between cells, had no way out of the grid.
 */
const cells = (page: Page) => page.getByRole("textbox", { name: "Spreadsheet cells" });
const spoken = (page: Page) =>
  page.getByRole("region", { name: "Spreadsheet grid" }).locator('[aria-live="assertive"]').first();
/** The live region repeats a text with a no-break space after it, which this ignores. */
const hears = (page: Page, text: string) => expect(spoken(page)).toHaveText(text);
const press = (page: Page, key: string) => page.keyboard.press(key);

/** Go to a cell with the name box, by keyboard only. */
async function goTo(page: Page, range: string) {
  const name = page.getByRole("textbox", { name: "Go to a cell or range" });
  await name.focus();
  await name.fill(range);
  await name.press("Enter");
}
async function opened(page: Page) {
  await page.goto("/sheets/new");
  await waitForEngine(page);
  await expect(cells(page)).toBeFocused();
}
async function fill(page: Page, rows: string[][]) {
  for (const row of rows) {
    for (const cell of row) {
      await page.keyboard.type(cell);
      await press(page, "Tab");
    }
    await press(page, "Enter");
  }
}

test("says each cell, range, edit, undo and sheet as they change", async ({ page }) => {
  await opened(page);
  await expect(cells(page)).toHaveAccessibleDescription(/^blank, A1\. Use the arrow keys/);
  await page.keyboard.type("Price");
  // The screen reader reads out what is typed; the grid stays quiet.
  await expect(spoken(page)).toHaveText("");
  await press(page, "Enter");
  await hears(page, "blank, A2");
  await page.keyboard.type("1200");
  await press(page, "Tab");
  await hears(page, "blank, B2");
  await press(page, "Enter");
  await hears(page, "blank, A3");
  await page.keyboard.type("=A2*2");
  await press(page, "Enter");
  await hears(page, "blank, A4");
  await press(page, "ArrowUp");
  await hears(page, "2400, A3, has formula");
  await press(page, "Control+ArrowUp");
  await hears(page, "Price, A1");
  await press(page, "ArrowDown");
  await press(page, "Shift+ArrowDown");
  await hears(page, "A2 to A3 selected, 2 cells, sum 3,600");
  await press(page, "Shift+ArrowUp");
  await hears(page, "1200, A2");

  // The format is what is shown, and so what is said.
  await chooseFrom(page, "Format", "Number");
  await hears(page, "1,200.00");
  await press(page, "Control+z");
  await hears(page, "1200");
  await press(page, "Delete");
  await hears(page, "blank");
  await press(page, "Control+z");
  await hears(page, "1200");

  await press(page, "ArrowDown");
  await hears(page, "2400, A3, has formula");
  await press(page, "F2");
  await hears(page, "Editing =A2*2");
  await press(page, "Escape");
  await hears(page, "2400, A3, has formula");
  await press(page, "Control+Alt+Shift+c");
  await hears(page, "Price, A1");

  await goTo(page, "C5:D9");
  await hears(page, "C5 to D9 selected, 10 cells");
  await goTo(page, "B4");
  await hears(page, "blank, B4");

  await page.getByRole("button", { name: "Add sheet", exact: true }).click();
  await hears(page, "Sheet2. blank, A1");
  await page.getByRole("tab", { name: "Sheet1" }).click();
  await hears(page, "Sheet1. blank, B4");
});

test("says what the caret passed, selected or deleted, and the reference picked with an arrow", async ({
  page,
}) => {
  const errors: Error[] = [];
  page.on("pageerror", (error) => errors.push(error));
  await opened(page);
  await page.keyboard.type("New date");
  await press(page, "Enter");
  await hears(page, "blank, A2");
  await press(page, "ArrowUp");
  await hears(page, "New date, A1");
  await press(page, "F2");
  await hears(page, "Editing New date");
  await press(page, "ArrowLeft");
  await hears(page, "e");
  await press(page, "Shift+ArrowLeft");
  await hears(page, "t selected");
  await press(page, "Backspace");
  await hears(page, "Deleted t");
  expect(errors).toEqual([]);
  await press(page, "Escape");
  await hears(page, "New date, A1");
  await page.keyboard.type("=");
  await press(page, "ArrowRight");
  await hears(page, "B1");
  await press(page, "ArrowDown");
  await hears(page, "B2");
  await press(page, "Escape");
  await hears(page, "New date, A1");
});

test("a held arrow key says only where it stops, and a repeated text is said again", async ({
  page,
}) => {
  await opened(page);
  await page.evaluate(() => {
    const region = document.querySelector('.sht-grid-region [aria-live="assertive"]') as Element;
    const heard: string[] = [];
    Object.assign(window, { heard });
    new MutationObserver(() => heard.push(region.textContent ?? "")).observe(region, {
      childList: true,
      characterData: true,
      subtree: true,
    });
  });
  const heard = () => page.evaluate(() => (window as unknown as { heard: string[] }).heard);
  await page.keyboard.down("ArrowDown");
  for (let step = 0; step < 12; step++) await page.keyboard.down("ArrowDown");
  await page.keyboard.up("ArrowDown");
  await hears(page, "blank, A14");
  expect((await heard()).length).toBeLessThan(6);
  await press(page, "Escape");
  await press(page, "Escape");
  await expect
    .poll(async () => (await heard()).slice(-2))
    .toEqual(["Press Tab to leave the grid", "Press Tab to leave the grid\u00a0"]);
});

test("Escape and Tab leave the grid both ways, through its charts, and come back", async ({
  page,
}) => {
  await opened(page);
  await fill(page, [
    ["Month", "Rent"],
    ["Jan", "800"],
    ["Feb", "805"],
  ]);
  await goTo(page, "A1:B3");
  await chooseFrom(page, "Insert", "Chart");
  await page.getByLabel("Chart title", { exact: true }).fill("Rent");
  await page
    .getByRole("region", { name: "Charts", exact: true })
    .getByRole("button", { name: "Insert", exact: true })
    .click();
  const chart = page.getByRole("group", { name: "Chart: Rent" });
  await expect(chart).toBeFocused();
  await press(page, "Escape");
  await expect(cells(page)).toBeFocused();
  await goTo(page, "A1");
  await expect(cells(page)).toBeFocused();

  // Tab alone is still for the cells.
  await press(page, "Tab");
  await hears(page, "Rent, B1");
  await press(page, "Shift+Tab");
  await hears(page, "Month, A1");
  await press(page, "Escape");
  await hears(page, "Press Tab to leave the grid");
  await press(page, "Tab");
  await expect(chart).toBeFocused();
  await press(page, "Shift+Tab");
  await expect(cells(page)).toBeFocused();
  // Reached by keyboard, the grid shows it.
  await expect
    .poll(() =>
      page
        .locator('canvas[id^="univer-sheet-main-canvas"]')
        .evaluate((canvas) => getComputedStyle(canvas).outlineWidth),
    )
    .toBe("2px");

  // Past the chart and its menu, to the sheets and the rest of the page.
  await press(page, "Escape");
  await press(page, "Tab");
  await press(page, "Tab");
  await expect(page.getByRole("button", { name: "Options for Rent" })).toBeFocused();
  const stops: string[] = [];
  for (let step = 0; step < 6; step++) {
    await press(page, "Tab");
    await expect(cells(page)).not.toBeFocused();
    stops.push(
      await page.evaluate(
        () => document.activeElement?.ariaLabel || document.activeElement?.textContent || "",
      ),
    );
  }
  expect(stops.join()).toContain("Sheet1");
  expect(stops.join()).toContain("Add sheet");

  // Backwards out of the grid is the bar above it.
  await cells(page).focus();
  await press(page, "Escape");
  await press(page, "Shift+Tab");
  await expect(page.getByRole("textbox", { name: "Go to a cell or range" })).toBeFocused();
  await press(page, "Tab");
  await expect(cells(page)).toBeFocused();
  await press(page, "ArrowRight");
  await hears(page, "Rent, B1");
});

test("the engine's own buttons keep the keyboard and work with it", async ({ page }) => {
  await opened(page);
  const add = page.getByRole("button", { name: "Add sheet", exact: true });
  await press(page, "Escape");
  await press(page, "Tab");
  for (
    let step = 0;
    step < 8 && !(await add.evaluate((el) => el === document.activeElement));
    step++
  )
    await press(page, "Tab");
  await expect(add).toBeFocused();
  await expect(spoken(page)).toHaveText("");
  await press(page, "Enter");
  await expect(page.getByRole("tab", { name: "Sheet2" })).toBeVisible();
  await hears(page, "Sheet2. blank, A1");
  await page.getByRole("tab", { name: "Sheet1" }).focus();
  await press(page, "Enter");
  await hears(page, "Sheet1. blank, A1");
  // Onwards, Tab never stops on something that can't be seen, such as a closed menu.
  for (let step = 0; step < 14; step++) {
    await press(page, "Tab");
    const place = await page.evaluate(() => document.activeElement?.getBoundingClientRect().left);
    expect(place).toBeGreaterThan(-1000);
  }
});

test("a view-only spreadsheet is read out too, and says so", async ({ page }) => {
  await opened(page);
  await page.keyboard.type("42");
  await press(page, "Enter");
  await expect(page.getByText("Saved to your pod", { exact: true })).toBeVisible();
  const container = decodeRef(new URL(page.url()).pathname.split("/").at(-1) as string);
  await page.evaluate((url) => sessionStorage.setItem("sheets-read-only", url), container);
  await page.reload();
  await waitForEngine(page, false);
  await expect(cells(page)).toBeFocused();
  await expect(cells(page)).toHaveAccessibleDescription(
    /You can read this spreadsheet but not change it/,
  );
  await press(page, "ArrowDown");
  await hears(page, "blank, A2");
  await press(page, "ArrowUp");
  await hears(page, "42, A1");
  await press(page, "Escape");
  await press(page, "Tab");
  await expect(cells(page)).not.toBeFocused();
});

test("the engine's controls have names and roles, and the keys are in the shortcut help", async ({
  page,
}) => {
  await opened(page);
  const { violations } = await new AxeBuilder({ page })
    .include('[data-testid="univer-container"]')
    .withRules(["aria-allowed-attr", "aria-roles", "label", "tabindex", "aria-input-field-name"])
    .analyze();
  expect(violations).toEqual([]);
  await page.getByRole("link", { name: "Back to spreadsheets" }).focus();
  await press(page, "?");
  await expect(page.getByRole("dialog", { name: "Keyboard shortcuts" })).toContainText(
    "Leave the grid",
  );
});
