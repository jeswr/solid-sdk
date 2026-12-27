// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { assertFhirBundle, serialiseFhirBundle } from "../../src/apps/health/lib/fhir";
import { seedDemoSession } from "../demo-session";
import { emptyHealth, ready, resetHealthDemo } from "./helpers";

test.describe("a CSV day split across month files", () => {
  test.use({ timezoneId: "Pacific/Auckland", locale: "en-GB" });
  test("restoring the FHIR download leaves January's 1,234 steps unchanged", async ({ page }) => {
    await seedDemoSession(page);
    await resetHealthDemo(page);
    await emptyHealth(page);
    await ready(page, "/health/import", "Import");
    const csv = page.getByRole("region", { name: "Spreadsheet (CSV)" });
    await csv.getByLabel("Choose or drop a CSV file").setInputFiles({
      name: "steps.csv",
      mimeType: "text/csv",
      buffer: Buffer.from("Date,Steps\n2026-01-01,1234"),
    });
    await csv.getByRole("button", { name: "Import 1 reading", exact: true }).press("Enter");
    await expect(csv).toContainText("1 new reading saved.");

    const download = async () => {
      await ready(page, "/health/export", "Export");
      const saving = page.waitForEvent("download");
      await page.getByRole("button", { name: "Download FHIR file", exact: true }).press("Enter");
      const buffer = await readFile(await (await saving).path());
      const bundle = assertFhirBundle(JSON.parse(buffer.toString()));
      expect(bundle.entry).toMatchObject([
        {
          resource: {
            resourceType: "Observation",
            effectiveDateTime: "2026-01-01",
            valueQuantity: { value: 1234 },
          },
        },
      ]);
      return buffer;
    };
    const buffer = await download();
    await ready(page, "/health/import", "Import");
    const card = page.getByRole("region", { name: "Health FHIR file" });
    await card.getByLabel("Choose a Health FHIR file").setInputFiles({
      name: "health.json",
      mimeType: "application/json",
      buffer,
    });
    await card.getByRole("button", { name: "Import 1 item" }).press("Enter");
    await expect(card).toContainText("Added 0 items. 1 left unchanged.");
    await download();
  });
});

test("a day of steps imported in Tokyo exports as the same day in Los Angeles", async ({
  page,
}) => {
  const client = await page.context().newCDPSession(page);
  const zone = async (timezoneId: string) => {
    await client.send("Emulation.setTimezoneOverride", { timezoneId });
    expect(await page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone)).toBe(
      timezoneId,
    );
  };
  await zone("Asia/Tokyo");
  await seedDemoSession(page);
  await resetHealthDemo(page);
  await emptyHealth(page);
  await ready(page, "/health/import", "Import");
  const day = "2026-01-01";
  const json = serialiseFhirBundle(
    {
      medications: [],
      conditions: [],
      observations: [
        {
          id: "steps",
          metric: "steps",
          unit: "{steps}",
          source: "Watch",
          value: 1234,
          effective: day,
        },
      ],
    },
    { clock: () => new Date(), uuid: () => crypto.randomUUID() },
  );
  const card = page.getByRole("region", { name: "Health FHIR file" });
  await card.getByLabel("Choose a Health FHIR file").setInputFiles({
    name: "steps.json",
    mimeType: "application/json",
    buffer: Buffer.from(json),
  });
  await card.getByRole("button", { name: "Import 1 item" }).press("Enter");
  await expect(card).toContainText("Added 1 item.");

  await zone("America/Los_Angeles");
  await ready(page, "/health/export", "Export");
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download FHIR file", exact: true }).press("Enter");
  const restored = assertFhirBundle(
    JSON.parse(await readFile(await (await download).path(), "utf8")),
  );
  expect(restored.entry).toMatchObject([
    {
      resource: {
        resourceType: "Observation",
        effectiveDateTime: day,
        valueQuantity: { value: 1234 },
      },
    },
  ]);
});
