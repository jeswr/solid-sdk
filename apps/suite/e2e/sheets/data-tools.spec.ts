// AUTHORED-BY Claude Opus 5.6
import { readFile } from "node:fs/promises";
import { expect, type Page } from "@playwright/test";
import { strFromU8, unzipSync } from "fflate";
import { decodeRef } from "../../src/lib/refs";
import { accessible, chooseFrom, openMenu, test, waitForEngine } from "./fixtures";

const SALES = [
  "Region,Kind,Cost",
  "North,Pens,10",
  "South,Pens,20",
  "North,Ink,5",
  "North,Pens,10",
  "South,Ink,1",
].join("\n");

const rows = (page: Page) =>
  page.evaluate(() => window.__sheetsEngine?.exportCsv().trim().split("\r\n"));
async function open(page: Page, csv: string) {
  await page.goto("/sheets/new");
  await waitForEngine(page);
  await page.evaluate(
    (text) => window.__sheetsEngine?.importCsv(text, { mode: "replace-active" }),
    csv,
  );
  await saved(page);
}
const saved = (page: Page) =>
  expect(page.getByText("Saved to your pod", { exact: true })).toBeVisible({ timeout: 15000 });
async function reload(page: Page, editable = true) {
  await saved(page);
  await page.reload();
  await waitForEngine(page, editable);
}
async function select(page: Page, cell: string) {
  await page.evaluate((address) => {
    const engine = window.__sheetsEngine;
    const sheetId = engine?.activeSheet().id;
    if (sheetId) engine?.selectCell?.({ sheetId, cell: address, deleted: false });
    engine?.focus?.();
  }, cell);
  await expect
    .poll(() => page.evaluate(() => window.__sheetsEngine?.selection?.().range))
    .toBe(cell);
}
const undo = (page: Page) => page.keyboard.press("Control+z");
const excel = async (page: Page) => {
  const download = page.waitForEvent("download");
  await chooseFrom(page, "File", "Download as Excel (.xlsx)");
  const parts = unzipSync(await readFile(await (await download).path()));
  return (name: string) => strFromU8(parts[name] ?? new Uint8Array());
};

test("tick boxes go in with one step, and Space ticks them", async ({ page }) => {
  await open(page, "Task,Done\nPay rent,\nBuy milk,\nCall Ann,");
  await select(page, "B2:B4");
  await chooseFrom(page, "Insert", "Checkbox");
  // The keyboard is back in the cells.
  await page.keyboard.press("Space");
  await expect
    .poll(() => rows(page))
    .toEqual(["Task,Done", ...["Pay rent", "Buy milk", "Call Ann"].map((task) => `${task},true`)]);
  await select(page, "B3");
  await page.keyboard.press("Space");
  await expect.poll(async () => (await rows(page))?.[2]).toBe("Buy milk,false");
  await undo(page);
  await expect.poll(async () => (await rows(page))?.[2]).toBe("Buy milk,true");
  await reload(page);
  await select(page, "B4");
  await page.keyboard.press("Space");
  await expect.poll(async () => (await rows(page))?.[3]).toBe("Call Ann,false");
  const part = await excel(page);
  expect(part("xl/worksheets/sheet1.xml")).toContain(
    '<dataValidation type="list" sqref="B2:B4"><formula1>&quot;TRUE,FALSE&quot;</formula1>',
  );
  // Words are never covered by a box.
  await select(page, "A2");
  await chooseFrom(page, "Insert", "Checkbox");
  await expect(page.getByText("These cells hold something else.")).toBeVisible();
});

test("a drop-down starts from the column's values and is edited line by line", async ({
  page,
}, info) => {
  await open(page, "Task,State\nPay rent,To do\nBuy milk,Done\nCall Ann,To do\nMow,");
  await select(page, "B2:B5");
  await chooseFrom(page, "Insert", "Drop-down…");
  const dialog = page.getByRole("dialog", { name: "Drop-down" });
  await expect(dialog).toContainText("B2:B5");
  await expect(dialog.getByRole("textbox", { name: "Choice 1" })).toHaveValue("To do");
  const second = dialog.getByRole("textbox", { name: "Choice 2" });
  await expect(second).toHaveValue("Done");
  await second.press("Enter");
  await page.keyboard.type("Waiting");
  await dialog.getByLabel("Colour of choice 3").selectOption("Red");
  await accessible(page, info, "drop-down");
  await dialog.getByRole("button", { name: "Insert" }).click();
  await expect(dialog).toHaveCount(0);
  await reload(page);
  await select(page, "B4");
  await chooseFrom(page, "Insert", "Drop-down…");
  const editing = page.getByRole("dialog", { name: "Edit drop-down" });
  await expect(editing.getByRole("textbox", { name: "Choice 3" })).toHaveValue("Waiting");
  await editing.getByRole("button", { name: "Delete choice 3" }).click();
  await editing.getByRole("button", { name: "Save" }).click();
  await expect(editing).toHaveCount(0);
  const part = await excel(page);
  expect(part("xl/worksheets/sheet1.xml")).toContain("<formula1>&quot;To do,Done&quot;</formula1>");
  await page.evaluate(() => window.__sheetsEngine?.focus?.());
  await undo(page);
  await chooseFrom(page, "Insert", "Drop-down…");
  await expect(editing.getByRole("textbox", { name: "Choice 3" })).toHaveValue("Waiting");
  await editing.getByRole("button", { name: "Delete drop-down" }).click();
  await chooseFrom(page, "Insert", "Drop-down…");
  await expect(page.getByRole("dialog", { name: "Drop-down", exact: true })).toBeVisible();
});

test("removes duplicates after saying how many, in one step", async ({ page }, info) => {
  await open(page, SALES);
  await select(page, "B3");
  await chooseFrom(page, "Data", "Remove duplicates…");
  const dialog = page.getByRole("dialog", { name: "Remove duplicates" });
  await expect(dialog.getByRole("checkbox", { name: "Data has a header row" })).toBeChecked();
  await expect(dialog.getByRole("status")).toHaveText(
    "1 row repeats an earlier one. 4 rows will remain.",
  );
  await dialog.getByRole("checkbox", { name: "All columns" }).click();
  await expect(dialog.getByRole("status")).toHaveText("Choose at least one column.");
  await dialog.getByRole("checkbox", { name: "Region" }).check();
  await expect(dialog.getByRole("status")).toHaveText(
    "3 rows repeat an earlier one. 2 rows will remain.",
  );
  await accessible(page, info, "remove-duplicates");
  await dialog.getByRole("button", { name: "Remove 3 rows" }).click();
  await expect(page.getByText("Removed 3 duplicate rows. 2 rows remain.")).toBeVisible();
  const left = ["Region,Kind,Cost", "North,Pens,10", "South,Pens,20"];
  await expect.poll(() => rows(page)).toEqual(left);
  await reload(page);
  expect(await rows(page)).toEqual(left);
});

test("Ctrl+Z puts removed duplicates, split text and trimmed spaces back", async ({ page }) => {
  await open(page, SALES);
  await select(page, "A2");
  await chooseFrom(page, "Data", "Remove duplicates…");
  await page.getByRole("button", { name: "Remove 1 row" }).click();
  await expect.poll(async () => (await rows(page))?.length).toBe(5);
  await undo(page);
  await expect.poll(() => rows(page)).toEqual(SALES.split("\n"));
  await reload(page);
  expect(await rows(page)).toEqual(SALES.split("\n"));
});

test("trims spaces and says how many cells changed", async ({ page }) => {
  await open(page, 'Name\n"  Ann   Lee "\nBo');
  await select(page, "A2");
  await chooseFrom(page, "Data", "Trim whitespace");
  await expect(page.getByText("Trimmed 1 cell")).toBeVisible();
  await expect.poll(() => rows(page)).toEqual(["Name", "Ann Lee", "Bo"]);
  await undo(page);
  await expect.poll(() => rows(page)).toEqual(["Name", "  Ann   Lee ", "Bo"]);
});

test("splits text at the separator it finds, and asks before replacing", async ({ page }, info) => {
  await open(page, '"Lee; Ann",kept\n"Roe; Bo",');
  await select(page, "A1:A2");
  await chooseFrom(page, "Data", "Split text to columns…");
  const dialog = page.getByRole("dialog", { name: "Split text to columns" });
  await expect(dialog.getByLabel("Separator")).toHaveValue("auto");
  await expect(dialog.getByRole("option", { name: "Find it for me (semicolon)" })).toBeAttached();
  await expect(dialog.getByRole("cell", { name: "Ann" })).toBeVisible();
  await accessible(page, info, "split-text");
  await dialog.getByRole("button", { name: "Split", exact: true }).click();
  await expect(dialog.getByRole("alert")).toContainText("1 cell beside the text has something");
  await dialog.getByRole("button", { name: "Replace 1 cell" }).click();
  await expect.poll(() => rows(page)).toEqual(["Lee,Ann", "Roe,Bo"]);
  await undo(page);
  await expect.poll(() => rows(page)).toEqual(["Lee; Ann,kept", "Roe; Bo,"]);
});

test("a pivot table is made, changed, saved and downloaded", async ({ page }, info) => {
  await open(page, SALES);
  await select(page, "B3");
  await chooseFrom(page, "Insert", "Pivot table");
  const draft = page.getByRole("region", { name: "New pivot table" });
  await expect(draft.getByLabel("Data range")).toHaveValue(/A1:C6$/);
  await draft.getByRole("button", { name: "Create pivot table" }).click();
  await expect
    .poll(() => rows(page))
    .toEqual(["Region,Sum of Cost", "North,25", "South,21", "Grand total,46"]);
  const panel = page.getByRole("region", { name: "Pivot table", exact: true });
  // A phone shows the table that was made; the panel is one tap away.
  if (!(await panel.isVisible()))
    await page.getByRole("button", { name: "Edit pivot table" }).click();
  await panel.getByLabel("Add to columns").selectOption({ label: "Kind" });
  await expect
    .poll(() => rows(page))
    .toEqual([
      "Sum of Cost,Kind,,",
      "Region,Ink,Pens,Grand total",
      "North,5,20,25",
      "South,1,20,21",
      "Grand total,6,40,46",
    ]);
  await panel.getByLabel("Work out for Cost").selectOption({ label: "Largest" });
  await panel.getByLabel("Sort rows").selectOption({ label: "Largest Cost, largest first" });
  await expect.poll(async () => (await rows(page))?.[2]).toBe("South,1,20,20");
  await panel.getByLabel("Add to filters").selectOption({ label: "Region" });
  await panel.getByRole("checkbox", { name: "North" }).uncheck();
  await expect.poll(async () => (await rows(page))?.length).toBe(4);
  await accessible(page, info, "pivot-table");
  await reload(page);
  // A spreadsheet opens on its first sheet.
  await page.getByText("Pivot table", { exact: true }).click();
  // The whole table is there again, not only its first cell.
  await expect.poll(async () => (await rows(page))?.[2]).toBe("South,1,20,20");
  await select(page, "B2");
  await page.getByRole("button", { name: "Edit pivot table" }).click();
  await expect(panel.getByLabel("Work out for Cost")).toHaveValue("max");
  await expect(panel.getByRole("checkbox", { name: "North" })).not.toBeChecked();
  await panel.getByRole("button", { name: "Take Region out of filters" }).click();
  await expect.poll(async () => (await rows(page))?.length).toBe(5);
  await panel.getByRole("button", { name: "Close pivot table" }).click();
  await undo(page);
  await expect.poll(async () => (await rows(page))?.length).toBe(4);
  const part = await excel(page);
  const sheet = part("xl/worksheets/sheet2.xml");
  expect(sheet).toContain('cm="1"><f t="array" ref="A1:D4">_xlfn.PIVOTBY(');
  expect(sheet).toContain("_xleta.MAX");
  expect(part("xl/metadata.xml")).toContain("XLDAPR");
});

// Text between amounts used to take the ones ending in 0 out of the sum, and unticking a value
// that held a `?` changed nothing.
test("amounts that were split add up, and a pivot table leaves out just what was unticked", async ({
  page,
}) => {
  await open(page, '"Milk?; 1.50"\n"Bread; 2.25"\n"Eggs; 3.10"');
  await select(page, "A1:A3");
  await chooseFrom(page, "Data", "Split text to columns…");
  await page.getByRole("button", { name: "Split", exact: true }).click();
  await expect.poll(() => rows(page)).toEqual(["Milk?,1.5", "Bread,2.25", "Eggs,3.1"]);
  await select(page, "A1");
  await chooseFrom(page, "Insert", "Pivot table");
  await page.getByRole("button", { name: "Create pivot table" }).click();
  await expect.poll(async () => (await rows(page))?.at(-1)).toBe("Grand total,6.85");
  const panel = page.getByRole("region", { name: "Pivot table", exact: true });
  if (!(await panel.isVisible()))
    await page.getByRole("button", { name: "Edit pivot table" }).click();
  await panel.getByLabel("Add to filters").selectOption({ label: "Column A" });
  await panel.getByRole("checkbox", { name: "Milk?" }).uncheck();
  await expect.poll(async () => (await rows(page))?.at(-1)).toBe("Grand total,5.35");
});

test("a pivot table follows its data", async ({ page }) => {
  await open(page, SALES);
  const sourceId = await page.evaluate(() => window.__sheetsEngine?.activeSheet().id);
  await select(page, "A1");
  await chooseFrom(page, "Insert", "Pivot table");
  await page.getByRole("button", { name: "Create pivot table" }).click();
  await expect.poll(async () => (await rows(page))?.[1]).toBe("North,25");
  const pivotId = await page.evaluate(() => window.__sheetsEngine?.activeSheet().id);
  await page.evaluate((id) => {
    const engine = window.__sheetsEngine;
    if (id) engine?.selectCell?.({ sheetId: id, cell: "C2", deleted: false });
    engine?.focus?.();
  }, sourceId);
  await page.keyboard.type("110");
  await page.keyboard.press("Enter");
  const pivot = () =>
    page.evaluate((id) => window.__sheetsEngine?.exportCsv(id).split("\r\n")[1], pivotId);
  await expect.poll(pivot).toBe("North,125");
});

test("column stats follow the selection, and a viewer can read them", async ({ page }, info) => {
  await open(page, `${SALES}\nNorth,Ink,`);
  await select(page, "C3");
  await chooseFrom(page, "Data", "Column stats");
  const panel = page.getByRole("region", { name: "Column stats" });
  const fact = (name: string) =>
    panel.locator("dl > div").filter({ hasText: name }).getByRole("definition");
  await expect(fact("Sum")).toHaveText("46");
  await expect(fact("Average")).toHaveText("9.2");
  await expect(fact("Empty cells")).toHaveText("1");
  await accessible(page, info, "column-stats");
  await select(page, "A2");
  await expect(panel.getByRole("list", { name: "Most common values" })).toContainText("North4");
  const container = decodeRef(new URL(page.url()).pathname.split("/").at(-1) as string);
  await saved(page);
  await page.evaluate((url) => sessionStorage.setItem("sheets-read-only", url), container);
  await page.reload();
  await waitForEngine(page, false);
  await select(page, "C3");
  await chooseFrom(page, "Data", "Column stats");
  await expect(fact("Sum")).toHaveText("46");
  await panel.getByRole("button", { name: "Close column stats" }).click();
  await openMenu(page, "Data");
  for (const name of ["Remove duplicates…", "Trim whitespace", "Split text to columns…"])
    await expect(page.getByRole("menuitem", { name })).toBeDisabled();
});

test("a named range is added, used in a formula, renamed, deleted and brought back", async ({
  page,
}, info) => {
  await open(page, SALES);
  await select(page, "C2:C6");
  await chooseFrom(page, "Data", "Named ranges");
  const panel = page.getByRole("region", { name: "Named ranges" });
  await panel.getByRole("button", { name: "Add a name" }).click();
  await expect(panel.getByLabel("Range", { exact: true })).toHaveValue(/C2:C6$/);
  await panel.getByLabel("Name", { exact: true }).fill("my costs");
  await page.keyboard.press("Enter");
  await expect(panel.getByRole("alert")).toContainText("can't have spaces");
  await panel.getByLabel("Name", { exact: true }).fill("costs");
  await page.keyboard.press("Enter");
  await expect(panel.getByRole("button", { name: "Go to costs" })).toBeVisible();
  await accessible(page, info, "named-ranges");
  await panel.getByRole("button", { name: "Close named ranges" }).click();
  await select(page, "E1");
  await page.keyboard.type("=SUM(costs)");
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await rows(page))?.[0]).toBe("Region,Kind,Cost,,46");
  await chooseFrom(page, "Data", "Named ranges");
  await panel.getByRole("button", { name: "Edit costs" }).click();
  await panel.getByLabel("Name", { exact: true }).fill("spend");
  await panel.getByRole("button", { name: "Save" }).click();
  await expect(panel.getByRole("button", { name: "Go to spend" })).toBeVisible();
  await reload(page);
  await expect.poll(async () => (await rows(page))?.[0]).toBe("Region,Kind,Cost,,46");
  await chooseFrom(page, "Data", "Named ranges");
  await panel.getByRole("button", { name: "Delete spend" }).click();
  await expect(panel.getByRole("button", { name: "Go to spend" })).toHaveCount(0);
  await page.getByRole("button", { name: "Undo", exact: true }).last().click();
  await panel.getByRole("button", { name: "Go to spend" }).click();
  // The sum that used the name came back as #REF!.
  await expect.poll(async () => (await rows(page))?.[0]).toBe("Region,Kind,Cost,,46");
  await expect
    .poll(() => page.evaluate(() => window.__sheetsEngine?.selection?.().range))
    .toBe("C2:C6");
  const part = await excel(page);
  expect(part("xl/workbook.xml")).toContain('<definedName name="spend">');
});
