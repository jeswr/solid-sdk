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

test("Overview compares with last month only when Money has records of all of it", async ({
  page,
}) => {
  await openMoney(page, "/money");
  const spent = page.getByRole("region", { name: "Spent in November", exact: true });
  await expect(spent).toContainText(/(more|less) than this point in October/);
  // As for someone whose first statement starts in October: nothing is known from before it.
  await page.evaluate(async () => {
    const pod = window.__suiteDemoPod;
    if (!pod) throw new Error("Missing demo fixture hook");
    const months = new URL("money/transactions/", pod.root).href;
    for (const [url] of pod.snapshot().resources) {
      if (!url.startsWith(months) || !url.endsWith(".ttl") || url.endsWith("2026-11.ttl")) continue;
      const etag = (await pod.fetch(url)).headers.get("etag") ?? "";
      const gone = await pod.fetch(url, { method: "DELETE", headers: { "if-match": etag } });
      if (!gone.ok) throw new Error(`Can't delete fixture: ${url}`);
    }
  });
  await page.reload();
  await expect(spent).toContainText("Nothing recorded in October to compare with yet.");
  await page
    .getByRole("button", { name: "Add transaction", exact: true })
    .filter({ visible: true })
    .first()
    .click();
  const add = page.getByRole("dialog", { name: "Add transaction", exact: true });
  await add.getByLabel("Amount (GBP)", { exact: true }).fill("20");
  await add.getByRole("combobox", { name: "Paid to", exact: true }).fill("Corner Shop");
  await add.getByLabel("Date", { exact: true }).fill("2026-10-12");
  await add.getByRole("button", { name: "Add transaction", exact: true }).click();
  await expect(add).toBeHidden();
  await expect(spent).toContainText(
    "Money's records start on 12 Oct 2026, partway through the same days last month.",
  );
  await expect(spent).not.toContainText("this point in October");
  await expect(page.getByRole("region", { name: "Where it went", exact: true })).not.toContainText(
    "this point in October",
  );
});

test("what is typed in the search box is suggested at once, and opens itself", async ({ page }) => {
  await openMoney(page, "/money/budget");
  const heading = (name: string) =>
    expect(page.getByRole("heading", { level: 1, name, exact: true })).toBeVisible();
  const box = page.getByRole("combobox", { name: "Search in Money", exact: true });
  const matches = page
    .getByRole("group", { name: "Matches in Money", exact: true })
    .getByRole("option");
  const type = async (text: string) => {
    if (!(await box.isVisible()))
      await page.getByRole("button", { name: "Search in Money", exact: true }).click();
    // The box keeps what was typed, and the same words again would be no change.
    await box.fill("");
    await box.fill(text);
  };
  await heading("Budget");
  await type("savings");
  await matches.filter({ hasText: "Account" }).first().click();
  await heading("Savings");

  await type("coffee");
  // The category has the name itself, so it goes before who it was paid to and each payment.
  await expect(matches.first()).toContainText("Category in Food");
  await matches.first().click();
  await heading("Transactions");
  await expect(page.locator(".mon-tx").first()).toBeVisible();
  expect(new URL(page.url()).searchParams.get("category")).toContain("categories.ttl#");

  await type("pilot");
  await matches
    .filter({ hasText: /\d+ transactions/ })
    .first()
    .click();
  await expect(page.getByText("Results for “Pilot Light Coffee”")).toBeVisible();

  // One payment opens over that list, by the keyboard too, and a reload doesn't open it again.
  await type("pilot");
  await expect(matches.nth(1)).toBeVisible();
  await box.press("ArrowDown");
  await box.press("ArrowDown");
  await expect(matches.nth(1)).toHaveAttribute("aria-selected", "true");
  await expect(matches.nth(1)).toContainText("SQ *PILOT LIGHT 4471");
  await page.keyboard.press("Enter");
  const sheet = page.getByRole("dialog", { name: "Edit transaction", exact: true });
  await expect(sheet.getByRole("combobox", { name: "Paid to", exact: true })).toHaveValue(
    "SQ *PILOT LIGHT 4471",
  );
  await expect(page).toHaveURL(/\/money\/transactions\?q=SQ[+][*]PILOT[+]LIGHT[+]4471$/);
  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();
  await expect(page.getByText("Results for “SQ *PILOT LIGHT 4471”")).toBeVisible();
  await page.reload();
  await expect(page.locator(".mon-tx").first()).toBeVisible();
  await expect(sheet).toBeHidden();

  // Enter in the box still lists everything that matches.
  await type("coffee");
  await box.press("Enter");
  await expect(page.getByText("Results for “coffee”")).toBeVisible();
});
