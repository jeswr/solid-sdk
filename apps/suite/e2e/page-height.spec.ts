// AUTHORED-BY Claude Opus 5.6
import { expect, type Page, test } from "@playwright/test";
import { seedDemoSession } from "./demo-session";

test.beforeEach(({ page }) => seedDemoSession(page));

/** How much taller than the window the page is, and how far it lets itself be scrolled. */
const pageScroll = (page: Page) =>
  page.evaluate(() => {
    window.scrollTo(0, 100_000);
    return {
      extra: Math.max(0, document.documentElement.scrollHeight - window.innerHeight),
      top: window.scrollY,
    };
  });

/** Only the regions inside the shell scroll: the page itself always fits the window. */
for (const path of [
  "/home",
  "/connect",
  "/settings/groups",
  "/settings/appearance",
  "/tasks/inbox",
  "/calendar",
  "/drive",
  "/contacts",
  "/mail",
  "/permissions",
])
  test(`${path} never scrolls past the end of the window`, async ({ page }) => {
    await page.goto(path);
    const main = page.locator("#main-content");
    await expect(main).toBeVisible();
    await expect(main.getByRole("heading").first()).toBeVisible();
    // Bring everything into view once: long lists render as they are scrolled.
    await main.evaluate((element) => element.scrollTo(0, element.scrollHeight));
    await expect.poll(() => pageScroll(page)).toEqual({ extra: 0, top: 0 });
  });

test("an open document never scrolls past the end of the window", async ({ page }) => {
  await page.goto("/docs/new");
  await expect(page.locator('#main-content [contenteditable="true"]').first()).toBeVisible();
  await expect.poll(() => pageScroll(page)).toEqual({ extra: 0, top: 0 });
});

test("a switch is a 40x24 track with a larger area to press", async ({ page }) => {
  await page.goto("/permissions");
  const toggle = page.getByRole("switch", { name: "Personalise" }).first();
  await toggle.scrollIntoViewIfNeeded();
  const box = await toggle.boundingBox();
  if (!box) throw new Error("The switch isn't on screen");
  expect([Math.round(box.width), Math.round(box.height)]).toEqual([40, 24]);
  const before = await toggle.getAttribute("aria-checked");
  await page.mouse.click(box.x + box.width / 2, box.y - 6);
  await expect(toggle).not.toHaveAttribute("aria-checked", before ?? "");
});
