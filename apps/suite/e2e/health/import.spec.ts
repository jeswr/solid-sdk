// AUTHORED-BY Claude Opus 5.6
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { expect, type Page, test } from "@playwright/test";
import { seedDemoSession } from "../demo-session";
import { accessible, ready, resetHealthDemo } from "./helpers";

const fixture = (name: string) => fileURLToPath(new URL(`fixtures/${name}`, import.meta.url));
const card = (page: Page) => page.getByRole("region", { name: "Spreadsheet (CSV)", exact: true });
/** Through the picker, as a person would: a browser reports a file only when it differs. */
const choose = async (page: Page, name: string) => {
  const picker = page.waitForEvent("filechooser");
  await card(page).getByLabel("Choose or drop a CSV file").click();
  await (await picker).setFiles(fixture(name));
};

// Weights are read in kilograms here; an American browser would show pounds.
test.use({ locale: "en-GB" });
test.beforeEach(async ({ page }) => {
  await resetHealthDemo(page);
  await seedDemoSession(page);
  await page.setViewportSize({ width: 375, height: 812 });
  await ready(page, "/health/import", "Import");
});

test("imports a home-made spreadsheet once, however often it is chosen, and undoes it", async ({
  page,
}) => {
  await choose(page, "csv/home-made.csv");
  const csv = card(page);
  await expect(csv.getByLabel("Weight (kg)", { exact: false }).first()).toHaveValue("weight");
  // Nothing can be saved until somebody says which day 03/04/2026 is.
  await expect(csv.getByRole("button", { name: /^Import/ })).toBeDisabled();
  const question = csv.getByRole("group", { name: "Which day is 03/04/2026?" });
  await question.getByRole("radio").first().focus();
  await page.keyboard.press("Space");
  await expect(csv.getByRole("heading", { name: "Preview", exact: true })).toBeVisible();
  await expect(csv.getByRole("table")).toContainText("128 / 82 mmHg");
  await csv.getByText("2 rows can't be read", { exact: true }).click();
  await expect(csv.getByText("Line 6: “yesterday” isn't a date Health can read.")).toBeVisible();
  await expect(csv.getByText("1 reading looks unusual", { exact: true })).toBeVisible();
  await accessible(page);
  await csv.getByRole("button", { name: "Import 8 readings", exact: true }).click();
  await expect(csv.getByText("8 new readings saved.", { exact: true })).toBeVisible();

  await choose(page, "csv/home-made.csv");
  await csv.getByRole("radio").first().check();
  await csv.getByRole("checkbox", { name: "Import it anyway" }).check();
  await csv.getByRole("button", { name: "Import 9 readings", exact: true }).click();
  await expect(csv.getByText("1 new reading saved.", { exact: true })).toBeVisible();
  await expect(csv.getByText("8 readings were already in Health.", { exact: true })).toBeVisible();
  await csv.getByRole("button", { name: "Undo import", exact: true }).click();
  await expect(csv.getByText("Import undone.", { exact: true })).toBeVisible();

  // Undo took back the one that import added, and left no mark that would keep it out.
  await choose(page, "csv/home-made.csv");
  await csv.getByRole("radio").first().check();
  await csv.getByRole("checkbox", { name: "Import it anyway" }).check();
  await csv.getByRole("button", { name: "Import 9 readings", exact: true }).click();
  await expect(csv.getByText("1 new reading saved.", { exact: true })).toBeVisible();
});

test("imports one table of a file at a time, and asks for a unit the file doesn't give", async ({
  page,
}) => {
  await choose(page, "csv/fitbit.csv");
  const csv = card(page);
  await expect(csv.getByRole("alert")).toHaveText(
    "Choose the unit to see and import these readings.",
  );
  await csv.getByLabel("Unit of Weight", { exact: true }).selectOption("lb");
  await expect(csv.getByRole("alert")).toHaveCount(0);
  await expect(csv.getByRole("button", { name: "Import 2 readings", exact: true })).toBeEnabled();
  await csv.getByLabel(/^This file has 3 tables/).selectOption({ label: "Activities" });
  await expect(csv.getByRole("table")).toContainText("Steps 13,845");
  await accessible(page);
});

test("leaves out rows a comma cut in two, and says when times are read as UTC", async ({
  page,
}) => {
  await choose(page, "csv/loose-commas.csv");
  const csv = card(page);
  await csv.getByText("1 row can't be read", { exact: true }).click();
  await expect(csv.getByText(/^Line 3: This row has more cells/)).toBeVisible();
  await expect(csv.getByRole("table")).toContainText("Steps 980");
  await expect(csv.getByRole("table")).not.toContainText("Steps 9 steps");
  await expect(csv.getByText(/^The times are read as UTC/)).toBeVisible();
  await csv.getByRole("combobox", { name: /^time_offset/ }).selectOption("skip");
  await expect(csv.getByText(/^The times are read as UTC/)).toHaveCount(0);
  await accessible(page);
});

test("another file doesn't replace or add to a day's steps", async ({ page }) => {
  const csv = card(page);
  await choose(page, "csv/watch-steps.csv");
  await csv.getByRole("button", { name: "Import 1 reading", exact: true }).click();
  await expect(csv.getByText("1 new reading saved.", { exact: true })).toBeVisible();
  await choose(page, "csv/phone-steps.csv");
  await csv.getByRole("button", { name: "Import 1 reading", exact: true }).click();
  await expect(csv.getByText(/^1 daily total not changed/)).toBeVisible();
  await accessible(page);
});

test("the same Apple Health file doesn't bring back a deleted reading", async ({ page }) => {
  const importExport = async () => {
    await page
      .getByLabel("Choose or drop your Apple Health export")
      .setInputFiles(fixture("export.xml"));
    await page.getByRole("button", { name: "Import 50 measurements", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Import complete", exact: true })).toBeVisible();
  };
  await importExport();
  await ready(page, "/health/m/weight", "Weight");
  const reading = page.locator(".hlt-entry").filter({ hasText: "74.9 kg" });
  await reading.getByRole("button", { name: /^Actions for/ }).click();
  await page.getByRole("menuitem", { name: "Delete", exact: true }).click();
  await expect(reading).toHaveCount(0);
  await expect(page.getByText("Saving to your pod…")).toHaveCount(0);

  await ready(page, "/health/import", "Import");
  await importExport();
  await expect(
    page.getByText("1 reading left out because you had deleted, corrected or moved it.", {
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    page.getByText("49 readings were already in Health.", { exact: true }),
  ).toBeVisible();
  await ready(page, "/health/m/weight", "Weight");
  await expect(page.locator(".hlt-entry").filter({ hasText: "74.8 kg" })).toHaveCount(1);
  await expect(reading).toHaveCount(0);
});

// Noon stood in for the time, and was shown and exported as if somebody had measured then.
test("a reading with a date alone shows no time, and is exported with none", async ({ page }) => {
  await page.getByLabel("Choose or drop a CSV file").setInputFiles({
    name: "scales.csv",
    mimeType: "text/csv",
    buffer: Buffer.from("Date,Weight (kg)\n2026-10-30,70.3\n"),
  });
  await card(page).getByRole("button", { name: "Import 1 reading", exact: true }).click();
  await expect(card(page).getByText("1 new reading saved.", { exact: true })).toBeVisible();
  await ready(page, "/health/m/weight", "Weight");
  const entry = page.locator(".hlt-entry").filter({ hasText: "70.3 kg" });
  await expect(entry).toContainText("Time not recorded");
  // The day is written the reader's way: "Fri 30 Oct" or "Fri, Oct 30".
  await expect(entry).toContainText(/Fri,? (?:30 Oct|Oct 30)/);
  await expect(entry).not.toContainText("12:00");
  await ready(page, "/health/export", "Export");
  const downloading = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download FHIR file", exact: true }).click();
  const bundle = JSON.parse(await readFile(await (await downloading).path(), "utf8"));
  const sent = bundle.entry.find(
    ({ resource }: { resource: { valueQuantity?: { value: number } } }) =>
      resource.valueQuantity?.value === 70.3,
  );
  expect(sent.resource.effectiveDateTime).toBe("2026-10-30");
});

test("workouts come in with an Apple Health export, once, and one that is deleted stays away", async ({
  page,
}) => {
  const choose = async () => {
    // Chosen as a person does: the click is what lets the same file be chosen again.
    const chooser = page.waitForEvent("filechooser");
    await page.getByLabel("Choose or drop your Apple Health export").click();
    await (await chooser).setFiles(fixture("export-workouts.xml"));
    await expect(page.getByRole("status", { name: "Apple Health preview status" })).toHaveText(
      "Apple Health preview complete. 1 measurement and 3 workouts ready to import.",
    );
  };
  const save = page.getByRole("button", { name: "Import 1 measurement and 3 workouts" });
  await choose();
  await expect(page.getByText("3 workouts", { exact: true })).toBeVisible();
  await expect(page.getByText(/Routes aren't imported\.$/)).toBeVisible();
  const too = page.getByRole("checkbox", { name: "Import the workouts" });
  await too.uncheck();
  await expect(page.getByRole("button", { name: "Import 1 measurement" })).toBeVisible();
  await too.check();
  const measurements = page.getByRole("checkbox", { name: "Import the measurements" });
  await measurements.uncheck();
  await expect(page.getByRole("button", { name: "Import 3 workouts" })).toBeVisible();
  await measurements.check();
  await accessible(page);
  await save.click();
  await expect(page.getByText("3 workouts saved.", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Undo the workouts", exact: true }).click();
  await expect(page.getByText("Removed 3 workouts.", { exact: true })).toBeFocused();
  await expect(page.getByText("3 workouts saved.", { exact: true })).toHaveCount(0);

  // Undo left no mark, so they can come back.
  await choose();
  await save.click();
  await expect(page.getByText("3 workouts saved.", { exact: true })).toBeVisible();
  await ready(page, "/health/workouts", "Workouts");
  const list = page.getByRole("list", { name: "Workouts", exact: true });
  await expect(list.getByRole("link", { name: "Swimming", exact: true })).toHaveCount(2);
  await list.getByRole("link", { name: "Stair climbing", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Stair climbing" })).toBeVisible();
  await page.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Workouts" })).toBeVisible();
  await expect(page.getByText("Deleted “Stair climbing”").first()).toBeVisible();
  await expect(page.getByText("Saving to your pod…")).toHaveCount(0);

  await ready(page, "/health/import", "Import");
  await choose();
  await save.click();
  await expect(page.getByText("2 workouts were already in Health.", { exact: true })).toBeVisible();
  await expect(
    page.getByText("1 workout left out because you had deleted it.", { exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Undo the workouts" })).toHaveCount(0);
});
