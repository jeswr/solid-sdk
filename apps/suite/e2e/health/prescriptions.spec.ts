// AUTHORED-BY GPT-6.3 Astra
import { readFile } from "node:fs/promises";
import { expect, type Page, test } from "@playwright/test";
import { seedDemoSession } from "../demo-session";
import { historySettled } from "../history";
import { accessible, emptyHealth, ready, resetHealthDemo } from "./helpers";

test.use({ locale: "en-GB", timezoneId: "Europe/London" });
test.beforeEach(async ({ page }) => {
  await resetHealthDemo(page);
  await seedDemoSession(page);
  await emptyHealth(page);
  await ready(page, "/health/medications", "Medicines");
});

async function capture(page: Page, name: string) {
  if (process.env.SUITE_E2E_SHOTS)
    await page.screenshot({ path: test.info().outputPath(`${name}.png`), animations: "disabled" });
}
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

test("a first medicine list shows the right days, warns about penicillin and keeps notes private", async ({
  page,
}) => {
  const sheet = page.getByRole("dialog");
  const allergies = page.getByRole("region", { name: "Allergies and intolerances" });
  await button(page, "Record no known allergies").press("Enter");
  await sheet.getByLabel("Statement date").fill("2026-09-30");
  await button(page, "Save statement").press("Enter");
  await expect(sheet).toBeHidden();
  await button(page, "Add allergy").press("Enter");
  await sheet.getByLabel("Allergy or intolerance to").fill("Penicillin");
  await sheet.getByLabel("Kind").selectOption("allergy");
  await sheet.getByLabel("Reaction").fill("Hives");
  await sheet.getByLabel("How serious").selectOption("moderate");
  await sheet.getByLabel("Notes").fill("For my own reference");
  await capture(page, "allergy");
  await button(page, "Save allergy").press("Enter");
  await expect(sheet).toBeHidden();
  await expect(allergies).toContainText("Hives");
  await capture(page, "start");
  expect.soft(await allergies.innerText()).not.toContain("No known allergies");
  const add = async (name: string, frequency: string) => {
    await button(page, "Add medicine").first().press("Enter");
    await sheet.getByLabel("Name", { exact: true }).fill(name);
    await sheet.getByLabel("Schedule", { exact: true }).selectOption(frequency);
  };
  const save = async () => {
    await button(page, "Save record").press("Enter");
    await expect(sheet).toBeHidden();
    await historySettled(page);
  };
  const preview = sheet.getByRole("status").filter({ hasText: "Next dates" });
  await add("Methotrexate", "weekly");
  await expect(preview).toContainText(/8 Nov.*15 Nov.*22 Nov/);
  expect.soft(await preview.innerText()).toContain("Sunday");
  await capture(page, "weekly");
  await save();
  await add("Alternate tablet", "days");
  await expect(preview).toContainText(/3 Nov.*5 Nov.*7 Nov/);
  await capture(page, "alternate");
  await save();
  await add("Monthly injection", "monthly");
  await sheet.getByLabel("Start date").fill("2026-10-31");
  await expect(preview).toContainText(/31 Dec.*31 Jan.*31 Mar/);
  expect.soft((await sheet.innerText()).match(/Months without/g)).toHaveLength(1);
  await capture(page, "monthly");
  await save();
  await add("Antibiotic", "daily");
  await button(page, "Add another time").press("Enter");
  await sheet.getByLabel("End date").fill("2026-11-14");
  await expect(preview).toContainText("08:00 and 20:00");
  expect.soft(await preview.innerText()).toMatch(/14 Nov|14 days/);
  await capture(page, "course");
  await save();
  await expect(button(page, "Antibiotic")).toBeVisible();
  await capture(page, "list");
  await accessible(page);
  await add("penicillin", "none");
  await expect(sheet).toContainText("matches your active allergy");
  await capture(page, "match");
  await save();
  await ready(page, "/health", "Summary");
  const panel = page.getByRole("region", { name: "Medicines", exact: true });
  await expect(panel.getByRole("button", { name: /^Taken Antibiotic,/ })).toHaveCount(2);
  await expect(button(page, "Taken Methotrexate")).toBeVisible();
  await expect(button(page, "Taken Alternate tablet")).toBeVisible();
  await expect(button(page, "Taken Monthly injection")).toHaveCount(0);
  await panel.scrollIntoViewIfNeeded();
  await capture(page, "summary");
  expect.soft(await panel.innerText()).toMatch(/allergy/i);
  await button(page, "Taken Methotrexate").press("Enter");
  await expect(button(page, "Undo Methotrexate")).toBeFocused();
  await expect(page.getByText("Saving to your pod…")).toHaveCount(0);
  await ready(page, "/health/export", "Export");
  const visit = page.getByRole("region", { name: /^Health summary/ });
  await expect(visit).toContainText("Hives");
  await expect(visit).not.toContainText("For my own reference");
  expect.soft(await visit.innerText()).not.toContain("No known allergies");
  await visit.scrollIntoViewIfNeeded();
  await capture(page, "visit");
  const download = page.waitForEvent("download");
  await button(page, "Download FHIR file").press("Enter");
  const json = await readFile(await (await download).path(), "utf8");
  expect.soft(json).not.toContain("For my own reference");
  expect.soft(json).not.toContain("No known allergies");
  expect(json).toContain("Penicillin");
  const consent = page.getByRole("checkbox", { name: "Include allergy notes in this file" });
  await expect(consent).not.toBeChecked();
  await consent.press("Space");
  const second = page.waitForEvent("download");
  await button(page, "Download FHIR file").press("Enter");
  const optedIn = await readFile(await (await second).path(), "utf8");
  expect(optedIn).toContain("For my own reference");
  expect(optedIn).not.toContain("No known allergies");
  await expect(consent).not.toBeChecked();
  await page.clock.setFixedTime(new Date("2026-11-15T12:00:00Z"));
  await ready(page, "/health", "Summary");
  await expect(button(page, "Taken Methotrexate")).toBeVisible();
  await expect(panel.getByRole("button", { name: /^Taken Antibiotic, (?!Yesterday)/ })).toHaveCount(
    0,
  );
  await accessible(page);
});

async function createTablet(page: Page) {
  const sheet = page.getByRole("dialog");
  await button(page, "Add medicine").first().press("Enter");
  await sheet.getByLabel("Name", { exact: true }).fill("Alternate tablet");
  await sheet.getByLabel("Schedule", { exact: true }).selectOption("days");
  await sheet.getByLabel("Dose", { exact: true }).fill("1 tablet");
  await button(page, "Save record").press("Enter");
  await expect(sheet).toBeHidden();
  await historySettled(page);
}

test("the next unanswered time and yesterday's recorded time survive a midnight edit", async ({
  page,
}) => {
  await createTablet(page);
  await ready(page, "/health", "Summary");
  const panel = page.getByRole("region", { name: "Medicines", exact: true });
  await button(page, "Taken Alternate tablet").press("Enter");
  await expect(button(page, "Undo Alternate tablet")).toBeFocused();
  await expect(page.getByText("Saving to your pod…")).toHaveCount(0);
  await expect(panel).toContainText(/Next · Alternate tablet · Tue,? 3 Nov.*8:00/);
  await page.clock.setFixedTime(new Date("2026-11-01T23:57Z"));
  await ready(page, "/health/medications", "Medicines");
  await button(page, "Alternate tablet").press("Enter");
  await button(page, "Edit medicine").press("Enter");
  const sheet = page.getByRole("dialog");
  await page.clock.setFixedTime(new Date("2026-11-02T00:03Z"));
  await sheet.getByLabel("Dose time", { exact: true }).fill("17:00");
  await button(page, "Save record").press("Enter");
  await expect(sheet).toBeHidden();
  await historySettled(page);
  await ready(page, "/health/medications", "Medicines");
  await button(page, "Alternate tablet").press("Enter");
  await expect(sheet).toContainText("1 of 1 dose taken");
  await sheet.getByRole("button", { name: /^Undo / }).press("Enter");
  await expect(page.getByText("Saving to your pod…")).toHaveCount(0);
  await expect(sheet).toBeVisible();
  await ready(page, "/health", "Summary");
  await expect(button(page, "Taken Alternate tablet, Yesterday, 8:00")).toBeVisible();
  await expect(panel).toContainText(/Next · Alternate tablet · Tomorrow, 17:00/);
  await accessible(page);
});

test("review a medicine edited in two tabs before saving both changes", async ({
  page,
  context,
}) => {
  await createTablet(page);
  const edit = async (tab: Page) => {
    await button(tab, "Alternate tablet").press("Enter");
    await button(tab, "Edit medicine").press("Enter");
    return tab.getByRole("dialog");
  };
  const local = await edit(page);
  await local.getByLabel("Notes").fill("My draft");
  const other = await context.newPage();
  await other.clock.setFixedTime(new Date("2026-11-01T12:00Z"));
  await ready(other, "/health/medications", "Medicines");
  const remote = await edit(other);
  await remote.getByLabel("Number of days").fill("3");
  await remote.getByLabel("Dose", { exact: true }).fill("Revised amount");
  await button(other, "Save record").press("Enter");
  await expect(remote).toBeHidden();
  await button(page, "Save record").press("Enter");
  await expect(local).toContainText("changed elsewhere");
  await expect(local.getByLabel("Notes")).toHaveValue("My draft");
  await expect(local).toContainText("Revised amount");
  await button(page, "Review my changes").press("Enter");
  await expect(local.getByLabel("Number of days")).toHaveValue("3");
  await expect(local.getByLabel("Notes")).toHaveValue("My draft");
  await accessible(page);
  await button(page, "Save record").press("Enter");
  await expect(local).toBeHidden();
  await ready(other, "/health/medications", "Medicines");
  await button(other, "Alternate tablet").press("Enter");
  await expect(remote).toContainText("Every 3 days");
  await expect(remote).toContainText("Revised amount");
  await expect(remote).toContainText("My draft");
  await other.close();
});

test("undo either queued dose without needing a connection", async ({ page, context }) => {
  const sheet = page.getByRole("dialog");
  await button(page, "Add medicine").first().press("Enter");
  await sheet.getByLabel("Name", { exact: true }).fill("Course");
  await button(page, "Add another time").press("Enter");
  await button(page, "Save record").press("Enter");
  await expect(sheet).toBeHidden();
  await historySettled(page);
  await ready(page, "/health", "Summary");
  const panel = page.getByRole("region", { name: "Medicines", exact: true });
  await expect(button(page, "Taken Course, 8:00")).toBeVisible();
  await page.evaluate(() => {
    const pod = Reflect.get(window, "__suiteDemoPod") as { fetch: typeof fetch };
    const saved = pod.fetch;
    pod.fetch = (input, init) =>
      navigator.onLine ? saved(input, init) : Promise.reject(new TypeError("fetch failed offline"));
  });
  await context.setOffline(true);
  try {
    for (const hour of ["8:00", "20:00"]) {
      await button(page, `Taken Course, ${hour}`).press("Enter");
      await button(page, "Keep on this device").press("Enter");
      await expect(button(page, `Undo Course, ${hour}`)).toBeVisible();
    }
    await button(page, "Undo Course, 8:00").press("Enter");
    await expect(panel).toContainText("1 to take now");
    await expect(button(page, "Undo Course, 20:00")).toBeVisible();
    await expect(panel).toContainText("Waiting to send");
    await button(page, "Undo Course, 20:00").press("Enter");
    await expect(panel).not.toContainText("Waiting to send");
    await expect(button(page, "Taken Course, 20:00")).toBeFocused();
  } finally {
    await context.setOffline(false);
  }
  await ready(page, "/health", "Summary");
  await expect(button(page, "Taken Course, 8:00")).toBeVisible();
  await expect(button(page, "Taken Course, 20:00")).toBeVisible();
  await accessible(page);
});
