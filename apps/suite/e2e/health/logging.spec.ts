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

test("choose to keep a reading and a dose here, then reconnect", async ({ page, context }) => {
  const sheet = await openSheet(page);
  await sheet.getByLabel("Metric").selectOption("steps");
  await sheet.getByLabel("Value").fill("325");
  await sheet.getByLabel("Note (optional)").fill("A walk before lunch");
  const prompt = page.getByRole("alertdialog");
  const keep = prompt.getByRole("button", { name: "Keep on this device" });
  const unsent = page.getByRole("region", { name: "Unsent Health entries" });
  try {
    await context.setOffline(true);
    await sheet.getByRole("button", { name: "Save measurement" }).press("Enter");
    await expect(prompt).toContainText("even after you sign out");
    await prompt.getByRole("button", { name: "Cancel" }).press("Enter");
    await expect(sheet.getByLabel("Value")).toHaveValue("325");
    await expect(sheet.getByLabel("Note (optional)")).toHaveValue("A walk before lunch");
    await sheet.getByRole("button", { name: "Save measurement" }).press("Enter");
    await keep.press("Enter");
    await expect(sheet).toBeHidden();
    await expect(unsent).toContainText("Waiting to send");
    await expect(page.getByText("Measurement saved", { exact: true })).toHaveCount(0);
    await unsent.getByText("Review unsent entries").click();
    await expect(unsent.getByText("A walk before lunch")).toBeVisible();
    await page.getByRole("button", { name: "Taken Vitamin D", exact: true }).click();
    await keep.press("Enter");
    await expect(unsent).toContainText("2 entries on this device");
    await accessible(page);
  } finally {
    await context.setOffline(false);
  }
  await expect(unsent).toBeHidden({ timeout: 30000 });
  await ready(page, "/health", "Summary");
  await expect(page.getByRole("button", { name: "Undo Vitamin D", exact: true })).toBeVisible();
  await ready(page, "/health/m/steps", "Steps");
  await expect(page.getByText("A walk before lunch", { exact: true })).toHaveCount(1);
});
