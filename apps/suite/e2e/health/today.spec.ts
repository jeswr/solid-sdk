// AUTHORED-BY Claude Opus 5.6
import { expect, type Page, test } from "@playwright/test";
import { seedDemoSession } from "../demo-session";
import { accessible, ready, resetHealthDemo } from "./helpers";

test.use({ locale: "en-GB", timezoneId: "Europe/London" });
test.beforeEach(async ({ page }) => {
  await seedDemoSession(page);
  await resetHealthDemo(page);
});
const medication = (page: Page) => page.getByRole("region", { name: "Medication reminders" });

test("a due dose is taken in one tap, undone, skipped, and kept in the pod", async ({ page }) => {
  await ready(page, "/health", "Summary");
  const today = medication(page);
  await expect(today).toContainText("2 to take now");
  await today.getByRole("button", { name: "Taken Vitamin D", exact: true }).click();
  const undo = today.getByRole("button", { name: "Undo Vitamin D", exact: true });
  // The button that was pressed is gone; the one that takes it back has focus.
  await expect(undo).toBeFocused();
  await expect(today).toContainText("Taken at 12:00");
  await page.keyboard.press("Enter");
  await expect(today.getByRole("button", { name: "Taken Vitamin D", exact: true })).toBeFocused();
  await today.getByRole("button", { name: "Skip Vitamin D", exact: true }).click();
  await expect(today).toContainText("Skipped (due at 8:00)");
  await expect(page.getByText("Saving to your pod…")).toHaveCount(0);
  await page.reload();
  await expect(medication(page)).toContainText("Skipped (due at 8:00)", { timeout: 30000 });
  await accessible(page);
});

test("a medication shows how the last week went, and a missed day can be filled in", async ({
  page,
}) => {
  await ready(page, "/health/medications", "Medications");
  await expect(page.getByRole("list", { name: "Medications", exact: true })).toContainText(
    /\d of 7 doses taken in the last 7 days/,
  );
  await page.getByRole("button", { name: "Vitamin D", exact: true }).click();
  const sheet = page.getByRole("dialog", { name: "Vitamin D", exact: true });
  await expect(sheet).toContainText("1 tablet · Every day at 8:00");
  const today = sheet.getByRole("listitem").filter({ hasText: "Sun 1 Nov" });
  await expect(today).toContainText("Due");
  await today.getByRole("button", { name: /^Mark as taken, Sun 1 Nov$/ }).click();
  await expect(today).toContainText("Taken at 12:00");
  await accessible(page);
});

test("daily goals are kept and progress is measured against them", async ({ page }) => {
  await ready(page, "/health", "Summary");
  await page.getByRole("button", { name: /^(Set goals|Goals)$/ }).click();
  const sheet = page.getByRole("dialog", { name: "Daily goals", exact: true });
  await sheet.getByLabel("Steps a day", { exact: true }).fill("4");
  await sheet.getByRole("button", { name: "Save goals", exact: true }).click();
  await expect(sheet.getByText("Enter a whole number from 500 to 100,000.")).toBeVisible();
  await sheet.getByLabel("Steps a day", { exact: true }).fill("30,000");
  await accessible(page);
  await sheet.getByRole("button", { name: "Save goals", exact: true }).click();
  await expect(sheet).toBeHidden();
  await expect(page.getByText(/to go to 30,000/)).toBeVisible();
  await page.reload();
  await expect(page.getByText(/to go to 30,000/)).toBeVisible({ timeout: 30000 });
});

test("a usual meal is logged again in one tap, undone, and an entry opens to be deleted", async ({
  page,
}) => {
  await ready(page, "/health/diary", "Diary");
  const entries = page.getByRole("button", { name: "Edit Porridge, Banana", exact: true });
  const before = await entries.count();
  await page.getByRole("button", { name: /^Log Porridge, Banana again/ }).click();
  await expect(entries).toHaveCount(before + 1);
  await page
    .locator("[data-sonner-toast]")
    .filter({ hasText: "Diary entry saved" })
    .getByRole("button", { name: "Undo", exact: true })
    .click();
  await expect(entries).toHaveCount(before);
  await entries.first().click();
  const sheet = page.getByRole("dialog", { name: "Edit meal", exact: true });
  await sheet.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(sheet).toBeHidden();
  await expect(entries).toHaveCount(before - 1);
});

test("workouts show routes, pace and each week's distance", async ({ page }) => {
  await ready(page, "/health/workouts", "Workouts");
  await expect(page.getByRole("img", { name: /^Distance each week/ })).toBeVisible();
  const first = page.getByRole("list", { name: "Workouts", exact: true }).getByRole("listitem");
  await expect(first.first()).toContainText(/\d km/);
  await expect(first.first()).toContainText(/\d:\d\d \/km/);
  await accessible(page);
  await first.first().getByRole("link").click();
  await expect(page.getByRole("img", { name: /^Workout route with/ })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Pace by kilometre", exact: true })).toBeVisible();
  await accessible(page);
});

test("the export page opens at any moment, not only on a whole second", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-11-01T12:00:00.123Z"));
  await ready(page, "/health/export", "Export");
  await expect(page.getByLabel("To", { exact: true })).toHaveValue("2026-11-01");
  // The lock sits beside its text, not on a line of its own.
  const note = page.locator(".hlt-bottom-note");
  const [text, icon] = [await note.boundingBox(), await note.locator("svg").boundingBox()];
  expect((icon?.y ?? 0) - (text?.y ?? 0)).toBeLessThan(8);
  await expect(note).toHaveCSS("display", "flex");
});
