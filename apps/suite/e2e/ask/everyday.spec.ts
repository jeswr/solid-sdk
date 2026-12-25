// AUTHORED-BY Claude Opus 5.6
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { seedDemoSession } from "../demo-session";

// The questions people ask first thing in the morning, on the whole demo pod.
test.use({ storageState: { cookies: [], origins: [] }, locale: "en-GB" });
test.beforeEach(({ page }) => seedDemoSession(page, { story: true }));

const box = (page: Page) => page.getByRole("textbox", { name: "Your question", exact: true });
const answer = (page: Page) => page.getByRole("region", { name: "Answer", exact: true });
async function ask(page: Page, question: string) {
  await box(page).fill(question);
  await box(page).press("Enter");
  await expect(answer(page).getByText(question, { exact: true })).toBeAttached({ timeout: 45_000 });
}
async function accessible(page: Page) {
  const audit = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
    .analyze();
  expect(audit.violations).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
}

for (const [device, viewport] of [
  ["a computer", { width: 1280, height: 800 }],
  ["a phone", { width: 375, height: 740 }],
] as const)
  test.describe(`on ${device}`, () => {
    test.use({ viewport });

    test("shows a long answer as a list, one thing on each line", async ({ page }) => {
      // A week used to be one paragraph of eight events.
      await page.goto("/ask");
      await expect(box(page)).toBeVisible({ timeout: 45_000 });
      await ask(page, "What is on next month?");
      const rows = answer(page).getByRole("listitem");
      await expect(rows.first()).toBeVisible();
      expect(await rows.count()).toBeGreaterThan(2);
      await ask(page, "What should I do first?");
      await expect(answer(page).getByText("Overdue", { exact: true })).toBeVisible();
      await ask(page, "Any new emails?");
      await expect(answer(page).getByText("The latest are", { exact: true })).toBeVisible();
      await expect(box(page)).toBeInViewport();
      await accessible(page);
    });

    test("says that it can't do things, and opens the app that can", async ({ page }) => {
      // "Remind me to call Bob" used to be answered with whatever mentions a call.
      await page.goto("/ask");
      await expect(box(page)).toBeVisible({ timeout: 45_000 });
      await ask(page, "Remind me to call Bob");
      await expect(answer(page)).toContainText(
        "I only answer questions, and I never change anything",
      );
      const open = answer(page).getByRole("link", { name: "Open Tasks", exact: true });
      await expect(open).toBeInViewport();
      await accessible(page);
      await open.click();
      await expect(page).toHaveURL(/\/tasks/);
      await page.goBack();
      await expect(box(page)).toHaveValue("Remind me to call Bob", { timeout: 45_000 });
    });

    test("doesn't guess when the pod doesn't say", async ({ page }) => {
      await page.goto("/ask");
      await expect(box(page)).toBeVisible({ timeout: 45_000 });
      await ask(page, "What will the weather be tomorrow?");
      await expect(answer(page)).toContainText("I can't tell");
      await ask(page, "What is my blood type?");
      await expect(answer(page)).toContainText(/Nothing in your pod|I couldn't find|I can't tell/);
      await expect(page.locator(".ask-source")).toHaveCount(0);
    });
  });

test("text on a phone is large enough that the question box doesn't zoom the page", async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 740 });
  await page.goto("/ask");
  await expect(box(page)).toBeVisible({ timeout: 45_000 });
  const size = await box(page).evaluate((node) =>
    Number.parseFloat(getComputedStyle(node).fontSize),
  );
  expect(size).toBeGreaterThanOrEqual(16);
});
