// AUTHORED-BY Claude Opus 5.6
import { readFile } from "node:fs/promises";
import { expect, type Page, test } from "@playwright/test";
import { must } from "../../test/money/helpers";
import { seedDemoSession } from "../demo-session";

test.use({ locale: "en-GB" });
test.beforeEach(async ({ page }) => {
  await seedDemoSession(page);
  await page.clock.setFixedTime(new Date("2026-11-01T12:00:00Z"));
});
const rows = (page: Page) => page.locator(".mon-tx");
const bar = (page: Page) => page.getByRole("status").filter({ hasText: /^[\d,]+ transactions?/ });
async function choose(page: Page, label: string, value: string) {
  await page.getByRole("combobox", { name: label, exact: true }).filter({ visible: true }).click();
  await page.getByRole("option", { name: value, exact: true }).click();
}
async function saved(page: Page, name: string) {
  const [file] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name, exact: true }).click(),
  ]);
  return { name: file.suggestedFilename(), path: must(await file.path()) };
}

test("many transactions are deleted at once and Undo brings them all back", async ({ page }) => {
  await page.goto("/money/transactions");
  await expect(rows(page).first()).toBeVisible();
  const before = await bar(page).innerText();
  await page.getByRole("button", { name: "Select", exact: true }).click();
  await page.getByRole("checkbox", { name: /^Select all/ }).check();
  await page.getByRole("button", { name: "Delete selected", exact: true }).click();
  // This used to ask first, and to say that it can't be undone.
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByText(/^Deleted [\d,]+ transactions$/)).toBeVisible();
  await expect(rows(page)).toHaveCount(0);
  await expect(page.getByRole("heading", { level: 1 })).toBeFocused();
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(bar(page)).toHaveText(before);
  await expect(page.locator(".mon-save")).toBeEmpty();
  await page.reload();
  await expect(bar(page)).toHaveText(before);
});

test("the list downloads as a table, and goes back in as duplicates", async ({ page }) => {
  await page.goto("/money/transactions");
  await expect(rows(page).first()).toBeVisible();
  const count = Number((await bar(page).innerText()).replace(/,/g, "").split(" ")[0]);
  const file = await saved(page, "Download");
  expect(file.name).toBe("money-transactions-2026-11-01.csv");
  const text = await readFile(file.path, "utf8");
  expect(text.startsWith("\uFEFFDate,Account,Payee,Category,Amount,Currency,")).toBe(true);
  expect(text.trimEnd().split("\r\n").length).toBe(count + 1);
  await page.goto("/money/import");
  await choose(page, "Import into account", "Current account · GBP");
  await page.getByLabel("Statement file").setInputFiles({
    name: file.name,
    mimeType: "text/csv",
    buffer: Buffer.from(text),
  });
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await expect(page.getByRole("combobox", { name: "Rows to import", exact: true })).toHaveText(
    "Only Current account",
  );
  await page.getByRole("button", { name: "Preview transactions", exact: true }).click();
  await expect(page.getByText(/^0 of \d+ transactions selected/)).toBeVisible();
});

test("a report downloads as a table", async ({ page }) => {
  await page.goto("/money/reports");
  await page.getByRole("radio", { name: "Last 90 days", exact: true }).check();
  const file = await saved(page, "Download");
  expect(file.name).toBe("money-report-gbp-2026-08-04-to-2026-11-01.csv");
  const text = await readFile(file.path, "utf8");
  expect(text).toContain("Total,Spending,,2026-08-04,2026-11-01,");
  expect(text).toContain("Spending by category,Groceries,Food,");
});

test("a payment is found by its amount, and a category shows its months", async ({ page }) => {
  await page.goto("/money/transactions");
  const shown = (
    await rows(page).locator(".mon-tx-amount .mon-amount").first().innerText()
  ).replace(/[^\d.]/g, "");
  await page.goto(`/money/transactions?q=${shown}`);
  await expect(rows(page).first()).toContainText(shown);
  await page.goto("/money/reports");
  await page
    .getByRole("region", { name: "Spending by category", exact: true })
    .getByRole("link", { name: "Bills", exact: true })
    .click();
  const toggle = page.getByRole("button", { name: "Month by month", exact: true });
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await expect(
    page.getByRole("list", { name: "Money by month", exact: true }).getByRole("button"),
  ).toHaveCount(6);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("an account is compared with the bank and its opening balance put right", async ({ page }) => {
  await page.goto("/money/accounts");
  await page.getByRole("main").getByRole("link", { name: "Savings", exact: true }).first().click();
  await page.getByRole("button", { name: "Compare with your bank", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Compare with your bank", exact: true });
  await dialog.getByRole("textbox").fill("12.34");
  await expect(dialog.getByRole("status")).toContainText(/Your bank has £[\d,.]+ less than Money/);
  await dialog.getByRole("button", { name: "Correct the opening balance", exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText("Current balance £12.34")).toBeVisible();
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(page.getByText("Current balance £12.34")).toHaveCount(0);
});
