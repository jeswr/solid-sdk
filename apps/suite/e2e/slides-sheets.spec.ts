// AUTHORED-BY GPT-6.3 Astra

import { readFile } from "node:fs/promises";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { seedDemoSession } from "./demo-session";
import { chooseFrom, waitForEngine } from "./sheets/fixtures";
import { capture } from "./slides-capture";

const stage = (page: Page) => page.locator(".sld-editing");
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const saved = (page: Page) =>
  expect(page.getByText("Saved", { exact: true }).first()).toBeVisible();
async function see(page: Page, name: string) {
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    .toBe(true);
  const audit = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
    .analyze();
  expect(audit.violations).toEqual([]);
  await capture(page, name);
}
test.beforeEach(async ({ page }) => {
  await seedDemoSession(page);
  await page.goto("/slides");
  await button(page, "Blank").click();
  await button(page, "Layout").click();
  await button(page, "Blank").click();
  await expect(stage(page).getByRole("textbox")).toHaveCount(0);
  await saved(page);
});
test("Insert offers the same chart and table choices on a phone and a laptop", async ({ page }) => {
  const phone = (page.viewportSize()?.width ?? 0) < 768;
  const open = async () => {
    if (phone) {
      await button(page, "File").click();
      const item = page.getByRole("menuitem", { name: "Insert", exact: true });
      await expect(item).toBeVisible();
      await capture(page, "file");
      await item.click();
    } else await button(page, "Insert").press("Enter");
  };
  if (!phone) {
    const menus = page.getByRole("navigation", { name: "Presentation menus" });
    await expect(menus.getByRole("button")).toHaveText(["File", "Edit", "Insert"]);
    const title = await page.getByLabel("Presentation name", { exact: true }).boundingBox();
    expect((await menus.boundingBox())?.y).toBeGreaterThanOrEqual(
      (title?.y ?? 0) + (title?.height ?? 0),
    );
    await button(page, "Edit").press("Enter");
    await expect(page.getByRole("menuitem", { name: "Select all objects" })).toBeDisabled();
    await capture(page, "edit");
    await page.keyboard.press("Escape");
    await button(page, "File").press("Enter");
    await expect(page.getByRole("menuitem", { name: "Make a copy" })).toBeVisible();
    await capture(page, "file");
    await page.keyboard.press("Escape");
  }
  await open();
  const chart = page.getByRole("menuitem", { name: "Chart from Sheets" });
  await expect(chart).toBeVisible();
  await see(page, "insert");
  await chart.click();
  const dialog = page.getByRole("dialog", { name: "Chart from Sheets" });
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await open();
  await page.getByRole("menuitem", { name: "Table", exact: true }).click();
  await expect(stage(page).getByRole("textbox", { name: "Text in table" })).toBeFocused();
  await expect(stage(page).getByRole("row")).toHaveCount(3);
});
test("a copied range becomes a movable, editable table in one undo step", async ({ page }) => {
  await stage(page).focus();
  await stage(page).evaluate((el) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData(
      "text/plain",
      "Month\tVisits\tIncrease\r\nMarch\t60\t0%\r\nApril\t90\t50%",
    );
    el.dispatchEvent(
      new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }),
    );
  });
  const table = stage(page).getByRole("table");
  await expect(table.getByRole("row")).toHaveText([
    "MonthVisitsIncrease",
    "March600%",
    "April9050%",
  ]);
  await expect(
    stage(page).getByRole("button", { name: "Table: Month Visits Increase" }),
  ).toBeFocused();
  await page.keyboard.press("ControlOrMeta+z");
  await expect(table).toHaveCount(0);
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expect(table).toBeVisible();
  await see(page, "table");
  await saved(page);
  await page.reload();
  await stage(page).getByRole("button", { name: "Table: Month Visits Increase" }).dblclick();
  const field = stage(page).getByRole("textbox", { name: "Text in table" });
  await expect(field).toBeFocused();
  await field.getByText("April").click();
  await page.keyboard.press("End");
  await page.keyboard.type(" total");
  await page.keyboard.press("Escape");
  await saved(page);
  await button(page, "Present").click();
  const presenting = page.getByRole("dialog", { name: "Presentation", exact: true });
  await expect(presenting.getByRole("table").getByText("April total")).toBeVisible();
});
test("a drag across movable table headings joins the selected words and keeps them on reopening", async ({
  page,
}) => {
  await button(page, "Table").click();
  const field = stage(page).getByRole("textbox", { name: "Text in table" });
  await expect(field).toBeFocused();
  for (const word of ["North", "South", "West"]) {
    await page.keyboard.type(word);
    await page.keyboard.press("Tab");
  }
  const headers = field.getByRole("columnheader");
  const start = await headers.first().boundingBox();
  const end = await headers.nth(1).boundingBox();
  if (!start || !end) throw new Error("The headings must be on screen");
  await page.mouse.move(start.x + start.width * 0.3, start.y + start.height / 2);
  await page.mouse.down();
  await page.mouse.move(end.x + end.width / 2, end.y + end.height / 2, { steps: 8 });
  await page.mouse.up();
  await expect(field.locator(".selectedCell")).toHaveCount(2);
  await button(page, "Table").click();
  await page.getByRole("menuitem", { name: "Merge cells", exact: true }).click();
  await expect(field.locator("th[colspan='2']")).toHaveText("NorthSouth");
  await expect(field).toBeFocused();
  await page.keyboard.press("ControlOrMeta+z");
  await expect(headers).toHaveText(["North", "South", "West"]);
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expect(field.locator("th[colspan='2']")).toHaveText("NorthSouth");
  await saved(page);
  await page.reload();
  await expect(stage(page).getByRole("button", { name: "Table: North South West" })).toBeVisible();
  await expect(stage(page).locator("th[colspan='2']")).toHaveText("NorthSouth");
  await see(page, "joined-table-object");
});
test("the table tool starts in the first heading on a blank slide", async ({ page }) => {
  await button(page, "Table").click();
  const field = stage(page).getByRole("textbox", { name: "Text in table" });
  await expect(field).toBeFocused();
  await page.keyboard.type("Item");
  await page.keyboard.press("Tab");
  await page.keyboard.type("Price");
  await expect(field.getByRole("columnheader")).toHaveText(["Item", "Price", ""]);
  await button(page, "Table").click();
  await page.getByRole("menuitem", { name: "Delete column", exact: true }).click();
  await expect(field.getByRole("columnheader")).toHaveCount(2);
  await expect(field).toBeFocused();
  await see(page, "edit-table");
});
test("a chart is previewed locally and its description stays with the picture", async ({
  page,
}) => {
  await button(page, "Chart from Sheets").click();
  const dialog = page.getByRole("dialog", { name: "Chart from Sheets" });
  await see(page, "chart");
  await dialog.evaluate(async (el) => {
    const canvas = document.createElement("canvas");
    canvas.width = 640;
    canvas.height = 360;
    const ctx = canvas.getContext("2d") as CanvasRenderingContext2D;
    ctx.fillStyle = "white";
    ctx.fillRect(0, 0, 640, 360);
    ctx.fillStyle = "midnightblue";
    ctx.font = "bold 26px sans-serif";
    ctx.fillText("Visits by month", 32, 45);
    ctx.font = "22px sans-serif";
    for (const [index, name] of ["Jan", "Feb", "Mar", "Apr", "May", "Jun"].entries()) {
      const visits = [40, 45, 60, 90, 78, 82][index] as number;
      const x = 46 + index * 96;
      ctx.fillStyle = "steelblue";
      ctx.fillRect(x, 300 - visits * 2, 64, visits * 2);
      ctx.fillStyle = "midnightblue";
      ctx.fillText(name, x + 14, 334);
      ctx.fillText(String(visits), x + 18, 289 - visits * 2);
    }
    const picture = await new Promise<Blob>((resolve) =>
      canvas.toBlob((blob) => resolve(blob as Blob)),
    );
    const clipboardData = new DataTransfer();
    clipboardData.items.add(new File([picture], "Visits.png", { type: "image/png" }));
    el.dispatchEvent(
      new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }),
    );
  });
  await expect(dialog.getByRole("img", { name: "Chart preview" })).toBeVisible();
  await expect(stage(page).locator(".sld-object")).toHaveCount(0);
  const summary = "Visits rose from 60 in March to 90 in April.";
  await dialog.getByLabel("Chart description").fill(summary);
  await see(page, "chart-preview");
  await page.keyboard.press("Escape");
  const confirm = page.getByRole("alertdialog", { name: "Discard this chart?" });
  const keep = confirm.getByRole("button", { name: "Keep editing" });
  await expect(keep).toBeFocused();
  await see(page, "keep-chart");
  await keep.click();
  await expect(dialog.getByLabel("Chart description")).toHaveValue(summary);
  await expect(dialog.getByRole("img", { name: "Chart preview" })).toBeVisible();
  await button(page, "Add chart").click();
  await expect(dialog).toBeHidden();
  await expect(stage(page).getByRole("button", { name: `Picture: ${summary}` })).toBeVisible();
  await saved(page);
  await page.reload();
  await expect(stage(page).getByRole("button", { name: `Picture: ${summary}` })).toBeVisible();
  await see(page, "inserted-chart");
});

test("a chart downloaded from a spreadsheet and a copied range work on the same slide", async ({
  page,
  context,
}) => {
  const sheet = await context.newPage();
  await sheet.goto("/sheets/new");
  await waitForEngine(sheet);
  const range = sheet.locator('[data-u-comp="defined-name"] input');
  const select = async (address: string) => {
    await range.click();
    await range.fill(address);
    await range.press("Enter");
  };
  await select("A1");
  for (const row of [
    ["Month", "Hours"],
    ["March", "32"],
    ["April", "=B2+8"],
  ]) {
    for (const cell of row) {
      await sheet.keyboard.type(cell);
      await sheet.keyboard.press("Tab");
    }
    await sheet.keyboard.press("Enter");
  }
  await expect
    .poll(() => sheet.evaluate(() => window.__sheetsEngine?.exportCsv()))
    .toContain("April,40");
  await select("A1:B3");
  await chooseFrom(sheet, "Insert", "Chart");
  await sheet.getByLabel("Chart title", { exact: true }).fill("Hours");
  await sheet
    .getByRole("region", { name: "Charts", exact: true })
    .getByRole("button", { name: "Insert", exact: true })
    .click();
  await button(sheet, "Options for Hours").click();
  const downloading = sheet.waitForEvent("download");
  await sheet.getByRole("menuitem", { name: "Download as picture", exact: true }).click();
  const download = await downloading;
  expect(download.suggestedFilename()).toBe("Hours.png");
  const buffer = await readFile(await download.path());
  await select("A1:B3");
  await sheet.keyboard.press("ControlOrMeta+c");
  await page.bringToFront();
  await button(page, "Chart from Sheets").click();
  const chart = page.getByRole("dialog", { name: "Chart from Sheets" });
  await chart
    .getByLabel("Chart picture")
    .setInputFiles({ name: "Hours.png", mimeType: "image/png", buffer });
  await chart.getByLabel("Chart description").fill("Hours increased by eight.");
  await chart.getByRole("button", { name: "Add chart", exact: true }).click();
  await expect(chart).toBeHidden();
  await stage(page).focus();
  await page.keyboard.press("ControlOrMeta+v");
  await expect(stage(page).getByRole("row")).toHaveText(["MonthHours", "March32", "April40"]);
  await expect(
    stage(page).getByRole("button", { name: "Picture: Hours increased by eight." }),
  ).toBeVisible();
  await saved(page);
  await page.reload();
  await expect(stage(page).getByRole("row")).toHaveText(["MonthHours", "March32", "April40"]);
});
