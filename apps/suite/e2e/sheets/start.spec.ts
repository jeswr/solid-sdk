// AUTHORED-BY Claude Opus 5.6
// Starting a spreadsheet from the list, and what the list does with one without opening it.
import { readFile } from "node:fs/promises";
import { expect, type Page } from "@playwright/test";
import { strFromU8, unzipSync } from "fflate";
import { accessible, chooseFrom, fileMenu, test, waitForEngine } from "./fixtures";

const csv = (page: Page) => page.evaluate(() => window.__sheetsEngine?.exportCsv() ?? "");
const start = (page: Page) => page.getByRole("region", { name: "Start a new spreadsheet" });

test("offers ready-made spreadsheets to somebody who has none, and opens one that works", async ({
  page,
}, info) => {
  await page.goto("/sheets");
  await expect(page.getByRole("heading", { name: "No spreadsheets yet" })).toBeVisible();
  await expect(start(page).getByRole("link", { name: "Blank spreadsheet" })).toBeVisible();
  // Its picture was once as small as the plus in it.
  const blank = await start(page).locator("[data-blank]").boundingBox();
  expect(blank?.height).toBeGreaterThan(70);
  await accessible(page, info, "first-visit");
  for (const [name, text, total] of [
    ["Monthly budget", "Left over,,825,886,61", undefined],
    ["To-do list", "1 of 4 done", undefined],
    ["Weekly schedule", "Time,", undefined],
    ["Project tracker", "1 of 4 done", undefined],
    ["Invoice", ",,Total,576", ",,Total,1116"],
  ] as const) {
    await start(page).getByRole("button", { name, exact: true }).click();
    await waitForEngine(page);
    await expect(page.getByRole("heading", { name, exact: true })).toBeAttached();
    expect(await csv(page)).toContain(text);
    if (total && !info.project.name.startsWith("375")) {
      // The totals are formulas: 18 hours instead of 8.
      const box = page.locator('[data-u-comp="defined-name"] input');
      await box.click();
      await box.fill("B12");
      await box.press("Enter");
      await page.keyboard.type("18");
      await page.keyboard.press("Enter");
      await expect.poll(() => csv(page)).toContain(total);
      await expect(page.getByText(/^Saved/).first()).toBeVisible();
      await page.reload();
      await waitForEngine(page);
      await expect.poll(() => csv(page)).toContain(total);
    }
    await page.getByRole("link", { name: "Back to spreadsheets", exact: true }).click();
  }
  await expect(page.getByRole("link", { name: /^Invoice/ })).toBeVisible();
});

test("has the same ready-made spreadsheets under File", async ({ page }) => {
  await page.goto("/sheets/new");
  await waitForEngine(page);
  await fileMenu(page, "From template…");
  const gallery = page.getByRole("dialog", { name: "New from template" });
  await gallery.getByRole("button", { name: "Use Project tracker", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Project tracker", exact: true })).toBeAttached();
  await waitForEngine(page);
  expect(await csv(page)).toContain("Agree what to do");
});

test("copies and downloads from the list without opening anything", async ({ page }, info) => {
  await page.goto("/sheets");
  await start(page).getByRole("button", { name: "Invoice", exact: true }).click();
  await waitForEngine(page);
  await page.getByRole("link", { name: "Back to spreadsheets", exact: true }).click();
  const actions = page.getByRole("button", { name: "Actions for Invoice", exact: true });
  await actions.click();
  await accessible(page, info, "row-menu");
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("menuitem", { name: "Download as Excel (.xlsx)", exact: true }).click(),
  ]);
  expect(download.suggestedFilename()).toBe("Invoice.xlsx");
  const files = unzipSync(await readFile(await download.path()));
  expect(strFromU8(files["xl/worksheets/sheet1.xml"] as Uint8Array)).toContain("D27+D28");
  await actions.click();
  await page.getByRole("menuitem", { name: "Make a copy", exact: true }).click();
  const copy = page.getByRole("link", { name: /^Invoice \(copy\)/ });
  await expect(copy).toBeVisible();
  // It used to leave the list for the copy.
  await expect(page).toHaveURL(/\/sheets$/);
  await page.getByRole("button", { name: "Open", exact: true }).click();
  await waitForEngine(page);
  await expect(page.getByRole("heading", { name: "Invoice (copy)", exact: true })).toBeAttached();
});

test("shows an older version straight away and goes back to it", async ({ page }, info) => {
  test.skip(info.project.name.startsWith("375"), "Phones have no name box to pick a cell with");
  const write = async (text: string) => {
    const box = page.locator('[data-u-comp="defined-name"] input');
    await box.click();
    await box.fill("A1");
    await box.press("Enter");
    await page.keyboard.type(text);
    await page.keyboard.press("Enter");
    await expect.poll(() => csv(page)).toContain(text);
  };
  await page.goto("/sheets/new");
  await waitForEngine(page);
  await write("First");
  await chooseFrom(page, "File", "Name current version");
  const history = page.getByRole("dialog", { name: "Version history" });
  await history.getByLabel("Version name", { exact: true }).fill("Agreed");
  await history.getByRole("button", { name: "Save name", exact: true }).click();
  const versions = history.getByRole("region", { name: "Spreadsheet versions" });
  await expect(history).toBeHidden();
  await write("Second");
  await fileMenu(page, "Version history");
  // The newest is on screen without choosing it, under its day and its author's name.
  await expect(versions.getByRole("heading", { name: "Today" })).toBeVisible();
  const agreed = versions.getByRole("button", { name: /^Agreed/ });
  await agreed.click();
  await expect(agreed).toHaveAttribute("aria-current", "true");
  await expect(
    history.getByRole("region", { name: "Version preview" }).locator("canvas").first(),
  ).toBeVisible();
  await accessible(page, info, "version-history");
  await history.getByRole("button", { name: "Restore this version", exact: true }).click();
  await history.getByRole("button", { name: "Restore", exact: true }).click();
  await expect(history).toBeHidden();
  await expect(page.getByText("Restored “Agreed”")).toBeVisible();
  await waitForEngine(page);
  await expect.poll(() => csv(page)).toBe("First\r\n");
  await page.reload();
  await waitForEngine(page);
  await expect.poll(() => csv(page)).toBe("First\r\n");
});

test("draws the cells of an older version, on a phone too", async ({ page }) => {
  await page.goto("/sheets");
  await start(page).getByRole("button", { name: "Monthly budget", exact: true }).click();
  await waitForEngine(page);
  await chooseFrom(page, "File", "Name current version");
  const history = page.getByRole("dialog", { name: "Version history" });
  await history.getByLabel("Version name", { exact: true }).fill("Agreed");
  await history.getByRole("button", { name: "Save name", exact: true }).click();
  await expect(history).toBeHidden();
  await chooseFrom(page, "File", "Version history");
  await history.getByRole("button", { name: /^Agreed/ }).click();
  // On a phone only the formula bar and the sheet's tab were there, with nothing between them.
  const cells = history.locator('canvas[id^="univer-sheet-main-canvas"]');
  await expect.poll(async () => (await cells.boundingBox())?.height ?? 0).toBeGreaterThan(150);
});

// The engine moved the keyboard once more after the spreadsheet looked ready, and dropped what
// had been typed until then.
test("keeps what is typed the moment a new spreadsheet can be typed in", async ({ page }) => {
  await page.goto("/sheets/new");
  await page.waitForFunction(() => document.querySelector('[data-editable="true"]'));
  await page.evaluate(() => window.__sheetsEngine?.focus?.());
  for (const key of "Quarterly") await page.keyboard.press(key, { delay: 30 });
  await page.keyboard.press("Enter");
  await expect
    .poll(() => page.evaluate(() => window.__sheetsEngine?.exportCsv()))
    .toMatch(/^Quarterly/);
});

// Somebody else's change makes the engine select the cells again, and it moved the keyboard to
// them: an open menu closed under the pointer, and the rest of a comment went into a cell.
test("a change by somebody else leaves the keyboard where it is", async ({ page }) => {
  await page.goto("/sheets/new");
  await waitForEngine(page);
  const selectAgain = () =>
    page.evaluate(() => {
      const engine = window.__sheetsEngine;
      engine?.load(engine.snapshot());
    });
  await chooseFrom(page, "Insert", "Comment");
  const words = page.getByRole("textbox", { name: "Comment on A1" });
  await expect(words).toBeFocused();
  await page.keyboard.type("Is this ");
  await selectAgain();
  // The engine asks for the keyboard a moment later, more than once.
  await page.waitForTimeout(300);
  await page.keyboard.type("right?");
  await expect(words).toHaveValue("Is this right?");

  const menu = page
    .getByRole("navigation", { name: "Spreadsheet menus" })
    .getByRole("button")
    .first();
  if (!(await menu.isVisible())) return; // A phone has one menu, which holds the page.
  await menu.click();
  await expect(page.getByRole("menu")).toBeVisible();
  await selectAgain();
  await page.waitForTimeout(300);
  await expect(page.getByRole("menu")).toBeVisible();
  await page.keyboard.press("ArrowDown");
  await expect(page.getByRole("menuitem").first()).toBeFocused();
});
