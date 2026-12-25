// AUTHORED-BY GPT-6.3 Astra
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { seriousViolations } from "../axe-results";
import { seedDemoSession } from "../demo-session";
import { pdfPages } from "./pdf-text";

const body = (page: Page) => page.getByRole("textbox", { name: "Document body", exact: true });
const note = (page: Page, number: number) =>
  page.getByRole("textbox", { name: `Footnote ${number}`, exact: true });
const saved = (page: Page) =>
  expect(page.locator(".docs-save")).toContainText("Saved to your pod", { timeout: 15_000 });

test.beforeEach(async ({ page }) => {
  test.slow();
  await seedDemoSession(page);
  await page.goto("/docs/new");
  await expect(body(page)).toBeFocused({ timeout: 30_000 });
});

test("footnotes follow their signs through keyboard editing, search, print and a copy", async ({
  page,
}, info) => {
  await page.keyboard.insertText("Public transport survey");
  await page.keyboard.press("Control+Alt+f");
  const first = note(page, 1);
  await expect(first).toBeFocused();
  await page.keyboard.insertText("Evening journeys");
  await expect(first).toHaveText("Evening journeys");
  await page.screenshot({ path: `e2e/screenshots/docs-footnote-focus-${info.project.name}.png` });
  // A short note stays close to the end of the text, even when it has an editor of its own.
  await expect
    .poll(() =>
      first.evaluate((box) => {
        const last = document.querySelector(".docs-footnote-mark") as HTMLElement;
        return box.getBoundingClientRect().top - last.getBoundingClientRect().bottom;
      }),
    )
    .toBeLessThan(100);
  await page.keyboard.press("Escape");
  await expect(body(page)).toBeFocused();
  await page.keyboard.insertText(".");
  await expect(body(page)).toContainText("survey");
  await page.keyboard.press("Control+Home");
  await page.keyboard.press("Control+ArrowRight");
  await page.getByRole("menuitem", { name: "Insert", exact: true }).press("ArrowDown");
  await page.getByRole("menuitem", { name: "Footnote", exact: true }).press("Enter");
  await expect(first).toBeFocused();
  await page.keyboard.insertText("Morning journeys");
  const second = note(page, 2);
  await expect(second).toHaveText("Evening journeys");
  await page.keyboard.press("Escape");
  await expect(body(page)).toBeFocused();
  await page.keyboard.press("Control+Alt+Shift+f");
  await expect(first).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page).toHaveURL(/\/docs\/d\//);
  await saved(page);
  await page.reload();
  await expect(first).toHaveText("Morning journeys");
  await expect(second).toHaveText("Evening journeys");
  const signs = body(page).locator('[role="doc-noteref"]');
  await expect(signs).toHaveCount(2);
  await expect(signs.first()).toHaveAccessibleName("Footnote 1: Morning journeys");
  await expect(signs.last()).toHaveAccessibleName("Footnote 2: Evening journeys");
  await page.screenshot({ path: `e2e/screenshots/docs-footnotes-${info.project.name}.png` });
  expect(seriousViolations(await new AxeBuilder({ page }).analyze())).toEqual([]);
  const pages = pdfPages(await page.pdf({ preferCSSPageSize: true }));
  expect(pages).toHaveLength(1);
  expect(pages[0]).toMatch(/Morning journeys.*Evening journeys/);
  await body(page).press("Control+f");
  const find = page.getByRole("region", { name: "Find and replace" });
  await find.getByLabel("Find", { exact: true }).fill("journeys");
  await expect(find.getByRole("status")).toHaveText("1 of 2");
  await find.getByLabel("Replace", { exact: true }).fill("trains");
  await find.getByRole("button", { name: "Replace all", exact: true }).click();
  await expect(find.getByRole("status")).toHaveText("Replaced 2");
  await page.keyboard.press("Escape");
  await expect(first).toHaveText("Morning trains");
  await expect(second).toHaveText("Evening trains");
  await saved(page);
  const original = page.url();
  await page.getByRole("menuitem", { name: "File", exact: true }).press("ArrowDown");
  await page.getByRole("menuitem", { name: "Make a copy", exact: true }).press("Enter");
  await expect(page).not.toHaveURL(original);
  await expect(first).toHaveText("Morning trains");
  await expect(second).toHaveText("Evening trains");
  await signs.last().click();
  await expect(second).toBeFocused();
  await page.keyboard.press("Control+End");
  await page.keyboard.insertText(" and buses");
  await expect(second).toHaveText("Evening trains and buses");
  await page.getByRole("button", { name: "Footnote 2: back to the text" }).click();
  await expect(body(page)).toBeFocused();
  await saved(page);
  await page.goto(original);
  await expect(second).toHaveText("Evening trains");
});

test("undo and redo keep notes with their text", async ({ page }) => {
  await page.keyboard.insertText("Conclusions");
  await page.keyboard.press("Control+Alt+f");
  const first = note(page, 1);
  await expect(first).toBeFocused();
  await page.keyboard.insertText("Full report");
  await page.keyboard.press("Control+z");
  await expect(first).toHaveText("");
  await page.keyboard.press("Control+Shift+z");
  await expect(first).toHaveText("Full report");
  await page.keyboard.press("Escape");
  await expect(body(page)).toBeFocused();
  await page.keyboard.press("Backspace");
  await expect(first).toHaveCount(0);
  await expect(body(page)).toHaveText("Conclusions");
  await page.keyboard.press("Control+z");
  await expect(first).toHaveText("Full report");
  await expect(body(page).locator(".docs-footnote-mark")).toHaveCount(1);
});
