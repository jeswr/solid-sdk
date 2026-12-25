// AUTHORED-BY Claude Opus 5.6
import { fileURLToPath } from "node:url";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { seedDemoSession } from "../demo-session";
import { accessible, ready, resetHealthDemo } from "./helpers";

test.use({ locale: "en-GB", timezoneId: "Europe/London", viewport: { width: 375, height: 812 } });
test.beforeEach(async ({ page }) => {
  await seedDemoSession(page);
  await resetHealthDemo(page);
});
const saved = (page: Page) => expect(page.getByText("Saving to your pod…")).toHaveCount(0);
const rowsOf = (page: Page) =>
  page.getByRole("list", { name: "Workouts", exact: true }).getByRole("listitem");
const height = (row: Locator) =>
  row.evaluate((element) => Math.round(element.getBoundingClientRect().height));

/** One run a day, going back from the end of October 2026. */
function run(index: number) {
  const start = new Date("2026-10-30T07:00:00Z").getTime() - index * 24 * 3600 * 1000;
  const points = Array.from(
    { length: 40 },
    (_, point) =>
      `<trkpt lat="${51.5 + point / 1000}" lon="${-0.12 + ((point * (index + 1)) % 7) / 1000}"><ele>${20 + (point % 5)}</ele><time>${new Date(start + point * 45_000).toISOString()}</time></trkpt>`,
  );
  return {
    name: `run-${index}.gpx`,
    mimeType: "application/gpx+xml",
    buffer: Buffer.from(
      `<gpx version="1.1" xmlns="http://www.topografix.com/GPX/1/1"><trk><name>Morning run ${index + 1}</name><trkseg>${points.join("")}</trkseg></trk></gpx>`,
    ),
  };
}

// The page read the route of every workout before it showed one.
test("a long list of workouts opens in parts, and draws a route when its row is near", async ({
  page,
}) => {
  test.setTimeout(180_000);
  await ready(page, "/health/import", "Import");
  await page
    .getByLabel("Choose or drop GPX files")
    .setInputFiles(Array.from({ length: 40 }, (_, index) => run(index)));
  await page.getByRole("button", { name: "Import 40 workouts", exact: true }).click();
  await expect(page.getByText("40 workouts imported.", { exact: true })).toBeVisible({
    timeout: 120_000,
  });
  await saved(page);
  await ready(page, "/health/workouts", "Workouts");
  const rows = rowsOf(page);
  const maps = page.locator(".hlt-route-thumbnail");
  await expect(rows).toHaveCount(30);
  await expect(rows.first().locator(".hlt-route-thumbnail")).toBeVisible();
  // Those far below the screen have not been asked for.
  const far = rows.nth(27);
  await expect(far.locator(".hlt-route-thumbnail")).toHaveCount(0);
  expect(await maps.count()).toBeLessThan(25);
  await accessible(page);
  // The row is as high with its map and climb as it was without them.
  const before = await height(far);
  await far.scrollIntoViewIfNeeded();
  await expect(far.locator(".hlt-route-thumbnail")).toBeVisible();
  await expect(far).toContainText(/\d m climb/);
  expect(await height(far)).toBe(before);

  const more = page.getByRole("button", { name: /^Show \d+ more$/ });
  await more.focus();
  await page.keyboard.press("Enter");
  // The keyboard carries on from the first workout that this showed.
  await expect(rows.nth(30).getByRole("link")).toBeFocused();
  await expect(more).toHaveCount(0);
  const all = await rows.count();
  expect(all).toBeGreaterThanOrEqual(40);
  await accessible(page);
  // Coming back from one, the list is as long as it was.
  await page.keyboard.press("Enter");
  await expect(page.getByRole("img", { name: /^Workout route with/ })).toBeVisible();
  await page.getByRole("link", { name: "← Workouts", exact: true }).click();
  await expect(rows).toHaveCount(all);
});

test("an imported workout is renamed, given a kind and a note, and keeps them", async ({
  page,
}) => {
  const file = fileURLToPath(new URL("fixtures/route.gpx", import.meta.url));
  const importFile = async () => {
    await ready(page, "/health/import", "Import");
    await page.getByLabel("Choose or drop GPX files").setInputFiles(file);
    await page.getByRole("button", { name: "Import 1 workout", exact: true }).click();
  };
  await importFile();
  await page.getByRole("link", { name: "Open route.gpx", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Canal loop" })).toBeVisible();
  const stats = page.locator(".hlt-workout-stats");
  const measured = await stats.getByText(/ km$/).first().innerText();
  await page.getByRole("button", { name: "Edit", exact: true }).press("Enter");
  const edit = page.getByRole("dialog", { name: "Edit workout", exact: true });
  await expect(edit.getByLabel("Name (optional)", { exact: true })).toHaveValue("Canal loop");
  // What was measured isn't there to change.
  await expect(edit.getByRole("textbox")).toHaveCount(2);
  await accessible(page);
  await edit.getByLabel("Kind", { exact: true }).selectOption("Ride");
  await edit.getByLabel("Name (optional)", { exact: true }).fill("Ride to work");
  await edit.getByLabel("Note (optional)", { exact: true }).fill("Headwind all the way");
  await edit.getByRole("button", { name: "Save workout", exact: true }).click();
  await expect(edit).toBeHidden();
  await expect(page.getByRole("button", { name: "Edit", exact: true })).toBeFocused();
  await expect(page.getByRole("heading", { level: 1, name: "Ride to work" })).toBeVisible();
  await expect(page.getByText("Headwind all the way", { exact: true })).toBeVisible();
  await expect(stats).toContainText("Average speed");
  await expect(stats).toContainText(measured);
  await expect(page.getByRole("img", { name: /^Workout route with 4 points/ })).toBeVisible();
  await accessible(page);
  await saved(page);

  await importFile();
  await expect(page.getByText(/1 was already in Health\./)).toBeVisible();
  await page.getByRole("link", { name: "Open route.gpx", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Ride to work" })).toBeVisible();
  // Undo brings back the workout as it was named, not as its file has it.
  await page.getByRole("button", { name: "Delete", exact: true }).click();
  const row = rowsOf(page).filter({ hasText: "Ride to work" });
  await page
    .locator("[data-sonner-toast]")
    .filter({ hasText: "Deleted “Ride to work”" })
    .getByRole("button", { name: "Undo", exact: true })
    .click();
  await expect(row).toHaveCount(1);
  await expect(row).toContainText("Ride");
});
