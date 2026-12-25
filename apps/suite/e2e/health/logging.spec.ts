// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { expect, type Page, test } from "@playwright/test";
import { seedDemoSession } from "../demo-session";
import { accessible, ready, resetHealthDemo } from "./helpers";

test.use({ locale: "en-GB", timezoneId: "Europe/London" });
test.beforeEach(async ({ page }) => {
  await resetHealthDemo(page);
  await seedDemoSession(page);
});

async function openSheet(page: Page) {
  await ready(page, "/health", "Summary");
  await page.getByRole("button", { name: "Add measurement", exact: true }).first().press("Enter");
  const sheet = page.getByRole("dialog", { name: "Add measurement", exact: true });
  await expect(sheet.getByLabel("Value", { exact: true })).toBeFocused();
  return sheet;
}

test("a swapped pressure can be corrected before it goes in the record", async ({ page }) => {
  const sheet = await openSheet(page);
  await sheet.getByLabel("Metric").selectOption("blood-pressure");
  await sheet.getByLabel("Systolic").fill("80");
  await sheet.getByLabel("Diastolic").fill("120");
  const save = sheet.getByRole("button", { name: "Save measurement" });
  await save.press("Enter");
  const warning = sheet.getByText(/Are these the wrong way round/);
  await expect(warning).toBeInViewport();
  await expect(sheet.getByRole("button", { name: "Save anyway" })).toBeVisible();
  await accessible(page);
  await sheet.getByLabel("Systolic").fill("120");
  await expect(warning).toBeHidden();
  await sheet.getByLabel("Diastolic").fill("80");
  await save.press("Enter");
  await expect(sheet).toBeHidden();
  await ready(page, "/health/m/blood-pressure", "Blood pressure");
  await expect(page.getByText(/120 \/ 80 mmHg/).first()).toBeVisible();
});
