// AUTHORED-BY GPT-6.3 Astra
import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { blankAllergy } from "../../src/apps/health/lib/data/allergies";
import { allergyFile } from "../../src/apps/health/lib/data/allergy-file";
import { serialiseFhirBundle } from "../../src/apps/health/lib/fhir";
import { seedDemoSession } from "../demo-session";
import { accessible, emptyHealth, ready, resetHealthDemo } from "./helpers";

test.use({ locale: "en-GB", timezoneId: "Europe/London" });

test("restore weekdays and an intolerance, find the reaction and download both", async ({
  page,
}) => {
  await resetHealthDemo(page);
  await seedDemoSession(page);
  await emptyHealth(page);
  await ready(page, "/health/import", "Import");
  const json = serialiseFhirBundle(
    {
      observations: [],
      conditions: [],
      medications: [
        {
          id: "one",
          name: "Sample tablet",
          start: "2026-10-01",
          dosageText: "With water",
          timing: { repeat: { dayOfWeek: ["mon", "fri"], timeOfDay: ["10:00:00", "18:00:00"] } },
        },
      ],
      allergies: [
        allergyFile(
          { ...blankAllergy, name: "Example food", reaction: "Nausea", kind: "intolerance" },
          0,
        ),
      ],
    },
    { clock: () => new Date(), uuid: () => crypto.randomUUID() },
  );
  const card = page.getByRole("region", { name: "Health FHIR file" });
  await card.getByLabel("Choose a Health FHIR file").setInputFiles({
    name: "health.json",
    mimeType: "application/json",
    buffer: Buffer.from(json),
  });
  await expect(card.getByText("Allergies and intolerances (1)")).toBeVisible();
  await expect(card.getByText(/Example food · intolerance/)).toBeVisible();
  await card
    .getByRole("checkbox", { name: "Include these medicines and dose times" })
    .press("Space");
  await card.getByRole("button", { name: "Import 2 items" }).press("Enter");
  await expect(card).toContainText("Added 2 items");
  await ready(page, "/health/search?q=nausea", "Results for “nausea”");
  await page
    .locator(".hlt-search-results")
    .getByRole("link", { name: "Example food" })
    .press("Enter");
  await expect(page.getByRole("button", { name: /Example food · intolerance/ })).toBeVisible();
  await ready(page, "/health/export", "Export");
  await expect(page.getByText(/It includes allergy notes/)).toBeVisible();
  const downloading = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download FHIR file", exact: true }).click();
  const file = await readFile(await (await downloading).path(), "utf8");
  expect(JSON.parse(file).entry).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        resource: expect.objectContaining({
          resourceType: "AllergyIntolerance",
          code: { text: "Example food" },
        }),
      }),
      expect.objectContaining({
        resource: expect.objectContaining({
          resourceType: "MedicationStatement",
          dosage: [
            expect.objectContaining({
              timing: expect.objectContaining({
                repeat: expect.objectContaining({ dayOfWeek: ["mon", "fri"] }),
              }),
            }),
          ],
        }),
      }),
    ]),
  );
  await ready(page, "/health/diary?date=2026-11-04", "Diary");
  await page.getByText("Medicine schedule this week").press("Enter");
  const slots = page.getByRole("list", { name: "Medicine schedule" }).getByRole("listitem");
  await expect(slots).toHaveCount(4);
  await expect(slots.first()).toContainText("10:00 · Sample tablet");
  await accessible(page);
});

test("conflicting directions stay readable without starting reminders and can be corrected", async ({
  page,
}) => {
  await resetHealthDemo(page);
  await seedDemoSession(page);
  await emptyHealth(page);
  await ready(page, "/health/import", "Import");
  const directions = "One, Mon at 18:00 (Asia/Tokyo)";
  const json = serialiseFhirBundle(
    {
      observations: [],
      conditions: [],
      medications: [
        {
          id: "review",
          name: "Review tablet",
          start: "2026-10-01",
          dosageText: directions,
          timing: { repeat: { dayOfWeek: ["tue"], timeOfDay: ["08:00:00"] } },
        },
      ],
    },
    { clock: () => new Date(), uuid: () => crypto.randomUUID() },
  );
  const card = page.getByRole("region", { name: "Health FHIR file" });
  await card.getByLabel("Choose a Health FHIR file").setInputFiles({
    name: "health.json",
    mimeType: "application/json",
    buffer: Buffer.from(json),
  });
  await expect(card).toContainText(directions);
  await expect(card).toContainText("No dose times will be set");
  await card
    .getByRole("checkbox", { name: "Include these medicines and dose times" })
    .press("Space");
  await card.getByRole("button", { name: "Import 1 item" }).press("Enter");
  await expect(card).toContainText("Added 1 item");
  await ready(page, "/health", "Summary");
  const panel = page.getByRole("region", { name: "Medicines", exact: true });
  await expect(panel).toContainText("Check directions");
  await expect(panel.getByRole("button", { name: /Taken Review tablet/ })).toHaveCount(0);
  await ready(page, "/health/medications", "Medicines");
  await page.getByRole("button", { name: "Review tablet", exact: true }).press("Enter");
  const sheet = page.getByRole("dialog");
  await expect(sheet).toContainText(directions);
  await sheet.getByRole("button", { name: "Edit medicine" }).press("Enter");
  await expect(sheet.getByLabel("Dose", { exact: true })).toHaveValue(directions);
  await expect(sheet).toContainText("No dose times are set");
  await sheet.getByLabel("Dose", { exact: true }).fill("One");
  await sheet.getByLabel("Schedule", { exact: true }).selectOption("weekdays");
  await sheet.getByRole("checkbox", { name: "Mon", exact: true }).press("Space");
  await sheet.getByLabel("Dose time", { exact: true }).fill("18:00");
  await sheet.getByRole("button", { name: "Save record" }).press("Enter");
  await expect(sheet).toBeHidden();
  await expect(page.getByText(/Mon at 18:00/).first()).toBeVisible();
  await accessible(page);
});
