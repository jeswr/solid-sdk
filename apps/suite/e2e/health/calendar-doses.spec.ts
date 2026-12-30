// AUTHORED-BY GPT-6.3 Astra
import { expect, test } from "@playwright/test";
import { seedDemoSession } from "../demo-session";
import { historySettled } from "../history";
import { accessible, emptyHealth, ready, resetHealthDemo } from "./helpers";

test.use({ locale: "en-GB", timezoneId: "Europe/London" });
test.beforeEach(async ({ page }) => {
  await resetHealthDemo(page);
  await seedDemoSession(page);
  await emptyHealth(page);
  await ready(page, "/health/medications", "Medicines");
  await page.getByRole("button", { name: "Add medicine", exact: true }).first().press("Enter");
});
test("weekday doses, an off-day extra and Undo", async ({ page, context }) => {
  const form = page.getByRole("dialog");
  await form.getByLabel("Name", { exact: true }).fill("Calendar example");
  await form.getByLabel("Schedule", { exact: true }).selectOption("weekdays");
  for (const name of ["Mon", "Wed", "Fri"])
    await form.getByRole("checkbox", { name }).press("Space");
  await form.getByRole("button", { name: "Add another time" }).press("Enter");
  await expect(form.getByRole("status").filter({ hasText: "Next dates" })).toContainText(
    "Mon, Wed and Fri at 08:00 and 20:00",
  );
  await expect(form.getByRole("status").filter({ hasText: "Next dates" })).toContainText(
    /Mon,? 2 Nov 2026.*Wed,? 4 Nov 2026.*Fri,? 6 Nov 2026/,
  );
  await accessible(page);
  await form.getByRole("button", { name: "Save record" }).press("Enter");
  await expect(form).toBeHidden();
  await historySettled(page);
  await ready(page, "/health", "Summary");
  const panel = page.getByRole("region", { name: "Medicines", exact: true });
  await expect(panel).toContainText(/Next · Calendar example · Tomorrow, 8:00/);
  await expect(panel.getByRole("button", { name: /Taken/ })).toHaveCount(0);
  await ready(page, "/health/medications", "Medicines");
  await page.getByRole("button", { name: "Calendar example", exact: true }).press("Enter");
  await context.setOffline(true);
  try {
    await form.getByRole("button", { name: "Log an extra dose" }).press("Enter");
    await form.getByRole("button", { name: "Yes, log dose" }).press("Enter");
    await page.getByRole("button", { name: "Keep on this device" }).press("Enter");
    await expect(form).toContainText("Extra dose · Waiting to send");
    await form.getByRole("button", { name: /Undo/ }).press("Enter");
    await expect(form).not.toContainText("Waiting to send");
  } finally {
    await context.setOffline(false);
  }
  await page.clock.setFixedTime(new Date("2026-11-02T12:00:00Z"));
  await ready(page, "/health", "Summary");
  await expect(
    panel.getByRole("button", { name: "Taken Calendar example, 8:00", exact: true }),
  ).toBeVisible();
  await expect(
    panel.getByRole("button", { name: "Taken Calendar example, 20:00", exact: true }),
  ).toBeVisible();
  await expect(panel).toContainText("20:00");
});
test("alternate days, weeks and a month without the 31st", async ({ page }) => {
  const form = page.getByRole("dialog");
  await form.getByLabel("Name", { exact: true }).fill("Interval example");
  const schedule = form.getByLabel("Schedule", { exact: true });
  await schedule.selectOption("days");
  await form.getByLabel("Start date").fill("2027-01-31");
  await expect(form.getByRole("status").filter({ hasText: "Next dates" })).toContainText(
    /31 Jan.*2 Feb.*4 Feb/,
  );
  await schedule.selectOption("weeks");
  await form.getByLabel("Number of weeks").fill("3");
  await expect(form.getByRole("status").filter({ hasText: "Next dates" })).toContainText(
    /31 Jan.*21 Feb.*14 Mar/,
  );
  await schedule.selectOption("monthly");
  await expect(form).toContainText("Monthly on day 31");
  await expect(form).toContainText("Months without this date are skipped.");
  await expect(form.getByRole("status").filter({ hasText: "Next dates" })).toContainText(
    /31 Jan.*31 Mar.*31 May/,
  );
  await form.getByRole("button", { name: "Save record" }).press("Enter");
  await expect(form).toBeHidden();
  await historySettled(page);
  await ready(page, "/health/medications", "Medicines");
  await page.getByRole("button", { name: "Interval example", exact: true }).press("Enter");
  await form.getByRole("button", { name: "Edit medicine" }).press("Enter");
  await expect(schedule).toHaveValue("monthly");
});
