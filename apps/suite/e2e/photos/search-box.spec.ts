// AUTHORED-BY Claude Opus 5.6
import { expect, test } from "@playwright/test";
import { seedDemoSession } from "../demo-session";

// The box used to offer nothing from Photos: only pressing Enter found anything.
test("the search box offers places, keywords and albums while someone types", async ({ page }) => {
  await seedDemoSession(page);
  await page.goto("/photos");
  await expect(page.locator(".pho-page .pho-grid")).toHaveAttribute("data-count", "30", {
    timeout: 30_000,
  });
  if ((page.viewportSize()?.width ?? 1280) < 768)
    await page.getByRole("button", { name: "Search in Photos", exact: true }).click();
  const box = page.getByRole("searchbox", { name: "Search in Photos" });
  await box.click();
  await box.pressSequentially("ghe");
  const matches = page.getByRole("list", { name: "Matches in Photos", exact: true });
  await expect(matches.getByRole("link", { name: /^Ghent trip.*Album/ })).toBeVisible();
  await matches.getByRole("link", { name: /^Ghent.*Place/ }).click();
  await expect(page).toHaveURL(/\/photos\/search\?q=Ghent$/);
  await expect(page.locator(".pho-page .pho-grid")).toHaveAttribute("data-count", "8");
});
