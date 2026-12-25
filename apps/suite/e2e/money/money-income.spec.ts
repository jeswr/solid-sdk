// AUTHORED-BY Claude Opus 5.6
import { expect, type Page, test } from "@playwright/test";
import { seedDemoSession } from "../demo-session";
import { openMoney } from "./open";

test.use({ locale: "en-GB" });
test.beforeEach(async ({ page }) => {
  await seedDemoSession(page);
  await page.clock.setFixedTime(new Date("2026-11-20T12:00:00Z"));
});

const saved = (page: Page) => expect(page.locator(".mon-save")).toBeEmpty();
const item = (page: Page, name: string) =>
  page.getByRole("treeitem", { name: new RegExp(`^${name},.*, income$`) });
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
/** What is ready to assign, which income that turned into spending would change. */
async function ready(page: Page) {
  await page.goto("/money/budget");
  const figure = page.locator(".mon-budget-ready").first();
  await expect(figure).toContainText("£");
  return figure.textContent();
}

test("income stays income under another name, and the budget with it", async ({ page }) => {
  await openMoney(page, "/money/budget");
  const before = await ready(page);
  await page.goto("/money/categories");
  await button(page, "Rename Income: Income").click();
  const field = page.getByRole("textbox", { name: "Rename Income", exact: true });
  await field.fill("Money in");
  await field.press("Enter");
  await expect(item(page, "Money in")).toBeVisible();
  await saved(page);
  expect(await ready(page)).toBe(before);
});

test("income moved to the top level still counts, and a new category can count too", async ({
  page,
}) => {
  await openMoney(page, "/money/budget");
  const before = await ready(page);
  await page.goto("/money/categories");
  await button(page, "Move Salary").click();
  const move = page.getByRole("dialog", { name: "Move Salary", exact: true });
  await expect(move).toContainText("Counts as income, like the category it is under.");
  await move.getByRole("combobox", { name: "Parent category", exact: true }).click();
  await page.getByRole("option", { name: "Top level", exact: true }).click();
  await expect(move.getByRole("checkbox", { name: "Counts as income" })).toBeChecked();
  await move.getByRole("button", { name: "Move category", exact: true }).click();
  await expect(move).toBeHidden();
  await saved(page);
  await page.reload();
  await expect(item(page, "Salary")).toBeVisible();

  await button(page, "Add category").click();
  const add = page.getByRole("dialog", { name: "Add category", exact: true });
  await add.getByLabel("Category name", { exact: true }).fill("Side jobs");
  await add.getByRole("checkbox", { name: "Counts as income" }).check();
  await add.getByRole("button", { name: "Create category", exact: true }).click();
  await expect(add).toBeHidden();
  await expect(item(page, "Side jobs")).toBeVisible();
  await saved(page);
  expect(await ready(page)).toBe(before);
});
