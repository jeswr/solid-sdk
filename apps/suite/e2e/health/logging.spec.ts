// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { expect, type Page, test } from "@playwright/test";
import { seedDemoSession } from "../demo-session";
import { historySettled } from "../history";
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
  await sheet.getByLabel("Pulse (optional, bpm)").fill("81");
  await sheet.getByLabel("Note (optional)").fill("Home monitor");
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
  await historySettled(page);
  await ready(page, "/health/m/blood-pressure", "Blood pressure");
  await expect(page.getByText(/120 \/ 80 mmHg/).first()).toBeVisible();
  await ready(page, "/health/m/heartRate", "Heart rate");
  const pulse = page.locator(".hlt-entry").filter({ hasText: "Home monitor" });
  await expect(pulse).toContainText("81 bpm");
  await expect(pulse).toContainText("Today, 12:00");
});

test("hours and minutes round trip through the sleep form", async ({ page }) => {
  const sheet = await openSheet(page);
  await sheet.getByLabel("Metric").selectOption("sleep");
  await sheet.getByLabel("Hours", { exact: true }).fill("7:30");
  await sheet.getByLabel("Note (optional)").fill("An early night");
  await accessible(page);
  await sheet.getByRole("button", { name: "Save measurement" }).press("Enter");
  await expect(sheet).toBeHidden();
  await historySettled(page);
  await ready(page, "/health/m/sleep", "Sleep");
  const entry = page.locator(".hlt-entry").filter({ hasText: "An early night" });
  await expect(entry).toContainText("7 h 30 min");
  await entry.getByRole("button", { name: /Actions for/ }).press("Enter");
  await page.getByRole("menuitem", { name: "Edit", exact: true }).press("Enter");
  const edit = page.getByRole("dialog", { name: "Edit measurement" });
  await expect(edit.getByLabel("Hours", { exact: true })).toHaveValue("7");
  await expect(edit.getByLabel("Minutes", { exact: true })).toHaveValue("30");
  await edit.getByLabel("Minutes", { exact: true }).fill("45");
  await edit.getByRole("button", { name: "Save measurement" }).press("Enter");
  await expect(edit).toBeHidden();
  await expect(entry).toContainText("7 h 45 min");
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

test("changing the metric asks before losing numbers, and keeps the note", async ({ page }) => {
  const sheet = await openSheet(page);
  const metric = sheet.getByLabel("Metric", { exact: true });
  await metric.selectOption("blood-pressure");
  await sheet.getByLabel("Systolic").fill("123");
  await sheet.getByLabel("Diastolic").fill("74");
  await sheet.getByLabel("Pulse (optional, bpm)").fill("69");
  const note = sheet.getByLabel("Note (optional)");
  await note.fill("Before breakfast");
  await metric.selectOption("sleep");
  const question = page.getByRole("alertdialog", {
    name: "Discard these numbers to change the metric?",
  });
  await question.getByRole("button", { name: "Keep editing" }).press("Enter");
  await expect(metric).toHaveValue("blood-pressure");
  await expect(sheet.getByLabel("Pulse (optional, bpm)")).toHaveValue("69");
  await metric.selectOption("sleep");
  await question.getByRole("button", { name: "Discard", exact: true }).press("Enter");
  const hours = sheet.getByLabel("Hours", { exact: true });
  const minutes = sheet.getByLabel("Minutes", { exact: true });
  await expect(hours).toBeEmpty();
  await expect(minutes).toBeEmpty();
  await expect(note).toHaveValue("Before breakfast");
  await hours.fill("7:30");
  await minutes.fill("20");
  await sheet.getByLabel("Unit", { exact: true }).selectOption("min");
  await expect(sheet.getByText("Leave Minutes blank when Hours includes minutes.")).toBeVisible();
  await expect(hours).toHaveValue("7:30");
  await expect(minutes).toHaveValue("20");
  await accessible(page);
  await minutes.clear();
  await sheet.getByLabel("Unit", { exact: true }).selectOption("min");
  await expect(sheet.getByLabel("Value", { exact: true })).toHaveValue("450");
  await sheet.getByRole("button", { name: "Save measurement" }).press("Enter");
  await expect(sheet).toBeHidden();
  await historySettled(page);
  await ready(page, "/health/m/sleep", "Sleep");
  await expect(page.locator(".hlt-entry").filter({ hasText: "Before breakfast" })).toContainText(
    "7 h 30 min",
  );
});
