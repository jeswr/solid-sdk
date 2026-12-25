// AUTHORED-BY Claude Opus 5.6
import { expect, test } from "@playwright/test";
import { seedDemoSession } from "../demo-session";

// The box used to offer nothing from Photos: only pressing Enter found anything.
test("the search box finds places, albums and photos while someone types", async ({ page }) => {
  await seedDemoSession(page);
  await page.goto("/photos");
  await expect(page.locator(".pho-page .pho-grid")).toHaveAttribute("data-count", "30", {
    timeout: 30_000,
  });
  if ((page.viewportSize()?.width ?? 1280) < 768)
    await page.getByRole("button", { name: "Search in Photos", exact: true }).click();
  const box = page.getByRole("combobox", { name: "Search in Photos" });
  await box.click();
  await box.pressSequentially("ghe");
  const matches = page.getByRole("group", { name: "Matches in Photos", exact: true });
  await expect(matches.getByRole("option", { name: /^Ghent trip.*Album/ })).toBeVisible();
  await box.fill("cat on");
  await expect(matches.getByRole("option", { name: /^Cat on the bed.*Photo$/ })).toBeVisible();
  await box.fill("ghe");
  await matches.getByRole("option", { name: /^Ghent.*Place/ }).click();
  await expect(page).toHaveURL(/\/photos\/search\?q=Ghent$/);
  await expect(page.locator(".pho-page .pho-grid")).toHaveAttribute("data-count", "8");
});
