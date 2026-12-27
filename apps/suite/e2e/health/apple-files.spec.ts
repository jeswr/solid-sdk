// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { readFile } from "node:fs/promises";
import { expect, type Page, test } from "@playwright/test";
import { zipSync } from "fflate";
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

const routeCount = (page: Page) =>
  page.evaluate(
    () =>
      window.__suiteDemoPod
        ?.snapshot()
        .resources.filter(([url]) => url.includes("/workouts/apple-") && url.endsWith("/route.gpx"))
        .length,
  );

test("Cancel while attaching four routes keeps every link available to Undo after a conflict", async ({
  page,
}) => {
  const exportXml = await workoutFile;
  const climb = exportXml.slice(
    exportXml.indexOf('<Workout workoutActivityType="HKWorkoutActivityTypeStairClimbing"'),
    exportXml.lastIndexOf("</Workout>") + "</Workout>".length,
  );
  const four = Buffer.from(
    `<HealthData>${[15, 16, 17, 18]
      .map((day) => climb.replaceAll("2026-10-15 ", `2026-10-${day} `))
      .join("")}</HealthData>`,
  );
  await choose(page, four);
  await page.getByRole("button", { name: "Import 4 workouts" }).press("Enter");
  await expect(page.getByText("4 workouts saved.", { exact: true })).toBeVisible();

  // Pause the first year PUT after the files have landed in the local demo pod.
  await page.addInitScript(() => {
    Object.defineProperty(window, "__suiteDemoPod", {
      configurable: true,
      set(pod: { fetch: typeof fetch }) {
        const send = pod.fetch;
        let first = true;
        pod.fetch = async (input, init) => {
          if (
            first &&
            init?.method === "PUT" &&
            String(input).endsWith("/workouts/apple-2026.ttl")
          ) {
            first = false;
            document.documentElement.dataset.savingLinks = "yes";
            await new Promise<void>((resolve) =>
              window.addEventListener("refuseYear", () => resolve(), { once: true }),
            );
            return new Response(null, { status: 412 });
          }
          return send(input, init);
        };
        Object.defineProperty(window, "__suiteDemoPod", { configurable: true, value: pod });
      },
    });
  });
  await ready(page, "/health/import", "Import");
  await choose(
    page,
    Buffer.from(
      zipSync({
        "apple_health_export/export.xml": four,
        "apple_health_export/workout-routes/route_2026-10-15_6.12pm.gpx": await readFile(
          new URL("fixtures/route.gpx", import.meta.url),
        ),
      }),
    ),
    "export.zip",
  );
  await page.getByRole("checkbox", { name: "Import the routes" }).press("Space");
  await page.getByRole("button", { name: "Import 4 workouts and 4 routes" }).press("Enter");
  await expect(page.locator("html")).toHaveAttribute("data-saving-links", "yes");
  await expect.poll(() => routeCount(page)).toBe(4);
  await page.getByRole("button", { name: "Cancel", exact: true }).press("Enter");
  await page.evaluate(() => window.dispatchEvent(new Event("refuseYear")));
  await expect(page.getByText(/Import cancelled. 4 workout updates were saved/)).toBeFocused();
  await expect(page.getByText(/Nothing was saved/)).toHaveCount(0);
  await page.getByRole("button", { name: "Undo the workouts" }).press("Enter");
  await expect(page.getByText("Undid the workout changes from this import.")).toBeFocused();
  await expect(page.getByText(/Route files stay on your pod/)).toBeVisible();
  await expect.poll(() => routeCount(page)).toBe(4);
  await ready(page, "/health/workouts", "Workouts");
  await expect(page.getByRole("link", { name: "Stair climbing", exact: true })).toHaveCount(4);
});

test("routes require consent, stay after import Undo and follow explicit workout deletion", async ({
  page,
}) => {
  const zip = Buffer.from(
    zipSync({
      "apple_health_export/export.xml": Buffer.from(await workoutFile),
      "apple_health_export/workout-routes/route_2026-10-15_6.12pm.gpx": await readFile(
        new URL("fixtures/route.gpx", import.meta.url),
      ),
    }),
  );
  await choose(page, Buffer.from(await workoutFile));
  await expect(page.getByText(/Choose export.zip to include/)).toBeVisible();
  await save(page).click();
  await expect(page.getByText("3 workouts saved.", { exact: true })).toBeVisible();
  await openClimb(page);
  await expect(
    page.getByRole("button", { name: "Delete", exact: true }),
  ).toHaveAccessibleDescription("Unlinked route files stay on your pod.");
  await page.getByRole("link", { name: "Import an Apple Health ZIP" }).click();
  const withRoute = async () => {
    await choose(page, zip, "export.zip");
    const routes = page.getByRole("checkbox", { name: "Import the routes" });
    await expect(routes).toBeVisible();
    await expect(routes).not.toBeChecked();
    await expect(routes).toHaveAccessibleDescription(/1 route .*A route can show where you live/);
    await expect(routes).toHaveAccessibleDescription(/Undo leaves the GPX files on your pod/);
    await routes.press("Space");
    await page
      .getByRole("button", { name: "Import 1 measurement, 3 workouts and 1 route" })
      .press("Enter");
    await expect(page.getByText("1 route attached.", { exact: true })).toBeVisible();
    await expect.poll(() => routeCount(page)).toBe(1);
  };
  await withRoute();
  await page.getByRole("button", { name: "Undo the workouts" }).click();
  await expect(page.getByText("Undid the workout changes from this import.")).toBeVisible();
  await expect(page.getByText(/Route files stay on your pod/)).toBeVisible();
  await expect.poll(() => routeCount(page)).toBe(1);
  await withRoute();
  await openClimb(page);
  const map = page.getByRole("img", { name: /^Workout route with 4 points/ });
  await expect(map).toBeVisible();
  await accessible(page);
  const remove = page.getByRole("button", { name: "Delete", exact: true });
  await expect(remove).toHaveAccessibleDescription(
    "Deleting this workout also removes its route file.",
  );
  await remove.press("Enter");
  const undo = page
    .locator("[data-sonner-toast]")
    .filter({ hasText: "Deleted “Stair climbing”" })
    .getByRole("button", { name: "Undo", exact: true });
  await expect(undo).toBeVisible();
  await expect.poll(() => routeCount(page)).toBe(0);
  await undo.click();
  await expect.poll(() => routeCount(page)).toBe(1);
  await expect(page.getByRole("link", { name: "Stair climbing", exact: true })).toBeVisible();
  await openClimb(page);
  await expect(map).toBeVisible();
});
