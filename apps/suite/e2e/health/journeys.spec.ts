// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
import { fileURLToPath } from "node:url";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { seedDemoSession } from "../demo-session";
import { accessible, ready, resetHealthDemo } from "./helpers";

test.use({ locale: "en-GB", timezoneId: "Europe/London" });
test.beforeEach(async ({ page }) => {
  await seedDemoSession(page);
  await resetHealthDemo(page);
});
const reminders = (page: Page) => page.getByRole("region", { name: "Medication reminders" });
const toast = (page: Page, text: string | RegExp) =>
  page.locator("[data-sonner-toast]").filter({ hasText: text });
const saved = (page: Page) => expect(page.getByText("Saving to your pod…")).toHaveCount(0);
const noSidewaysScroll = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );

/** Leaves the demo pod's Health folder with nothing recorded, as in a pod that is new. */
async function emptyHealth(page: Page) {
  await ready(page, "/health", "Summary");
  await saved(page);
  await page.route("**/__health-test-empty", (route) =>
    route.fulfill({ contentType: "text/html", body: "<!doctype html><title>Empty</title>" }),
  );
  await page.goto("/__health-test-empty");
  const removed = await page.evaluate(async () => {
    const answer = <T>(request: IDBRequest<T>) =>
      new Promise<T>((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
    const kept =
      /^(\..*|(observations|records|conditions|medications|immunisations|workouts|diary|doses)\/(\.acl)?)?$/;
    const drop = (url: string) => {
      const at = url.indexOf("/health/");
      return at >= 0 && !kept.test(url.slice(at + "/health/".length));
    };
    const database = await answer(indexedDB.open("solid-suite-demo"));
    const transaction = database.transaction("pods", "readwrite");
    const pods = transaction.objectStore("pods");
    let count = 0;
    for (const key of await answer(pods.getAllKeys())) {
      const record = await answer(pods.get(key));
      const snapshot = record.snapshot ?? record;
      for (const field of ["resources", "containers"])
        snapshot[field] = snapshot[field].filter(([url]: [string]) => {
          if (drop(url)) count++;
          return !drop(url);
        });
      for (const [, container] of snapshot.containers)
        for (const [name, value] of Object.entries(container ?? {}))
          if (Array.isArray(value))
            container[name] = value.filter((item) => typeof item !== "string" || !drop(item));
      pods.put(record, key);
    }
    await new Promise((resolve) => {
      transaction.oncomplete = resolve;
    });
    return count;
  });
  expect(removed).toBeGreaterThan(20);
}

test("with nothing recorded, Health says where to start and takes the first reading", async ({
  page,
}) => {
  await emptyHealth(page);
  await ready(page, "/health", "Summary");
  await expect(page.getByText("No readings in the last two months")).toBeVisible();
  await expect(page.getByRole("link", { name: "Import readings", exact: true })).toHaveAttribute(
    "href",
    "/health/import",
  );
  await expect(page.getByRole("link", { name: "Add a medication", exact: true })).toBeVisible();
  await accessible(page);
  await page.getByRole("button", { name: "Add measurement", exact: true }).first().click();
  const sheet = page.getByRole("dialog", { name: "Add measurement", exact: true });
  if ((page.viewportSize()?.width ?? 0) <= 767) {
    await expect(sheet.locator("#hlt-value")).toBeFocused();
    await page.keyboard.type("71");
    await expect(sheet.locator("#hlt-value")).toHaveValue("71");
  }
  await sheet.getByLabel("Metric", { exact: true }).selectOption("weight");
  await sheet.getByLabel("Value", { exact: true }).fill("71,4");
  await sheet.getByRole("button", { name: "Save measurement", exact: true }).click();
  await expect(sheet).toBeHidden();
  await expect(page.getByTestId("health-card-weight")).toContainText("71.4");
  await ready(page, "/health/medications", "Medications");
  await expect(page.getByRole("button", { name: "Add medication", exact: true })).not.toHaveCount(
    0,
  );
  await accessible(page);
});

test("yesterday's blood pressure is typed straight into the value, by keyboard", async ({
  page,
}) => {
  await ready(page, "/health/m/blood-pressure", "Blood pressure");
  await page.getByRole("button", { name: "Add blood pressure", exact: true }).first().focus();
  await page.keyboard.press("Enter");
  const sheet = page.getByRole("dialog", { name: "Add measurement", exact: true });
  await expect(sheet.locator("#hlt-value")).toBeFocused();
  await page.keyboard.type("118");
  await sheet.locator("#hlt-second").fill("76");
  await sheet.getByLabel("Date and time", { exact: true }).fill("yesterday 8am");
  await sheet.getByRole("button", { name: "Save measurement", exact: true }).click();
  await expect(sheet).toBeHidden();
  await expect(page.locator(".hlt-entry").filter({ hasText: "118 / 76" })).toContainText(
    "Yesterday, 8:00",
  );
});

test("a measure's page says how it went over a month and a year", async ({ page }) => {
  await ready(page, "/health/m/weight", "Weight");
  const change = page.locator(".hlt-trend-copy");
  await expect(change).toHaveText(
    /(average of [\d.]+ kg \(.+ – .+\) to [\d.]+ kg \(.+ – .+\)|The same on average, [\d.]+ kg, for .+ – .+ and .+ – .+)\.$/,
  );
  const month = await change.textContent();
  await page.getByRole("button", { name: "Year", exact: true }).click();
  // The sample starts 120 days before 1 November.
  await expect(change).toHaveText(/Jul/);
  expect(await change.textContent()).not.toBe(month);
  await accessible(page);
});

test("a goal is set, changed and taken away", async ({ page }) => {
  await ready(page, "/health", "Summary");
  const sheet = page.getByRole("dialog", { name: "Daily goals", exact: true });
  const goals = page.getByRole("button", { name: /^(Set goals|Goals)$/ });
  for (const steps of ["30,000", "25,000"]) {
    await goals.click();
    await sheet.getByLabel("Steps a day", { exact: true }).fill(steps);
    await sheet.getByRole("button", { name: "Save goals", exact: true }).click();
    await expect(sheet).toBeHidden();
    await expect(page.getByText(`to go to ${steps}`)).toBeVisible();
  }
  await goals.click();
  await sheet.getByLabel("Steps a day", { exact: true }).fill("");
  await sheet.getByRole("button", { name: "Save goals", exact: true }).click();
  await expect(sheet).toBeHidden();
  await expect(page.getByText(/to go to 25,000/)).toHaveCount(0);
  await goals.click();
  await expect(sheet.getByLabel("Steps a day", { exact: true })).toHaveValue("");
});

test("a dose logged late is noted at its own time, skipped and undone on the medicine's page", async ({
  page,
}) => {
  await ready(page, "/health/medications", "Medications");
  const list = page.getByRole("list", { name: "Medications", exact: true });
  await expect(list).toContainText("Due today at 8:00");
  await page.getByRole("button", { name: "Vitamin D", exact: true }).click();
  const sheet = page.getByRole("dialog", { name: "Vitamin D", exact: true });
  const today = sheet.getByRole("listitem").filter({ hasText: "Sun 1 Nov" });
  await today.getByRole("button", { name: "Taken at 8:00, Sun 1 Nov", exact: true }).click();
  await expect(today).toContainText("Taken at 8:00");
  const undo = today.getByRole("button", { name: "Undo Sun 1 Nov", exact: true });
  await expect(undo).toBeFocused();
  // By keyboard: a second tap within 0.4 s counts as half of a double tap and is dropped.
  await undo.press("Enter");
  await today.getByRole("button", { name: "Skip, Sun 1 Nov", exact: true }).click();
  await expect(today).toContainText("Skipped");
  await accessible(page);
  await saved(page);
  await page.reload();
  await page.getByRole("button", { name: "Vitamin D", exact: true }).click();
  await expect(today).toContainText("Skipped");
});

test("a medicine's times are changed, and it is stopped after today and kept after all", async ({
  page,
}) => {
  await ready(page, "/health/medications", "Medications");
  const row = page.getByRole("button", { name: "Vitamin D", exact: true });
  await row.click();
  const sheet = page.getByRole("dialog", { name: "Vitamin D", exact: true });
  await sheet.getByRole("button", { name: "Edit medication", exact: true }).click();
  const edit = page.getByRole("dialog", { name: "Edit medication", exact: true });
  await edit.getByLabel("Reminder time", { exact: true }).fill("07:30");
  await edit.getByLabel("End date (optional)", { exact: true }).fill("2026-11-20");
  await edit.getByRole("button", { name: "Save record", exact: true }).click();
  await expect(edit).toBeHidden();
  await expect(page.getByText("Every day at 7:30")).toBeVisible();
  // The sheet it was opened from has gone; the medicine in the list has focus instead.
  await expect(row).toBeFocused();
  await page.keyboard.press("Enter");
  await sheet.getByRole("button", { name: "Stop after today", exact: true }).press("Enter");
  await expect(toast(page, "Vitamin D saved").first()).toBeVisible();
  await expect(sheet.getByText("1 November 2026", { exact: true })).toBeVisible();
  const keep = sheet.getByRole("button", { name: "Keep taking it", exact: true });
  await expect(keep).toBeEnabled();
  await expect(keep).toBeFocused();
  await accessible(page);
  await keep.click();
  // The end it had is back, not none at all.
  await expect(sheet.getByRole("button", { name: "Stop after today", exact: true })).toBeVisible();
  await expect(sheet.getByText("20 November 2026", { exact: true })).toBeVisible();
  await sheet.getByRole("button", { name: "Stop after today", exact: true }).click();
  await expect(sheet.getByRole("button", { name: "Keep taking it", exact: true })).toBeEnabled();
  await saved(page);
  await page.clock.setFixedTime(new Date("2026-11-02T12:00:00Z"));
  await ready(page, "/health", "Summary");
  await expect(reminders(page)).toContainText("Iron");
  await expect(reminders(page)).not.toContainText("Vitamin D");
});

test("a meal and a symptom start where typing starts", async ({ page }) => {
  await ready(page, "/health/diary", "Diary");
  await page.getByRole("button", { name: "Log meal", exact: true }).first().click();
  const meal = page.getByRole("dialog", { name: "Log meal", exact: true });
  await expect(meal.getByLabel("What you ate (one per line)")).toBeFocused();
  await page.keyboard.type("Lentil soup");
  await meal.getByRole("button", { name: "Save meal", exact: true }).click();
  await expect(meal).toBeHidden();
  await page.getByRole("button", { name: "Log symptom", exact: true }).click();
  const symptom = page.getByRole("dialog", { name: "Log symptom", exact: true });
  await expect(symptom.getByLabel("Symptom", { exact: true })).toBeFocused();
  await symptom.getByLabel("Symptom", { exact: true }).selectOption({ label: "Headache" });
  await symptom.getByRole("button", { name: "Save symptom", exact: true }).click();
  await expect(symptom).toBeHidden();
  await expect(
    page.getByRole("heading", { level: 3, name: "Lentil soup", exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("heading", { level: 3, name: /^Headache$/i }).first()).toBeVisible();
});

test("a condition and a vaccination are added, and search opens them", async ({ page }) => {
  for (const [kind, heading, singular, field, name] of [
    ["conditions", "Conditions", "condition", "Name", "Migraine"],
    ["immunisations", "Immunisations", "immunisation", "Vaccine", "Yellow fever"],
  ] as const) {
    await ready(page, `/health/${kind}`, heading);
    await page
      .getByRole("button", { name: `Add ${singular}`, exact: true })
      .first()
      .click();
    const sheet = page.getByRole("dialog", { name: `Add ${singular}`, exact: true });
    await sheet.getByLabel(field, { exact: true }).fill(name);
    await accessible(page);
    await sheet.getByRole("button", { name: "Save record", exact: true }).click();
    await expect(sheet).toBeHidden();
    await expect(toast(page, `${name} saved`)).toBeVisible();
  }
  await saved(page);
  await ready(page, "/health/search?q=vaccination", "Results for “vaccination”");
  await expect(page.getByRole("link", { name: "Hepatitis A", exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Yellow fever", exact: true }).click();
  const found = page.getByRole("dialog").filter({ hasText: "Yellow fever" });
  await expect(found).toBeVisible();
  await accessible(page);
  await page.keyboard.press("Escape");
  await expect(found).toBeHidden();
  await expect(page).toHaveURL(/\/health\/immunisations$/);
  await ready(page, "/health/conditions?open=gone", "Conditions");
  await expect(page.getByText("That condition is no longer in Health.")).toBeVisible();
  await accessible(page);
});

test("last night's sleep and this week's steps are one step from the summary", async ({ page }) => {
  await ready(page, "/health", "Summary");
  await expect(page.getByTestId("health-card-sleep")).toContainText(/\d h/);
  await page.getByTestId("health-card-steps").getByRole("link", { name: "Steps" }).click();
  await page.getByRole("button", { name: "Week", exact: true }).click();
  await expect(page.getByRole("group", { name: /^Steps, each day over the last 7/ })).toBeVisible();
  await page.getByRole("button", { name: "Show as table", exact: true }).click();
  await expect(page.getByRole("table")).toBeVisible();
  await accessible(page);
});

test("a workout is imported, deleted with its route, and brought back", async ({ page }) => {
  await ready(page, "/health/import", "Import");
  await page
    .getByLabel("Choose or drop GPX files")
    .setInputFiles(fileURLToPath(new URL("fixtures/route.gpx", import.meta.url)));
  await page.getByRole("button", { name: "Import 1 workout", exact: true }).click();
  await page.getByRole("link", { name: "Open route.gpx", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Canal loop" })).toBeVisible();
  await page.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Workouts" })).toBeVisible();
  const row = page
    .getByRole("list", { name: "Workouts", exact: true })
    .getByRole("link", { name: /Canal loop/ });
  await expect(toast(page, "Deleted “Canal loop”")).toBeVisible();
  await expect(row).toHaveCount(0);
  await toast(page, "Deleted “Canal loop”")
    .getByRole("button", { name: "Undo", exact: true })
    .click();
  await expect(row).toHaveCount(1);
  await saved(page);
  await page.reload();
  await expect(row).toHaveCount(1, { timeout: 30000 });
  await accessible(page);
  // The list took the place of the page of the workout that was deleted.
  await page.goBack();
  await expect(page.getByRole("heading", { level: 1, name: "Import" })).toBeVisible();
});

test("earlier weeks of a measure can be looked back at", async ({ page }) => {
  await ready(page, "/health/m/weight", "Weight");
  await page.getByRole("button", { name: "Week", exact: true }).click();
  const period = page.getByRole("region", { name: "Period", exact: true });
  await expect(period.getByRole("status")).toHaveText(/26 Oct – 1 Nov/);
  await expect(period.getByRole("button", { name: "Later", exact: true })).toBeDisabled();
  await period.getByRole("button", { name: "Earlier", exact: true }).click();
  await expect(period.getByRole("status")).toHaveText(/19 Oct – 25 Oct/);
  await expect(page.getByText(/^Last in this period:/)).toBeVisible();
  await accessible(page);
  await noSidewaysScroll(page);
});

test("a workout is added by hand, counted this week, changed, deleted and brought back", async ({
  page,
}) => {
  await ready(page, "/health/workouts", "Workouts");
  const week = page.getByRole("region", { name: "This week", exact: true });
  const count = async () => Number(/(\d+) workouts?\b/.exec(await week.innerText())?.[1] ?? 0);
  const before = await count();
  await page.getByRole("button", { name: "Add workout", exact: true }).click();
  const add = page.getByRole("dialog", { name: "Add workout", exact: true });
  await add.getByRole("button", { name: "Save workout", exact: true }).click();
  await expect(add.getByText("Enter how long it took, up to 24 hours.")).toBeVisible();
  await add.getByLabel("Kind", { exact: true }).selectOption("Swimming");
  await add.getByRole("textbox", { name: "Minutes", exact: true }).fill("40");
  await add.getByLabel("Distance (optional)", { exact: true }).fill("1,500");
  await add.getByLabel("Note (optional)", { exact: true }).fill("Outdoor pool");
  await accessible(page);
  await noSidewaysScroll(page);
  await add.getByRole("button", { name: "Save workout", exact: true }).click();
  await expect(add).toBeHidden();
  const row = page
    .getByRole("list", { name: "Workouts", exact: true })
    .getByRole("listitem")
    .filter({ hasText: "Swimming" });
  await expect(row).toContainText("1.5 km");
  await expect(row).toContainText("/100 m");
  await expect.poll(count).toBe(before + 1);
  await row.getByRole("link", { name: "Swimming", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Swimming" })).toBeVisible();
  await expect(page.getByText("Outdoor pool", { exact: true })).toBeVisible();
  await expect(page.getByText("Not recorded")).toHaveCount(0);
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  const edit = page.getByRole("dialog", { name: "Edit workout", exact: true });
  await edit.getByLabel("Note (optional)", { exact: true }).fill("Indoor pool");
  await edit.getByRole("button", { name: "Save workout", exact: true }).click();
  await expect(edit).toBeHidden();
  await expect(page.getByText("Indoor pool", { exact: true })).toBeVisible();
  await accessible(page);
  await page.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Workouts" })).toBeVisible();
  await expect(row).toHaveCount(0);
  await toast(page, "Deleted “Swimming”")
    .getByRole("button", { name: "Undo", exact: true })
    .click();
  await expect(row).toHaveCount(1);
  await saved(page);
  await page.reload();
  await expect(row).toHaveCount(1, { timeout: 30000 });
  await accessible(page);
});

// It counted twice in the week, and nothing said that it was there twice.
test("a workout typed in and imported is pointed out, and either one can be deleted", async ({
  page,
}) => {
  await ready(page, "/health/import", "Import");
  await page
    .getByLabel("Choose or drop GPX files")
    .setInputFiles(fileURLToPath(new URL("fixtures/route.gpx", import.meta.url)));
  await page.getByRole("button", { name: "Import 1 workout", exact: true }).click();
  await expect(page.getByRole("link", { name: "Open route.gpx", exact: true })).toBeVisible();
  await ready(page, "/health/workouts", "Workouts");
  await page.getByRole("button", { name: "Add workout", exact: true }).click();
  const add = page.getByRole("dialog", { name: "Add workout", exact: true });
  await add.getByRole("textbox", { name: "Minutes", exact: true }).fill("15");
  await add.getByLabel("Started", { exact: true }).fill("today 8:02am");
  await add.getByLabel("Name (optional)", { exact: true }).fill("Typed run");
  await add.getByRole("button", { name: "Save workout", exact: true }).click();
  await expect(add).toBeHidden();
  await page.getByRole("link", { name: "Typed run", exact: true }).click();
  const note = page.getByRole("region", { name: "Recorded twice", exact: true });
  await expect(note).toContainText("Also imported from a file at the same time.");
  await accessible(page);
  await noSidewaysScroll(page);
  await note.getByRole("button", { name: "Delete the imported one", exact: true }).click();
  await expect(note).toHaveCount(0);
  await expect(page.getByRole("heading", { level: 1, name: "Typed run" })).toBeVisible();
  await expect(toast(page, /^Deleted/).getByRole("button", { name: "Undo" })).toBeVisible();
});

test("a workout is logged from the summary by keyboard, and Escape keeps what was typed", async ({
  page,
}) => {
  await ready(page, "/health", "Summary");
  const log = page.getByRole("region", { name: "Log something" });
  await log.getByRole("button", { name: "Workout", exact: true }).press("Enter");
  const add = page.getByRole("dialog", { name: "Add workout", exact: true });
  await add.getByLabel("Kind", { exact: true }).selectOption("Yoga");
  await expect(add.getByLabel("Distance (optional)")).toHaveCount(0);
  const hours = add.getByRole("textbox", { name: "Hours", exact: true });
  await hours.fill("1");
  await hours.press("Escape");
  await expect(page.getByText("Discard this workout?")).toBeVisible();
  await page.getByRole("button", { name: /^Keep/ }).click();
  await expect(hours).toHaveValue("1");
  await hours.press("Enter");
  await expect(add).toBeHidden();
  await expect(toast(page, "“Yoga” saved")).toBeVisible();
  await expect(log.getByRole("button", { name: "Workout", exact: true })).toBeFocused();
  await noSidewaysScroll(page);
});

test("what is typed in the search box is suggested, and opens itself", async ({ page }) => {
  await ready(page, "/health/conditions", "Conditions");
  const box = page.getByRole("combobox", { name: "Search in Health", exact: true });
  const suggest = async (text: string, name: RegExp) => {
    if (!(await box.isVisible()))
      await page.getByRole("button", { name: "Search in Health", exact: true }).click();
    await box.fill(text);
    await page
      .getByRole("group", { name: "Matches in Health", exact: true })
      .getByRole("option", { name })
      .first()
      .click({ timeout: 30000 });
  };
  // On the page that is open already, and on another.
  await suggest("hay", /^Hay fever/);
  await expect(page.getByRole("dialog", { name: "Hay fever", exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await suggest("vitamin d", /^Vitamin D/);
  // The page's own heading is hidden from assistive technology while the dialog is open.
  await expect(page.getByRole("dialog", { name: "Vitamin D", exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("heading", { level: 1, name: "Medications" })).toBeVisible();
  await suggest("harbour", /^Harbour loop/);
  await expect(page.getByRole("heading", { level: 1, name: "Harbour loop" })).toBeVisible();
});

test("somebody with coeliac disease isn't told to keep eating gluten", async ({ page }) => {
  const warning = page.getByText(/Don't cut out gluten yet/);
  await ready(page, "/health/diary?mode=coeliac", "Diary");
  await page.getByRole("button", { name: "Log meal", exact: true }).first().click();
  const meal = page.getByRole("dialog", { name: "Log meal", exact: true });
  await meal.getByLabel("What you ate (one per line)").fill("Bread");
  await meal.getByLabel("Date and time", { exact: true }).fill("2026-10-29T12:00");
  await meal.getByLabel("Contains gluten", { exact: true }).check();
  await meal.getByRole("button", { name: "Save meal", exact: true }).click();
  await expect(meal).toBeHidden();
  await page.getByRole("link", { name: "Patterns", exact: true }).click();
  await expect(warning.first()).toBeVisible();
  await page.getByRole("button", { name: "Add coeliac disease", exact: true }).click();
  const condition = page.getByRole("dialog", { name: "Add condition", exact: true });
  await expect(condition.getByLabel("Name", { exact: true })).toHaveValue("Coeliac disease");
  await condition.getByRole("button", { name: "Save record", exact: true }).click();
  await expect(condition).toBeHidden();
  await expect(warning).toHaveCount(0);
  await expect(page.getByText(/Coeliac disease is in your conditions/)).toBeVisible();
  await accessible(page);
});

/** The round button other apps have, clear of the tab bar and inside the screen. */
async function roundButton(page: Page, button: Locator) {
  const box = await button.boundingBox();
  const { width, height } = page.viewportSize() ?? { width: 0, height: 0 };
  expect(box?.width).toBe(56);
  expect(box?.height).toBe(56);
  expect(width - (box?.x ?? 0) - 56).toBeLessThanOrEqual(24);
  expect((box?.y ?? 0) + 56).toBeLessThan(height);
  expect(box?.y ?? 0).toBeGreaterThan(height / 2);
}
test("on a phone the main action is a round button within reach of a thumb", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  for (const [path, heading, action] of [
    ["/health", "Summary", "Add measurement"],
    ["/health/m/weight", "Weight", "Add weight"],
    ["/health/diary", "Diary", "Log meal"],
    ["/health/medications", "Medications", "Add medication"],
  ] as const) {
    await ready(page, path, heading);
    const button = page.locator(".hlt-main-action");
    await expect(button).toHaveAccessibleName(action);
    await roundButton(page, button);
    // "Saving to your pod…" comes and goes, so its place is measured while it is empty.
    const line = await page
      .locator(".hlt-save-status")
      .evaluate((element) => element.getBoundingClientRect().bottom);
    expect(line).toBeLessThanOrEqual((await button.boundingBox())?.y ?? 0);
    await noSidewaysScroll(page);
    // The end of the page can be scrolled clear of it.
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await button.click();
    await expect(page.getByRole("dialog", { name: /^(Add|Log)/ })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(button).toBeFocused();
  }
});

test("nothing scrolls sideways at 320 px", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  for (const [path, heading] of [
    ["/health", "Summary"],
    ["/health/m/steps", "Steps"],
    ["/health/diary", "Diary"],
    ["/health/diary/patterns", "Patterns"],
    ["/health/medications", "Medications"],
    ["/health/workouts", "Workouts"],
    ["/health/import", "Import"],
  ] as const) {
    await ready(page, path, heading);
    await noSidewaysScroll(page);
    for (const days of await page.locator(".hlt-bars-days").all())
      expect(await days.evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);
  }
});

test("a blood glucose reading gets a card, a page and a line in the appointment summary", async ({
  page,
}) => {
  await ready(page, "/health", "Summary");
  // Not everybody measures it, so there is no empty card asking for it.
  await expect(page.getByTestId("health-card-weight")).toBeVisible();
  await expect(page.getByTestId("health-card-glucose")).toHaveCount(0);
  await page.getByRole("button", { name: "Add measurement", exact: true }).first().click();
  const sheet = page.getByRole("dialog", { name: "Add measurement", exact: true });
  await sheet.getByLabel("Metric", { exact: true }).selectOption({ label: "Blood glucose" });
  await sheet.getByLabel("Unit", { exact: true }).selectOption({ label: "mg/dL" });
  await sheet.getByLabel("Value", { exact: true }).fill("110");
  await sheet.getByRole("button", { name: "Save measurement", exact: true }).click();
  await expect(sheet).toHaveCount(0);
  await expect(page.getByTestId("health-card-glucose")).toContainText("6.1 mmol/L");
  await accessible(page);
  await page.getByRole("link", { name: "Blood glucose", exact: true }).last().click();
  await expect(page.getByRole("heading", { level: 1, name: "Blood glucose" })).toBeVisible();
  await expect(page.locator(".hlt-latest")).toContainText("6.1 mmol/L");
  await accessible(page);
  await ready(page, "/health/export", "Export");
  await expect(page.getByRole("heading", { name: "Other readings", exact: true })).toBeVisible();
  await noSidewaysScroll(page);
});
test("a height is typed in feet and inches", async ({ page }) => {
  await ready(page, "/health/m/height", "Height");
  await page.getByRole("button", { name: "Add height", exact: true }).first().click();
  const sheet = page.getByRole("dialog", { name: "Add measurement", exact: true });
  await sheet.getByLabel("Unit", { exact: true }).selectOption({ label: "feet and inches" });
  await sheet.getByLabel("Feet", { exact: true }).fill("5");
  await sheet.getByLabel("Inches", { exact: true }).fill("11");
  await accessible(page);
  await sheet.getByRole("button", { name: "Save measurement", exact: true }).click();
  await expect(sheet).toHaveCount(0);
  await expect(page.locator(".hlt-latest")).toContainText("180.3 cm");
});

test("weights are shown in stones and runs in miles once somebody chooses them", async ({
  page,
}) => {
  await ready(page, "/health/m/weight", "Weight");
  await expect(page.locator(".hlt-latest")).toContainText(/[\d.]+ kg/);
  await page.getByRole("button", { name: "Units", exact: true }).click();
  const sheet = page.getByRole("dialog", { name: "Units", exact: true });
  await sheet
    .getByLabel("Weight", { exact: true })
    .selectOption({ label: "Stones and pounds (st)" });
  await sheet.getByLabel("Distance", { exact: true }).selectOption({ label: "Miles (mi)" });
  await accessible(page);
  await sheet.getByRole("button", { name: "Save units", exact: true }).click();
  await expect(sheet).toHaveCount(0);
  await expect(page.locator(".hlt-latest")).toContainText(/\d+ st [\d.]+ lb/);
  await accessible(page);
  await saved(page);
  await page.reload();
  await expect(page.locator(".hlt-latest")).toContainText(/\d+ st [\d.]+ lb/, { timeout: 30000 });
  await ready(page, "/health/workouts", "Workouts");
  const first = page.getByRole("list", { name: "Workouts" }).getByRole("listitem").first();
  await expect(first).toContainText(/\d mi/);
  await expect(first).toContainText(/\d:\d\d \/mi/);
  await accessible(page);
});
test.describe("in the United States", () => {
  test.use({ locale: "en-US" });
  test("Health starts out in pounds and miles", async ({ page }) => {
    await ready(page, "/health/m/weight", "Weight");
    await expect(page.locator(".hlt-latest")).toContainText(/[\d.]+ lb/);
    await page.getByRole("button", { name: "Units", exact: true }).click();
    await expect(page.getByRole("dialog").getByLabel("Weight", { exact: true })).toHaveValue("");
  });
});
