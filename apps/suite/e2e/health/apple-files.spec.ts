// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { readFile } from "node:fs/promises";
import { expect, type Page, test } from "@playwright/test";
import { seedDemoSession } from "../demo-session";
import { accessible, ready, resetHealthDemo } from "./helpers";

const workoutFile = readFile(new URL("fixtures/export-workouts.xml", import.meta.url), "utf8");
const burned =
  '<WorkoutStatistics type="HKQuantityTypeIdentifierActiveEnergyBurned" sum="315" unit="kcal"/>';
const save = (page: Page) =>
  page.getByRole("button", { name: "Import 1 measurement and 3 workouts" });
const choose = (page: Page, buffer: Buffer, name = "export.xml") =>
  page.getByLabel("Choose or drop your Apple Health export").setInputFiles({
    name,
    mimeType: name.endsWith(".zip") ? "application/zip" : "text/xml",
    buffer,
  });
async function openClimb(page: Page) {
  await ready(page, "/health/workouts", "Workouts");
  await page.getByRole("link", { name: "Stair climbing", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Stair climbing" })).toBeVisible();
}

test.beforeEach(async ({ page }) => {
  await resetHealthDemo(page);
  await seedDemoSession(page);
  await ready(page, "/health/import", "Import");
});

test("undoing just the calories keeps the earlier workout", async ({ page }) => {
  const file = await workoutFile;
  await choose(page, Buffer.from(file));
  await save(page).click();
  await expect(page.getByText("3 workouts saved.", { exact: true })).toBeVisible();
  await choose(page, Buffer.from(file.replace("<WorkoutRoute", `${burned}<WorkoutRoute`)));
  await save(page).click();
  await expect(page.getByText("Updated 1 earlier workout.")).toBeVisible();
  await accessible(page);
  await page.getByRole("button", { name: "Undo the workouts" }).press("Enter");
  await expect(page.getByText("Undid the workout changes from this import.")).toBeFocused();
  await openClimb(page);
  await expect(page.getByText("Calories", { exact: true })).toHaveCount(0);
});
