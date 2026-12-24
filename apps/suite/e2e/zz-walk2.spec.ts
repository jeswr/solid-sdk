import { test, expect } from "@playwright/test";
import { seedDemoSession } from "./demo-session";
test.use({ locale: "en-GB" });
test.beforeEach(({ page }) => seedDemoSession(page));
for (const width of [1280, 375])
  test(`many ${width}`, async ({ page }) => {
    test.setTimeout(280_000);
    await page.setViewportSize({ width, height: width === 375 ? 740 : 900 });
    await page.goto("/events");
    await page.getByRole("article").first().waitFor({ timeout: 60_000 });
    await page.getByRole("button", { name: "New event", exact: true }).click();
    const form = page.getByRole("dialog", { name: "New event" });
    await form.getByLabel("Name", { exact: true }).fill("Bigparty".repeat(24));
    const guests = form.getByRole("combobox", { name: "Guests" });
    for (let i = 0; i < 45; i++) {
      await guests.fill(`https://guest-number-${i}.example/profile/card#me`);
      await guests.press("Enter");
    }
    await page.screenshot({ path: `/tmp/evshots/20-many-form-${width}.png` });
    const t = Date.now();
    await form.getByRole("button", { name: "Publish", exact: true }).dblclick();
    await page.locator(".ev-title").waitFor({ timeout: 120_000 });
    console.log("published in", Date.now() - t);
    await page.waitForTimeout(4000);
    await page.screenshot({ path: `/tmp/evshots/21-many-${width}.png` });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    console.log(await page.evaluate(() => document.querySelector("main")?.scrollHeight));
    await page.locator(".ev-detail-grid").screenshot({ path: `/tmp/evshots/22-many-grid-${width}.png` });
    await page.goBack();
    await page.waitForTimeout(800);
    console.log(page.url(), await page.getByRole("article").count());
    await page.goForward();
    await page.locator(".ev-title").waitFor();
    await page.getByRole("button", { name: "Edit", exact: true }).click();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    console.log("focus", await page.evaluate(() => document.activeElement?.textContent));
  });
