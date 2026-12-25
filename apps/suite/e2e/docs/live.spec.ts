// AUTHORED-BY GPT-6.3 Astra
import { expect, type Page, test } from "@playwright/test";
import { seedDemoSession } from "../demo-session";

const body = (page: Page) => page.getByRole("textbox", { name: "Document body", exact: true });

test("two tabs follow the same selection and keep both edits", async ({ page, context }, info) => {
  test.slow();
  await seedDemoSession(page);
  await page.goto("/docs/new");
  await expect(body(page)).toBeFocused();
  await page.keyboard.insertText("Agenda for the morning");
  await expect(page).toHaveURL(/\/docs\/d\//);
  const second = await context.newPage();
  await second.goto(page.url());
  await expect(body(second)).toContainText("Agenda for the morning");
  await expect(page.locator(".suite-presence")).toBeVisible();
  await body(second).click();
  await second.keyboard.press("Control+Home");
  await second.keyboard.press("Control+Shift+ArrowRight");
  const cursor = body(page).locator(".docs-remote-cursor");
  await expect(cursor).toHaveAttribute("aria-hidden", "true");
  await expect(body(page).locator(".docs-remote-selection")).toContainText("Agenda");
  await page.screenshot({ path: `e2e/screenshots/docs-cursor-${info.project.name}.png` });
  const began = await second.evaluate(() => performance.timeOrigin + performance.now());
  await second.keyboard.insertText("Plans ");
  await expect(body(page)).toContainText("Plans ");
  const seen = await page.evaluate(() => performance.timeOrigin + performance.now());
  console.info(`Same browser, input to visible edit in ${Math.round(seen - began)} ms`);
  expect(seen - began).toBeLessThan(3000);
  await body(page).click();
  await page.keyboard.press("Control+End");
  await page.keyboard.insertText(" and afternoon");
  await expect(body(second)).toContainText("and afternoon");
  await second.close();
  await expect(cursor).toHaveCount(0);
  await expect(page.locator(".suite-presence")).toHaveCount(0);
  await expect(page.getByText(/^Saved to your pod/).first()).toBeVisible();
  await page.reload();
  await expect(body(page)).toContainText("Plans for the morning and afternoon");
});
