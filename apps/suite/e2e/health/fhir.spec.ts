// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { serialiseFhirBundle } from "../../src/apps/health/lib/fhir";
import { seedDemoSession } from "../demo-session";
import { accessible, emptyHealth, ready, resetHealthDemo } from "./helpers";

test.use({ locale: "en-GB", timezoneId: "Europe/London" });

test("check conflicting prescriptions before importing any medicines", async ({ page }) => {
  await seedDemoSession(page);
  await resetHealthDemo(page);
  await emptyHealth(page);
  await ready(page, "/health/import", "Import");
  const first = {
    id: "first",
    name: "Example",
    start: "2026-01-01",
    dosageText: "One pill, Daily at 08:00 (UTC)",
  };
  const json = serialiseFhirBundle(
    {
      medications: [
        first,
        { ...first, id: "second", dosageText: "Two pills, Daily at 20:00 (UTC)" },
        { ...first, id: "other", name: "Other medicine" },
      ],
      conditions: [],
      observations: [],
    },
    { clock: () => new Date(), uuid: () => crypto.randomUUID() },
  );
  const card = page.getByRole("region", { name: "Health FHIR file" });
  await card.getByLabel("Choose a Health FHIR file").setInputFiles({
    name: "medicines.json",
    mimeType: "application/json",
    buffer: Buffer.from(json),
  });
  const review = card.getByRole("region", { name: "Medicines left out for review" });
  await expect(review).toContainText("One pill, Daily at 08:00 (UTC)");
  await expect(review).toContainText("Two pills, Daily at 20:00 (UTC)");
  await card
    .getByRole("checkbox", { name: "Include these medicines and dose times" })
    .press("Space");
  await expect(card.getByRole("status", { name: "FHIR preview status" })).toContainText(
    "1 item selected. 2 prescriptions left out for review.",
  );
  await accessible(page);
  await card.getByRole("button", { name: "Import 1 item" }).press("Enter");
  await expect(card).toContainText("Added 1 item. 2 prescriptions left out for review.");
  await ready(page, "/health/medications", "Medicines");
  await expect(page.getByRole("button", { name: "Other medicine", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Example", exact: true })).toHaveCount(0);
});

test("restore Health’s own FHIR download, check medicines, then import again without duplicates", async ({
  page,
}) => {
  await seedDemoSession(page);
  await resetHealthDemo(page);
  await ready(page, "/health/export", "Export");
  const downloading = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download FHIR file", exact: true }).click();
  const buffer = await readFile(await (await downloading).path());
  const file = { name: "health.json", mimeType: "application/json", buffer };
  const { entry } = JSON.parse(buffer.toString()) as {
    entry: { resource: { resourceType: string; code?: { coding?: { code: string }[] } } }[];
  };
  const count = entry.filter(
    ({ resource }) =>
      resource.resourceType !== "MedicationAdministration" &&
      resource.code?.coding?.[0]?.code !== "55411-3",
  ).length;
  expect(count).toBeGreaterThan(30);
  await emptyHealth(page);
  await ready(page, "/health/import", "Import");
  const card = page.getByRole("region", { name: "Health FHIR file" });
  const input = card.getByLabel("Choose a Health FHIR file");
  const meds = card.getByRole("checkbox", { name: "Include these medicines and dose times" });
  const confirm = card.getByRole("button", {
    name: `Import ${count.toLocaleString("en-GB")} items`,
  });
  await input.setInputFiles({ ...file, buffer: Buffer.from("{}") });
  await expect(card.getByRole("alert")).toContainText("Nothing was saved");
  await input.setInputFiles(file);
  await expect(meds).not.toBeChecked();
  await expect(card).toContainText("Loratadine");
  await expect(card).toContainText("Tetanus booster");
  await expect(card).toContainText("logged doses");
  await meds.press("Space");
  await accessible(page);
  await confirm.press("Enter");
  await expect(card.getByText(`Added ${count.toLocaleString("en-GB")} items.`)).toBeVisible({
    timeout: 30000,
  });
  await input.setInputFiles(file);
  await expect(meds).not.toBeChecked();
  await meds.check();
  await confirm.click();
  await expect(
    card.getByText(`Added 0 items. ${count.toLocaleString("en-GB")} left unchanged.`),
  ).toBeVisible({ timeout: 30000 });
  await ready(page, "/health/medications", "Medicines");
  await expect(page.getByRole("button", { name: "Loratadine", exact: true })).toHaveCount(1);
  await ready(page, "/health/conditions", "Conditions");
  await expect(page.getByText("Hay fever", { exact: true })).toBeVisible();
  await ready(page, "/health/immunisations", "Immunisations");
  await expect(page.getByText("Tetanus booster", { exact: true })).toBeVisible();
  await ready(page, "/health", "Summary");
  await expect(page.getByTestId("health-card-weight")).toContainText("kg");
});

test("the medicine import preview includes matching reactions and keeps notes in Health", async ({
  page,
}) => {
  await seedDemoSession(page);
  await resetHealthDemo(page);
  await emptyHealth(page);
  await ready(page, "/health/import", "Import");
  const json = serialiseFhirBundle(
    {
      medications: [
        { id: "med", name: "Penicillin", dosageText: "Daily at 08:00 (UTC)", start: "2026-11-01" },
      ],
      allergies: [
        {
          id: "allergy",
          resourceType: "AllergyIntolerance",
          code: { text: "Penicillin" },
          type: "allergy",
          clinicalStatus: {
            coding: [
              {
                system: "http://terminology.hl7.org/CodeSystem/allergyintolerance-clinical",
                code: "active",
              },
            ],
          },
          reaction: [{ manifestation: [{ text: "Rash" }], severity: "severe" }],
        },
      ],
      observations: [],
      conditions: [],
    },
    { clock: () => new Date(), uuid: () => crypto.randomUUID() },
  );
  const card = page.getByRole("region", { name: "Health FHIR file" });
  await card.getByLabel("Choose a Health FHIR file").setInputFiles({
    name: "medicines.json",
    mimeType: "application/json",
    buffer: Buffer.from(json),
  });
  await expect(card).toContainText("Penicillin matches your active allergy. Rash · severe");
  await card
    .getByRole("checkbox", { name: "Include these medicines and dose times" })
    .press("Space");
  await card.getByRole("button", { name: "Import 2 items" }).press("Enter");
  await expect(card).toContainText("Added 2 items");
  await ready(page, "/health", "Summary");
  await expect(page.getByRole("region", { name: "Medicines", exact: true })).toContainText(
    "Rash · severe",
  );
  await accessible(page);
});
