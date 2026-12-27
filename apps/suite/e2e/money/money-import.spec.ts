// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.6
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { seedDemoSession } from "../demo-session";
import { openMoney } from "./open";

test.use({ locale: "en-GB" });
test.beforeEach(async ({ page }) => {
  await seedDemoSession(page);
  await page.clock.setFixedTime(new Date("2026-11-20T12:00:00Z"));
});

const list = (page: Page) => page.getByRole("region", { name: /^Statement preview/ });
const next = (page: Page) => page.getByRole("button", { name: "Continue", exact: true });
async function choose(page: Page, label: string, value: string | RegExp) {
  await page.getByRole("combobox", { name: label, exact: true }).filter({ visible: true }).click();
  await page.getByRole("option", { name: value, exact: true }).click();
}
async function take(page: Page, text: string) {
  await page.getByLabel("Statement file").setInputFiles({
    name: "statement.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(text),
  });
  await expect(page.getByText("statement.csv · CSV ready")).toBeVisible();
}
async function fits(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
}
const MONZO = `Transaction ID,Date,Time,Type,Name,Emoji,Category,Amount,Currency,Local amount,Local currency
tx-1,03/11/2026,12:00:00,Card payment,Hilltop Vets,,General,-42.50,GBP,-42.50,GBP
tx-2,04/11/2026,12:00:00,Faster payment,Refund from Orbit,,Income,12.00,GBP,12.00,GBP
`;

test("a bank's own file goes from choosing it to the preview, and a missing category is made there", async ({
  page,
}) => {
  await openMoney(page, "/money/import");
  await choose(page, "Import into account", "Current account · GBP");
  await take(page, MONZO);
  await next(page).click();
  // Every file used to stop at a table of columns to match first.
  await expect(page.getByRole("heading", { name: "Preview", exact: true })).toBeFocused();
  await expect(page.getByText("2 of 2 transactions selected")).toBeVisible();
  await expect(list(page).getByText("-£42.50")).toBeVisible();
  await choose(page, "Category for Hilltop Vets, row 1", "New category…");
  const name = page.getByRole("textbox", { name: /^Category for Hilltop Vets, row 1:/ });
  await expect(name).toBeFocused();
  await fits(page);
  const { violations } = await new AxeBuilder({ page }).include(".mon-import-panel").analyze();
  expect(violations).toEqual([]);
  await page.keyboard.type("Pets");
  await expect(
    page.getByRole("button", { name: "Import 2 transactions", exact: true }),
  ).toBeDisabled();
  await expect(
    page.locator(".mon-wizard-actions").getByRole("button", { name: "Back", exact: true }),
  ).toBeDisabled();
  await page.keyboard.press("Enter");
  const picker = page.getByRole("combobox", {
    name: "Category for Hilltop Vets, row 1",
    exact: true,
  });
  await expect(picker).toHaveText("Pets");
  await expect(picker).toBeFocused();
  await page.getByRole("button", { name: "Import 2 transactions", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Done", exact: true })).toBeFocused();
  // The same payments in next month's file are known by the bank's own ids.
  await page.goto("/money/import");
  await choose(page, "Import into account", "Current account · GBP");
  await take(
    page,
    `${MONZO}tx-3,05/11/2026,12:00:00,Card payment,Kiosk,,General,-1.20,GBP,-1.20,GBP\n`,
  );
  await next(page).click();
  await expect(
    page.getByText("1 of 3 transactions selected · 2 possible duplicates"),
  ).toBeVisible();
});

test("a card statement with money the wrong way round is put right in the preview", async ({
  page,
}) => {
  await openMoney(page, "/money/import");
  await take(page, "Date,Description,Amount\n2026-11-03,Hilltop Vets,42.50\n");
  await next(page).click();
  await expect(list(page).getByText("+£42.50", { exact: true })).toBeVisible();
  await page
    .getByRole("checkbox", { name: "Money in and money out are the wrong way round" })
    .check();
  await expect(list(page).getByText("-£42.50", { exact: true })).toBeVisible();
  await fits(page);
  await page.getByRole("button", { name: "Import 1 transaction", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Done", exact: true })).toBeVisible();
});

test("a file that can be read two ways asks which, in words", async ({ page }) => {
  await openMoney(page, "/money/import");
  await take(page, "Buchungstag;Verwendungszweck;Betrag\n03/11/2026;Laden;-5,00\n");
  await expect(next(page)).toBeDisabled();
  await choose(page, "How are the dates written?", /is 3 Nov 2026/);
  await expect(next(page)).toBeEnabled();
  await next(page).click();
  await expect(list(page)).toContainText("Laden");
  await expect(list(page)).toContainText("3 Nov 2026");
});

test("an account's filters outlive a reload and Back", async ({ page }) => {
  await openMoney(page, "/money/accounts");
  await page.getByRole("main").getByRole("link", { name: "Current account" }).first().click();
  await expect(page.getByRole("heading", { level: 1, name: "Current account" })).toBeVisible();
  const filters = page.getByRole("button", { name: /^Filters/ });
  if ((await filters.isVisible()) && (await filters.getAttribute("aria-expanded")) === "false")
    await filters.click();
  await choose(page, "Category", "Groceries");
  await expect(page).toHaveURL(/[?&]category=/);
  const bar = page.getByRole("status").filter({ hasText: /^[\d,]+ transactions?/ });
  const shown = await bar.first().innerText();
  await page.reload();
  await expect(bar.first()).toHaveText(shown);
  await page.goto("/money/budget");
  await expect(page.getByRole("heading", { level: 1, name: "Budget" })).toBeVisible();
  await page.goBack();
  await expect(bar.first()).toHaveText(shown);
});

test("a category is made while adding a payment, and Escape gives up only the new name", async ({
  page,
}) => {
  await openMoney(page, "/money/transactions?create=transaction");
  const sheet = page.getByRole("dialog", { name: "Add transaction", exact: true });
  await expect(sheet).toBeVisible();
  await sheet.getByRole("combobox", { name: "Category", exact: true }).click();
  await page.getByRole("option", { name: "New category…", exact: true }).click();
  const name = sheet.getByRole("textbox", { name: /New category$/ });
  await expect(name).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(sheet).toBeVisible();
  const category = sheet.getByRole("combobox", { name: "Category", exact: true });
  await expect(category).toBeFocused();
  await category.click();
  await page.getByRole("option", { name: "New category…", exact: true }).click();
  await name.fill("Pets");
  await expect(sheet.getByRole("button", { name: "Add transaction", exact: true })).toBeDisabled();
  await expect(
    sheet.getByRole("button", { name: "Split between categories", exact: true }),
  ).toBeDisabled();
  await sheet.getByRole("button", { name: "Add", exact: true }).click();
  await expect(category).toHaveText("Pets");
  await expect(sheet.getByRole("button", { name: "Add transaction", exact: true })).toBeEnabled();
  await fits(page);
});
test("a lone card payment needs a choice, then a month of purchases and a payment reopens correctly", async ({
  page,
}) => {
  await openMoney(page, "/money/import");
  await choose(page, "Import into account", "Current account · GBP");
  const header = "Date,Description,Amount (GBP),Type\n";
  await take(page, `${header}2026-09-20,ACH DEPOSIT,-100.00,Payment\n`);
  await next(page).click();
  const add = page.getByRole("button", { name: "Import 1 transaction", exact: true });
  await expect(add).toBeDisabled();
  await expect(page.getByText(/1 row comes in as money out/)).toBeVisible();
  const change = page.getByRole("checkbox", { name: /wrong way round/ });
  await change.press("Space");
  await expect(change).toBeFocused();
  await expect(list(page).getByText("+£100.00", { exact: true })).toBeVisible();
  await add.press("Enter");
  await expect(page.getByRole("heading", { name: "Done", exact: true })).toBeVisible();
  await page.reload();
  await choose(page, "Import into account", "Current account · GBP");
  await take(
    page,
    `${header}2026-10-18,Museum,5.00,Purchase\n2026-10-20,ACH DEPOSIT,-102.00,Payment\n`,
  );
  await next(page).click();
  await expect(list(page).getByText("-£5.00", { exact: true })).toBeVisible();
  await expect(list(page).getByText("+£102.00", { exact: true })).toBeVisible();
  await fits(page);
});

test("accept a debit whose text could also mean a payment into a card", async ({ page }) => {
  await openMoney(page, "/money/import");
  await take(page, "Date,Description,Amount\n2026-10-15,Payment,-8.25\n");
  await next(page).click();
  const add = page.getByRole("button", { name: "Import 1 transaction", exact: true });
  await expect(add).toBeDisabled();
  await expect(list(page).getByText("-£8.25", { exact: true })).toBeVisible();
  await page.getByRole("checkbox", { name: "Money in and out look right" }).press("Space");
  await add.press("Enter");
  await expect(page.getByRole("heading", { name: "Done", exact: true })).toBeVisible();
  await fits(page);
});
test("selected totals update when a row is left out and money in and out are reversed", async ({
  page,
}) => {
  await openMoney(page, "/money/import");
  await take(
    page,
    "Date,Description,Amount\n2026-11-03,Station,-12.75\n2026-11-04,Pay,205.5\n2026-11-05,Snacks,-0.15\n",
  );
  await next(page).click();
  const totals = page.getByRole("region", { name: "Selected totals" });
  await expect(totals).toContainText("Money in£205.50");
  await expect(totals).toContainText("Money out£12.90");
  await expect(totals).toContainText("Net change+£192.60");
  await list(page).getByLabel("Include Station, row 1").press("Space");
  await expect(totals).toContainText("Net change+£205.35");
  await page
    .getByRole("checkbox", { name: "Money in and money out are the wrong way round" })
    .check();
  await expect(totals).toContainText("Net change-£205.35");
  await expect(list(page).getByLabel("Include Station, row 1")).not.toBeChecked();
  await expect(list(page).getByText("-£205.50", { exact: true })).toBeVisible();
  await fits(page);
  await page.getByRole("button", { name: "Import 2 transactions", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Done", exact: true })).toBeVisible();
  await page.goto("/money/transactions?q=Snacks");
  await expect(page.locator(".mon-tx").filter({ hasText: "Snacks" })).toContainText("+£0.15");
});
test("a plus on every row still shows debits and credits separately before confirmation", async ({
  page,
}) => {
  await openMoney(page, "/money/import");
  await choose(page, "Import into account", "Current account · GBP");
  await take(
    page,
    "Date,Description,Amount (GBP),Direction\n2026-11-14,Turnstile kiosk,+5.00,DR\n2026-11-16,Train pay,+100.00,CR\n",
  );
  await next(page).click();
  await expect(list(page).getByText("-£5.00", { exact: true })).toBeVisible();
  await expect(list(page).getByText("+£100.00", { exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "Selected totals" })).toContainText(
    "Net change+£95.00",
  );
  const add = page.getByRole("button", { name: "Import 2 transactions", exact: true });
  await expect(add).toBeDisabled();
  await page.getByRole("checkbox", { name: "Money in and out look right" }).press("Space");
  await add.press("Enter");
  await expect(page.getByRole("heading", { name: "Done", exact: true })).toBeVisible();
  await page.goto("/money/transactions?q=Turnstile");
  await expect(page.locator(".mon-tx").filter({ hasText: "Turnstile kiosk" })).toContainText(
    "-£5.00",
  );
  await fits(page);
});

test("a switch from signed amounts to debit and credit labels needs confirmation", async ({
  page,
}) => {
  await openMoney(page, "/money/import");
  const add = page.getByRole("button", { name: "Import 2 transactions", exact: true });
  for (const lines of [
    "2026-09-15,Shop,-15,Debit\n2026-09-16,Return,+3,Debit",
    "2026-10-15,Book market,15,Debit\n2026-10-16,Pay,3,Credit",
  ]) {
    await choose(page, "Import into account", "Current account · GBP");
    await take(page, `Date,Description,Amount (GBP),Type\n${lines}\n`);
    await next(page).click();
    await expect(list(page).getByText("-£15.00", { exact: true })).toBeVisible();
    await expect(list(page).getByText("+£3.00", { exact: true })).toBeVisible();
    await expect(page.getByRole("region", { name: "Selected totals" })).toContainText(
      "Net change-£12.00",
    );
    await expect(add).toBeDisabled();
    await page.getByRole("checkbox", { name: "Money in and out look right" }).press("Space");
    await add.press("Enter");
    await expect(page.getByRole("heading", { name: "Done", exact: true })).toBeVisible();
    await page.reload();
  }
  await page.goto("/money/transactions?q=Book%20market");
  await expect(page.locator(".mon-tx").filter({ hasText: "Book market" })).toContainText("-£15.00");
  await fits(page);
});

test("a saved amount mapping still checks new debit and credit labels after reload", async ({
  page,
}) => {
  await openMoney(page, "/money/import");
  const header = "Date,Description,How much?,Type\n";
  const add = page.getByRole("button", { name: "Import 2 transactions", exact: true });
  const confirm = page.getByRole("checkbox", { name: "Money in and out look right" });
  await choose(page, "Import into account", "Current account · GBP");
  await take(page, `${header}2026-09-15,Shop,-15,Debit\n2026-09-16,Return,+3,Debit\n`);
  await next(page).click();
  await choose(page, "Amount column", "How much?");
  await page.getByRole("button", { name: "Preview transactions" }).press("Enter");
  await confirm.press("Space");
  await add.press("Enter");
  await expect(page.getByRole("heading", { name: "Done", exact: true })).toBeVisible();
  await page.reload();
  await choose(page, "Import into account", "Current account · GBP");
  await take(page, `${header}2026-10-15,Market stall,15,Debit\n2026-10-16,Pay,3,Credit\n`);
  await next(page).click();
  await expect(list(page).getByText("-£15.00", { exact: true })).toBeVisible();
  await expect(list(page).getByText("+£3.00", { exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "Selected totals" })).toContainText(
    "Net change-£12.00",
  );
  await expect(add).toBeDisabled();
  await fits(page);
  await confirm.press("Space");
  await add.press("Enter");
  await expect(page.getByRole("heading", { name: "Done", exact: true })).toBeVisible();
  await page.goto("/money/transactions?q=Market%20stall");
  await expect(page.locator(".mon-tx").filter({ hasText: "Market stall" })).toContainText(
    "-£15.00",
  );
});

test("a repeated Debit label does not silently turn the first card repayment into spending", async ({
  page,
}) => {
  await openMoney(page, "/money/import");
  const header = "Date,Description,Amount,Type\n";
  const preview = async (line: string) => {
    await choose(page, "Import into account", "Current account · GBP");
    await take(page, `${header}${line}\n`);
    await next(page).click();
    await page.getByRole("button", { name: "Preview transactions", exact: true }).click();
    await expect(list(page)).toBeVisible();
  };
  const add = page.getByRole("button", { name: "Import 1 transaction", exact: true });
  await preview("2026-09-14,Shop,15,Debit");
  await expect(list(page).getByText("-£15.00", { exact: true })).toBeVisible();
  await page.getByRole("checkbox", { name: "Money in and out look right" }).check();
  await add.click();
  await expect(page.getByRole("heading", { name: "Done", exact: true })).toBeVisible();
  await page.reload();
  await preview("2026-10-15,Payment received,(150),Debit");
  await expect(add).toBeDisabled();
  await page.getByRole("checkbox", { name: /wrong way round/ }).check();
  await expect(list(page).getByText("+£150.00", { exact: true })).toBeVisible();
  await add.click();
  await expect(page.getByRole("heading", { name: "Done", exact: true })).toBeVisible();
  await page.goto("/money/transactions?q=Payment%20received");
  await expect(
    page.locator(".mon-tx").filter({ hasText: "Payment received" }).filter({ hasText: "+£150.00" }),
  ).toHaveCount(1);
});
test("two card credits and one purchase wait for a check when only Type explains the minus signs", async ({
  page,
}) => {
  await openMoney(page, "/money/import");
  await take(
    page,
    [
      "Date,Description,Amount,Type",
      "2026-09-14,Local transfer,-100,Payment",
      "2026-09-15,Rail,5,Purchase",
      "2026-09-16,Shop,-17,Refund",
    ].join("\n"),
  );
  await next(page).click();
  const submit = page.getByRole("button", { name: "Import 3 transactions", exact: true });
  await expect(submit).toBeDisabled();
  await expect(page.getByText(/2 rows come in as money out/)).toBeVisible();
  await page.getByRole("checkbox", { name: /wrong way round/ }).press("Space");
  await expect(list(page).getByText("+£100.00", { exact: true })).toBeVisible();
  await expect(list(page).getByText("-£5.00", { exact: true })).toBeVisible();
  await expect(list(page).getByText("+£17.00", { exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "Selected totals" })).toContainText(
    "Net change+£112.00",
  );
  await submit.press("Enter");
  await expect(page.getByRole("heading", { name: "Done", exact: true })).toBeVisible();
  await fits(page);
});
