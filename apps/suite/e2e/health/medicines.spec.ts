// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { expect, test } from "@playwright/test";
import { seedDemoSession } from "../demo-session";
import { accessible, ready, resetHealthDemo } from "./helpers";

test.use({ locale: "en-GB", timezoneId: "Europe/London" });
test.beforeEach(async ({ page }) => {
  await resetHealthDemo(page);
  await seedDemoSession(page);
  await ready(page, "/health", "Summary");
});

test("answering last night's Iron still leaves tonight's dose to come", async ({ page }) => {
  await expect(page.getByRole("button", { name: "Taken Iron", exact: true })).toBeVisible();
  await page.clock.setFixedTime(new Date("2026-11-02T00:10:00Z"));
  await ready(page, "/health", "Summary");
  const evening = "Iron, Yesterday, 19:00";
  await page.getByRole("button", { name: `Taken ${evening}` }).press("Enter");
  const undo = page.getByRole("button", { name: `Undo ${evening}` });
  await expect(undo).toBeFocused();
  await undo.press("Enter");
  await page.getByRole("button", { name: `Skip ${evening}` }).press("Enter");
  await expect(undo).toBeFocused();
  await expect(page.getByRole("button", { name: "Taken Iron", exact: true })).toBeVisible();
  await accessible(page);
  await ready(page, "/health", "Summary");
  await expect(page.getByRole("button", { name: /Iron, Yesterday/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Taken Iron", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: /Taken Vitamin D, Yesterday/ })).toBeVisible();
});

test("log a medicine as needed and see the same time on its card", async ({ page }) => {
  const medicines = page.getByRole("region", { name: "Medicines", exact: true });
  const group = medicines.getByRole("list", { name: "As needed" });
  const log = group.getByRole("button", { name: "Log a dose of Loratadine" });
  await expect(log).toBeVisible();
  const heading = medicines.getByRole("heading", { name: "As needed" });
  const gap = await heading.evaluate(
    (element) =>
      element.getBoundingClientRect().top -
      (element.previousElementSibling?.getBoundingClientRect().bottom ?? 0),
  );
  expect(gap).toBeGreaterThanOrEqual(12);
  if ((page.viewportSize()?.width ?? 0) <= 600) {
    for (const button of [
      log,
      medicines.getByRole("button", { name: "Skip Vitamin D", exact: true }),
      medicines.getByRole("button", { name: "Taken Vitamin D", exact: true }),
    ]) {
      const box = await button.boundingBox();
      expect(box?.width).toBeGreaterThanOrEqual(44);
      expect(box?.height).toBeGreaterThanOrEqual(44);
    }
  }
  await log.dblclick();
  await expect(group).toContainText("Last taken just now");
  await group.getByRole("button", { name: "Undo last dose of Loratadine" }).press("Enter");
  await expect(log).toBeFocused();
  await expect(group).not.toContainText("just now");
  await log.press("Enter");
  await expect(group).toContainText("Today, 12:00");
  await accessible(page);
  await page.clock.setFixedTime(new Date("2026-11-01T14:00:00Z"));
  await ready(page, "/health/medications", "Medicines");
  const card = page
    .getByRole("listitem")
    .filter({ has: page.getByRole("button", { name: "Loratadine" }) });
  await expect(card).toContainText("Last taken 2 h ago");
  await expect(card).toContainText("Today, 12:00");
  await page.getByRole("button", { name: "Add medicine", exact: true }).click();
  const form = page.getByRole("dialog", { name: "Add medicine" });
  await expect(form).toContainText("Health doesn't send notifications");
  await expect(form.getByLabel("Dose time", { exact: true })).toBeVisible();
  await accessible(page);
});
