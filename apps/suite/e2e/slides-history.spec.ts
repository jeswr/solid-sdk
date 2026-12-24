// AUTHORED-BY Claude Opus 5.6
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { seedDemoSession } from "./demo-session";

const title = (page: Page) => page.getByRole("textbox", { name: "Slide title", exact: true });
// After trouble it is there twice: once to see and once to hear.
const saved = (page: Page) =>
  expect(page.getByText("Saved", { exact: true }).first()).toBeVisible();
const deckName = (page: Page) => page.getByLabel("Presentation name", { exact: true });
async function history(page: Page) {
  await page.getByRole("button", { name: "File", exact: true }).click();
  await page.getByRole("menuitem", { name: "Version history" }).click();
  const dialog = page.getByRole("dialog", { name: "Version history" });
  await expect(dialog).toBeVisible();
  return dialog;
}

test.beforeEach(async ({ page }) => {
  await seedDemoSession(page);
  await page.goto("/slides");
});

test("goes back to an earlier version, and forward again", async ({ page }) => {
  await page.getByRole("button", { name: "A greener neighbourhood", exact: true }).click();
  await title(page).fill("A title nobody wanted");
  await saved(page);
  const dialog = await history(page);
  // The present one is shown first.
  await expect(dialog.getByRole("heading", { name: "A title nobody wanted" })).toBeVisible();
  const versions = dialog.getByRole("list", { name: /^Versions of/ }).getByRole("button");
  await expect(versions).toHaveCount(2);
  await versions.nth(1).click();
  await expect(dialog.getByRole("status")).toHaveText("Since this version: 1 slide changed.");
  await expect(dialog.getByText("Different now")).toHaveCount(1);
  await expect(dialog.getByRole("heading", { name: "A title nobody wanted" })).toHaveCount(0);
  const result = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
    .analyze();
  expect(result.violations).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await dialog.getByRole("button", { name: "Restore this version" }).click();
  await expect(dialog).toBeHidden();
  await expect(title(page)).not.toHaveValue("A title nobody wanted");
  await saved(page);

  // It is what the pod holds now, and what it replaced can still be reached.
  await page.reload();
  await expect(title(page)).not.toHaveValue("A title nobody wanted");
  const again = await history(page);
  await expect(versions).toHaveCount(3);
  await versions.nth(1).click();
  await expect(again.getByRole("heading", { name: "A title nobody wanted" })).toBeVisible();
  await again.getByRole("button", { name: "Restore this version" }).click();
  await expect(title(page)).toHaveValue("A title nobody wanted");
  await page.keyboard.press("ControlOrMeta+z");
  await expect(title(page)).not.toHaveValue("A title nobody wanted");
});

test("copies an earlier version without touching the presentation", async ({ page }) => {
  await page.getByRole("button", { name: "A greener neighbourhood", exact: true }).click();
  const before = await title(page).inputValue();
  await title(page).fill("Something else");
  await saved(page);
  const dialog = await history(page);
  await dialog
    .getByRole("list", { name: /^Versions of/ })
    .getByRole("button")
    .nth(1)
    .click();
  await dialog.getByRole("button", { name: "Make a copy" }).click();
  await expect(deckName(page)).toHaveValue(/\(copy\)$/);
  await expect(dialog).toBeHidden();
  await expect(title(page)).toHaveValue(before);
  await page.getByRole("button", { name: "All presentations", exact: true }).click();
  await page.getByRole("button", { name: "A greener neighbourhood", exact: true }).click();
  await expect(title(page)).toHaveValue("Something else");
});

test("says so when a new presentation has no earlier versions yet", async ({ page }) => {
  await page.getByRole("button", { name: "Blank", exact: true }).click();
  await title(page).fill("Brand new");
  await saved(page);
  const dialog = await history(page);
  await expect(dialog.getByText("No earlier versions yet.", { exact: false })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
});
