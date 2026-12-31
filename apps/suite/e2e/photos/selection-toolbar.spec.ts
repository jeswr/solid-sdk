// AUTHORED-BY Codex GPT-6
import { expect, test } from "@playwright/test";
import { fillLibrary } from "../../test/photos-library-fixture";
import { seedDemoSession } from "../demo-session";

test("every selection action stays on screen with 3,000 selected, even with larger text", async ({
  page,
}) => {
  test.slow();
  await seedDemoSession(page);
  await page.goto("/photos");
  const grid = page.locator(".pho-page .pho-grid");
  await expect(grid).toHaveAttribute("data-count", "30", { timeout: 40_000 });
  await fillLibrary(page, 2970);
  await page.goto("/photos");
  await expect(grid).toHaveAttribute("data-count", "3000", { timeout: 90_000 });
  const photos = grid.locator("a[data-photo-ref]");
  await photos.first().press("End");
  await expect(page.getByRole("link", { name: /^Open Photo 2969/ })).toBeInViewport();
  await page.keyboard.press("Shift+Home");
  const toolbar = page.getByRole("toolbar", { name: "Selected photos" });
  await expect(toolbar.getByRole("status")).toHaveText("3000 selected");
  const focused = grid.locator("a[data-photo-ref]:focus");
  await expect(focused).toBeInViewport({ ratio: 0.95 });
  const belowHeadings = () =>
    focused.evaluate((link) => {
      const head = link.closest("section")?.querySelector(".pho-month-head");
      return link.getBoundingClientRect().top >= (head?.getBoundingClientRect().bottom ?? 0) - 1;
    });
  await expect.poll(belowHeadings).toBe(true);
  // Home lands at the first month, without a strip of the preceding carousel.
  const gap = () =>
    toolbar.evaluate((bar) => {
      const month = bar.closest(".pho-page")?.querySelector(".pho-month-head");
      return month ? Math.abs(month.getBoundingClientRect().top - bar.getBoundingClientRect().bottom) : Infinity;
    });
  await expect.poll(gap).toBeLessThanOrEqual(1);
  const clipped = () =>
    toolbar.getByRole("button").evaluateAll((buttons) =>
      buttons
        .filter((button) => {
          const box = button.getBoundingClientRect();
          return box.right > innerWidth + 1 || box.left < 0 || box.bottom > innerHeight;
        })
        .map((button) => button.getAttribute("aria-label")),
    );
  expect.soft(await clipped()).toEqual([]);
  await page.addStyleTag({ content: "html {font-size: 200% !important}" });
  expect(await clipped()).toEqual([]);
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Home");
  await expect.poll(belowHeadings).toBe(true);
  await expect.poll(gap).toBeLessThanOrEqual(1);
  const more = toolbar.getByRole("button", { name: "More actions for the selection" });
  if ((page.viewportSize()?.width ?? 0) < 640) {
    await more.press("Enter");
    await expect(page.getByRole("menuitem").first()).toBeInViewport();
    await page.keyboard.press("Escape");
    await expect(more).toBeFocused();
  }
  await toolbar.getByRole("button", { name: "Clear selection" }).press("Enter");
  await expect(toolbar).toBeHidden();
});
