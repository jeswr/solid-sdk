// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)

import { expect, type Page, test } from "@playwright/test";
import { seedDemoSession } from "../demo-session";
import { historySettled } from "../history";
import { openMoney } from "./open";

test.use({ locale: "en-GB" });
test.beforeEach(async ({ page }) => {
  await seedDemoSession(page);
  await page.clock.setFixedTime(new Date("2026-11-20T12:00:00Z"));
});

const main = (page: Page) => page.getByRole("main");
const saved = (page: Page) => expect(page.locator(".mon-save")).toBeEmpty();
const region = (page: Page, name: string) => main(page).getByRole("region", { name, exact: true });
const sheet = (page: Page, name: string) => page.getByRole("dialog", { name, exact: true });
const savings = (page: Page) =>
  main(page).getByRole("link", { name: "Savings", exact: true }).first();
async function openClosing(page: Page) {
  await savings(page).click();
  await page.getByRole("button", { name: "Rename account", exact: true }).click();
  const rename = sheet(page, "Rename account");
  await expect(rename).toContainText(/To delete this account, first move or delete its \d+/);
  await rename.getByRole("button", { name: "Close account", exact: true }).click();
  return sheet(page, "Close Savings");
}
async function closeSavings(page: Page) {
  const dialog = await openClosing(page);
  await dialog.getByLabel("Closing date", { exact: true }).fill("2026-11-20");
  await dialog.getByRole("button", { name: "Close account", exact: true }).click();
  await expect(dialog).toBeHidden();
  await saved(page);
}

test("an account with history is closed, leaves what is current and keeps its past", async ({
  page,
}) => {
  await openMoney(page, "/money/accounts");
  const worth = main(page).locator(".mon-big").first();
  const before = await worth.textContent();
  await closeSavings(page);
  await expect(main(page).getByText(/^Closed on 20 Nov 2026/)).toBeVisible();
  // The account's own actions are gone. The round button of a phone adds to the accounts in use.
  const actions = main(page).locator(".mon-heading").first();
  await expect(actions.getByRole("button", { name: "Reopen account", exact: true })).toBeVisible();
  await expect(actions.getByRole("button", { name: "Add transaction", exact: true })).toHaveCount(
    0,
  );
  await expect(page.locator(".mon-tx").first()).toBeVisible();
  await page
    .getByRole("button", { name: "Add transaction", exact: true })
    .filter({ visible: true })
    .click();
  const add = sheet(page, "Add transaction");
  await add.getByRole("combobox", { name: "Account", exact: true }).click();
  await expect(page.getByRole("option", { name: "Current account", exact: true })).toBeVisible();
  await expect(page.getByRole("option", { name: /Savings/ })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("option")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(add).toBeHidden();

  await page.goto("/money/accounts");
  await expect(region(page, "Closed").getByRole("link", { name: "Savings" })).toBeVisible();
  await expect(region(page, "Your accounts").getByRole("link", { name: "Savings" })).toHaveCount(0);
  await expect(worth).not.toHaveText(before ?? "");

  await page.goto("/money/import");
  await page.getByRole("combobox", { name: "Import into account", exact: true }).click();
  await expect(page.getByRole("option").first()).toBeVisible();
  await expect(page.getByRole("option", { name: /Savings/ })).toHaveCount(0);
  await page.keyboard.press("Escape");

  await historySettled(page);
  await page.goto("/money/transactions");
  // On a phone the filters are folded away.
  const filters = page.getByRole("button", { name: "Filters", exact: true });
  await expect(page.locator(".mon-tx").first()).toBeVisible();
  if (await filters.isVisible()) await filters.click();
  await page.getByRole("combobox", { name: "Account", exact: true }).click();
  await page.getByRole("option", { name: "Savings (closed)", exact: true }).click();
  await expect(page.locator(".mon-tx").first()).toBeVisible();
});

test("closing warns about money still in it and refuses a day that can't be right", async ({
  page,
}) => {
  await openMoney(page, "/money/accounts");
  const dialog = await openClosing(page);
  await expect(dialog).toContainText(/This account still has £/);
  const date = dialog.getByLabel("Closing date", { exact: true });
  const close = dialog.getByRole("button", { name: "Close account", exact: true });
  await date.fill("2026-11-21");
  await close.click();
  await expect(dialog).toContainText("today or an earlier day");
  await expect(date).toBeFocused();
  await date.fill("2020-01-01");
  await close.click();
  await expect(dialog).toContainText("has transactions after that day");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.keyboard.press("Escape");
  const discard = page.getByRole("alertdialog", { name: "Discard your changes?" });
  await expect(discard).toBeVisible();
  await discard.getByRole("button", { name: "Keep editing", exact: true }).press("Enter");
  await expect(date).toHaveValue("2020-01-01");
  await expect(dialog).toContainText("has transactions after that day");
  await page.keyboard.press("Escape");
  await discard.getByRole("button", { name: "Discard", exact: true }).press("Enter");
  await expect(dialog).toBeHidden();
  await expect(main(page).getByText(/^Current balance/)).toBeVisible();
});

test("closing can be undone, and a closed account opened again", async ({ page }) => {
  await openMoney(page, "/money/accounts");
  await closeSavings(page);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await saved(page);
  await expect(main(page).getByText(/^Current balance/)).toBeVisible();
  await page.goto("/money/accounts");
  await closeSavings(page);
  await page.getByRole("button", { name: "Reopen account", exact: true }).click();
  await saved(page);
  await page.goto("/money/accounts");
  await expect(
    region(page, "Your accounts").getByRole("link", { name: "Savings", exact: true }),
  ).toBeVisible();
  await expect(region(page, "Closed")).toHaveCount(0);
});
