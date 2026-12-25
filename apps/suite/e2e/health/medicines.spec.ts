// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { expect, test } from "@playwright/test";
import { seedDemoSession } from "../demo-session";
import { accessible, ready, resetHealthDemo } from "./helpers";

test.use({ locale: "en-GB", timezoneId: "Europe/London" });
test.beforeEach(async ({ page }) => {
  await resetHealthDemo(page);
  await seedDemoSession(page);
  await ready(page, "/health", "Summary");
});

test("answering last night's Iron still leaves tonight's dose to come", async ({ page }) => {
  await expect(page.getByRole("button", { name: "Taken Iron", exact: true })).toBeVisible();
  await page.clock.setFixedTime(new Date("2026-11-02T00:10:00Z"));
  await ready(page, "/health", "Summary");
  const evening = "Iron, Yesterday, 19:00";
  await page.getByRole("button", { name: `Taken ${evening}` }).press("Enter");
  const undo = page.getByRole("button", { name: `Undo ${evening}` });
  await expect(undo).toBeFocused();
  await undo.press("Enter");
  await page.getByRole("button", { name: `Skip ${evening}` }).press("Enter");
  await expect(undo).toBeFocused();
  await expect(page.getByRole("button", { name: "Taken Iron", exact: true })).toBeVisible();
  await accessible(page);
  await ready(page, "/health", "Summary");
  await expect(page.getByRole("button", { name: /Iron, Yesterday/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Taken Iron", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: /Taken Vitamin D, Yesterday/ })).toBeVisible();
});
