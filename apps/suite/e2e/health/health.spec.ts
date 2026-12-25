// AUTHORED-BY Codex GPT-6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Codex GPT-6.1-Sol
import { mkdir, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { expect, type Page, type TestInfo, test } from "@playwright/test";
import { seedDemoSession } from "../demo-session";
import { accessible, ready, resetHealthDemo } from "./helpers";

// AUTHORED-BY Codex GPT-6.1-Sol
test("diary meal and symptom keyboard logging, edit, undo, search and patterns", async ({
  page,
}, info) => {
  await ready(page, "/health/diary", "Diary");
  const mealTrigger = page.getByRole("button", { name: "Log meal", exact: true }).first();
  await mealTrigger.focus();
  await page.keyboard.press("Enter");
  let sheet = page.getByRole("dialog", { name: "Log meal", exact: true });
  await expect(sheet).toBeVisible();
  await sheet.getByRole("button", { name: "Save meal", exact: true }).focus();
  await page.keyboard.press("Enter");
  await expect(
    sheet.getByRole("alert").filter({ hasText: "Enter at least one food" }),
  ).toBeVisible();
  await sheet.getByLabel("What you ate (one per line)").focus();
  await page.keyboard.type("Rice bowl");
  await page.keyboard.press("Tab");
  // Ingredients stay folded away until they are wanted.
  await page.keyboard.press("Enter");
  await page.keyboard.press("Tab");
  await page.keyboard.type("Rice, chickpeas, tomato");
  await page.keyboard.press("Tab");
  await page.keyboard.type("lunch, home-cooked");
  await page.keyboard.press("Tab");
  await page.keyboard.type("Diary keyboard test");
  await sheet.getByRole("button", { name: "Save meal", exact: true }).focus();
  await page.keyboard.press("Enter");
  await expect(sheet).toBeHidden();
  await expect(
    page.getByRole("heading", { level: 3, name: "Rice bowl", exact: true }),
  ).toBeVisible();
  await expect(mealTrigger).toBeFocused();

  await page.getByRole("button", { name: "Log symptom", exact: true }).focus();
  await page.keyboard.press("Enter");
  sheet = page.getByRole("dialog", { name: "Log symptom", exact: true });
  await sheet.getByLabel("How bad (0 is none, 10 is worst)").focus();
  await sheet.getByLabel("How bad (0 is none, 10 is worst)").selectOption("3");
  await page.keyboard.press("Tab");
  await page.keyboard.type("45");
  await page.keyboard.press("Tab");
  await page.keyboard.type("Mild bloating after lunch");
  await sheet.getByRole("button", { name: "Save symptom", exact: true }).focus();
  await page.keyboard.press("Enter");
  await expect(sheet).toBeHidden();
  await expect(
    page.locator("article").filter({ hasText: "Mild bloating after lunch" }),
  ).toContainText("Severity 3/10 · 45 min");
  await accessible(page);
  await capture(page, info, "diary");

  await page.getByRole("button", { name: "Edit Rice bowl", exact: true }).focus();
  await page.keyboard.press("Enter");
  sheet = page.getByRole("dialog", { name: "Edit meal", exact: true });
  await sheet.getByLabel("What you ate (one per line)").focus();
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.type("Rice and beans");
  await sheet.getByRole("button", { name: "Save meal", exact: true }).focus();
  await page.keyboard.press("Enter");
  await expect(sheet).toBeHidden();
  await expect(
    page.getByRole("heading", { level: 3, name: "Rice and beans", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Edit Rice and beans", exact: true }).focus();
  await page.keyboard.press("Enter");
  await sheet.getByRole("button", { name: "Delete", exact: true }).focus();
  await page.keyboard.press("Enter");
  await expect(
    page.getByRole("heading", { level: 3, name: "Rice and beans", exact: true }),
  ).toHaveCount(0);
  await page
    .locator("[data-sonner-toast]")
    .filter({ hasText: "Diary entry deleted" })
    .getByRole("button", { name: "Undo", exact: true })
    .focus();
  await page.keyboard.press("Enter");
  await expect(
    page.getByRole("heading", { level: 3, name: "Rice and beans", exact: true }),
  ).toBeVisible();

  await page.getByRole("button", { name: "Meals", exact: true }).focus();
  await page.keyboard.press("Enter");
  await expect(
    page.locator("article").filter({ hasText: "Mild bloating after lunch" }),
  ).toHaveCount(0);
  await page.getByRole("button", { name: "Clear", exact: true }).focus();
  await page.keyboard.press("Enter");
  await page.getByRole("link", { name: "Patterns", exact: true }).focus();
  await page.keyboard.press("Enter");
  await expect(
    page.getByRole("heading", { level: 1, name: "Patterns", exact: true }),
  ).toBeVisible();
  // The few that stand out lead; every count is one step further.
  await expect(page.getByRole("region", { name: "What stands out", exact: true })).toContainText(
    "do not show that a food caused a symptom",
  );
  await expect(page.getByRole("table")).toBeHidden();
  await page.getByText("Show all counts", { exact: true }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("table")).toBeVisible();
  await expect(page.getByText(/not a diagnosis or medical advice/)).toBeVisible();
  await accessible(page);
  await capture(page, info, "diary-patterns");
  await ready(
    page,
    "/health/search?q=Diary%20keyboard%20test",
    "Results for “Diary keyboard test”",
  );
  await page.getByRole("link", { name: /Rice and beans/ }).click();
  await expect(
    page.getByRole("heading", { level: 3, name: "Rice and beans", exact: true }),
  ).toBeVisible();
  await page.reload();
  await expect(
    page.getByRole("heading", { level: 3, name: "Rice and beans", exact: true }),
  ).toBeVisible();
});

test.use({ locale: "en-GB" });
test.beforeEach(async ({ page }) => {
  // Real app routes sit behind the shell session guard; remember the demo account.
  await seedDemoSession(page);
  await resetHealthDemo(page);
});

test("early readings stay hidden until the Health folders pass the privacy check", async ({
  page,
}) => {
  // Let the sample finish first. On the next opening hold only the access rules.
  await ready(page, "/health", "Summary");
  const medicine = page.getByRole("button", { name: "Taken Vitamin D", exact: true });
  await expect(medicine).toBeVisible();
  await page.addInitScript(() => {
    const release = new Promise<void>((resolve) =>
      window.addEventListener("releaseAccessCheck", () => resolve(), { once: true }),
    );
    Object.defineProperty(window, "__suiteDemoPod", {
      configurable: true,
      set(pod: { fetch: typeof globalThis.fetch }) {
        const send = pod.fetch;
        pod.fetch = async (input, init) => {
          const url = input instanceof Request ? input.url : String(input);
          if (url.includes("/health/") && url.endsWith(".acl")) {
            document.documentElement.dataset.checkingAccess = "yes";
            await release;
          }
          const response = await send(input, init);
          if (response.ok && url.includes("/health/observations/") && url.endsWith(".ttl"))
            document.documentElement.dataset.readHealth = "yes";
          return response;
        };
        Object.defineProperty(window, "__suiteDemoPod", { configurable: true, value: pod });
      },
    });
  });
  await page.reload();
  const root = page.locator("html");
  await expect(root).toHaveAttribute("data-checking-access", "yes");
  await expect(root).toHaveAttribute("data-read-health", "yes");
  await expect(
    page.getByRole("status", { name: "Preparing private Health storage" }),
  ).toBeVisible();
  await expect(medicine).toHaveCount(0);
  await expect(page.getByText("Steps today", { exact: true })).toHaveCount(0);
  await expect(page.getByText("Only you can see this", { exact: true })).toHaveCount(0);
  await page.evaluate(() => window.dispatchEvent(new Event("releaseAccessCheck")));
  await expect(medicine).toBeVisible();
  await expect(page.getByText("Steps today", { exact: true }).first()).toBeVisible();
});

async function capture(page: Page, info: TestInfo, screen: string) {
  const directory = fileURLToPath(
    new URL("../../../../artifacts/screens/health/", import.meta.url),
  );
  await mkdir(directory, { recursive: true });
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({
    path: `${directory}/${info.project.name}-${screen}.png`,
    fullPage: true,
  });
}
async function addWeight(page: Page, value: string, confirm = false) {
  await page.getByRole("button", { name: "Add measurement", exact: true }).first().click();
  const sheet = page.getByRole("dialog", { name: "Add measurement", exact: true });
  await sheet.getByLabel("Metric", { exact: true }).selectOption("weight");
  await sheet.getByLabel("Value", { exact: true }).fill(value);
  await sheet.getByRole("button", { name: "Save measurement", exact: true }).click();
  if (confirm) {
    await expect(sheet.getByText(/Your last weight was 76.3 kg/)).toBeVisible();
    await sheet.getByRole("button", { name: "Save anyway" }).click();
  }
  await expect(sheet).toBeHidden();
}
test("weight entry, chart and bucket table match, with keyboard and private dashboard", async ({
  page,
}, info) => {
  await ready(page, "/health", "Summary");
  await expect(page.getByRole("region", { name: "Medicines" })).toContainText("Vitamin D");
  await accessible(page);
  await capture(page, info, "dashboard");
  const trigger = page.getByRole("button", { name: "Add measurement", exact: true }).first();
  await trigger.focus();
  await page.keyboard.press("Enter");
  const sheet = page.getByRole("dialog", { name: "Add measurement", exact: true });
  await expect(sheet).toBeVisible();
  await expect(sheet.getByLabel("Value", { exact: true })).toBeFocused();
  await accessible(page);
  await capture(page, info, "add-measurement");
  await sheet.getByRole("button", { name: "Save measurement", exact: true }).click();
  await expect(sheet.getByText("Enter a positive number", { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
  await addWeight(page, "76.3");
  await expect(page.getByTestId("health-card-weight")).toContainText("76.3");
  await page.clock.setFixedTime(new Date("2026-11-01T12:01:00Z"));
  await addWeight(page, "84.1", true);
  await expect(page.getByTestId("health-card-weight")).toContainText("84.1");
  await page.getByTestId("health-card-weight").getByRole("link", { name: "Weight" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Weight", exact: true })).toBeVisible();
  const chart = page.getByRole("group", { name: /^Weight, each day over/ });
  await expect(chart).toBeVisible();
  await expect(page.locator(".hlt-latest")).toContainText("84.1 kg");
  const point = chart.locator("circle").last();
  const label = await point.getAttribute("aria-label");
  // This morning's sample reading, 76.3 and 84.1.
  await expect(point).toHaveAttribute("aria-label", /average of 3 readings: 7\d(\.\d)? kg/);
  await expect(chart).toHaveAttribute(
    "aria-label",
    /Latest: Weight, Sun 1 Nov: average of \d readings: [\d.]+ kg/,
  );
  const expectedValue = label?.split(": ").at(-1)?.replace(" kg", "");
  await point.focus();
  await expect(page.locator(".hlt-chart-tooltip")).toContainText(expectedValue as string);
  await page.keyboard.press("ArrowLeft");
  await expect(point).not.toBeFocused();
  await page.keyboard.press("End");
  await expect(point).toBeFocused();
  await accessible(page);
  await capture(page, info, "metric-chart");
  await page.getByRole("button", { name: "Show as table", exact: true }).click();
  await expect(page.getByRole("table")).toContainText(expectedValue as string);
  await accessible(page);
  await capture(page, info, "metric-table");
  await page.getByRole("button", { name: "Week", exact: true }).click();
  await expect(page.getByRole("button", { name: "Week", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await page.reload();
  await expect(page.locator(".hlt-latest")).toContainText("84.1 kg");
});

test("previews fifty Apple Health measurements, imports them and opens a GPX workout", async ({
  page,
}, info) => {
  await ready(page, "/health/import", "Import");
  await accessible(page);
  await capture(page, info, "import");
  await page
    .getByLabel("Choose or drop your Apple Health export")
    .setInputFiles(fileURLToPath(new URL("fixtures/export.xml", import.meta.url)));
  await expect(page.getByRole("status", { name: "Apple Health preview status" })).toHaveText(
    "Apple Health preview complete. 50 measurements ready to import.",
  );
  await expect(page.getByText("50 measurements", { exact: true })).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Import 50 measurements", exact: true }),
  ).toBeVisible();
  await accessible(page);
  await page.getByRole("button", { name: "Import 50 measurements", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Import complete", exact: true })).toBeVisible();
  await expect(page.getByText(/50 read · 50 saved/)).toBeVisible();
  await page
    .getByLabel("Choose or drop GPX files")
    .setInputFiles(fileURLToPath(new URL("fixtures/route.gpx", import.meta.url)));
  await expect(page.getByRole("status", { name: "GPX preview status" })).toHaveText(
    "GPX preview complete. 1 workout ready to import.",
  );
  await expect(page.getByText(/4 points ·/)).toBeVisible();
  await page.getByRole("button", { name: "Import 1 workout", exact: true }).click();
  await page.getByRole("link", { name: "Open route.gpx", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Canal loop" })).toBeVisible();
  await expect(page.getByRole("img", { name: /^Workout route with 4 points/ })).toBeVisible();
  await expect(page.getByRole("img", { name: /^Elevation profile/ })).toBeVisible();
  await accessible(page);
  await capture(page, info, "workout-detail");
  await page.getByRole("button", { name: "Show as table", exact: true }).click();
  await expect(page.getByRole("table", { name: "Elevation along the route" })).toContainText("31");
  await accessible(page);
  await ready(page, "/health/m/weight", "Weight");
  await expect(page.locator(".hlt-entry").filter({ hasText: "74.9" })).toBeVisible();
});

test("edits private records, shows a due medication, and supports drawer navigation", async ({
  page,
}, info) => {
  await ready(page, "/health/medications", "Medicines");
  await accessible(page);
  await capture(page, info, "medications");
  await page.getByRole("button", { name: "Add medicine", exact: true }).click();
  const sheet = page.getByRole("dialog", { name: "Add medicine", exact: true });
  await sheet.getByLabel("Name", { exact: true }).fill("Morning record");
  await sheet.getByLabel("Dose", { exact: true }).fill("As prescribed");
  await sheet.getByLabel("Dose time", { exact: true }).fill("00:00");
  await sheet.getByRole("button", { name: "Save record", exact: true }).click();
  await expect(sheet).toBeHidden();
  await page.getByRole("button", { name: "Morning record", exact: true }).click();
  const detail = page.getByRole("dialog", { name: "Morning record", exact: true });
  await expect(detail).toContainText("As prescribed · Every day at 0:00");
  await accessible(page);
  await detail.getByRole("button", { name: "Edit medicine", exact: true }).click();
  const edit = page.getByRole("dialog", { name: "Edit medicine", exact: true });
  await edit.getByLabel("Name", { exact: true }).fill("Morning record updated");
  await edit.getByRole("button", { name: "Save record", exact: true }).click();
  await expect(edit).toBeHidden();
  if ((page.viewportSize()?.width ?? 0) < 1024) {
    await page.getByRole("button", { name: "Toggle sidebar", exact: true }).click();
    const navigation = page.getByRole("dialog", { name: "Health navigation", exact: true });
    await expect(navigation.getByText("Only you can see this", { exact: true })).toBeVisible();
    await navigation.getByRole("link", { name: "Summary", exact: true }).click();
  } else
    await page
      .getByRole("navigation", { name: "Health", exact: true })
      .getByRole("link", { name: "Summary", exact: true })
      .click();
  await expect(page.getByRole("region", { name: "Medicines" })).toContainText(
    "Morning record updated",
  );
  for (const [path, heading] of [
    ["conditions", "Conditions"],
    ["immunisations", "Immunisations"],
    ["workouts", "Workouts"],
  ]) {
    await ready(page, `/health/${path}`, heading as string);
    await accessible(page);
  }
});

test("rejects a damaged Apple Health ZIP and malformed GPX without saving", async ({ page }) => {
  await ready(page, "/health/import", "Import");
  await page
    .getByLabel("Choose or drop your Apple Health export")
    .setInputFiles({ name: "export.zip", mimeType: "application/zip", buffer: Buffer.from("zip") });
  await expect(page.getByText(/^Couldn't read this ZIP file/)).toBeVisible();
  await page.getByLabel("Choose or drop GPX files").setInputFiles({
    name: "empty.gpx",
    mimeType: "application/gpx+xml",
    buffer: Buffer.from("<gpx/>"),
  });
  await expect(page.getByText(/Couldn't preview the route/)).toBeVisible();
  await accessible(page);
});

for (const { zone, now, todayTime } of [
  { zone: "Pacific/Auckland", now: "2026-10-31T20:15:00Z", todayTime: "09:15" },
  // The second 01:30 during the DST rollback must retain its exact instant.
  { zone: "America/New_York", now: "2026-11-01T06:30:00Z", todayTime: "01:30" },
])
  test.describe(`date-only readings in ${zone}`, () => {
    test.use({ timezoneId: zone });
    test("uses the current time for today and local noon for historical dates", async ({
      page,
    }) => {
      await page.clock.setFixedTime(new Date(now));
      await ready(page, "/health", "Summary");
      const addDatedWeight = async (value: string, date: string) => {
        await page.getByRole("button", { name: "Add measurement", exact: true }).first().click();
        const sheet = page.getByRole("dialog", { name: "Add measurement", exact: true });
        await sheet.getByLabel("Metric", { exact: true }).selectOption("weight");
        await sheet.getByLabel("Value", { exact: true }).fill(value);
        await sheet.getByLabel("Date and time", { exact: true }).fill(date);
        await sheet.getByRole("button", { name: "Save measurement", exact: true }).click();
        await expect(sheet.getByText(/Your last weight was/)).toBeVisible();
        await sheet.getByRole("button", { name: "Save anyway" }).click();
        await expect(sheet).toBeHidden();
      };
      await addDatedWeight("86.7", "today");
      // A future timestamp would be omitted by the dashboard's as-of filter.
      await expect(page.getByTestId("health-card-weight")).toContainText("86.7");
      await page.reload();
      await expect(page.getByTestId("health-card-weight")).toContainText("86.7");
      await addDatedWeight("85.4", "31 Oct 2026");
      await page.getByTestId("health-card-weight").getByRole("link", { name: "Weight" }).click();
      await expect(page.locator(".hlt-entry").filter({ hasText: "86.7 kg" })).toContainText(
        `Today, ${todayTime.replace(/^0/, "")}`,
      );
      await expect(page.locator(".hlt-entry").filter({ hasText: "85.4 kg" })).toContainText(
        "Yesterday, 12:00",
      );
      await accessible(page);
    });
  });

// AUTHORED-BY Claude Opus 5.5
test("exports a FHIR bundle for a date range and refuses a reversed range", async ({
  page,
}, info) => {
  await ready(page, "/health/export", "Export");
  await expect(page.getByLabel("From", { exact: true })).toHaveValue("2025-11-02");
  await expect(page.getByLabel("To", { exact: true })).toHaveValue("2026-11-01");
  const downloading = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download FHIR file", exact: true }).click();
  const download = await downloading;
  expect(download.suggestedFilename()).toBe("health-2025-11-02-to-2026-11-01.fhir.json");
  const bundle = JSON.parse(await readFile(await download.path(), "utf8"));
  expect(bundle).toMatchObject({ resourceType: "Bundle", type: "collection" });
  await expect(page.getByRole("heading", { name: "Download ready", exact: true })).toBeVisible();
  const kinds = (bundle.entry as { resource: { resourceType: string } }[]).map(
    (entry) => entry.resource.resourceType,
  );
  const summary = page.locator(".hlt-import-preview");
  for (const [label, type] of [
    ["Readings", "Observation"],
    ["Medicines", "MedicationStatement"],
    ["Doses", "MedicationAdministration"],
    ["Conditions", "Condition"],
  ] as const) {
    const count = kinds.filter((kind) => kind === type).length;
    expect(count).toBeGreaterThan(0);
    await expect(summary.locator("div", { hasText: label }).locator("dd")).toHaveText(
      String(count),
    );
  }
  await accessible(page);
  await capture(page, info, "export");
  await page.getByLabel("From", { exact: true }).fill("2026-11-01");
  await page.getByLabel("To", { exact: true }).fill("2026-10-01");
  await page.getByRole("button", { name: "Download FHIR file", exact: true }).click();
  await expect(
    page.getByRole("alert").filter({ hasText: "start date on or before the end date" }),
  ).toBeVisible();
  await expect(page.getByLabel("From", { exact: true })).toHaveAttribute("aria-invalid", "true");
  await expect(page.getByLabel("To", { exact: true })).toHaveAccessibleDescription(
    /start date on or before the end date/,
  );
  await accessible(page);
});

// AUTHORED-BY Codex GPT-6.1-Sol
test("Coeliac visit mode logs suspected exposures, shows ranked evidence and persists only on request", async ({
  page,
}) => {
  await ready(page, "/health/diary?mode=coeliac", "Diary");
  await expect(page.getByLabel("Track a food intolerance", { exact: true })).toBeChecked();
  await expect(page.getByText("Food intolerance tracking is on for this visit.")).toBeVisible();
  await page.getByRole("button", { name: "Log meal", exact: true }).first().click();
  const sheet = page.getByRole("dialog", { name: "Log meal", exact: true });
  await sheet.getByLabel("What you ate (one per line)").fill("Bread");
  // An exposure counts once the time in which a symptom could follow has passed.
  await sheet.getByLabel("Date and time", { exact: true }).fill("2026-10-29T12:00");
  await sheet.getByLabel("Contains gluten", { exact: true }).check();
  await sheet.getByLabel("Suspected exposure", { exact: true }).check();
  await sheet.getByRole("button", { name: "Save meal", exact: true }).click();
  await expect(sheet).toBeHidden();
  await page.getByRole("link", { name: "Patterns", exact: true }).click();
  const triggers = page.getByRole("region", { name: "Likely triggers", exact: true });
  await expect(triggers).toContainText("gluten");
  await expect(triggers).toContainText("of 1 exposures");
  await expect(triggers).toContainText("decision support, not diagnosis");
  await page.goto("/health/diary");
  await page.reload();
  await expect(page.getByLabel("Track a food intolerance", { exact: true })).not.toBeChecked();
  await ready(page, "/health/diary?mode=coeliac", "Diary");
  await page.getByRole("button", { name: "Keep it on", exact: true }).click();
  await expect(page.getByRole("button", { name: "Keep it on", exact: true })).toHaveCount(0);
  await page.goto("/health/diary");
  await page.reload();
  await expect(page.getByLabel("Track a food intolerance", { exact: true })).toBeChecked();
  await expect(page.getByLabel("What to track", { exact: true })).toHaveValue("gluten");
  await accessible(page);
});
