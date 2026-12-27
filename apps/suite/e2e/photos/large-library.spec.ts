// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
import { expect, type Page, test } from "@playwright/test";
import { fillLibrary } from "../../test/photos-library-fixture";
import { seedDemoSession } from "../demo-session";

const COUNT = 2_000;

const grid = (page: Page) => page.locator(".pho-page .pho-grid");
const opens = (page: Page) => page.locator(".pho-page a[data-photo-ref]");

// Nothing used to show until every photo's document was read.
test("a large library shows its newest photos while the rest is read, and stays quick to use", async ({
  page,
}) => {
  test.setTimeout(150_000);
  await seedDemoSession(page);
  await page.goto("/photos");
  await expect(grid(page)).toHaveAttribute("data-count", "30", { timeout: 60_000 });
  await fillLibrary(page, COUNT);
  await page.goto("/photos");
  const progress = page.getByText(/^Reading your library: [\d,]+ of 2,030$/);
  await expect(progress).toBeVisible({ timeout: 60_000 });
  await expect(page.getByRole("link", { name: /^Open Cat on the bed/ })).toBeVisible();
  await expect(grid(page)).toHaveAttribute("data-count", String(COUNT + 30), { timeout: 90_000 });
  await expect(progress).toHaveCount(0);
  // Only what is near the window is drawn, and the last month is one key away.
  expect(await opens(page).count()).toBeLessThan(150);
  const slider = page.getByRole("slider", { name: "Jump to a month", exact: true });
  await slider.focus();
  await page.keyboard.press("End");
  await expect(page.getByRole("link", { name: /^Open Photo 1999/ })).toBeInViewport();
  await page.goto("/photos/search?q=lighthouse");
  await expect(grid(page)).toHaveAttribute("data-count", String(COUNT / 2), { timeout: 90_000 });
});
