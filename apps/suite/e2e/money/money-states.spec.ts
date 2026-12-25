// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { fadedIn } from "../axe-results";
import { seedDemoSession } from "../demo-session";

test.use({ locale: "en-GB" });
test.beforeEach(async ({ page }) => {
  // Copied from money.spec.ts: reset the durable pod and remember the demo account.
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

async function accessible(page: Page) {
  await fadedIn(page);
  const result = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
    .analyze();
  expect(result.violations).toEqual([]);
  // A modal dialog makes the page behind it inert, so only check the page heading without one.
  if ((await page.getByRole("dialog").count()) === 0)
    await expect(page.getByRole("main").getByRole("heading", { level: 1 })).toHaveCount(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
}

async function seed(page: Page) {
  await page.goto("/money");
  await page.waitForFunction(() => {
    const pod = window.__suiteDemoPod;
    return !!pod?.has(new URL("money/.sample-complete", pod.root).href);
  });
  await expect(
    page.getByRole("heading", { name: "Overview", level: 1, exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("main").getByRole("link", { name: "Current account", exact: true }).first(),
  ).toBeVisible();
}

async function emptyMoney(page: Page, removeContainers: boolean) {
  await seed(page);
  await page.evaluate(async (removeContainers) => {
    const pod = window.__suiteDemoPod;
    if (!pod) throw new Error("Missing demo fixture hook");
    const root = new URL("money/", pod.root).href;
    const snapshot = pod.snapshot();
    for (const [url] of snapshot.resources) {
      // The completion marker prevents demo seeding from restoring deliberately deleted data.
      if (!url.startsWith(root) || url === `${root}.sample-complete`) continue;
      const current = await pod.fetch(url);
      const etag = current.headers.get("etag");
      if (!current.ok || !etag) throw new Error(`Can't read deletion fixture: ${url}`);
      const deleted = await pod.fetch(url, { method: "DELETE", headers: { "if-match": etag } });
      if (!deleted.ok) throw new Error(`Can't delete fixture: ${url}`);
    }
    if (removeContainers) {
      const containers = snapshot.containers
        .map(([url]) => url)
        .filter((url) => url.startsWith(root) && url !== root)
        .sort((a, b) => b.length - a.length);
      for (const url of containers) {
        const current = await pod.fetch(url);
        const etag = current.headers.get("etag");
        if (!current.ok || !etag) throw new Error(`Can't read container fixture: ${url}`);
        const deleted = await pod.fetch(url, { method: "DELETE", headers: { "if-match": etag } });
        if (!deleted.ok) throw new Error(`Can't delete container fixture: ${url}`);
      }
    }
  }, removeContainers);
}

async function breakDocument(page: Page, path: string) {
  return page.evaluate(async (path) => {
    const pod = window.__suiteDemoPod;
    if (!pod) throw new Error("Missing demo fixture hook");
    const url = new URL(`money/${path}`, pod.root).href;
    const current = await pod.fetch(url);
    const etag = current.headers.get("etag");
    if (!current.ok || !etag) throw new Error(`Can't read fixture: ${url}`);
    const body = await current.text();
    const broken = await pod.fetch(url, {
      method: "PUT",
      headers: { "content-type": "text/turtle", "if-match": etag },
      body: "not Turtle {{{",
    });
    if (!broken.ok) throw new Error(`Can't break fixture: ${url}`);
    return { url, body };
  }, path);
}

async function repair(page: Page, saved: { url: string; body: string }) {
  await page.evaluate(async ({ url, body }) => {
    const pod = window.__suiteDemoPod;
    if (!pod) throw new Error("Missing demo fixture hook");
    const current = await pod.fetch(url);
    const etag = current.headers.get("etag");
    if (!current.ok || !etag) throw new Error("Can't read broken fixture");
    const restored = await pod.fetch(url, {
      method: "PUT",
      headers: { "content-type": "text/turtle", "if-match": etag },
      body,
    });
    if (!restored.ok) throw new Error("Can't restore fixture");
  }, saved);
}

const routes = [
  ["/money", "No accounts yet", "button", "Add an account"],
  ["/money/accounts", "No accounts yet", "button", "Add an account"],
  ["/money/budget", "Set your first amounts", "link", "Add categories"],
  ["/money/categories", "No categories yet", "button", "Add category"],
  ["/money/import", "No account to import into yet", "button", "Create an account"],
  ["/money/recurring", "No recurring payments yet", "link", "Import a statement"],
  ["/money/reports", "Nothing to report yet", "link", "Import a statement"],
  ["/money/rules", "Add a category first", "link", "Go to categories"],
  ["/money/transactions", "No transactions yet", "link", "Import a statement"],
] as const;

for (const removeContainers of [false, true]) {
  for (const [route, heading, role, action] of routes) {
    test(`${route}: first use with ${removeContainers ? "absent" : "empty"} collections`, async ({
      page,
    }) => {
      await emptyMoney(page, removeContainers);
      await page.goto(route);
      await page.reload();
      const state = page
        .getByRole("status")
        .filter({ has: page.getByRole("heading", { name: heading, exact: true }) });
      await expect(state.getByRole("heading", { name: heading, exact: true })).toBeVisible();
      const primary = state.getByRole(role, { name: action, exact: true });
      await primary.focus();
      await expect(primary).toBeFocused();
      await accessible(page);
      // Verify the action opens a real flow, using the keyboard on every route.
      await primary.press("Enter");
      if (role === "button") {
        const dialogName = route === "/money/categories" ? "Add category" : "Add account";
        await expect(page.getByRole("dialog", { name: dialogName, exact: true })).toBeVisible();
      } else {
        const destination =
          route === "/money/budget" || route === "/money/rules"
            ? "/money/categories"
            : "/money/import";
        await expect(page).toHaveURL(new RegExp(`${destination}$`));
      }
      await accessible(page);
    });
  }
}

test("a required categories document fails clearly and Retry re-reads the repaired document", async ({
  page,
}) => {
  await seed(page);
  const saved = await breakDocument(page, "categories.ttl");
  await page.goto("/money/categories");
  await expect(
    page.getByRole("heading", { level: 1, name: "Couldn't open your categories", exact: true }),
  ).toBeVisible();
  const retry = page.getByRole("button", { name: "Retry", exact: true });
  await expect(retry).toBeVisible();
  await accessible(page);
  // Repairing notifies the app, which may revalidate on its own before Retry is pressed; either
  // way the view must recover (unit tests pin that Retry itself re-reads and moves focus).
  await repair(page, saved);
  await retry.click({ timeout: 2000 }).catch(() => {});
  await expect(
    page.getByRole("heading", { level: 1, name: "Categories", exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("tree", { name: "Categories", exact: true })).toBeVisible();
  await expect(page.locator('[role="alert"]:not(#__next-route-announcer__)')).toHaveCount(0);
  await accessible(page);
});

test("a budget move keeps the typed amount and waits for a missing month to return", async ({
  page,
}) => {
  await seed(page);
  await page.goto("/money/budget");
  const fun = page.getByRole("textbox", { name: "Assigned to Fun (GBP)", exact: true });
  await fun.fill("-900");
  await fun.press("Enter");
  await expect(page.getByRole("button", { name: "Cover Fun" })).toBeVisible();
  await expect(page.locator(".mon-save")).toBeEmpty();
  await page.getByRole("button", { name: "Cover Fun" }).press("Enter");
  const dialog = page.getByRole("dialog", { name: "Cover Fun" });
  const amount = dialog.getByLabel("Amount (GBP)");
  const move = dialog.getByRole("button", { name: "Move money" });
  await amount.fill("9.78");
  const month = await breakDocument(page, "budgets/2026-11.ttl");
  await expect(move).toBeDisabled();
  await expect(dialog.getByRole("button", { name: "Retry budget" })).toBeVisible();
  await expect(amount).toHaveValue("9.78");
  await expect(dialog.getByRole("combobox", { name: "From" })).not.toContainText("£");
  await accessible(page);
  await repair(page, month);
  await expect(move).toBeEnabled();
  await expect(amount).toHaveValue("9.78");
  await move.press("Enter");
  await expect(dialog).toBeHidden();
  await expect(fun).toHaveValue("-890.22");
  await expect(page.locator(".mon-save")).toBeEmpty();
});

test("one unreadable month keeps other transactions visible, warns until it is read and retries", async ({
  page,
}) => {
  await seed(page);
  const saved = await breakDocument(page, "transactions/2026-09.ttl");
  await page.goto("/money/search?q=Northbank");
  const notice = page.getByRole("status", { name: "Money read problems", exact: true });
  await expect(notice).toContainText("1 item couldn't be read");
  await expect(
    page
      .getByRole("main")
      .getByRole("button", { name: /^Northbank Studio · Salary/ })
      .first(),
  ).toBeVisible();
  await accessible(page);
  // Totals depend on the missing month, so the warning can't be put away.
  await expect(
    notice.getByRole("button", { name: "Dismiss read problems", exact: true }),
  ).toHaveCount(0);
  await page.reload();
  await expect(notice).toContainText("1 item couldn't be read");
  await repair(page, saved);
  await notice
    .getByRole("button", { name: "Retry", exact: true })
    .click({ timeout: 2000 })
    .catch(() => {});
  await expect(notice).toHaveCount(0);
  await expect(
    page.getByRole("heading", { level: 1, name: "Transactions", exact: true }),
  ).toBeVisible();
  await accessible(page);
});

test("search with no matches is distinct from first use", async ({ page }) => {
  await seed(page);
  await page.goto("/money/search?q=NoSuchPayee");
  await expect(
    page.getByRole("heading", { name: "No results for 'NoSuchPayee'", exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Clear filters", exact: true })).toBeVisible();
  await accessible(page);
});
test("a failed edit of the last search result keeps the payee and note for retry", async ({
  page,
}) => {
  await seed(page);
  await page.goto("/money/transactions?q=Northbank&period=2026-09");
  const row = page.getByRole("button", { name: /^Northbank Studio · Salary/ });
  await expect(row).toHaveCount(1);
  await row.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Edit transaction" });
  const payee = dialog.getByRole("combobox", { name: "Received from" });
  const note = dialog.getByLabel("Note (optional)");
  await payee.fill("Workshop");
  await note.fill("Quarterly pay");
  const month = await breakDocument(page, "transactions/2026-09.ttl");
  const notice = page.locator(".mon-read-notice");
  await expect(notice).toContainText("1 item couldn't be read");
  const save = dialog.getByRole("button", { name: "Save changes" });
  await save.press("Enter");
  await expect(dialog.getByRole("alert")).toContainText("Your changes are still here");
  await expect(payee).toHaveValue("Workshop");
  await expect(note).toHaveValue("Quarterly pay");
  await accessible(page);
  await repair(page, month);
  await expect(notice).toHaveCount(0);
  await save.press("Enter");
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("heading", { name: "No results for 'Northbank'" })).toBeVisible();
  await page.waitForFunction(() => !history.state?.suiteLayer);
  await page.goto("/money/transactions?q=Workshop&period=2026-09");
  await page.getByRole("button", { name: /^Workshop/ }).press("Enter");
  await expect(note).toHaveValue("Quarterly pay");
});
