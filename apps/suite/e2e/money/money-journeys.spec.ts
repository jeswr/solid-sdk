// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { expect, type Page, test } from "@playwright/test";
import { seedDemoSession } from "../demo-session";
import { openMoney } from "./open";

test.use({ locale: "en-GB" });
test.beforeEach(async ({ page }) => {
  await seedDemoSession(page);
  await page.clock.setFixedTime(new Date("2026-11-20T12:00:00Z"));
});

const rows = (page: Page) => page.locator(".mon-tx");
const main = (page: Page) => page.getByRole("main");
const h1 = (page: Page, name: string) =>
  expect(page.getByRole("heading", { level: 1, name, exact: true })).toBeVisible();
/** Everything has been written, so the page may be left. */
const saved = (page: Page) => expect(page.locator(".mon-save")).toBeEmpty();
// The shell removes a dialog's history entry just after it closes. A full navigation
// can be cancelled by that history move if the test starts it on the same frame.
async function accountClosed(page: Page) {
  await saved(page);
  await page.waitForFunction(() => !history.state?.suiteLayer);
}
async function choose(page: Page, label: string, value: string | RegExp) {
  await page.getByRole("combobox", { name: label, exact: true }).filter({ visible: true }).click();
  await page.getByRole("option", { name: value, exact: true }).click();
}
async function openFilters(page: Page) {
  const toggle = page.getByRole("button", { name: /^Filters/ });
  if ((await toggle.isVisible()) && (await toggle.getAttribute("aria-expanded")) === "false")
    await toggle.click();
}
async function startAdding(page: Page) {
  await page
    .getByRole("button", { name: "Add transaction", exact: true })
    .filter({ visible: true })
    .first()
    .click();
  return page.getByRole("dialog", { name: "Add transaction", exact: true });
}
async function noSidewaysScroll(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
}
/** Money as it is for someone who has just signed up. */
async function emptyMoney(page: Page) {
  await openMoney(page, "/money");
  await expect(main(page).getByRole("link", { name: "Current account" }).first()).toBeVisible();
  await page.evaluate(async () => {
    const pod = window.__suiteDemoPod;
    if (!pod) throw new Error("Missing demo fixture hook");
    const root = new URL("money/", pod.root).href;
    for (const [url] of pod.snapshot().resources) {
      if (!url.startsWith(root) || url === `${root}.sample-complete`) continue;
      const etag = (await pod.fetch(url)).headers.get("etag") ?? "";
      const gone = await pod.fetch(url, { method: "DELETE", headers: { "if-match": etag } });
      if (!gone.ok) throw new Error(`Can't delete fixture: ${url}`);
    }
  });
  await page.reload();
}
const statement = (lines: readonly string[]) => ({
  name: "statement.csv",
  mimeType: "text/csv",
  buffer: Buffer.from(`Date,Description,Amount\n${lines.join("\n")}\n`),
});
/** From the file to the preview, by the keyboard once it is chosen. */
async function preview(page: Page, lines: readonly string[]) {
  await page.getByLabel("Statement file").setInputFiles(statement(lines));
  const next = page.getByRole("button", { name: "Continue", exact: true });
  await expect(next).toBeEnabled();
  await next.press("Enter");
  // Each step used to leave the keyboard nowhere.
  await expect(page.getByRole("heading", { name: "Preview", exact: true })).toBeFocused();
}

test("first use: an account, a statement, its balance, categories, a rule, and the next month", async ({
  page,
}) => {
  await emptyMoney(page);
  await page.getByRole("button", { name: "Add an account", exact: true }).click();
  const account = page.getByRole("dialog", { name: "Add account", exact: true });
  await account.getByLabel("Account name", { exact: true }).fill("Main");
  await account.getByRole("button", { name: "Add account", exact: true }).click();
  await expect(account).toBeHidden();
  await accountClosed(page);
  await page.goto("/money/import");
  await preview(page, [
    "2026-10-01,OAKWOOD LETTINGS,-900.00",
    "2026-10-03,TESCO STORES 3021,-42.10",
    "2026-10-13,TESCO STORES 3021,-31.00",
  ]);
  await expect(
    page.getByText("3 transactions will come in without a category", { exact: false }),
  ).toBeVisible();
  // On a phone the amount and the category used to be off the side.
  const amount = page.getByRole("region", { name: /^Statement preview/ }).getByText("-£42.10");
  await expect(amount).toBeInViewport();
  await noSidewaysScroll(page);
  await page.getByRole("button", { name: "Import 3 transactions", exact: true }).press("Enter");
  await expect(page.getByRole("heading", { name: "Done", exact: true })).toBeFocused();
  // The account started today with nothing in it, so the bank's figure is asked for here.
  await page.getByRole("button", { name: "Compare with your bank", exact: true }).click();
  const check = page.getByRole("dialog", { name: "Compare with your bank", exact: true });
  await check.getByRole("textbox").fill("512.34");
  await check.getByRole("button", { name: "Correct the opening balance", exact: true }).click();
  await expect(check).toBeHidden();
  await expect(page.getByText("Money now has £512.34 in Main.")).toBeVisible();

  await page.getByRole("link", { name: "Sort 3 without a category", exact: true }).click();
  await expect(rows(page)).toHaveCount(3);
  await page
    .getByRole("button", { name: "Category for TESCO STORES 3021: none", exact: true })
    .first()
    .click();
  const picker = page.getByRole("dialog", { name: "Choose a category", exact: true });
  await picker.getByRole("button", { name: "Add common categories", exact: true }).click();
  await expect(picker.getByRole("button", { name: "Groceries", exact: true })).toBeVisible();
  await picker.getByRole("searchbox", { name: "Find a category", exact: true }).fill("groc");
  await picker.getByRole("searchbox", { name: "Find a category", exact: true }).press("Enter");
  await page.getByRole("button", { name: "File 1 more", exact: true }).click();
  await page.getByRole("button", { name: "Always", exact: true }).click();
  await expect(rows(page)).toHaveCount(1);
  // A category that isn't there yet is made where it is needed.
  await page
    .getByRole("button", { name: "Category for OAKWOOD LETTINGS: none", exact: true })
    .click();
  await picker.getByRole("searchbox", { name: "Find a category", exact: true }).fill("The flat");
  await picker.getByRole("button", { name: "Add “The flat”", exact: true }).click();
  await expect(rows(page)).toHaveCount(0);
  await saved(page);

  await page.goto("/money/import");
  await preview(page, ["2026-11-04,TESCO STORES 3021,-55.10", "2026-11-13,Kiosk,-2.00"]);
  await expect(
    page.getByRole("combobox", { name: "Category for TESCO STORES 3021, row 1", exact: true }),
  ).toHaveText("Groceries");
  await expect(page.getByText("1 transaction will come in without a category")).toBeVisible();
});

test("money received is added, and one payment is corrected in every part, deleted and undone", async ({
  page,
}) => {
  await openMoney(page, "/money/transactions");
  const add = await startAdding(page);
  await add.getByRole("radio", { name: "Received", exact: true }).check();
  await add.getByLabel("Amount (GBP)", { exact: true }).fill("20");
  await add.getByRole("combobox", { name: "Received from", exact: true }).fill("Grandma");
  await add.getByRole("button", { name: "Add transaction", exact: true }).click();
  await expect(add).toBeHidden();
  const row = rows(page).filter({ hasText: "Grandma" });
  await expect(row).toContainText("+£20.00");
  await row.locator(".mon-row-open").click();
  const edit = page.getByRole("dialog", { name: "Edit transaction", exact: true });
  await edit.getByLabel("Amount (GBP)", { exact: true }).fill("25.50");
  await edit.getByLabel("Date", { exact: true }).fill("2026-10-30");
  await edit.getByLabel("Note (optional)", { exact: true }).fill("Birthday");
  await choose(page, "Account", "Savings");
  await choose(page, "Category", "Gifts");
  await edit.getByRole("button", { name: "Save changes", exact: true }).click();
  await expect(edit).toBeHidden();
  await saved(page);
  await page.goto("/money/transactions?q=Birthday");
  await expect(rows(page)).toHaveCount(1);
  for (const part of ["Grandma", "+£25.50", "Gifts"]) await expect(row).toContainText(part);
  await expect(page.getByRole("region", { name: "Fri 30 Oct", exact: true })).toBeVisible();
  await row.locator(".mon-row-open").click();
  await expect(edit).toContainText("In Savings.");
  await edit.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(rows(page)).toHaveCount(0);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(rows(page)).toHaveCount(1);
});

test("a month is looked up, and the view is still there after a reload and after Back", async ({
  page,
}) => {
  await openMoney(page, "/money/transactions");
  await expect(rows(page).first()).toBeVisible();
  await openFilters(page);
  await choose(page, "Period", "October 2026");
  await choose(page, "Direction", "Money in");
  await expect(page).toHaveURL(/period=2026-10&direction=in/);
  const bar = page.getByRole("status").filter({ hasText: /^[\d,]+ transactions?/ });
  const before = await bar.innerText();
  await page.reload();
  await expect(bar).toHaveText(before);
  await page.goto("/money/budget");
  await h1(page, "Budget");
  await page.goBack();
  await expect(bar).toHaveText(before);
});

test("filing one payment after another stays in the list", async ({ page }) => {
  await openMoney(page, "/money/transactions?category=uncategorised");
  await expect(rows(page).first()).toBeVisible();
  const count = await rows(page).count();
  const guess = page.getByRole("button", { name: /^File .* under / }).first();
  await guess.press("Enter");
  await expect(rows(page)).toHaveCount(count - 1);
  await expect(page.locator("[data-category]:focus")).toHaveCount(1);
});

test("what food cost last month, whether that is going up, and what is safe to spend", async ({
  page,
}) => {
  await openMoney(page, "/money");
  await expect(page.getByRole("region", { name: "Safe to spend", exact: true })).toContainText(
    /£[\d,.]+Until payday, .*About £[\d,]+ a day/,
  );
  await page.goto("/money/reports");
  await page.getByRole("radio", { name: "Last month", exact: true }).check();
  const food = page
    .getByRole("region", { name: "Spending by category", exact: true })
    .getByRole("listitem")
    .filter({ has: page.getByRole("link", { name: "Food", exact: true }) });
  await expect(food).toContainText(/£[\d,.]+ (more|less) than the month before/);
  await food.getByRole("link", { name: "Food", exact: true }).click();
  await page.getByRole("button", { name: "Month by month", exact: true }).click();
  await expect(page.getByRole("list", { name: "Money by month", exact: true })).toBeVisible();
});

test("a category that is over is covered from another, and Undo takes it back", async ({
  page,
}) => {
  await openMoney(page, "/money/budget");
  const fun = page.getByRole("textbox", { name: "Assigned to Fun (GBP)", exact: true });
  const cover = page.getByRole("button", { name: "Cover Fun", exact: true });
  await fun.fill("-900");
  await fun.press("Enter");
  await expect(cover).toBeVisible();
  await saved(page);
  await cover.click();
  const dialog = page.getByRole("dialog", { name: "Cover Fun", exact: true });
  await expect(dialog.getByLabel("Amount (GBP)", { exact: true })).toBeFocused();
  await dialog.getByLabel("Amount (GBP)", { exact: true }).fill("10");
  await dialog.getByRole("button", { name: "Move money", exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText(/^Moved £10\.00 from .* to Fun$/)).toBeVisible();
  await expect(fun).toHaveValue("-890.00");
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(fun).toHaveValue("-900.00");
  await noSidewaysScroll(page);
});

test("a price rise is pointed out where bills are listed, and leads to the payments", async ({
  page,
}) => {
  await emptyMoney(page);
  await page.getByRole("button", { name: "Add an account", exact: true }).click();
  const account = page.getByRole("dialog", { name: "Add account", exact: true });
  await account.getByLabel("Account name", { exact: true }).fill("Main");
  await account.getByRole("button", { name: "Add account", exact: true }).click();
  await expect(account).toBeHidden();
  await accountClosed(page);
  await page.goto("/money/import");
  await preview(page, [
    "2026-08-03,Songbird Music,-9.99",
    "2026-09-03,Songbird Music,-9.99",
    "2026-10-03,Songbird Music,-9.99",
    "2026-11-03,Songbird Music,-11.99",
  ]);
  await page.getByRole("button", { name: "Import 4 transactions", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Done", exact: true })).toBeVisible();
  await page.goto("/money/recurring");
  // The total counts the new price, as the change beside the bill does.
  await expect(page.getByText("Bills in the next 30 days: £11.99 · 1 went up")).toBeVisible();
  const bill = page.getByRole("region", { name: "Bills", exact: true }).getByRole("listitem");
  await expect(bill).toContainText("Up £2.00, from £9.99 to £11.99 on Tue 3 Nov");
  await bill.getByRole("link", { name: "Songbird Music", exact: true }).click();
  await expect(rows(page)).toHaveCount(4);
});

test("one lower payment doesn't lower what a bill is expected to cost", async ({ page }) => {
  await emptyMoney(page);
  await page.getByRole("button", { name: "Add an account", exact: true }).click();
  const account = page.getByRole("dialog", { name: "Add account", exact: true });
  await account.getByLabel("Account name", { exact: true }).fill("Main");
  await account.getByRole("button", { name: "Add account", exact: true }).click();
  await expect(account).toBeHidden();
  await accountClosed(page);
  await page.goto("/money/import");
  await preview(page, [
    "2026-08-03,Corner Gym,-20",
    "2026-09-03,Corner Gym,-20",
    "2026-10-03,Corner Gym,-20",
    "2026-11-03,Corner Gym,-12",
  ]);
  await page.getByRole("button", { name: "Import 4 transactions", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Done", exact: true })).toBeVisible();
  await page.goto("/money/recurring");
  // The next one used to be shown as £12, which made safe to spend too high.
  await expect(page.getByText("Bills in the next 30 days: £20.00", { exact: true })).toBeVisible();
  const bill = page.getByRole("region", { name: "Bills", exact: true }).getByRole("listitem");
  await expect(bill).toContainText("Down £8.00, from £20.00 to £12.00");
  await expect(bill).toContainText("Counted as £20.00 until it repeats.");
});

test("an account made by mistake is renamed, deleted and brought back; one in use says why not", async ({
  page,
}) => {
  await openMoney(page, "/money/accounts");
  await main(page).getByRole("button", { name: "Add account", exact: true }).click();
  const add = page.getByRole("dialog", { name: "Add account", exact: true });
  await add.getByLabel("Account name", { exact: true }).fill("Mistake");
  await add.getByRole("button", { name: "Add account", exact: true }).click();
  await expect(add).toBeHidden();
  await main(page).getByRole("link", { name: "Mistake", exact: true }).first().click();
  const rename = page.getByRole("button", { name: "Rename account", exact: true });
  const dialog = page.getByRole("dialog", { name: "Rename account", exact: true });
  await rename.click();
  await dialog.getByLabel("Account name", { exact: true }).fill("Old pot");
  await dialog.getByRole("button", { name: "Save name", exact: true }).click();
  await h1(page, "Old pot");
  await expect(dialog).toBeHidden();
  await rename.click();
  await dialog.getByRole("button", { name: "Delete account", exact: true }).click();
  await h1(page, "Accounts");
  const link = main(page).getByRole("link", { name: "Old pot", exact: true });
  await expect(link).toHaveCount(0);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(link).toHaveCount(1);
  await main(page).getByRole("link", { name: "Savings", exact: true }).first().click();
  await rename.click();
  await expect(dialog).toContainText(/To delete this account, first move or delete its \d+/);
});

test("an unused category goes at once with Undo, and one in use is merged into another", async ({
  page,
}) => {
  await openMoney(page, "/money/categories");
  const item = (name: string) => page.getByRole("treeitem", { name: new RegExp(`^${name},`) });
  await page.getByRole("button", { name: "Add category", exact: true }).click();
  const add = page.getByRole("dialog", { name: "Add category", exact: true });
  await add.getByLabel("Category name", { exact: true }).fill("Walks");
  await add.getByRole("button", { name: "Create category", exact: true }).click();
  await expect(add).toBeHidden();
  await page.getByRole("button", { name: "Delete Walks", exact: true }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(item("Walks")).toHaveCount(0);
  await expect(page.locator('[role="treeitem"]:focus')).toHaveCount(1);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(item("Walks")).toBeVisible();
  await saved(page);
  await page.getByRole("button", { name: "Delete Coffee", exact: true }).click();
  const merge = page.getByRole("dialog", { name: "Delete Coffee?", exact: true });
  await choose(page, "Move them to", "Eating out");
  await merge.getByRole("button", { name: "Move and delete", exact: true }).click();
  await expect(page.getByText("Merged “Coffee” into “Eating out”")).toBeVisible();
  await expect(item("Coffee")).toHaveCount(0);
  await saved(page);
  await page.goto("/money/budget");
  // Its budget went along: nothing is left behind under a category that is gone.
  await expect(
    page.getByRole("textbox", { name: "Assigned to Eating out (GBP)", exact: true }),
  ).toHaveValue("190.00");
  await expect(page.getByText(/^Removed category/)).toHaveCount(0);
});

test("a category with only a budget asks where that goes, and Income stays while others are under it", async ({
  page,
}) => {
  await openMoney(page, "/money/categories");
  await page.getByRole("button", { name: "Add category", exact: true }).click();
  const add = page.getByRole("dialog", { name: "Add category", exact: true });
  await add.getByLabel("Category name", { exact: true }).fill("Holiday");
  await add.getByRole("button", { name: "Create category", exact: true }).click();
  await expect(add).toBeHidden();
  await saved(page);
  await page.goto("/money/budget");
  const amount = page.getByRole("textbox", { name: "Assigned to Holiday (GBP)", exact: true });
  await amount.fill("200");
  await amount.press("Enter");
  await saved(page);
  await page.goto("/money/categories");
  await page.getByRole("button", { name: "Delete Holiday", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Delete Holiday?", exact: true });
  await expect(dialog).toContainText("It has a budget.");
  await choose(page, "Move them to", "Ready to assign");
  await dialog.getByRole("button", { name: "Delete category", exact: true }).click();
  await expect(page.getByText("Deleted “Holiday”")).toBeVisible();
  await saved(page);
  await page.goto("/money/budget");
  await h1(page, "Budget");
  await expect(page.getByText(/^Removed category/)).toHaveCount(0);
  await page.goto("/money/categories");
  await page.getByRole("button", { name: "Delete Income", exact: true }).click();
  const income = page.getByRole("dialog", { name: "Delete Income?", exact: true });
  await expect(income).toContainText("under Income. Delete or merge");
  await expect(income.getByRole("button", { name: "Move and delete", exact: true })).toHaveCount(0);
});

test("how much of a budget is spent still shows in high contrast mode", async ({ page }) => {
  await page.emulateMedia({ forcedColors: "active" });
  await openMoney(page, "/money/budget");
  const track = page.locator(".mon-progress .mon-bar-track").first();
  await expect(track).toBeVisible();
  const colours = await track.evaluate((node) => {
    const fill = node.firstElementChild;
    if (!fill) throw new Error("Expected a bar");
    return [getComputedStyle(node).backgroundColor, getComputedStyle(fill).backgroundColor];
  });
  // Both used to be painted in the page's own colour.
  expect(colours[0]).not.toBe(colours[1]);
});
async function holidayBudget(page: Page, pay: string) {
  await emptyMoney(page);
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await button("Add an account").click();
  const account = page.getByRole("dialog", { name: "Add account", exact: true });
  await account.getByLabel("Account name", { exact: true }).fill("Main");
  await account.getByRole("button", { name: "Add account", exact: true }).click();
  await expect(account).toBeHidden();
  await accountClosed(page);
  await page.goto("/money/transactions");
  const add = await startAdding(page);
  await add.getByRole("radio", { name: "Received" }).check();
  await add.getByLabel("Amount (GBP)", { exact: true }).fill(pay);
  await add.getByRole("combobox", { name: "Received from" }).fill("Pay");
  await add.getByRole("button", { name: "Add transaction", exact: true }).click();
  await expect(add).toBeHidden();
  await saved(page);
  await page.goto("/money/categories");
  await button("Add category").first().click();
  const category = page.getByRole("dialog", { name: "Add category" });
  await category.getByLabel("Category name").fill("Holiday");
  await button("Create category").click();
  await expect(category).toBeHidden();
  await saved(page);
  await page.goto("/money/budget");
  const amount = page.getByRole("textbox", { name: "Assigned to Holiday (GBP)" });
  return { button, amount };
}

async function otherTab(page: Page, path: string) {
  const tab = await page.context().newPage();
  await tab.clock.setFixedTime(new Date("2026-11-20T12:00:00Z"));
  await openMoney(tab, path);
  return tab;
}

test("two months open in different tabs cannot both set aside the same £100", async ({ page }) => {
  const { button, amount } = await holidayBudget(page, "100");
  await button("Set target for Holiday (GBP)").press("Enter");
  const editor = page.getByRole("dialog", { name: "Target for Holiday" });
  await editor.getByLabel("Target amount (GBP)", { exact: true }).fill("100");
  await button("Save target").press("Enter");
  await expect(editor).toBeHidden();
  await button("Next month").press("Enter");
  await expect(page).toHaveURL(/m=2026-12/);
  const other = await otherTab(page, "/money/budget?m=2027-01");
  const offer = "Set aside £100.00 for Holiday";
  const later = other.getByRole("button", { name: offer, exact: true });
  await expect(later).toBeEnabled();
  // Hold the pool until both tabs have submitted the full amount from the same starting balance.
  const name = await page.evaluate(async () => {
    const pod = window.__suiteDemoPod;
    if (!pod) throw new Error("Missing demo pod");
    const key = `money:ready:${new URL("money/", pod.root).href}:GBP`;
    await new Promise<void>((resolve, reject) => {
      void navigator.locks
        .request(
          key,
          () =>
            new Promise<void>((release) => {
              window.addEventListener("release-money", () => release(), { once: true });
              resolve();
            }),
        )
        .catch(reject);
    });
    return key;
  });
  const pending = () =>
    page.evaluate(
      async (key) =>
        (await navigator.locks.query()).pending?.filter((entry) => entry.name === key).length,
      name,
    );
  try {
    await button(offer).press("Enter");
    await expect.poll(pending).toBe(1);
    await later.press("Enter");
    await expect.poll(pending).toBe(2);
  } finally {
    await page.evaluate(() => window.dispatchEvent(new Event("release-money")));
  }
  await expect(amount).toHaveValue("100.00");
  await expect(other.getByText(/This item changed elsewhere/)).toBeVisible();
  await saved(page);
  await saved(other);
  await other.reload();
  await expect(other.getByRole("textbox", { name: "Assigned to Holiday (GBP)" })).toHaveValue(
    "0.00",
  );
  await expect(other.locator(".mon-budget-ready")).toContainText("£0.00");
  await expect(later).toHaveCount(0);
  await noSidewaysScroll(other);
});

test("a dated target takes only what is ready, survives a reload and carries forward after Undo", async ({
  page,
}) => {
  const { button, amount } = await holidayBudget(page, "35");
  await amount.fill("5");
  await amount.press("Enter");
  await expect(amount).toHaveValue("5.00");
  await saved(page);
  await button("Set target for Holiday (GBP)").press("Enter");
  const editor = page.getByRole("dialog", { name: "Target for Holiday", exact: true });
  const total = editor.getByLabel("Target amount (GBP)", { exact: true });
  await expect(total).toBeFocused();
  await total.fill("180");
  await editor.getByRole("radio", { name: "By a date", exact: true }).press("Space");
  await editor.getByLabel("Target date", { exact: true }).fill("2027-01-31");
  await expect(editor).toContainText("£55.00 needed this month");
  await noSidewaysScroll(page);
  await button("Save target").press("Enter");
  await expect(editor).toBeHidden();
  const launch = button("Edit target for Holiday (GBP)");
  await expect(launch).toBeFocused();
  await page.reload();
  const set = button("Set aside £30.00 for Holiday");
  await set.press("Enter");
  await expect(amount).toHaveValue("35.00");
  await expect(launch).toBeFocused();
  await expect(page.getByText("£25.00 needed this month")).toBeVisible();
  await expect(set).toHaveCount(0);
  await button("Undo").click();
  await expect(amount).toHaveValue("5.00");
  await saved(page);
  await button("Next month").click();
  await expect(page.getByText("£87.50 needed this month")).toBeVisible();
  await noSidewaysScroll(page);
});

test("funding Undo leaves the balance with a category merged in another tab", async ({ page }) => {
  const { button, amount } = await holidayBudget(page, "100");
  await amount.fill("50");
  await amount.press("Enter");
  await saved(page);
  await button("Next month").press("Enter");
  await expect(amount).toHaveValue("0.00");
  await amount.fill("-50");
  await amount.press("Enter");
  await saved(page);
  await button("Set target for Holiday (GBP)").press("Enter");
  const editor = page.getByRole("dialog", { name: "Target for Holiday", exact: true });
  await editor.getByLabel("Target amount (GBP)", { exact: true }).fill("50");
  await editor.getByRole("radio", { name: "By a date", exact: true }).press("Space");
  await editor.getByLabel("Target date", { exact: true }).fill("2026-12-31");
  await button("Save target").press("Enter");
  await expect(editor).toBeHidden();
  const other = await otherTab(page, "/money/categories");
  await other.getByRole("button", { name: "Add category", exact: true }).first().click();
  const add = other.getByRole("dialog", { name: "Add category" });
  await add.getByLabel("Category name").fill("Travel");
  await add.getByRole("button", { name: "Create category" }).click();
  await expect(add).toBeHidden();
  await saved(other);
  await button("Set aside £50.00 for Holiday").press("Enter");
  await expect(amount).toHaveValue("0.00");
  await expect(button("Undo")).toBeVisible();
  await other.getByRole("button", { name: "Delete Holiday", exact: true }).click();
  await choose(other, "Move them to", "Travel");
  await other.getByRole("button", { name: "Move and delete" }).click();
  await expect(other.getByText("Merged “Holiday” into “Travel”")).toBeVisible();
  await button("Undo").press("Enter");
  await expect(page.getByText(/This item changed elsewhere/)).toBeVisible();
  await saved(page);
  await page.reload();
  await expect(page.locator(".mon-budget-ready")).toContainText("£50.00");
  await expect(amount).toHaveCount(0);
  await expect(page.getByText(/^Removed category/)).toHaveCount(0);
  await noSidewaysScroll(page);
});

test("a deadline target only asks for the gap after moving money out of a surplus", async ({
  page,
}) => {
  const { button, amount } = await holidayBudget(page, "250");
  await amount.fill("200");
  await amount.press("Enter");
  await expect(amount).toHaveValue("200.00");
  await saved(page);
  await button("Next month").press("Enter");
  await expect(amount).toHaveValue("0.00");
  await amount.fill("-80");
  await amount.press("Enter");
  await expect(amount).toHaveValue("-80.00");
  await saved(page);
  await button("Set target for Holiday (GBP)").press("Enter");
  const editor = page.getByRole("dialog", { name: "Target for Holiday", exact: true });
  await editor.getByLabel("Target amount (GBP)", { exact: true }).fill("100");
  await editor.getByRole("radio", { name: "By a date", exact: true }).press("Space");
  await editor.getByLabel("Target date", { exact: true }).fill("2027-01-31");
  await button("Save target").press("Enter");
  await expect(editor).toBeHidden();
  await expect(button("Edit target for Holiday (GBP)")).toHaveAccessibleDescription(
    /Funded this month/,
  );
  await expect(page.getByRole("button", { name: /^Set aside / })).toHaveCount(0);
  await amount.fill("-120");
  await amount.press("Enter");
  await saved(page);
  await expect(button("Set aside £20.00 for Holiday")).toBeEnabled();
  await noSidewaysScroll(page);
});

test("monthly and yearly targets can be edited, cancelled and removed without touching the budget", async ({
  page,
}) => {
  await openMoney(page, "/money/budget");
  const assigned = page.getByRole("textbox", { name: "Assigned to Fun (GBP)" });
  const launch = page.getByRole("button", { name: "Edit target for Fun (GBP)" });
  await page.getByRole("button", { name: "Set target for Fun (GBP)" }).click();
  const editor = page.getByRole("dialog", { name: "Target for Fun", exact: true });
  const amount = editor.getByLabel("Target amount (GBP)", { exact: true });
  await amount.fill("120");
  await expect(editor).toContainText("£40.00 needed this month");
  await amount.press("Escape");
  await page.getByRole("button", { name: "Keep editing" }).click();
  await expect(amount).toHaveValue("120");
  await editor.getByRole("button", { name: "Save target" }).click();
  await expect(editor).toBeHidden();
  await launch.click();
  await expect(amount).toHaveValue("120.00");
  await amount.fill("2400");
  await editor.getByRole("radio", { name: "Yearly" }).check();
  await editor.getByRole("button", { name: "Save target" }).click();
  await expect(editor).toBeHidden();
  await expect(launch).toContainText("yearly");
  await expect(assigned).toHaveValue("80.00");
  await launch.click();
  await editor.getByRole("button", { name: "Remove target" }).click();
  await expect(page.getByText("Removed the target for Fun")).toBeVisible();
  await expect(launch).toHaveCount(0);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(launch).toContainText("yearly");
  await saved(page);
  await page.reload();
  await expect(launch).toContainText("yearly");
  await expect(assigned).toHaveValue("80.00");
  await noSidewaysScroll(page);
});
test("a first budget can start with common categories, income and the first assignment on one page", async ({
  page,
}) => {
  await emptyMoney(page);
  await page.getByRole("button", { name: "Add an account", exact: true }).click();
  const account = page.getByRole("dialog", { name: "Add account", exact: true });
  await account.getByLabel("Account name", { exact: true }).fill("Current");
  await account.getByLabel("Opening balance", { exact: true }).fill("500");
  await account.getByLabel("Opening date", { exact: true }).fill("2026-11-01");
  await account.getByRole("button", { name: "Add account", exact: true }).click();
  await expect(account).toBeHidden();
  await accountClosed(page);
  await page.goto("/money/budget");
  const common = page.getByRole("button", { name: "Add common categories" });
  await common.press("Enter");
  await expect(common).toHaveCount(0);
  await expect(main(page).getByText(/Opening balances/)).toBeVisible();
  const ready = page.locator(".mon-budget-ready");
  await expect(ready).toContainText("£0.00");
  await saved(page);
  await main(page).getByRole("button", { name: "Record income" }).press("Enter");
  const add = page.getByRole("dialog", { name: "Add transaction", exact: true });
  await expect(add.getByRole("radio", { name: "Received", exact: true })).toBeChecked();
  await add.getByLabel("Amount (GBP)", { exact: true }).fill("220");
  await add.getByRole("combobox", { name: "Received from", exact: true }).fill("Pay");
  await add.getByRole("button", { name: "Add transaction", exact: true }).click();
  await expect(add).toBeHidden();
  await expect(ready).toContainText("£220.00");
  await main(page).getByRole("button", { name: "Set an amount", exact: true }).press("Enter");
  await expect(page.getByRole("textbox", { name: /^Assigned to / }).first()).toBeFocused();
  const amount = page.getByRole("textbox", { name: "Assigned to Groceries (GBP)" });
  await amount.fill("80.25");
  await amount.press("Enter");
  await expect(ready).toContainText("£139.75");
  await saved(page);
  await page.reload();
  await expect(amount).toHaveValue("80.25");
  await expect(ready).toContainText("£139.75");
  await noSidewaysScroll(page);
});
test("monthly review links to a shortfall, then to just the payments left out of the budget", async ({
  page,
}) => {
  await openMoney(page, "/money/budget");
  const assigned = page.getByRole("textbox", { name: "Assigned to Fun (GBP)" });
  await page.getByRole("button", { name: "Set target for Fun (GBP)" }).click();
  const dialog = page.getByRole("dialog", { name: "Target for Fun" });
  await dialog.getByLabel("Target amount (GBP)", { exact: true }).fill("150");
  await dialog.getByRole("button", { name: "Save target" }).click();
  await expect(dialog).toBeHidden();
  const summary = page.locator(".mon-budget-review summary").first();
  await summary.press("Enter");
  const jump = page.getByRole("button", { name: "Review Fun (GBP)" });
  await expect(jump).toContainText("£70.00 to target");
  await jump.press("Enter");
  await expect(assigned).toBeFocused();
  await expect(assigned).toBeInViewport({ ratio: 0.99 });
  await assigned.fill("150");
  await assigned.press("Enter");
  await expect(jump).toHaveCount(0);
  await saved(page);
  await noSidewaysScroll(page);
  const link = page.getByRole("link", { name: "Choose categories" });
  await expect(link.locator("..")).toContainText("4 payments have no category");
  await link.click();
  await expect(page).toHaveURL(/category=unassigned/);
  await expect(page).toHaveURL(/direction=out/);
  await expect(page).toHaveURL(/to=2026-11-30/);
  await expect(rows(page)).toHaveCount(4);
  await page.reload();
  await expect(rows(page)).toHaveCount(4);
  await noSidewaysScroll(page);
});
test("only the tab that wrote an assignment can undo it", async ({ page }) => {
  const next = "/money/budget?m=2026-12";
  const amount = (tab: Page) => tab.getByRole("textbox", { name: "Assigned to Fun (GBP)" });
  const undo = (tab: Page) => tab.getByRole("button", { name: "Undo assignment for Fun (GBP)" });
  await openMoney(page, next);
  await expect(amount(page)).toHaveValue("0.00");
  const other = await otherTab(page, next);
  await expect(amount(other)).toHaveValue("0.00");
  await amount(page).fill("100");
  await amount(other).fill("100");
  await amount(other).press("Enter");
  await expect(undo(other)).toBeEnabled();
  await amount(page).press("Enter");
  await expect(amount(page)).toHaveValue("100.00");
  await saved(page);
  await expect(undo(page)).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Restore 100 / })).toHaveCount(0);
  await undo(other).press("Enter");
  await saved(other);
  await expect(amount(other)).toHaveValue("0.00");
  await page.reload();
  await expect(amount(page)).toHaveValue("0.00");
  await noSidewaysScroll(page);
});

test("an assignment lost to a concurrent change can be restored, retried and undone", async ({
  page,
}) => {
  await openMoney(page, "/money/budget");
  const amount = page.getByRole("textbox", { name: "Assigned to Fun (GBP)" });
  await expect(amount).toHaveValue("80.00");
  await amount.fill("27.4");
  // Simulate another client clearing this month's plan on this test's private demo pod.
  await page.evaluate(async () => {
    const pod = window.__suiteDemoPod;
    if (!pod) throw new Error("Missing demo pod");
    const url = new URL("money/budgets/2026-11.ttl", pod.root).href;
    const etag = (await pod.fetch(url)).headers.get("etag");
    if (!etag) throw new Error("No demo budget");
    const removed = await pod.fetch(url, { method: "DELETE", headers: { "if-match": etag } });
    if (!removed.ok) throw new Error("Could not clear the demo budget");
  });
  await amount.press("Enter");
  const restore = page.getByRole("button", { name: "Restore 27.4 for Fun (GBP)" });
  await expect(restore).toBeVisible();
  await expect(amount).toHaveValue("0.00");
  await noSidewaysScroll(page);
  await restore.press("Enter");
  await expect(amount).toBeFocused();
  await expect(amount).toHaveValue("27.4");
  await amount.press("Enter");
  const undo = page.getByRole("button", { name: "Undo assignment for Fun (GBP)" });
  await expect(undo).toBeEnabled();
  await expect(amount).toHaveValue("27.40");
  await undo.press("Enter");
  await saved(page);
  await expect(amount).toHaveValue("0.00");
  await page.reload();
  await expect(amount).toHaveValue("0.00");
  await noSidewaysScroll(page);
});
test("copying a month gives a cost preview and Undo keeps later edits", async ({ page }) => {
  await openMoney(page, "/money/budget?m=2026-12");
  const previous = page.getByRole("button", { name: "Use last month's amounts", exact: true });
  const usual = page.getByRole("button", { name: "Start from your usual spending", exact: true });
  await expect(previous).toHaveAccessibleDescription(/£.*(?:over-assigned|left to assign)/);
  await expect(usual).toHaveAccessibleDescription(/£.*(?:over-assigned|left to assign)/);
  await noSidewaysScroll(page);
  const groceries = page.getByRole("textbox", { name: "Assigned to Groceries (GBP)" });
  const fun = page.getByRole("textbox", { name: "Assigned to Fun (GBP)" });
  const undo = page.getByRole("button", { name: "Undo copied amounts" });
  await usual.press("Enter");
  await expect(undo).toBeEnabled();
  await undo.click();
  await expect(groceries).toHaveValue("0.00");
  await saved(page);
  await previous.click();
  await expect(groceries).toHaveValue("340.00");
  await expect(fun).toHaveValue("80.00");
  await expect(undo).toBeEnabled();
  await fun.fill("55.20");
  await fun.press("Enter");
  await expect(page.getByRole("button", { name: "Undo assignment for Fun (GBP)" })).toBeEnabled();
  await undo.press("Enter");
  await expect(undo).toHaveCount(0);
  await expect(groceries).toHaveValue("0.00");
  await expect(fun).toHaveValue("55.20");
  await saved(page);
  await page.reload();
  await expect(groceries).toHaveValue("0.00");
  await expect(fun).toHaveValue("55.20");
  await noSidewaysScroll(page);
});
test("targets stay with their category through a merge, a deletion and Undo", async ({ page }) => {
  await openMoney(page, "/money/categories");
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await button("Add category").click();
  await page.getByLabel("Category name", { exact: true }).fill("Walks");
  await button("Create category").click();
  await expect(page.getByRole("dialog")).toBeHidden();
  await accountClosed(page);
  await page.goto("/money/budget");
  const goals = [
    ["Walks", "28"],
    ["Coffee", "70"],
    ["Eating out", "160"],
  ] as const;
  for (const [name, total] of goals) {
    await button(`Set target for ${name} (GBP)`).press("Enter");
    await page.getByLabel("Target amount (GBP)").fill(total);
    await button("Save target").click();
    await expect(page.getByRole("dialog")).toBeHidden();
    await accountClosed(page);
  }
  await page.goto("/money/categories");
  for (const name of ["Walks", "Coffee"]) {
    await button(`Delete ${name}`).click();
    const dialog = page.getByRole("dialog", { name: `Delete ${name}?` });
    await expect(dialog).toContainText("Its target will be hidden. Undo brings it back.");
    if (name === "Walks") {
      await expect(dialog.getByRole("combobox")).toHaveCount(0);
      await button("Delete category").click();
    } else {
      await choose(page, "Move them to", "Eating out");
      await button("Move and delete").click();
    }
    await expect(dialog).toBeHidden();
    await expect(button(`Delete ${name}`)).toHaveCount(0);
    await button("Undo").press("Enter");
    await expect(button(`Delete ${name}`)).toBeVisible();
    await expect(button("Undo")).toHaveCount(0);
    await saved(page);
  }
  await page.goto("/money/budget");
  for (const [name, total] of goals)
    await expect(button(`Edit target for ${name} (GBP)`)).toContainText(`£${total}.00 monthly`);
  await noSidewaysScroll(page);
});
