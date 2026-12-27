// AUTHORED-BY GPT-6.3 Astra
import { expect, type Page, test } from "@playwright/test";
import { seedDemoSession } from "../demo-session";

test.use({ hasTouch: true, locale: "en-GB" });
async function quickExpense(page: Page) {
  await seedDemoSession(page, { story: true });
  await page.goto("/home");
  await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
  if ((page.viewportSize()?.width ?? 0) < 640) {
    await page.getByRole("button", { name: "Add", exact: true }).tap();
    await page.getByRole("menuitem", { name: "Expense", exact: true }).tap();
  } else {
    await page.goto("/money/transactions?create=transaction");
  }
  const form = page.getByRole("dialog", { name: "Add transaction", exact: true });
  await expect(form).toBeVisible({ timeout: 30000 });
  await expect(page).toHaveURL(/\/money\/transactions$/);
  return form;
}

test("Back from a quick expense asks before losing an amount", async ({ page }) => {
  const form = await quickExpense(page);
  const amount = form.getByLabel(/^Amount/);
  await amount.fill("15.45");
  const question = page.getByRole("alertdialog", { name: "Discard this transaction?" });
  await page.evaluate(() => history.back());
  await expect(question).toBeVisible();
  await page.evaluate(() => history.back());
  await expect(question).toBeHidden();
  await expect(amount).toHaveValue("15.45");
  await page.evaluate(() => history.back());
  await question.getByRole("button", { name: "Discard", exact: true }).tap();
  await expect(form).toBeHidden();
  await page.goBack();
  await expect(page).toHaveURL(/\/home$/);
});

test("a quick expense needs only an amount, with the keyboard up", async ({ page }) => {
  const form = await quickExpense(page);
  const width = page.viewportSize()?.width ?? 390;
  await form.getByLabel(/^Amount/).fill("15.45");
  if (width < 640) await page.setViewportSize({ width, height: 400 });
  const add = form.getByRole("button", { name: "Add transaction", exact: true });
  await expect(add).toBeInViewport({ ratio: 1 });
  await add.tap();
  await expect(form).toBeHidden();
  await expect(page.getByText(/Added .*15\.45.*Expense/).first()).toBeVisible();
  await page.reload();
  await expect(page.getByText("Expense", { exact: true }).first()).toBeVisible();
});

test("Back leaves a quick expense with nothing typed", async ({ page }) => {
  await quickExpense(page);
  await page.goBack();
  await expect(page).toHaveURL(/\/home$/);
});
