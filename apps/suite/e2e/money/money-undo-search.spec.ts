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
