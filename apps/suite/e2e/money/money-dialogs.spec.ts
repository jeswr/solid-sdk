// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { expect, type Locator, type Page, test } from "@playwright/test";
import { seedDemoSession } from "../demo-session";
import { openMoney } from "./open";

test.use({ locale: "en-GB", hasTouch: true });
test.beforeEach(async ({ page }) => {
  await seedDemoSession(page);
  await page.clock.setFixedTime(new Date("2026-11-20T12:00:00Z"));
});

const button = (parent: Page | Locator, name: string) =>
  parent.getByRole("button", { name, exact: true }).filter({ visible: true }).first();
const sheet = (page: Page) => page.getByRole("dialog", { name: "Add transaction", exact: true });
const amount = (page: Page) => sheet(page).getByLabel("Amount (GBP)", { exact: true });

async function shortcut(page: Page) {
  await page.goto("/home");
  if ((page.viewportSize()?.width ?? 0) < 768) {
    await button(page, "Add").tap();
    await page.getByRole("menuitem", { name: "Expense", exact: true }).tap();
  } else {
    // The wider layout opens the same request through the launcher.
    await page.goto("/money/transactions?create=transaction");
  }
  await expect(sheet(page)).toBeVisible({ timeout: 30000 });
  await expect(page).toHaveURL(/\/money\/transactions$/);
  await expect(amount(page)).toBeFocused();
}

test("Back from Home asks about the expense and Keep editing preserves the draft", async ({
  page,
}) => {
  await shortcut(page);
  await amount(page).fill("3.20");
  await page.evaluate(() => history.back());
  const discard = page.getByRole("alertdialog", { name: "Discard this transaction?" });
  await expect(discard).toBeVisible();
  await button(discard, "Keep editing").click();
  await expect(amount(page)).toHaveValue("3.20");
  await page.evaluate(() => history.back());
  await button(discard, "Discard").click();
  await expect(sheet(page)).toBeHidden();
  await expect(page).toHaveURL(/\/money\/transactions$/);
  await page.goBack();
  await expect(page).toHaveURL(/\/home$/);
});

test("Back from a blank expense goes straight back to Home", async ({ page }) => {
  await shortcut(page);
  await page.goBack();
  await expect(page).toHaveURL(/\/home$/);
  await expect(sheet(page)).toHaveCount(0);
});

test("Home quick expense needs only an amount and is editable after reload", async ({ page }) => {
  await shortcut(page);
  await amount(page).fill("3.20");
  await button(sheet(page), "Add transaction").press("Enter");
  await expect(sheet(page)).toBeHidden();
  const expense = page
    .locator(".mon-tx")
    .filter({ hasText: "Expense" })
    .filter({ hasText: "-£3.20" });
  await expect(expense).toHaveCount(1);
  await page.waitForFunction(() => !history.state?.suiteLayer);
  await page.reload();
  await expense.locator(".mon-row-open").click();
  const edit = page.getByRole("dialog", { name: "Edit transaction" });
  await edit.getByRole("combobox", { name: "Paid to", exact: true }).fill("Corner shop");
  await button(edit, "Save changes").click();
  await expect(edit).toBeHidden();
  await expect(expense).toHaveCount(0);
  const renamed = page.locator(".mon-tx").filter({
    has: page.locator(".mon-row-open").getByText("Corner shop", { exact: true }),
  });
  await expect(renamed).toHaveCount(1);
  await expect(renamed).toContainText("-£3.20");
  await page.waitForFunction(() => !history.state?.suiteLayer);
  await page.reload();
  await expect(renamed).toContainText("-£3.20");
});

/** A visible button under a clipping ancestor can still be out of reach. */
async function inReach(dialog: Locator, save: string) {
  const action = button(dialog, save);
  await expect(action).toBeInViewport({ ratio: 0.99 });
  await expect
    .poll(() =>
      action.evaluate((node) => {
        const rect = node.getBoundingClientRect();
        const point = document.elementFromPoint(
          rect.x + rect.width / 2,
          rect.top + rect.height / 2,
        );
        return !!point && node.contains(point);
      }),
    )
    .toBe(true);
  expect(await dialog.evaluate((node) => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
}

test("sideways and keyboard-sized windows keep the transaction buttons compact and the fields clear", async ({
  page,
}) => {
  await openMoney(page, "/money/transactions");
  await button(page, "Add transaction").click();
  const dialog = sheet(page);
  await inReach(dialog, "Add transaction");
  await page.setViewportSize({ width: 844, height: 390 });
  await inReach(dialog, "Add transaction");
  const bar = dialog.locator(".mon-entry-actions");
  expect(await bar.evaluate((node) => node.getBoundingClientRect().height)).toBeLessThanOrEqual(60);
  const note = dialog.getByLabel("Note (optional)", { exact: true });
  await note.focus();
  await expect
    .poll(() =>
      note.evaluate((node) => {
        const save = node.closest("form")?.querySelector(".mon-entry-actions");
        return save && node.getBoundingClientRect().bottom <= save.getBoundingClientRect().top;
      }),
    )
    .toBe(true);
  await page.setViewportSize({ width: 375, height: 390 });
  await amount(page).focus();
  await inReach(dialog, "Add transaction");
  await inReach(dialog, "Save and add another");
  expect(await bar.evaluate((node) => node.getBoundingClientRect().height)).toBeLessThanOrEqual(64);
  await expect(amount(page)).toBeInViewport({ ratio: 0.99 });
});

for (const [path, launch, save] of [
  ["accounts", "Add account", "Add account"],
  ["categories", "Add category", "Create category"],
  ["rules", "Add rule", "Save rule"],
  ["budget", "Set target for Fun (GBP)", "Save target"],
  ["budget", "Move money", "Move money"],
] as const) {
  test(`${save} stays in reach while filling the form in a short window`, async ({ page }) => {
    await openMoney(page, `/money/${path}`);
    await button(page, launch).click();
    const dialog = page.getByRole("dialog");
    await inReach(dialog, save);
    for (const width of [844, 375]) {
      await page.setViewportSize({ width, height: 375 });
      await dialog.evaluate((node) => {
        node.scrollTop = 0;
      });
      await inReach(dialog, save);
      await dialog.evaluate((node) => {
        node.scrollTop = node.scrollHeight;
      });
      await inReach(dialog, save);
    }
  });
}
test("the keyboard leaves room for the amount error and Save", async ({ page }) => {
  await openMoney(page, "/money/transactions?create=transaction");
  const dialog = sheet(page);
  await expect(dialog).toBeVisible();
  await page.setViewportSize({ width: 375, height: 720 });
  const field = amount(page);
  await field.fill("2.9999");
  await field.press("Enter");
  const error = dialog.getByRole("alert");
  await expect(error).not.toBeEmpty();
  // Chrome's headless keyboard occupies no pixels. Simulate the inset reported by the shell.
  await page.evaluate(() => {
    const root = document.documentElement;
    root.toggleAttribute("data-phone-keyboard", true);
    root.style.setProperty("--keyboard-inset", "325px");
  });
  await expect
    .poll(() => dialog.evaluate((element) => element.getBoundingClientRect().bottom))
    .toBeLessThanOrEqual(396);
  await inReach(dialog, "Add transaction");
  await expect(error).toBeInViewport({ ratio: 0.98 });
  expect(await error.evaluate((node) => node.getBoundingClientRect().bottom)).toBeLessThanOrEqual(
    395,
  );
  await field.fill("2.99");
  await field.press("Enter");
  await expect(dialog).toBeHidden();
});

test("Escape keeps the draft when adding a category and when moving money", async ({ page }) => {
  await openMoney(page, "/money/categories");
  await button(page, "Add category").click();
  const name = page.getByLabel("Category name", { exact: true });
  await name.fill("Rainy day");
  await name.press("Escape");
  await button(page, "Keep editing").click();
  await expect(name).toHaveValue("Rainy day");
  await button(page, "Create category").click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.goto("/money/budget");
  await button(page, "Move money").click();
  const dialog = page.getByRole("dialog", { name: "Move money" });
  const field = dialog.getByLabel("Amount (GBP)", { exact: true });
  await field.fill("12.34");
  await field.press("Escape");
  await button(page, "Keep editing").click();
  await expect(field).toHaveValue("12.34");
  await field.press("Escape");
  await button(page, "Discard").click();
  await expect(dialog).toBeHidden();
});
async function newCategory(page: Page, label: string, text: string) {
  await page.getByRole("dialog").getByRole("combobox", { name: label, exact: true }).click();
  await page.getByRole("option", { name: "New category…", exact: true }).click();
  const field = page.getByRole("textbox", { name: new RegExp(`^${label}: ?New category$`) });
  await expect(field).toBeFocused();
  await field.fill(text);
  return field;
}

test("a split protects each unfinished category name until added or cancelled", async ({
  page,
}) => {
  await openMoney(page, "/money/transactions?create=transaction");
  await amount(page).fill("21.30");
  const dialog = sheet(page);
  await button(dialog, "Split between categories").click();
  await dialog.getByLabel("Amount of part 1", { exact: true }).fill("20");
  const train = await newCategory(page, "Category of part 1", "Rail pass");
  // The two action buttons used to leave the name zero pixels to display text.
  expect(await train.evaluate((input) => input.clientWidth)).toBeGreaterThanOrEqual(120);
  await expect(train).toBeInViewport({ ratio: 0.99 });
  const taxi = await newCategory(page, "Category of part 2", "Taxi");
  await expect(button(dialog, "Remove part 1")).toBeDisabled();
  await expect(button(dialog, "Don't split")).toBeDisabled();
  await expect(button(dialog, "Add transaction")).toBeDisabled();
  await taxi.press("Escape");
  await expect(taxi).toHaveCount(0);
  await expect(train).toHaveValue("Rail pass");
  await expect(button(dialog, "Add transaction")).toBeDisabled();
  await train.press("Enter");
  await expect(dialog.getByRole("combobox", { name: "Category of part 1" })).toHaveText(
    "Rail pass",
  );
  await dialog.getByRole("combobox", { name: "Category of part 2" }).click();
  await page.getByRole("option", { name: "Fun", exact: true }).click();
  await button(dialog, "Add transaction").press("Enter");
  await expect(dialog).toBeHidden();
  await expect(
    page.locator(".mon-tx").filter({ hasText: "Expense" }).filter({ hasText: "-£21.30" }),
  ).toHaveCount(1);
});

test("a rule waits for a new category instead of saving the earlier choice", async ({ page }) => {
  await openMoney(page, "/money/rules");
  await button(page, "Add rule").click();
  const dialog = page.getByRole("dialog", { name: "Add rule" });
  await dialog.getByLabel("Text", { exact: true }).fill("Rail ticket");
  await dialog.getByRole("combobox", { name: "File under" }).click();
  await page.getByRole("option", { name: "Fun", exact: true }).click();
  const train = await newCategory(page, "File under", "Rail pass");
  await expect(button(dialog, "Save rule")).toBeDisabled();
  await train.press("Enter");
  await expect(dialog.getByRole("combobox", { name: "File under" })).toHaveText("Rail pass");
  await button(dialog, "Save rule").press("Enter");
  await expect(dialog).toBeHidden();
  await expect(page.locator(".mon-rule").filter({ hasText: "Rail ticket" })).toContainText(
    "Rail pass",
  );
});
test("a date-only transaction draft survives Escape and carries into the next payment", async ({
  page,
}) => {
  await openMoney(page, "/money/transactions?create=transaction");
  const dialog = sheet(page);
  const date = dialog.getByLabel("Date", { exact: true });
  await date.fill("2026-11-05");
  await date.press("Escape");
  await button(page, "Keep editing").click();
  await expect(date).toHaveValue("2026-11-05");
  await amount(page).fill("7.81");
  await button(dialog, "Save and add another").press("Enter");
  await expect(amount(page)).toHaveValue("");
  await expect(amount(page)).toBeFocused();
  await expect(date).toHaveValue("2026-11-05");
  await amount(page).press("Escape");
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
});

test("an unfinished account and an unmatched bank balance both ask before closing", async ({
  page,
}) => {
  await openMoney(page, "/money/accounts");
  await button(page, "Add account").click();
  const currency = page.getByRole("dialog").getByLabel("Currency", { exact: true });
  await currency.fill("EUR");
  await currency.press("Escape");
  await button(page, "Keep editing").click();
  await expect(currency).toHaveValue("EUR");
  await currency.press("Escape");
  await button(page, "Discard").click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.waitForFunction(() => !history.state?.suiteLayer);
  await page.getByRole("main").getByRole("link", { name: "Savings", exact: true }).first().click();
  await button(page, "Compare with your bank").click();
  const balance = page.getByRole("dialog").getByRole("textbox");
  await balance.fill("73.55");
  await balance.press("Escape");
  await button(page, "Keep editing").click();
  await expect(balance).toHaveValue("73.55");
  await balance.press("Escape");
  await button(page, "Discard").click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
});
test("the budget keeps Set target clear of Add transaction near the bottom of the screen", async ({
  page,
}) => {
  await openMoney(page, "/money/budget");
  const target = button(page, "Set target for Fun (GBP)");
  await expect(target).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  const point = await target.evaluate((node) => {
    const main = node.closest("main");
    if (!main) throw new Error("Missing Money scroller");
    const edge = main.getBoundingClientRect().bottom;
    const bounds = node.getBoundingClientRect();
    // Put a whole control just above the bottom bar, where the floating plus could cover it.
    main.scrollBy({ top: bounds.bottom - edge + 22, behavior: "instant" });
    const view = node.getBoundingClientRect();
    const x = view.right - 14;
    const y = view.top + view.height / 2;
    return { x, y, clear: node.contains(document.elementFromPoint(x, y)) };
  });
  expect(point.clear).toBe(true);
  await page.touchscreen.tap(point.x, point.y);
  const dialog = page.getByRole("dialog", { name: "Target for Fun" });
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await page.waitForFunction(() => !history.state?.suiteLayer);
  await button(page, "Add transaction").press("Enter");
  await expect(sheet(page)).toBeVisible();
});
