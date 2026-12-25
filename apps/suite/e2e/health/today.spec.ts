// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { expect, type Page, test } from "@playwright/test";
import { seedDemoSession } from "../demo-session";
import { historySettled } from "../history";
import { accessible, ready, resetHealthDemo } from "./helpers";

test.use({ locale: "en-GB", timezoneId: "Europe/London" });
test.beforeEach(async ({ page }) => {
  await seedDemoSession(page);
  await resetHealthDemo(page);
});
const medication = (page: Page) => page.getByRole("region", { name: "Medicines" });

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
  await ready(page, "/health/medications", "Medicines");
  await expect(page.getByRole("list", { name: "Medicines", exact: true })).toContainText(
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
  const sheet = page.getByRole("dialog", { name: "Goals", exact: true });
  await sheet.getByLabel("Steps a day", { exact: true }).fill("4");
  await sheet.getByRole("button", { name: "Save goals", exact: true }).click();
  await expect(sheet.getByText("Enter a whole number from 500 to 100,000.")).toBeVisible();
  await sheet.getByLabel("Steps a day", { exact: true }).fill("30,000");
  await accessible(page);
  await sheet.getByRole("button", { name: "Save goals", exact: true }).click();
  await expect(sheet).toBeHidden();
  await expect(page.getByText(/to go to 30,000/)).toBeVisible();
  await historySettled(page);
  await page.reload();
  await expect(page.getByText(/to go to 30,000/)).toBeVisible({ timeout: 30000 });
});

test("a weekly exercise target compares the same minutes on Summary and Workouts", async ({
  page,
}) => {
  await ready(page, "/health", "Summary");
  const weekly = page.locator(".hlt-weekly-goal");
  await expect(weekly).toContainText("Exercise this week");
  const already = await weekly.locator(".hlt-big-number").innerText();
  expect(already).toMatch(/^\d+ min$/);
  await page.getByRole("button", { name: /^(Set goals|Goals)$/ }).click();
  const sheet = page.getByRole("dialog", { name: "Goals", exact: true });
  await sheet.getByLabel("Minutes of exercise a week").fill("150");
  await sheet.getByRole("button", { name: "Save goals" }).press("Enter");
  const progress = page.getByRole("progressbar", { name: "Weekly exercise goal" });
  await expect(progress).toHaveAttribute("aria-valuetext", /of 150 min/);
  const minutes = await progress.getAttribute("aria-valuetext");
  expect(minutes).toBe(`${already.split(" ")[0]} of 150 min`);
  await page.locator(".hlt-weekly-goal").getByRole("link", { name: "Workouts" }).press("Enter");
  await expect(page.getByRole("heading", { name: "Workouts", level: 1 })).toBeVisible();
  await expect(progress).toHaveAttribute("aria-valuetext", minutes as string);
  await accessible(page);
  await page.getByRole("link", { name: "Edit goals" }).press("Enter");
  const field = sheet.getByLabel("Minutes of exercise a week");
  await expect(field).toHaveValue("150");
  await field.clear();
  await sheet.getByRole("button", { name: "Save goals" }).press("Enter");
  await expect(sheet).toBeHidden();
  await expect(weekly.locator(".hlt-big-number")).toHaveText(already);
  await historySettled(page);
  await ready(page, "/health/workouts", "Workouts");
  await expect(progress).toHaveCount(0);
});

test("goals follow a measure through its chart, table and different periods", async ({ page }) => {
  await ready(page, "/health/m/steps", "Steps");
  await page.getByRole("button", { name: /^(Edit goals|Set goals)$/ }).press("Enter");
  const sheet = page.getByRole("dialog", { name: "Goals", exact: true });
  await sheet.getByLabel("Steps a day", { exact: true }).fill("8000");
  await sheet.getByLabel("Hours of sleep").fill("7");
  await sheet.getByLabel("Minutes of sleep").fill("30");
  await sheet.getByLabel("Weight (kg)", { exact: true }).fill("71.5");
  await sheet.getByRole("button", { name: "Save goals" }).press("Enter");
  await expect(sheet).toBeHidden();
  await historySettled(page);
  for (const [metric, title, goal] of [
    ["steps", "Steps", "Daily goal 8,000 steps"],
    ["sleep", "Sleep", "Daily goal 7 h 30 min"],
    ["weight", "Weight", "Target weight 71.5 kg"],
  ] as const) {
    await ready(page, `/health/m/${metric}`, title);
    await page.getByRole("button", { name: "Week", exact: true }).click();
    await expect(page.getByText(goal, { exact: true })).toBeVisible();
    if (metric !== "weight") await expect(page.getByText(/Reached on \d of 7 days/)).toBeVisible();
    await expect(page.locator(".hlt-chart-goal")).toHaveCount(1);
    await page.getByRole("button", { name: "Year", exact: true }).click();
    await expect(page.getByText(/Readings from/)).toBeVisible();
    await accessible(page);
    await page.getByRole("button", { name: "Show as table" }).click();
    await expect(page.getByText(goal, { exact: true })).toBeVisible();
  }
  await page.getByRole("button", { name: "Edit goals" }).click();
  await sheet.getByLabel("Weight (kg)", { exact: true }).clear();
  await sheet.getByRole("button", { name: "Save goals" }).click();
  await expect(sheet).toBeHidden();
  await expect(page.locator(".hlt-chart-goal")).toHaveCount(0);
  await historySettled(page);
  await ready(page, "/health/m/weight", "Weight");
  await expect(page.getByText(/Target weight/)).toHaveCount(0);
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

test("a medicine taken twice a day has a row for each time", async ({ page }) => {
  await ready(page, "/health/medications", "Medicines");
  await page.getByRole("button", { name: "Add medicine", exact: true }).click();
  const sheet = page.getByRole("dialog", { name: "Add medicine", exact: true });
  await sheet.getByLabel("Name", { exact: true }).fill("Eye drops");
  await sheet.getByRole("button", { name: "Add another time", exact: true }).click();
  const second = sheet.getByLabel("Dose time 2", { exact: true });
  await expect(second).toHaveValue("20:00");
  await expect(second).toBeFocused();
  await second.fill("08:00");
  await sheet.getByRole("button", { name: "Save record", exact: true }).click();
  await expect(sheet.getByText(/is already in the list/)).toBeVisible();
  await accessible(page);
  await second.fill("11:00");
  await sheet.getByRole("button", { name: "Save record", exact: true }).click();
  await expect(sheet).toBeHidden();
  await expect(page.getByText("Every day at 8:00 and 11:00")).toBeVisible();
  await ready(page, "/health", "Summary");
  const today = medication(page);
  await today.getByRole("button", { name: "Taken Eye drops, 11:00", exact: true }).click();
  await expect(
    today.getByRole("button", { name: "Undo Eye drops, 11:00", exact: true }),
  ).toBeFocused();
  await expect(
    today.getByRole("button", { name: "Taken Eye drops, 8:00", exact: true }),
  ).toBeVisible();
  await accessible(page);
});

test("a saved reading is corrected, deleted at once and brought back", async ({ page }) => {
  await ready(page, "/health/m/weight", "Weight");
  await page.getByRole("button", { name: "Add weight", exact: true }).click();
  const add = page.getByRole("dialog", { name: "Add measurement", exact: true });
  await add.getByLabel("Value", { exact: true }).fill("91.5");
  await add.getByRole("button", { name: "Save measurement", exact: true }).click();
  await expect(add.getByText(/Your last weight was/)).toBeVisible();
  await add.getByRole("button", { name: "Save anyway" }).press("Enter");
  await expect(add).toBeHidden();
  await page.getByRole("button", { name: /^Actions for 91\.5 kg/ }).click();
  await page.getByRole("menuitem", { name: "Edit", exact: true }).click();
  const edit = page.getByRole("dialog", { name: "Edit measurement", exact: true });
  await expect(edit.getByLabel("Value", { exact: true })).toHaveValue("91.5");
  await edit.getByLabel("Value", { exact: true }).fill("92.5");
  await accessible(page);
  await edit.getByRole("button", { name: "Save measurement", exact: true }).click();
  await expect(edit.getByText(/Your last weight was/)).toBeVisible();
  await edit.getByRole("button", { name: "Save anyway" }).click();
  await expect(edit).toBeHidden();
  const corrected = page.locator(".hlt-entry").filter({ hasText: "92.5 kg" });
  await expect(corrected).toHaveCount(1);
  await expect(page.locator(".hlt-entry").filter({ hasText: "91.5 kg" })).toHaveCount(0);
  await corrected.getByRole("button", { name: /^Actions for/ }).click();
  await page.getByRole("menuitem", { name: "Delete", exact: true }).click();
  await expect(corrected).toHaveCount(0);
  await page
    .locator("[data-sonner-toast]")
    .filter({ hasText: "Deleted “92.5 kg”" })
    .getByRole("button", { name: "Undo", exact: true })
    .click();
  await expect(corrected).toHaveCount(1);
  await expect(page.getByText("Saving to your pod…")).toHaveCount(0);
  await page.reload();
  await expect(corrected).toHaveCount(1, { timeout: 30000 });
  await accessible(page);
});
