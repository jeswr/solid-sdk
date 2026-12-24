// AUTHORED-BY Claude Opus 5.6
import { expect, type Page, test } from "@playwright/test";
import { seedDemoSession } from "../demo-session";
import { openMoney } from "./open";

test.use({ locale: "en-GB" });
test.beforeEach(async ({ page }) => {
  await seedDemoSession(page);
  await page.clock.setFixedTime(new Date("2026-11-20T12:00:00Z"));
});

/** Everything has been written, so the page may be left. */
const saved = (page: Page) => expect(page.locator(".mon-save")).toBeEmpty();
async function choose(page: Page, label: string, value: string) {
  await page.getByRole("combobox", { name: label, exact: true }).filter({ visible: true }).click();
  await page.getByRole("option", { name: value, exact: true }).click();
}

test("Undo brings a merged category back with its transactions and its budget", async ({
  page,
}) => {
  await openMoney(page, "/money/categories");
  const item = (name: string) => page.getByRole("treeitem", { name: new RegExp(`^${name},`) });
  const names = () =>
    page
      .getByRole("treeitem")
      .evaluateAll((all) => all.map((one) => one.getAttribute("aria-label")).sort());
  await expect(item("Coffee")).toBeVisible();
  const before = await names();
  await page.getByRole("button", { name: "Delete Coffee", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Delete Coffee?", exact: true });
  await choose(page, "Move them to", "Eating out");
  await dialog.getByRole("button", { name: "Move and delete", exact: true }).click();
  await expect(page.getByText("Merged “Coffee” into “Eating out”")).toBeVisible();
  await expect(item("Coffee")).toHaveCount(0);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(item("Coffee")).toBeVisible();
  await expect.poll(names).toEqual(before);
  await saved(page);
  // It is in the pod too, with its budget.
  await page.goto("/money/budget");
  const assigned = page.getByRole("textbox", { name: "Assigned to Coffee (GBP)", exact: true });
  await expect(assigned).toBeVisible();
  await expect(assigned).not.toHaveValue("0.00");
  await expect(page.getByText(/^Removed category/)).toHaveCount(0);
});
