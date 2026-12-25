// AUTHORED-BY Claude Opus 5.6
import { readFile } from "node:fs/promises";
import { expect, type Page, test } from "@playwright/test";
import { seedDemoSession } from "../demo-session";
import { openMoney } from "./open";

test.use({ locale: "en-GB" });
test.beforeEach(async ({ page }) => {
  await seedDemoSession(page);
  await page.clock.setFixedTime(new Date("2026-11-20T12:00:00Z"));
});

const rows = (page: Page) => page.locator(".mon-tx");
const saved = (page: Page) => expect(page.locator(".mon-save")).toBeEmpty();
async function choose(page: Page, label: string, value: string | RegExp) {
  await page.getByRole("combobox", { name: label, exact: true }).filter({ visible: true }).click();
  await page.getByRole("option", { name: value, exact: true }).click();
}
const sheet = (page: Page, name: string) => page.getByRole("dialog", { name, exact: true });
const part = (page: Page, number: number) =>
  page.getByRole("textbox", { name: `Amount of part ${number}`, exact: true });
/** A shop of £55: £40 for groceries and £15 for the house. */
async function addShop(page: Page) {
  await page
    .getByRole("button", { name: "Add transaction", exact: true })
    .filter({ visible: true })
    .first()
    .click();
  const add = sheet(page, "Add transaction");
  await add.getByLabel("Amount (GBP)", { exact: true }).fill("55");
  await add.getByRole("combobox", { name: "Paid to", exact: true }).fill("Corner Emporium");
  await add.getByRole("button", { name: "Split between categories", exact: true }).click();
  await expect(part(page, 1)).toBeFocused();
  await choose(page, "Category of part 1", "Groceries");
  await part(page, 1).fill("40");
  return add;
}

test("a supermarket shop is split between two categories, in the list, the filters and the budget", async ({
  page,
}) => {
  await openMoney(page, "/money/transactions");
  const add = await addShop(page);
  await expect(add.getByText("£15.00 left to assign", { exact: true })).toBeVisible();
  await expect(part(page, 2)).toHaveValue("15.00");
  await add.getByRole("button", { name: "Add transaction", exact: true }).click();
  await expect(add.getByText("Choose a category for each part", { exact: true })).toBeVisible();
  await expect(
    add.getByRole("combobox", { name: "Category of part 2", exact: true }),
  ).toBeFocused();
  await part(page, 1).fill("60");
  await expect(add.getByText("£5.00 too much", { exact: true })).toBeVisible();
  await part(page, 1).fill("40");
  await choose(page, "Category of part 2", "Eating out");
  await expect(add.getByText("All of £55.00 is assigned", { exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await add.getByRole("button", { name: "Add transaction", exact: true }).click();
  await expect(add).toBeHidden();
  await saved(page);
  await page.goto("/money/transactions?q=Corner+Emporium");
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page)).toContainText("-£55.00");
  await expect(rows(page)).toContainText("Groceries £40.00 · Eating out £15.00");
  const filters = page.getByRole("button", { name: /^Filters/ });
  if (await filters.isVisible()) await filters.click();
  const bar = page.getByRole("status").filter({ hasText: /^[\d,]+ transactions?/ });
  await choose(page, "Category", "Eating out");
  await expect(bar).toHaveText("1 transaction · £15.00 out");
  await choose(page, "Category", "Groceries");
  await expect(bar).toHaveText("1 transaction · £40.00 out");
});

test("a split payment is changed, put back together, deleted and brought back", async ({
  page,
}) => {
  await openMoney(page, "/money/transactions");
  const add = await addShop(page);
  await choose(page, "Category of part 2", "Eating out");
  await add.getByRole("button", { name: "Add transaction", exact: true }).click();
  await expect(add).toBeHidden();
  await saved(page);
  await page.goto("/money/transactions?q=Corner+Emporium");
  const edit = sheet(page, "Edit transaction");
  await rows(page)
    .getByRole("button", { name: /^Categories for Corner Emporium:/ })
    .click();
  await edit.getByRole("button", { name: "Add a part", exact: true }).click();
  await expect(part(page, 3)).toBeFocused();
  await part(page, 2).fill("10");
  await expect(part(page, 3)).toHaveValue("5.00");
  await choose(page, "Category of part 3", "Gifts");
  await edit.getByRole("button", { name: "Save changes", exact: true }).click();
  await expect(edit).toBeHidden();
  await expect(rows(page)).toContainText("Gifts £5.00");
  await saved(page);
  await page.reload();
  await rows(page).locator(".mon-row-open").click();
  await edit.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(rows(page)).toHaveCount(0);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(rows(page)).toContainText("Gifts £5.00");
  await rows(page).locator(".mon-row-open").click();
  await edit.getByRole("button", { name: "Don't split", exact: true }).click();
  await expect(
    edit.getByRole("button", { name: "Split between categories", exact: true }),
  ).toBeFocused();
  await edit.getByRole("button", { name: "Save changes", exact: true }).click();
  await expect(edit).toBeHidden();
  await expect(
    rows(page).getByRole("button", {
      name: "Category for Corner Emporium: Groceries",
      exact: true,
    }),
  ).toBeVisible();
});

test("filing many keeps the parts, merging a category moves one, and a download goes back in once", async ({
  page,
}) => {
  await openMoney(page, "/money/transactions");
  const add = await addShop(page);
  await choose(page, "Category of part 2", "Coffee");
  // Without this it goes on the account used last, which is the card, and isn't a duplicate below.
  await choose(page, "Account", "Current account");
  await add.getByRole("button", { name: "Add transaction", exact: true }).click();
  await expect(add).toBeHidden();
  await saved(page);
  await page.goto("/money/transactions?q=Corner+Emporium");
  await page.getByRole("button", { name: "Select", exact: true }).click();
  await page.getByRole("checkbox", { name: "Select Corner Emporium", exact: true }).check();
  await expect(page.getByText("1 split payment keeps its parts.", { exact: false })).toBeVisible();
  await expect(
    page.getByRole("combobox", { name: "Categorise selected as", exact: true }),
  ).toBeDisabled();
  await page.goto("/money/categories");
  await page.getByRole("button", { name: "Delete Coffee", exact: true }).click();
  await choose(page, "Move them to", "Eating out");
  await page.getByRole("button", { name: "Move and delete", exact: true }).click();
  await expect(page.getByText("Moved “Coffee” into Eating out")).toBeVisible();
  await saved(page);
  await page.goto("/money/transactions?q=Corner+Emporium");
  await expect(rows(page)).toContainText("Groceries £40.00 · Eating out £15.00");
  const waiting = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download", exact: true }).click();
  const file = await waiting;
  const text = await readFile(await file.path(), "utf8");
  expect(text.trimEnd().split("\r\n")).toHaveLength(2);
  expect(text).toContain("Groceries -40.00; Eating out -15.00");
  await page.goto("/money/import");
  await choose(page, "Import into account", "Current account · GBP");
  await page.getByLabel("Statement file").setInputFiles({
    name: file.suggestedFilename(),
    mimeType: "text/csv",
    buffer: Buffer.from(text),
  });
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await page.getByRole("button", { name: "Preview transactions", exact: true }).click();
  await expect(page.getByText(/^0 of 1 transactions? selected/)).toBeVisible();
});
