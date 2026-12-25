// AUTHORED-BY Claude Opus 5.6
import { expect, test } from "@playwright/test";
import { seedDemoSession } from "../demo-session";

test.beforeEach(async ({ page }) => {
  await seedDemoSession(page);
  await page.goto("/photos");
  await expect(page.locator(".pho-page .pho-grid")).toHaveAttribute("data-count", "30", {
    timeout: 30_000,
  });
});

// The name field had no focus, so typed letters ran shortcuts, and two messages said it was made
// without a way to the album.
test("photos go in a new album by typing its name, and one message opens it", async ({ page }) => {
  await page.getByRole("button", { name: "Select photos", exact: true }).click();
  const boxes = page.locator(".pho-grid .pho-select input");
  await boxes.nth(0).check();
  await boxes.nth(1).check();
  await page.getByRole("button", { name: "Add to album", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Add to album", exact: true });
  await dialog.getByRole("button", { name: "New album", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "Album name" })).toBeFocused();
  await page.keyboard.type("Winter light");
  await page.keyboard.press("Enter");
  await expect(page.getByText("Added to Winter light", { exact: true })).toHaveCount(1);
  await expect(page.getByText("Winter light created")).toHaveCount(0);
  await page.getByRole("button", { name: "Open", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Winter light" })).toBeVisible();
  await expect(page.locator(".pho-page .pho-grid")).toHaveAttribute("data-count", "2");
});

// The dialog's field was switched off while it saved, and keys went to the page behind it.
test("c uploads from the page, and types a letter while an album is being named", async ({
  page,
}) => {
  // Listened for from the start: the browser takes a moment before it reports its first one.
  let choosers = 0;
  page.on("filechooser", () => {
    choosers += 1;
  });
  await page.goto("/photos/albums");
  await expect(page.getByRole("link", { name: /^Ghent trip/ })).toBeVisible({ timeout: 30_000 });
  await page.locator("body").click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("c");
  await expect.poll(() => choosers).toBe(1);
  await page.getByRole("button", { name: "New album", exact: true }).click();
  const field = page.getByRole("textbox", { name: "Album name" });
  await expect(field).toBeFocused();
  await page.keyboard.type("cc");
  await expect(field).toHaveValue("cc");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "New album", exact: true })).toBeFocused();
  expect(choosers).toBe(1);
});

test.describe("on a touch screen", () => {
  test.use({ hasTouch: true, isMobile: true });
  // An unseen tick box took taps there.
  test("a tap on a photo's corner opens it", async ({ page }) => {
    await page
      .locator(".pho-grid .pho-tile")
      .first()
      .tap({ position: { x: 12, y: 12 } });
    await expect(page).toHaveURL(/\/photos\/p\//);
  });
});
