// AUTHORED-BY Claude Opus 5.6
/** The one header search in Docs, Sheets and Slides, and what Undo brings back in each. */
import { expect, type Page, test } from "@playwright/test";
import { seedDemoSession } from "./demo-session";

test.beforeEach(({ page }) => seedDemoSession(page, { story: true }));

/** Types in the header's search, which a phone keeps behind a button, without pressing Enter. */
async function type(page: Page, words: string) {
  const box = page.locator("input[data-global-search]").filter({ visible: true });
  const opener = page.locator("button[data-global-search]").filter({ visible: true });
  await expect(box.or(opener).first()).toBeVisible();
  if (!(await box.count())) await opener.click();
  await box.fill(words);
}

// Each of these looked at names only, and showed nothing until Enter.
for (const { app, words, name, opens } of [
  { app: "docs", words: "outside", name: /^Launch plan/, opens: /\/docs\/d\// },
  { app: "sheets", words: "flights", name: /^Lisbon costs/, opens: /\/sheets\/s\// },
  { app: "slides", words: "ferry", name: /^Harbour Map/, opens: /\/slides\?deck=/ },
])
  test(`${app}: search finds words inside, as they are typed`, async ({ page }) => {
    await page.goto(`/${app}`);
    await type(page, words);
    const found = page.getByRole("group", { name: "Documents" }).getByRole("option", { name });
    await expect(found.first()).toBeVisible({ timeout: 20_000 });
    await expect(found.first()).toContainText(new RegExp(words, "i"));
    await found.first().click();
    await expect(page).toHaveURL(opens);
  });

// Undo gave the file a new date, so an old document came back as "just now", first in the list.
for (const { app, name, actions } of [
  { app: "docs", name: "Launch plan", actions: "Actions for" },
  { app: "sheets", name: "Harbour Map budget", actions: "Actions for" },
  { app: "slides", name: "Harbour Map", actions: "Options for" },
])
  test(`${app}: Undo after Delete keeps the date and the place in the list`, async ({ page }) => {
    await page.goto(`/${app}`);
    const buttons = page.getByRole("button", { name: new RegExp(`^${actions} `) });
    const menu = page.getByRole("button", { name: `${actions} ${name}`, exact: true });
    await expect(menu).toBeVisible({ timeout: 20_000 });
    const order = () => buttons.evaluateAll((all) => all.map((one) => one.ariaLabel));
    const dates = () =>
      page.locator("time").evaluateAll((all) => all.map((one) => one.getAttribute("datetime")));
    const before = [await order(), await dates()];
    await menu.click();
    await page.getByRole("menuitem", { name: "Delete", exact: true }).click();
    await expect(menu).toBeHidden();
    await page.getByRole("button", { name: "Undo", exact: true }).click();
    await expect(page.getByText(`Restored “${name}”`)).toBeVisible();
    await expect(menu).toBeVisible();
    expect([await order(), await dates()]).toEqual(before);
    await page.reload();
    await expect(menu).toBeVisible({ timeout: 20_000 });
    expect([await order(), await dates()]).toEqual(before);
  });
