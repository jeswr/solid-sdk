// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6

import { mkdir, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, type TestInfo, test } from "@playwright/test";
import { must } from "../../test/money/helpers";
import { seedDemoSession } from "../demo-session";
import { openMoney } from "./open";

const fixture = fileURLToPath(new URL("./fixtures/statement.csv", import.meta.url));
test.use({ locale: "en-GB" });
test.beforeEach(async ({ page }) => {
  // Real app routes sit behind the shell session guard; remember the demo account.
  await seedDemoSession(page);
  await page.clock.setFixedTime(new Date("2026-11-01T12:00:00Z"));
  await page.route("**/__drive-test-reset", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: "<!doctype html><title>Reset demo pod</title>",
    }),
  );
  await page.goto("/__drive-test-reset");
  await page.evaluate(async () => {
    localStorage.clear();
    sessionStorage.clear();
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.deleteDatabase("solid-suite-demo");
      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error);
      request.onblocked = () => reject(new Error("Demo pod database deletion blocked"));
    });
  });
  await page.unroute("**/__drive-test-reset");
});
async function choose(page: Page, label: string, value: string) {
  await page.getByRole("combobox", { name: label, exact: true }).filter({ visible: true }).click();
  await page.getByRole("option", { name: value, exact: true }).click();
}
async function shot(page: Page, info: TestInfo, name: string) {
  await expect(page).toHaveTitle(/Money/);
  await page.evaluate(() => document.fonts.ready);
  const result = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
    .analyze();
  expect(result.violations).toEqual([]);
  const directory = fileURLToPath(new URL("../../../../artifacts/screens/money/", import.meta.url));
  await mkdir(directory, { recursive: true });
  await page.screenshot({ path: `${directory}/${info.project.name}-${name}.png`, fullPage: true });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
}
async function dialogFits(page: Page) {
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  const bounds = must(await dialog.boundingBox());
  const width = must(page.viewportSize()).width;
  expect(bounds.x).toBeGreaterThanOrEqual(0);
  expect(bounds.x + bounds.width).toBeLessThanOrEqual(width + 1);
  for (const control of await dialog.locator("input, button, [role=combobox]").all()) {
    if (!(await control.isVisible())) continue;
    const box = must(await control.boundingBox());
    expect(box.x).toBeGreaterThanOrEqual(bounds.x);
    expect(box.x + box.width).toBeLessThanOrEqual(bounds.x + bounds.width + 1);
  }
}
const worth = (page: Page) =>
  page.getByRole("region", { name: "Accounts", exact: true }).locator(".mon-big");
/** Picks a category for a row from its own control. */
async function file(page: Page, title: string, from: string, to: string) {
  await page.getByRole("button", { name: `Category for ${title}: ${from}`, exact: true }).click();
  const picker = page.getByRole("dialog", { name: "Choose a category", exact: true });
  await dialogFits(page);
  await picker.getByRole("button", { name: to, exact: true }).click();
  await expect(
    page.getByRole("button", { name: `Category for ${title}: ${to}`, exact: true }),
  ).toBeVisible();
}
/** The filters sit behind a button on a phone. */
async function openFilters(page: Page) {
  const toggle = page.getByRole("button", { name: /^Filters/ });
  if ((await toggle.isVisible()) && (await toggle.getAttribute("aria-expanded")) === "false")
    await toggle.click();
}
async function addAccount(page: Page, name: string) {
  const dialog = page.getByRole("dialog", { name: "Add account", exact: true });
  await expect(dialog).toBeVisible();
  await dialogFits(page);
  await dialog.getByLabel("Account name", { exact: true }).fill(name);
  await dialog.getByLabel("Opening balance", { exact: true }).fill("500");
  await dialog.getByLabel("Opening date", { exact: true }).fill("2026-08-31");
  await dialog.getByRole("button", { name: "Add account", exact: true }).click();
  await expect(dialog).toBeHidden();
}
test("import, inline and bulk categorisation, overview, category moves and paired transfers", async ({
  page,
}, info) => {
  // The longest journey here: it takes most of a minute on its own.
  test.slow();
  await openMoney(page, "/money");
  await expect(
    page.getByRole("heading", { level: 1, name: "Overview", exact: true }),
  ).toBeVisible();
  await expect(
    page
      .getByRole("link", { name: "Current account", exact: true })
      .filter({ visible: true })
      .first(),
  ).toBeVisible();
  await shot(page, info, "overview");
  const before = await worth(page).innerText();
  const beforeMinor = BigInt(before.replace(/[^0-9-]/g, ""));
  const fixtureMinor = (await readFile(fixture, "utf8"))
    .trim()
    .split("\n")
    .slice(1)
    .reduce((sum, line) => sum + BigInt(must(line.split(",")[2])) * BigInt(100), BigInt(0));
  const expectedWorth = new Intl.NumberFormat("en-GB", {
    style: "currency",
    currency: "GBP",
  }).format(Number(beforeMinor + BigInt(50000) + fixtureMinor) / 100);
  await page.goto("/money/transactions");
  await page.getByRole("main").getByRole("link", { name: "Import statement", exact: true }).click();
  await page.getByRole("button", { name: "Create an account", exact: true }).click();
  await addAccount(page, "Statement account");
  await page.getByLabel("Statement file", { exact: true }).setInputFiles(fixture);
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  // The file names its columns, so it is read at once; matching them by hand stays possible.
  await expect(page.getByRole("heading", { name: "Preview", exact: true })).toBeFocused();
  await page.getByRole("button", { name: "Change columns", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Map columns", exact: true })).toBeVisible();
  await choose(page, "Description / payee column", "Merchant");
  await choose(page, "Amount column", "Signed amount");
  await choose(page, "Date column", "Posted");
  await shot(page, info, "import-mapping");
  await page.getByRole("button", { name: "Preview transactions", exact: true }).click();
  await expect(
    page.getByText("100 of 100 transactions selected · 0 possible duplicates", { exact: true }),
  ).toBeVisible();
  const previewRegion = page.getByRole("region", {
    name: "Statement preview, scroll to review all columns and rows",
    exact: true,
  });
  await previewRegion.focus();
  await expect(previewRegion).toBeFocused();
  if (info.project.name.startsWith("375")) {
    const bounds = must(await previewRegion.boundingBox());
    expect(bounds.width).toBeLessThan(375);
    expect(bounds.height).toBeLessThanOrEqual(521);
    expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBeLessThan(2200);
  }
  await shot(page, info, "import-preview");
  await page.getByRole("button", { name: "Import 100 transactions", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Statement imported", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("status").filter({ hasText: "100 transactions added" }),
  ).toBeVisible();
  await page.getByRole("link", { name: "View ledger", exact: true }).click();
  await expect(
    page.getByRole("heading", { level: 1, name: "Statement account", exact: true }),
  ).toBeVisible();
  await page.reload();
  await expect(page.locator(".mon-subtitle .mon-amount")).toHaveText("-£3,000.00");
  await openFilters(page);
  await choose(page, "Period", "Last 90 days");
  await expect(page.getByRole("status").filter({ hasText: "100 transactions" })).toBeVisible();
  if (info.project.name.startsWith("375")) {
    await expect(page.locator(".mon-tx")).toHaveCount(100);
    const dimensions = await page.evaluate(() => {
      const main = document.getElementById("main-content");
      if (!main) throw new Error("Expected the ledger's scroll container");
      const viewport = main.getBoundingClientRect();
      const cards = Array.from(document.querySelectorAll(".mon-tx"));
      const last = cards
        .filter((card) => {
          const bounds = card.getBoundingClientRect();
          return bounds.top < viewport.bottom && bounds.bottom > viewport.top;
        })
        .at(-1);
      if (!last) throw new Error("Expected a visible transaction");
      return {
        height: document.documentElement.scrollHeight,
        lastBottom: last.getBoundingClientRect().bottom + window.scrollY,
      };
    });
    expect(dimensions.height, JSON.stringify(dimensions)).toBeLessThan(dimensions.lastBottom * 1.3);
  }
  for (const name of ["Merchant 100", "Merchant 099", "Merchant 098"]) {
    await file(page, name, "none", "Groceries");
  }
  await page.getByRole("button", { name: "Select", exact: true }).click();
  for (const name of ["Merchant 100", "Merchant 099", "Merchant 098"]) {
    await page
      .getByRole("checkbox", { name: `Select ${name}`, exact: true })
      .filter({ visible: true })
      .check();
  }
  await expect(page.getByRole("toolbar", { name: "Selection actions", exact: true })).toContainText(
    "3 selected",
  );
  await choose(page, "Categorise selected as", "Fun");
  await expect(
    page.getByRole("button", { name: "Category for Merchant 100: Fun", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Done", exact: true }).click();
  await shot(page, info, "ledger");
  await page.getByRole("button", { name: "Transfer", exact: true }).click();
  await choose(page, "To account", "Savings");
  const transfer = page.getByRole("dialog", { name: "Add transaction", exact: true });
  await dialogFits(page);
  await transfer.getByLabel("Amount (GBP)", { exact: true }).fill("25");
  await transfer.getByRole("button", { name: "Move money", exact: true }).click();
  await expect(transfer).toBeHidden();
  await expect(page.getByRole("button", { name: "To Savings", exact: true })).toBeVisible();
  await page.goto("/money");
  await page.reload();
  await expect(worth(page)).toHaveText(expectedWorth);
  await expect(
    page
      .getByRole("link", { name: "Statement account", exact: true })
      .filter({ visible: true })
      .first(),
  ).toBeVisible();
  await page.getByRole("main").getByRole("link", { name: "Savings", exact: true }).first().click();
  await expect(
    page.getByRole("button", { name: "From Statement account", exact: true }),
  ).toBeVisible();
  await page.goto("/money/categories");
  await expect(
    page.getByRole("heading", { level: 1, name: "Categories", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Add category", exact: true }).click();
  const category = page.getByRole("dialog", { name: "Add category", exact: true });
  await dialogFits(page);
  await category.getByLabel("Category name", { exact: true }).fill("Walks");
  await category.getByRole("button", { name: "Create category", exact: true }).click();
  await expect(category).toBeHidden();
  await page.getByRole("button", { name: "Move Walks", exact: true }).click();
  await dialogFits(page);
  await choose(page, "Parent category", "Fun");
  await page.getByRole("button", { name: "Move category", exact: true }).click();
  await expect(page.getByRole("dialog")).toBeHidden();
  const fun = page.getByRole("treeitem", { name: /^Fun,/ });
  await expect(fun.getByRole("treeitem", { name: /^Walks,/ })).toBeVisible();
  await fun.focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("treeitem", { name: /^Walks,/ })).toBeFocused();
  await page.keyboard.press("F2");
  const rename = page.getByRole("textbox", { name: "Rename Walks", exact: true });
  await expect(rename).toBeFocused();
  await rename.fill("Journeys");
  await rename.press("Enter");
  await expect(page.getByRole("treeitem", { name: /^Journeys,/ })).toBeVisible();
  const child = page.getByRole("treeitem", { name: /^Journeys,/ });
  expect(must(await child.locator(".mon-tree-row").boundingBox()).x).toBeGreaterThan(
    must(await fun.locator(":scope > .mon-tree-row").boundingBox()).x + 10,
  );
  await expect(child.locator(".suite-editable")).toHaveCSS("border-top-width", "0px");
  await expect(child.getByRole("button", { name: /^(Expand|Collapse)/ })).toHaveCount(0);
  await shot(page, info, "categories");
});
test("adding from anywhere, filing with one tap, searching and editing", async ({ page }, info) => {
  await openMoney(page, "/money");
  await expect(page.getByRole("region", { name: "Recent activity", exact: true })).toBeVisible();
  // The one main action: a round button on a small screen, the sidebar's button on a wide one.
  await page
    .getByRole("button", { name: "Add transaction", exact: true })
    .filter({ visible: true })
    .first()
    .click();
  const dialog = page.getByRole("dialog", { name: "Add transaction", exact: true });
  await dialogFits(page);
  const amount = dialog.getByLabel("Amount (GBP)", { exact: true });
  await expect(amount).toBeFocused();
  await dialog.getByRole("button", { name: "Add transaction", exact: true }).click();
  await expect(dialog.getByRole("alert")).toContainText("Enter who you paid");
  await amount.fill("4.50");
  const payee = dialog.getByRole("combobox", { name: "Paid to", exact: true });
  await payee.fill("pilot");
  await expect(
    dialog.getByRole("option", { name: "Pilot Light Coffee Coffee", exact: true }),
  ).toBeVisible();
  await payee.press("ArrowDown");
  await payee.press("Enter");
  await expect(payee).toHaveValue("Pilot Light Coffee");
  await expect(dialog.getByRole("combobox", { name: "Category", exact: true })).toHaveText(
    "Coffee",
  );
  await dialog.getByLabel("Note (optional)", { exact: true }).fill("Keyboard coffee");
  await dialog.getByRole("button", { name: "Add transaction", exact: true }).click();
  await expect(dialog).toBeHidden();
  // The keyboard shortcut opens the same sheet, and Escape closes it.
  await page.keyboard.press("n");
  await expect(dialog).toBeVisible();
  // Pressed again with a button in focus, it used to start the open sheet over.
  await amount.fill("7");
  await dialog.getByRole("button", { name: "Add transaction", exact: true }).focus();
  await page.keyboard.press("n");
  await expect(page.getByRole("dialog")).toHaveCount(1);
  await expect(amount).toHaveValue("7");
  await page.keyboard.press("Escape");
  await page
    .getByRole("alertdialog", { name: "Discard this transaction?" })
    .getByRole("button", { name: "Discard", exact: true })
    .click();
  await expect(dialog).toBeHidden();
  const guess = page.getByRole("button", { name: /^File SQ .* under Coffee$/ });
  await guess.click();
  await expect(guess).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Category for SQ .*: Coffee$/ })).toBeVisible();
  await page.goto("/money/transactions?q=Keyboard%20coffee");
  await expect(
    page.getByRole("heading", { level: 1, name: "Transactions", exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: /^1 transaction/ })).toBeVisible();
  const row = page.getByRole("button", { name: /^Pilot Light Coffee.*Keyboard coffee$/ });
  await row.click();
  const edit = page.getByRole("dialog", { name: "Edit transaction", exact: true });
  await expect(edit.getByLabel("Note (optional)", { exact: true })).toHaveValue("Keyboard coffee");
  await edit.getByLabel("Amount (GBP)", { exact: true }).fill("5.25");
  await edit.getByRole("button", { name: "Save changes", exact: true }).click();
  await expect(edit).toBeHidden();
  await expect(page.locator(".mon-tx")).toContainText("-£5.25");
  await page.getByRole("button", { name: "Clear filters", exact: true }).click();
  await shot(page, info, "transactions");
});

test("a transfer is edited and deleted as one, from either of its accounts", async ({
  page,
}, info) => {
  await openMoney(page, "/money/transactions");
  await expect(
    page.getByRole("heading", { level: 1, name: "Transactions", exact: true }),
  ).toBeVisible();
  // Opening a transfer used to say that it can't be edited yet.
  const moves = page.getByRole("button", {
    name: /^Current account to Savings.*Holiday money$/,
  });
  await page
    .getByRole("button", { name: "Add transaction", exact: true })
    .filter({ visible: true })
    .first()
    .click();
  const add = page.getByRole("dialog", { name: "Add transaction", exact: true });
  await add.getByRole("radio", { name: "Transfer", exact: true }).check();
  await add.getByLabel("Amount (GBP)", { exact: true }).fill("25");
  await choose(page, "To account", "Savings");
  await add.getByLabel("Note (optional)", { exact: true }).fill("Holiday money");
  await add.getByRole("button", { name: "Move money", exact: true }).click();
  await expect(add).toBeHidden();
  await moves.click();
  const edit = page.getByRole("dialog", { name: "Edit transfer", exact: true });
  await dialogFits(page);
  await expect(edit.getByRole("combobox", { name: "From account", exact: true })).toHaveText(
    "Current account",
  );
  const amount = edit.getByLabel("Amount (GBP)", { exact: true });
  await expect(amount).toHaveValue("25");
  await shot(page, info, "edit-transfer");
  await amount.fill("31.75");
  // Another month, so both sides move to another file.
  await edit.getByLabel("Date", { exact: true }).fill("2026-10-30");
  await edit.getByRole("button", { name: "Save changes", exact: true }).click();
  await expect(edit).toBeHidden();
  await page.reload();
  await expect(moves).toHaveCount(1);
  await expect(page.locator(".mon-tx", { hasText: "Holiday money" })).toContainText("£31.75");
  // The other account's side changed with it, and opens the same transfer.
  await page.goto("/money/accounts");
  await page.getByRole("main").getByRole("link", { name: "Savings", exact: true }).first().click();
  await expect(page.getByRole("heading", { level: 1, name: "Savings", exact: true })).toBeVisible();
  const arrived = page.getByRole("button", { name: /^From Current account.*Holiday money$/ });
  await expect(page.locator(".mon-tx", { hasText: "Holiday money" })).toContainText("+£31.75");
  await arrived.click();
  await expect(amount).toHaveValue("31.75");
  await edit.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(page.getByText("Deleted “Current account to Savings”")).toBeVisible();
  await expect(arrived).toHaveCount(0);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(arrived).toHaveCount(1);
  // The row is back at once; loading another page has to wait until it is saved.
  await expect(page.locator(".mon-save")).toBeEmpty();
  await page.goto("/money/transactions?q=Holiday%20money");
  await expect(moves).toHaveCount(1);
});

test("the overview answers how the month is going, what is due and what is safe to spend", async ({
  page,
}) => {
  // The sample's last week, so there is a month to compare.
  await page.clock.setFixedTime(new Date("2026-11-20T12:00:00Z"));
  await openMoney(page, "/money");
  const spent = page.getByRole("region", { name: "Spent in November", exact: true });
  await expect(spent).toContainText(/(more|less) than this point in October/);
  const days = spent.getByRole("slider", { name: "Spending so far, day by day", exact: true });
  await days.focus();
  await days.press("Home");
  await expect(days).toHaveAttribute("aria-valuetext", /^Sun 1 Nov: November £.*, October £/);
  await expect(page.getByRole("region", { name: "Safe to spend", exact: true })).toContainText(
    "Until payday, Tue 1 Dec",
  );
  const due = page.getByRole("region", { name: "Coming up", exact: true });
  await expect(due.getByRole("listitem").filter({ hasText: "Willow Court · Rent" })).toContainText(
    "Tue 1 Dec, in 11 days",
  );
  await page
    .getByRole("region", { name: "Where it went", exact: true })
    .getByRole("link", { name: "Food", exact: true })
    .click();
  await expect(page).toHaveURL(/\/money\/transactions\?period=2026-11&category=/);
  await expect(
    page.getByRole("status").filter({ hasText: /transactions · £.* out/ }),
  ).toBeVisible();
  await expect(page.locator(".mon-tx").first()).toContainText(/Groceries|Eating out|Coffee/);
});

// AUTHORED-BY Claude Opus 5.5
test("reports compare periods and break spending down by category and month", async ({
  page,
}, info) => {
  await openMoney(page, "/money/reports");
  await expect(page.getByRole("heading", { level: 1, name: "Reports", exact: true })).toBeVisible();
  const period = page.getByRole("group", { name: "Period", exact: true });
  await expect(period.getByRole("radio", { name: "This month", exact: true })).toBeChecked();
  await period.getByRole("radio", { name: "Last 90 days", exact: true }).check();
  await expect(period.getByRole("radio", { name: "Last 90 days", exact: true })).toBeChecked();
  await expect(page.getByText(/^4 Aug 2026 to 1 Nov 2026, compared with/)).toBeVisible();
  for (const name of ["Money in", "Spending", "Left over"])
    await expect(page.getByRole("region", { name, exact: true }).getByText(/^Was /)).toBeVisible();
  const categories = page.getByRole("region", { name: "Spending by category", exact: true });
  await expect(categories.getByRole("listitem").first()).toBeVisible();
  await expect(categories.getByRole("link", { name: "Food", exact: true })).toBeVisible();
  await expect(categories.getByRole("link", { name: "Groceries", exact: true })).toHaveCount(0);
  const months = page.getByRole("region", { name: "Month by month", exact: true });
  const bars = months
    .getByRole("list", { name: "Money by month", exact: true })
    .getByRole("button");
  // Six months whatever period is chosen, so there is always a trend.
  await expect(bars).toHaveCount(6);
  await bars.nth(3).focus();
  await expect(months.getByRole("tooltip")).toContainText("September 2026");
  await page.keyboard.press("Escape");
  await expect(months.getByRole("tooltip")).toHaveCount(0);
  await bars.nth(3).focus();
  await expect(page.getByRole("region", { name: "Net worth", exact: true })).toContainText(
    /(Up|Down) £/,
  );
  await shot(page, info, "reports");
  await months.getByRole("button", { name: "Show as table", exact: true }).click();
  await expect(months.getByRole("row")).toHaveCount(7);
  await expect(months.getByRole("cell", { name: "September 2026", exact: true })).toBeVisible();
  await categories.getByRole("button", { name: "Show what is in Food", exact: true }).click();
  await shot(page, info, "reports-tables");
  await categories.getByRole("link", { name: "Groceries", exact: true }).click();
  await expect(page).toHaveURL(/period=custom&from=2026-08-04&to=2026-11-01&category=/);
  await expect(page.locator(".mon-tx").first()).toContainText("Groceries");
});

test("recurring lists repeating bills and income with their next dates", async ({ page }, info) => {
  await openMoney(page, "/money");
  await expect(
    page.getByRole("heading", { level: 1, name: "Overview", exact: true }),
  ).toBeVisible();
  // Below 1280 the Money sidebar sits behind the navigation button.
  if (info.project.name.startsWith("1280"))
    await page
      .getByRole("navigation", { name: "Money", exact: true })
      .getByRole("link", { name: "Recurring", exact: true })
      .click();
  else await page.goto("/money/recurring");
  await expect(
    page.getByRole("heading", { level: 1, name: "Recurring", exact: true }),
  ).toBeVisible();
  const bills = page.getByRole("region", { name: "Bills", exact: true });
  const income = page.getByRole("region", { name: "Income", exact: true });
  await expect(bills.locator("li", { hasText: "Willow Court · Rent" })).toContainText(
    "Monthly on the 1st",
  );
  await expect(bills.locator("li", { hasText: "Bright Energy" })).toContainText(
    "Monthly on the 12th",
  );
  await expect(income.locator("li", { hasText: "Northbank Studio · Salary" })).toContainText(
    "Next Tue 1 Dec",
  );
  await shot(page, info, "recurring");
  await bills
    .locator("li", { hasText: "Willow Court · Rent" })
    .getByRole("link", { name: "Current account", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { level: 1, name: "Current account", exact: true }),
  ).toBeVisible();
});

test("rules file matching transactions and are ordered, edited and deleted", async ({
  page,
}, info) => {
  await openMoney(page, "/money");
  await expect(
    page.getByRole("heading", { level: 1, name: "Overview", exact: true }),
  ).toBeVisible();
  await page.goto("/money/rules");
  await expect(page.getByRole("heading", { level: 1, name: "Rules", exact: true })).toBeVisible();
  await expect(page.getByText("Sort transactions automatically", { exact: true })).toBeVisible();
  const addRule = async (match: string, text: string, category: string) => {
    await page.getByRole("button", { name: "Add rule", exact: true }).first().click();
    const dialog = page.getByRole("dialog", { name: "Add rule", exact: true });
    await dialogFits(page);
    await choose(page, "When the description", match);
    await dialog.getByLabel("Text", { exact: true }).fill(text);
    await choose(page, "File under", category);
    await dialog.getByRole("button", { name: "Save rule", exact: true }).click();
    await expect(dialog).toBeHidden();
  };
  // An empty rule is refused with a message.
  await page.getByRole("button", { name: "Add rule", exact: true }).first().click();
  await page.getByRole("dialog").getByRole("button", { name: "Save rule", exact: true }).click();
  await expect(page.locator(".mon-rules-error")).toHaveText("Enter the text to look for.");
  await page.keyboard.press("Escape");
  await addRule("contains", "Paper Lane", "Fun");
  await addRule("starts with", "Book", "Fun");
  const rules = page.locator(".mon-rule");
  await expect(rules).toHaveText([
    /Description contains “Paper Lane”.*Fun/,
    /Description starts with “Book”.*Fun/,
  ]);
  const apply = page.getByRole("region", { name: "Existing transactions", exact: true });
  await expect(apply).toContainText(/uncategorised transactions? match/);
  await shot(page, info, "rules");
  await apply.getByRole("button", { name: /^Categorise \d+ transactions?$/ }).click();
  await expect(apply).toBeHidden();
  await page
    .getByRole("button", { name: "Move up: Description starts with “Book”", exact: true })
    .click();
  await expect(rules.first()).toContainText("starts with “Book”");
  await page
    .getByRole("button", { name: "Edit: Description contains “Paper Lane”", exact: true })
    .click();
  const edit = page.getByRole("dialog", { name: "Edit rule", exact: true });
  await edit.getByLabel("Text", { exact: true }).fill("Weekend");
  await edit.getByRole("button", { name: "Save rule", exact: true }).click();
  await expect(edit).toBeHidden();
  await expect(rules.last()).toContainText("contains “Weekend”");
  await page
    .getByRole("button", { name: "Delete: Description starts with “Book”", exact: true })
    .click();
  await expect(rules).toHaveCount(1);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(rules).toHaveText([/starts with “Book”/, /contains “Weekend”/]);
  await page
    .getByRole("button", { name: "Delete: Description starts with “Book”", exact: true })
    .click();
  await expect(rules).toHaveCount(1);
  // Rules persist in the pod.
  await page.reload();
  await expect(page.locator(".mon-rule")).toHaveText([/Description contains “Weekend”.*Fun/]);
});

// AUTHORED-BY Codex GPT-6.1-Sol
test("monthly envelopes save by keyboard, persist, roll forward and copy into an empty month", async ({
  page,
}, info) => {
  await openMoney(page, "/money");
  const summary = page.getByRole("region", { name: "Budget this month", exact: true });
  await expect(summary).toContainText(/£.* left of £.* budgeted/);
  await summary.getByRole("link", { name: "Open budget", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Budget", exact: true })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Budget month", exact: true })).toContainText(
    "November 2026",
  );
  const currency = page.getByRole("region", { name: "Budget in GBP", exact: true });
  const ready = currency.locator(".mon-budget-ready .mon-big");
  const groceries = currency.getByRole("textbox", {
    name: "Assigned to Groceries (GBP)",
    exact: true,
  });
  // `has` is matched inside each row, so the inner locator must not be rooted at the region.
  const foodRow = currency.getByRole("listitem").filter({
    has: page.getByRole("textbox", { name: "Assigned to Groceries (GBP)", exact: true }),
  });
  const available = foodRow.locator(".mon-envelope-left");
  const minor = (text: string) => BigInt(text.replace(/[^0-9-]/g, ""));
  const readyBefore = minor(await ready.innerText());
  const availableBefore = minor(await available.innerText());
  await expect(groceries).toHaveValue("340.00");
  await groceries.focus();
  await groceries.fill("365.00");
  await groceries.press("Enter");
  await expect(groceries).toHaveValue("365.00");
  await expect(page.locator(".mon-save")).toHaveText("");
  expect(minor(await ready.innerText())).toBe(readyBefore - BigInt(2500));
  expect(minor(await available.innerText())).toBe(availableBefore + BigInt(2500));
  await groceries.fill("9999.00");
  await groceries.press("Escape");
  await expect(groceries).toHaveValue("365.00");
  await page.reload();
  await expect(groceries).toHaveValue("365.00");
  expect(minor(await available.innerText())).toBe(availableBefore + BigInt(2500));
  await shot(page, info, "budget");
  await page.getByRole("button", { name: "Next month", exact: true }).click();
  await expect(page).toHaveURL(/\/money\/budget\?m=2026-12/);
  await expect(
    page.getByRole("heading", { name: "No amounts set for December 2026", exact: true }),
  ).toBeVisible();
  await expect(groceries).toHaveValue("0.00");
  expect(minor(await available.innerText())).toBe(availableBefore + BigInt(2500));
  await page.getByRole("button", { name: "Use last month's amounts", exact: true }).click();
  await expect(groceries).toHaveValue("365.00");
  await expect(page.locator(".mon-save")).toHaveText("");
  await expect(
    page.getByRole("button", { name: "Use last month's amounts", exact: true }),
  ).toHaveCount(0);
  await page.reload();
  await expect(groceries).toHaveValue("365.00");
  await page.getByRole("button", { name: "Previous month", exact: true }).click();
  await expect(page).toHaveURL(/\/money\/budget\?m=2026-11/);
  await expect(groceries).toHaveValue("365.00");
  await page.getByRole("link", { name: "This month", exact: true }).click();
  await expect(page.getByRole("navigation", { name: "Budget month", exact: true })).toContainText(
    "November 2026",
  );
});
